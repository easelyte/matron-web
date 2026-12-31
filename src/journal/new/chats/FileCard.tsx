/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState } from "react";
import { isMediaExpiredError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { ExpiredFile } from "../../expired-media";
import { isPreviewableMarkdown, useMarkdownPreview } from "../../markdown-preview";
import { asString, fileKindFromMime, mediaFileName, type JournalEvent } from "../../types";
import { formatMediaSize, mediaRenderKind, useMediaViewer } from "../../media-viewer";
import { MediaActionPair } from "../media-actions";
import { fileChipAttrs } from "../file-preview/open";
import { extensionOf, fileBadge, isTableFile, isTextName, parseTable, saveAttachment } from "../file-preview/place";
import { AUTO_VIDEO_MAX_BYTES, isMediaPhone, useNear } from "./ChatMedia";
import type { LoadedPdf } from "../../pdf-render";
import "./file-card.pcss";

// The journal serves whole files, so a preview costs the whole download. Text and table excerpts
// load on their own only for small files: 256 KB on a laptop, 64 KB on a phone. A PDF's first page
// loads on its own on a laptop up to the video limit (8 MB); on a phone it waits for a tap.
export const AUTO_FILE_MAX_BYTES = 256_000;
export const PHONE_AUTO_FILE_MAX_BYTES = 64_000;
export const AUTO_PDF_MAX_BYTES = AUTO_VIDEO_MAX_BYTES;

export function fileCardGroup(name: string, mime = "") {
    const ext = extensionOf(name);
    const type = mime.toLowerCase().split(";")[0].trim();
    if (ext === "pdf" || type === "application/pdf") return "pdf";
    if (isTableFile(name, type)) return "table";
    if (
        /^(docx?|xlsx?|pptx?|odt|ods|odp|odg|odf|ott|ots|otp)$/.test(ext) ||
        /officedocument|opendocument|msword|ms-excel|ms-powerpoint/.test(type)
    )
        return "office";
    if (/^(zip|tar|gz|7z|rar|bz2|xz|tgz)$/.test(ext) || fileKindFromMime(type) === "archive") return "archive";
    return isTextName(name, type) ? "text" : "binary";
}

/** A chat file event the new look draws as a file card: PDFs and files the viewer can't play. */
export function fileCardEvent(event: JournalEvent): boolean {
    const kind = mediaRenderKind(false, asString(event.payload.content_type), mediaFileName(event.payload));
    return kind === "pdf" || kind === "download";
}

/** The card for a chat file event, read from its payload. */
export function FileCardEvent({ client, event }: { client: MatronJournalClient; event: JournalEvent }) {
    const size = event.payload.size;
    return (
        <FileCard
            key={asString(event.payload.blob_ref)}
            client={client}
            mediaId={asString(event.payload.blob_ref)}
            filename={mediaFileName(event.payload) || "attachment"}
            contentType={asString(event.payload.content_type) || undefined}
            size={typeof size === "number" && Number.isFinite(size) ? size : undefined}
            caption={asString(event.payload.caption) || undefined}
        />
    );
}

type Props = {
    caption?: string;
    client: MatronJournalClient;
    mediaId: string;
    filename: string;
    contentType?: string;
    size?: number;
};

type Preview = { meta: string; text?: string; rows?: string[][]; paper?: HTMLCanvasElement };

export function FileCard({ client, mediaId, filename, contentType, size, caption }: Props) {
    const group = fileCardGroup(filename, contentType);
    const previewable = group === "pdf" || group === "table" || group === "text";
    const phone = isMediaPhone();
    const automatic =
        size !== undefined &&
        size >= 0 &&
        (group === "pdf"
            ? !phone && size <= AUTO_PDF_MAX_BYTES
            : size <= (phone ? PHONE_AUTO_FILE_MAX_BYTES : AUTO_FILE_MAX_BYTES));
    const { ref, near } = useNear(!previewable || !automatic);
    const [requested, setRequested] = useState(0);
    const [preview, setPreview] = useState<Preview>();
    const [failed, setFailed] = useState(false);
    const [expired, setExpired] = useState(false);
    const viewer = useMediaViewer();
    const markdown = useMarkdownPreview();
    const enabled = previewable && (requested > 0 || (automatic && near));
    useEffect(() => {
        if (!enabled || client.isMediaExpired(mediaId)) return;
        let active = true;
        let pdf: LoadedPdf | undefined;
        void (async () => {
            const response = await fetch(await client.mediaUrl(mediaId));
            if (!response.ok) throw new Error("Preview unavailable");
            let result: Preview;
            if (group === "pdf") {
                const bytes = await response.arrayBuffer();
                if (!active) return;
                const { loadPdf } = await import("../../pdf-render");
                if (!active) return;
                pdf = await loadPdf(bytes);
                if (!active) {
                    pdf.destroy();
                    return;
                }
                const paper = document.createElement("canvas");
                if (pdf.renderPageToWidth) await pdf.renderPageToWidth(1, paper, 440);
                else await pdf.renderPage(1, paper, 0.7);
                result = { meta: `${pdf.numPages} ${pdf.numPages === 1 ? "page" : "pages"}`, paper };
            } else {
                const source = await response.text();
                if (group === "table") {
                    const rows = parseTable(
                        source,
                        extensionOf(filename) === "tsv" || contentType?.startsWith("text/tab-separated-values")
                            ? "\t"
                            : ",",
                        Infinity,
                    );
                    if (!rows.length) throw new Error("Empty table");
                    const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
                    result = {
                        meta: `${rows.length - 1} ${rows.length === 2 ? "row" : "rows"} · ${columns} ${columns === 1 ? "column" : "columns"}`,
                        rows: rows.slice(0, 4).map((row) => row.slice(0, 4)),
                    };
                } else {
                    const lines = source.split(/\r\n|\r|\n/);
                    result = {
                        meta: `${lines.length} ${lines.length === 1 ? "line" : "lines"}`,
                        text: lines.slice(0, 5).join("\n"),
                    };
                }
            }
            if (active) setPreview(result);
        })()
            .catch((error) => {
                if (!active) return;
                if (isMediaExpiredError(error)) setExpired(true);
                else setFailed(true);
            })
            .finally(() => {
                if (active) {
                    pdf?.destroy();
                    pdf = undefined;
                }
            });
        return () => {
            active = false;
            pdf?.destroy();
        };
    }, [client, mediaId, enabled, group, filename, contentType, requested]);

    if (expired || client.isMediaExpired(mediaId)) return <ExpiredFile filename={filename} contentType={contentType} />;
    const download = () => {
        void saveAttachment(client, mediaId, filename).catch((error) => {
            if (isMediaExpiredError(error)) setExpired(true);
        });
    };
    const open = (opener: HTMLElement) => {
        if (group === "pdf" && viewer) viewer.openViewer(mediaId, opener);
        else if (markdown && isPreviewableMarkdown({ name: filename, mime: contentType, size }))
            markdown.openMarkdownPreview({ blobRef: mediaId, name: filename, size });
        else download();
    };
    const mime = group === "pdf" ? "application/pdf" : contentType;
    // PDFs open the viewer and Markdown its reader, as their chips did; on a phone the tap goes
    // straight to them. Other text and tables have no viewer, so Expand opens the preview panel.
    const ownViewer = group === "pdf" || isPreviewableMarkdown({ name: filename, mime: contentType, size });
    const cardOpen = ownViewer ? undefined : "";
    const attrs = fileChipAttrs(mediaId, filename, mime, size);
    const half = Math.ceil(filename.length / 2);
    const card = (
        <div className="mn_FileCard" data-group={group} ref={ref}>
            <header>
                <span className="mn_FileCardBadge">{fileBadge(filename)}</span>
                <div className="mn_FileCardInfo">
                    <b title={filename}>
                        <span>{filename.slice(0, half)}</span>
                        <span>{filename.slice(half)}</span>
                    </b>
                    <small>{[formatMediaSize(size), preview?.meta].filter(Boolean).join(" · ")}</small>
                </div>
                <span
                    className="mn_FileCardActions"
                    {...(!previewable ? attrs : undefined)}
                    data-file-card-open={!previewable ? cardOpen : undefined}
                >
                    <MediaActionPair
                        client={client}
                        item={{
                            mediaId,
                            kind: group === "pdf" ? "pdf" : "download",
                            fileKind: fileKindFromMime(mime ?? ""),
                            isImageEvent: false,
                            contentType: mime,
                            filename,
                            size,
                        }}
                        expandable={previewable}
                        expandAttrs={{ ...attrs, "data-file-card-open": cardOpen }}
                        onExpand={open}
                    />
                </span>
            </header>
            {previewable &&
                (failed || (!automatic && !requested) ? (
                    <button
                        type="button"
                        className={failed ? "mn_FileCardTap mj_RetryButton" : "mn_FileCardTap"}
                        onClick={() => {
                            setFailed(false);
                            setRequested((n) => n + 1);
                        }}
                    >
                        {failed ? "Retry" : "Preview"}
                    </button>
                ) : (
                    <div
                        className="mn_FileCardExcerpt"
                        role="button"
                        tabIndex={0}
                        aria-label={`Preview ${filename}`}
                        {...attrs}
                        data-file-card-open={cardOpen}
                        data-preview-pending={preview ? undefined : ""}
                        onClick={(e) => open(e.currentTarget)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.currentTarget.click();
                            }
                        }}
                    >
                        {preview?.paper && (
                            <div
                                className="mn_FileCardPaper"
                                ref={(node) => {
                                    if (node && preview.paper) node.replaceChildren(preview.paper);
                                }}
                            />
                        )}
                        {preview?.text !== undefined && <pre>{preview.text}</pre>}
                        {preview?.rows && (
                            <table>
                                <thead>
                                    <tr>
                                        {preview.rows[0].map((cell, i) => (
                                            <th key={i}>{cell}</th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {preview.rows.slice(1).map((row, i) => (
                                        <tr key={i}>
                                            {row.map((cell, j) => (
                                                <td key={j}>{cell}</td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                ))}
        </div>
    );
    if (!caption) return card;
    // As with media: the card at its own size, then the caption as an ordinary text bubble under it.
    return (
        <div className="mn_MediaWithCaption">
            {card}
            <div className="mn_FileCardCaption mn_CaptionBubble">{caption}</div>
        </div>
    );
}
