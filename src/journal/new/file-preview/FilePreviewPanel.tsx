/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The file preview panel in the new look (see open.ts for when and where it opens). A header with
 * the type badge, the name, "kind · size", Open and close; the preview under it, drawn by the
 * Files viewer's own renderers. An attachment is read through the client's media cache, a file on
 * a box through the Files API. Resizable from its left edge, 320 to 520, kept for the session.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import type { FileMeta, FilesApiLike } from "../../files/filesApi";
import type { RendererProps } from "../../files/preview/types";
import type { LoadedPdf } from "../../pdf-render";
import type { FilePreviewRequest, FilePreviewSource } from "./open";
import type { PreviewParts } from "./parts";
import {
    chipFor,
    clampWidth,
    opensDirectly,
    previewRoom,
    extensionOf,
    fileBadge,
    fileKindLabel,
    hostMinimum,
    isTextName,
    placePreview,
    PREVIEW_DEFAULT,
    PREVIEW_MAX,
    PREVIEW_MIN,
    PDF_BYTES_MAX,
    type PreviewPlacement,
} from "./place";
import "./file-card.pcss";
import "./file-preview.pcss";

export interface FilePreviewPanelProps {
    client: MatronJournalClient;
    request: FilePreviewRequest;
    /** The element that opened the preview; focus returns to it on close. */
    opener: HTMLElement;
    onClose: () => void;
    /** The row the panel sits in, and the pane it previews beside. */
    row: HTMLElement | null;
    host: HTMLElement | null;
    /** Whether the host is a list and its detail (the list can give way to 280), not a detail alone. */
    split: boolean;
    /** The task sidebar is under the panel: a "‹ Tasks" bar above the header closes the panel. */
    onTasks?: () => void;
}

/** Splits delimited text into rows of cells: quoted cells may hold the delimiter, quotes and line breaks. */
export function parseTable(text: string, delimiter: string, maxRows: number): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let index = 0; index < text.length && rows.length < maxRows; index += 1) {
        const char = text[index];
        if (quoted) {
            if (char === '"' && text[index + 1] === '"') {
                cell += '"';
                index += 1;
            } else if (char === '"') quoted = false;
            else cell += char;
        } else if (char === '"' && cell === "") quoted = true;
        else if (char === delimiter) {
            row.push(cell);
            cell = "";
        } else if (char === "\n" || char === "\r") {
            if (char === "\r" && text[index + 1] === "\n") index += 1;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = "";
        } else cell += char;
    }
    if ((cell !== "" || row.length > 0) && rows.length < maxRows) rows.push([...row, cell]);
    return rows;
}

/**
 * Builds the panel around the Files viewer's parts, which the app hands over from the first
 * download (parts.ts), so the panel's own chunk imports none of them.
 */
export function makeFilePreviewPanel(parts: PreviewParts): (props: FilePreviewPanelProps) => React.ReactElement {
    const {
        humanizeSize,
        pickPreviewKind,
        CodePreview,
        GenericPreview,
        ImagePreview,
        MarkdownPreview,
        MediaPreview,
        TooLargePreview,
        INLINE_TEXT_MAX,
        PDF_PAGE_CAP,
        PreviewStatus,
        TextResourceView,
        useAsyncResource,
        CloseIcon,
        lookAttribute,
    } = parts;

    /** Saves an object URL from the media cache as `filename`, through a transient download link. */
    function saveBlobUrl(url: string, filename: string): void {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    /** The width the user dragged to, kept for the page session. */
    let sessionWidth = PREVIEW_DEFAULT;

    /** Overlays above the panel that own Escape while they are open. */
    const ESCAPE_OWNERS =
        ".mj_MediaViewer_scrim, .mj_MediaBrowser_scrim, .mj_EventSource_scrim, .mj_UploadConfirm_scrim, .mj_NewSessionSheet, .mj_SettingsScrim, .mj_EventRowMenu, .mj_ConversationMenu, .mj_HeaderMenu, [role='menu'], [role='dialog']";

    /** Attachments are read through the client's media cache; they have no server-side metadata. */
    function blobApi(client: MatronJournalClient, source: Extract<FilePreviewSource, { kind: "blob" }>): FilesApiLike {
        const response = async (): Promise<Response> => {
            const response = await fetch(await client.mediaUrl(source.blobRef));
            if (!response.ok) throw new Error("Couldn't load this file");
            return response;
        };
        return {
            fileMeta: async () => ({
                kind: "file",
                size: source.size,
                mtime: 0,
                mime: source.mime,
                isText: isTextName(source.name, source.mime),
            }),
            textContent: async () => (await response()).text(),
            fileBytes: async () => (await response()).arrayBuffer(),
            contentUrl: () => client.mediaUrl(source.blobRef),
            download: async (_path, filename) => saveBlobUrl(await client.mediaUrl(source.blobRef), filename),
            dispose: () => undefined,
        };
    }

    function sourceKey(source: FilePreviewSource): string {
        return source.kind === "blob" ? `blob:${source.blobRef}` : `path:${source.path}`;
    }

    function sourceName(source: FilePreviewSource): string {
        if (source.kind === "blob") return source.name || "attachment";
        return source.path.slice(source.path.lastIndexOf("/") + 1) || source.path;
    }

    function FilePreviewPanel({
        client,
        request,
        opener,
        onClose,
        row,
        host,
        split,
        onTasks,
    }: FilePreviewPanelProps): React.ReactElement {
        const { source } = request;
        const key = sourceKey(source);
        const name = sourceName(source);
        const api = useMemo<FilesApiLike | null>(
            () => (source.kind === "blob" ? blobApi(client, source) : (client.filesApi() ?? null)),
            // One api per file: the key names the file.
            // eslint-disable-next-line react-hooks/exhaustive-deps
            [client, key],
        );
        const apiPath = source.kind === "path" ? source.path : name;
        const meta = useAsyncResource<FileMeta>(
            (signal) => (api ? api.fileMeta(apiPath, signal) : Promise.reject(new Error("Not signed in"))),
            `meta:${key}`,
        );
        const loadedMeta = meta.key === `meta:${key}` ? meta.data : undefined;
        const mime = source.kind === "blob" ? source.mime : (loadedMeta?.mime ?? "");
        const size = source.kind === "blob" ? source.size : loadedMeta?.size;
        const kindLine = [fileKindLabel(name, mime), size && size > 0 ? humanizeSize(size) : ""]
            .filter(Boolean)
            .join(" · ");

        const [preferred, setPreferred] = useState(sessionWidth);
        const preferredRef = useRef(preferred);
        const [placement, setPlacement] = useState<PreviewPlacement>({ mode: "over", width: preferred });
        const panelRef = useRef<HTMLElement>(null);
        const closeRef = useRef<HTMLButtonElement>(null);
        const onCloseRef = useRef(onClose);
        onCloseRef.current = onClose;
        const measureRef = useRef<() => void>(() => undefined);

        // Placement follows the window, the row and the pane beside it: measured, never polled, at
        // most once a frame. Too narrow for a preview (under 772, a phone), it closes.
        useLayoutEffect(() => {
            if (!row || !host) return undefined;
            const measure = (): void => {
                if (opensDirectly()) {
                    onCloseRef.current();
                    return;
                }
                const next = placePreview({
                    windowWidth: window.innerWidth,
                    room: previewRoom(row, host, panelRef.current),
                    hostMin: hostMinimum(host, split),
                    preferred: preferredRef.current,
                });
                setPlacement((current) =>
                    current.mode === next.mode && current.width === next.width ? current : next,
                );
            };
            let frame = 0;
            const schedule = (): void => {
                if (frame) return;
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    measure();
                });
            };
            measureRef.current = measure;
            measure();
            const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : undefined;
            observer?.observe(row);
            observer?.observe(host);
            window.addEventListener("resize", schedule);
            return () => {
                if (frame) cancelAnimationFrame(frame);
                observer?.disconnect();
                window.removeEventListener("resize", schedule);
                measureRef.current = () => undefined;
            };
        }, [row, host, split]);

        // Focus moves to the panel when a file opens there, and back to the chip that opened it on close.
        const openerRef = useRef(opener);
        useEffect(() => {
            openerRef.current = opener;
            closeRef.current?.focus({ preventScroll: true });
        }, [opener, key]);
        useEffect(
            () => () => {
                // Only when focus went down with the panel: a viewer opened from it keeps its own.
                const active = document.activeElement;
                if (active && active !== document.body) return;
                // The chip, or the same file's chip after a re-render, or the pane it was in.
                const last = openerRef.current;
                const ref = source.kind === "blob" ? source.blobRef : undefined;
                const target = last.isConnected ? last : ((ref ? chipFor(ref) : null) ?? host);
                target?.focus({ preventScroll: true });
            },
            [],
        );

        useEffect(() => {
            const onKey = (event: KeyboardEvent): void => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                const target = event.target;
                if (
                    target instanceof HTMLElement &&
                    target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")
                )
                    return;
                if (document.querySelector(ESCAPE_OWNERS)) return;
                event.preventDefault();
                onClose();
            };
            // Capture: ahead of the chat's own Escape (back to the parent chat, close the side pane).
            document.addEventListener("keydown", onKey, true);
            return () => document.removeEventListener("keydown", onKey, true);
        }, [onClose]);

        const resize = useCallback((width: number): void => {
            const next = clampWidth(width);
            sessionWidth = next;
            preferredRef.current = next;
            setPreferred(next);
            measureRef.current();
        }, []);
        const drag = useRef<{ startX: number; startWidth: number } | null>(null);

        const open = (): void => {
            const target = openerRef.current.isConnected ? openerRef.current : (panelRef.current ?? document.body);
            request.open(target);
        };

        return (
            <aside
                ref={panelRef}
                {...lookAttribute("new")}
                className="mn_FilePreview"
                data-mode={placement.mode}
                aria-label="File preview"
                style={{ width: `${placement.width}px` }}
            >
                <div
                    className="mn_FilePreview_grip"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the file preview"
                    aria-valuemin={PREVIEW_MIN}
                    aria-valuemax={PREVIEW_MAX}
                    aria-valuenow={preferred}
                    tabIndex={0}
                    onKeyDown={(event) => {
                        const step = event.shiftKey ? 40 : 10;
                        if (event.key === "ArrowLeft") resize(preferredRef.current + step);
                        else if (event.key === "ArrowRight") resize(preferredRef.current - step);
                        else if (event.key === "Home") resize(PREVIEW_MAX);
                        else if (event.key === "End") resize(PREVIEW_MIN);
                        else return;
                        event.preventDefault();
                    }}
                    onPointerDown={(event) => {
                        event.preventDefault();
                        // From the chosen width, never the one the room narrowed it to.
                        drag.current = { startX: event.clientX, startWidth: preferredRef.current };
                        event.currentTarget.setPointerCapture?.(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                        if (!drag.current) return;
                        resize(drag.current.startWidth - (event.clientX - drag.current.startX));
                    }}
                    onPointerUp={() => {
                        drag.current = null;
                    }}
                    onPointerCancel={() => {
                        drag.current = null;
                    }}
                    onDoubleClick={() => resize(PREVIEW_DEFAULT)}
                />
                {onTasks ? (
                    // SH-16 option C: the task sidebar is open underneath; this goes back to it.
                    <div className="mn_FilePreview_tasks">
                        <button
                            type="button"
                            className="mn_FilePreview_tasksBack"
                            aria-label="Back to Tasks and decisions"
                            title="Close the preview and show the tasks"
                            onClick={onTasks}
                        >
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                            </svg>
                            Tasks
                        </button>
                    </div>
                ) : null}
                <header className="mn_FilePreview_header">
                    <span className="mn_FilePreview_badge" aria-hidden>
                        {fileBadge(name)}
                    </span>
                    <span className="mn_FilePreview_title">
                        <span className="mn_FilePreview_name" title={source.kind === "path" ? source.path : name}>
                            {name}
                        </span>
                        <span className="mn_FilePreview_kind">{kindLine}</span>
                    </span>
                    <button type="button" className="mn_FilePreview_open" onClick={open}>
                        {request.openLabel ?? "Open"}
                    </button>
                    <button
                        ref={closeRef}
                        type="button"
                        className="mn_FilePreview_close"
                        aria-label="Close preview"
                        title="Close (Esc)"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </header>
                <div className="mn_FilePreview_body mj_FileViewer_preview">
                    {!api ? (
                        <PreviewStatus variant="error">Not signed in</PreviewStatus>
                    ) : meta.status === "error" ? (
                        <PreviewStatus variant="error" onRetry={meta.reload}>
                            {meta.error}
                        </PreviewStatus>
                    ) : !loadedMeta ? (
                        <PreviewStatus variant="loading">Loading…</PreviewStatus>
                    ) : (
                        <PreviewBody key={key} api={api} path={apiPath} filename={name} meta={loadedMeta} />
                    )}
                </div>
            </aside>
        );
    }

    /** Large files are not read for a preview: Open has them in full. */
    const TOO_LARGE = <TooLargePreview note="This file is too large to preview here. Open shows it in full." />;

    // Memoised: resizing the panel re-renders the panel, never the preview under it.
    const PreviewBody = React.memo(function PreviewBody({
        api,
        path,
        filename,
        meta,
    }: {
        api: FilesApiLike;
        path: string;
        filename: string;
        meta: FileMeta;
    }): React.ReactElement {
        const props = { api, path, filename, meta };
        if (meta.kind !== "file") return <GenericPreview {...props} />;
        const kind = pickPreviewKind({ mime: meta.mime, isText: meta.isText, filename });
        const table = isTable(filename, meta.mime);
        // The known size decides before anything is fetched.
        if ((table || kind === "markdown" || kind === "code") && meta.size > INLINE_TEXT_MAX) return TOO_LARGE;
        if (kind === "pdf" && meta.size > PDF_BYTES_MAX) return TOO_LARGE;
        if (table) return <TablePreview {...props} />;
        switch (kind) {
            case "markdown":
                return <MarkdownPreview {...props} />;
            case "code":
                return <CodePreview {...props} />;
            case "image":
                return <ImagePreview {...props} />;
            case "pdf":
                return <PdfPages {...props} />;
            case "audio":
            case "video":
                return <MediaPreview {...props} />;
            default:
                return <GenericPreview {...props} />;
        }
    });

    /**
     * A PDF's pages at the panel's width (times the device ratio), each drawn only when it scrolls
     * near view, never more than the Files viewer's page cap.
     */
    function PdfPages({ api, path, meta }: RendererProps): React.ReactElement {
        const pagesRef = useRef<HTMLDivElement>(null);
        const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
        const [reload, setReload] = useState(0);
        useEffect(() => {
            const controller = new AbortController();
            let cancelled = false;
            let doc: LoadedPdf | null = null;
            let observer: IntersectionObserver | undefined;
            setStatus("loading");
            void (async () => {
                try {
                    const bytes = await api.fileBytes(path, { mtime: meta.mtime, signal: controller.signal });
                    const { loadPdf } = await import("../../pdf-render");
                    if (cancelled) return;
                    doc = await loadPdf(bytes);
                    const box = pagesRef.current;
                    if (cancelled || !box) return;
                    const loaded = doc;
                    const pixels = Math.round((box.clientWidth || PREVIEW_MIN) * (window.devicePixelRatio || 1));
                    const draw = (canvas: HTMLCanvasElement): void => {
                        const page = Number(canvas.dataset.page);
                        void (
                            loaded.renderPageToWidth
                                ? loaded.renderPageToWidth(page, canvas, pixels)
                                : loaded.renderPage(page, canvas, 1)
                        ).catch(() => undefined);
                    };
                    box.replaceChildren();
                    const canvases: HTMLCanvasElement[] = [];
                    for (let page = 1; page <= Math.min(loaded.numPages, PDF_PAGE_CAP); page += 1) {
                        const canvas = document.createElement("canvas");
                        canvas.className = "mn_FilePreview_page";
                        canvas.dataset.page = String(page);
                        box.appendChild(canvas);
                        canvases.push(canvas);
                    }
                    if (typeof IntersectionObserver === "function") {
                        observer = new IntersectionObserver(
                            (entries) => {
                                for (const entry of entries) {
                                    if (!entry.isIntersecting) continue;
                                    observer?.unobserve(entry.target);
                                    draw(entry.target as HTMLCanvasElement);
                                }
                            },
                            { root: box.closest(".mn_FilePreview_body"), rootMargin: "50%" },
                        );
                        for (const canvas of canvases) observer.observe(canvas);
                    } else if (canvases[0]) draw(canvases[0]);
                    setStatus("ready");
                } catch {
                    if (!cancelled) setStatus("error");
                }
            })();
            return () => {
                cancelled = true;
                controller.abort();
                observer?.disconnect();
                doc?.destroy();
            };
        }, [api, path, meta.mtime, reload]);
        return (
            <>
                {status === "loading" ? <PreviewStatus variant="loading">Loading…</PreviewStatus> : null}
                {status === "error" ? (
                    <PreviewStatus variant="error" onRetry={() => setReload((count) => count + 1)}>
                        Couldn't show this PDF
                    </PreviewStatus>
                ) : null}
                <div ref={pagesRef} className="mn_FilePreview_pages" />
            </>
        );
    }

    /** Rows a table preview shows: the first ones, as the design's "first rows of a table". */
    const TABLE_ROWS = 50;

    function isTable(filename: string, mime: string): boolean {
        const extension = extensionOf(filename);
        return extension === "csv" || extension === "tsv" || mime.trim().toLowerCase().startsWith("text/csv");
    }

    function TablePreview({ api, path, filename, meta }: RendererProps): React.ReactElement {
        const text = useAsyncResource((signal) => api.textContent(path, signal), `table:${path}:${meta.mtime}`);
        return (
            <TextResourceView text={text}>
                {(source) => {
                    const [head, ...body] = parseTable(
                        source,
                        extensionOf(filename) === "tsv" ? "\t" : ",",
                        TABLE_ROWS + 1,
                    );
                    if (!head) return <PreviewStatus variant="empty">This table is empty</PreviewStatus>;
                    return (
                        <div className="mn_FilePreview_table">
                            <table>
                                <thead>
                                    <tr>
                                        {head.map((cell, index) => (
                                            <th key={index}>{cell}</th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {body.map((cells, rowIndex) => (
                                        <tr key={rowIndex}>
                                            {cells.map((cell, index) => (
                                                <td key={index}>{cell}</td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    );
                }}
            </TextResourceView>
        );
    }

    return FilePreviewPanel;
}
