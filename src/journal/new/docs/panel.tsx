/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { reportChunkError } from "../../chunk-error";
import { formatClockTime } from "../../date-format";
import { CloseIcon, FileIcon } from "../../icons";
import type { TrackerLinkHandler } from "../../types";
import { placePreview, previewRoom, type PreviewPlacement } from "../file-preview/place";
import { SPLIT_DETAIL_MIN } from "../shell/split";
import { SIDE_PANEL_MAX, SIDE_PANEL_MIN } from "../side-panel/side-panel";
import { useSidePanelEscape, useSidePanelWidth } from "../side-panel/use-side-panel";
import type { ChatDocs } from "./context";
import type { DocSummary } from "./source";
import "./docs-panel.pcss";

type ReaderBody = typeof import("./version-body").default;

export default function DocsPanel({
    docs,
    narrow,
    onTrackerLink,
    host,
}: {
    docs: ChatDocs;
    narrow: boolean;
    host?: RefObject<HTMLElement | null>;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const { conversationId, selected, source } = docs;
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const [placement, setPlacement] = useState<PreviewPlacement>();
    const [Reader, setReader] = useState<ReaderBody | null>();
    const open = selected !== undefined;
    const [deleting, setDeleting] = useState<"confirm" | "pending" | "failed">();
    const [attempt, retry] = useState(0);
    const cancelButton = useRef<HTMLButtonElement>(null);
    const deleteButton = useRef<HTMLButtonElement>(null);
    const pending = useRef<DocSummary | undefined>(undefined);
    useLayoutEffect(() => {
        if (deleting === "confirm") cancelButton.current?.focus({ preventScroll: true });
    }, [deleting]);
    useLayoutEffect(() => {
        pending.current = undefined;
        setDeleting(docs.confirmDelete ? "confirm" : undefined);
    }, [docs.confirmDelete, selected?.id, selected?.version]);
    async function remove() {
        if (!selected) return;
        pending.current = selected;
        setDeleting("pending");
        try {
            await source.remove(selected);
            if (pending.current === selected) setDeleting(undefined);
        } catch {
            if (pending.current === selected) setDeleting("failed");
        }
    }
    useEffect(() => {
        if (!open) return;
        let active = true;
        void import(/* webpackChunkName: "docs-reader" */ "./version-body").then(
            (module) => {
                if (active) setReader(() => module.default);
            },
            (error: unknown) => {
                reportChunkError(error);
                if (active) setReader(null);
            },
        );
        return () => {
            active = false;
        };
    }, [open, attempt]);
    const sizing = useSidePanelWidth(conversationId, placement?.width);
    useLayoutEffect(() => {
        const chat = host?.current;
        const row = panel.current?.parentElement;
        if (narrow || !chat || !row) return;
        const measure = () => {
            const next = placePreview({
                windowWidth: window.innerWidth,
                room: previewRoom(row, chat, panel.current),
                hostMin: SPLIT_DETAIL_MIN,
                preferred: SIDE_PANEL_MAX,
            });
            setPlacement((current) => (current?.mode === next.mode && current.width === next.width ? current : next));
        };
        measure();
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
        observer?.observe(row);
        observer?.observe(chat);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [host, narrow]);
    useSidePanelEscape(() => docs.close(true), !narrow || docs.reading, panel);
    useEffect(() => {
        if (open && docs.reading && !docs.confirmDelete) closeButton.current?.focus({ preventScroll: true });
    }, [open, docs.reading, docs.confirmDelete]);
    if (!selected) return null;
    const updated = new Date(selected.updated_at);
    const hasTime = Number.isFinite(updated.getTime());
    const closeControl = (
        <button
            ref={closeButton}
            type="button"
            className="mj_IconButton mn_DocsPanel_close"
            aria-label="Close document"
            onClick={() => docs.close(true)}
        >
            <CloseIcon aria-hidden />
        </button>
    );
    return (
        <aside
            ref={panel}
            className="mn_DocsPanel"
            data-look="new"
            data-side-panel=""
            data-mode={narrow ? undefined : placement?.mode}
            aria-label="Document"
            hidden={narrow && !docs.reading}
            style={narrow ? undefined : { width: sizing.width }}
        >
            {!narrow && (
                <div
                    className="mn_DocsPanel_grip"
                    role="separator"
                    aria-label="Resize document panel"
                    aria-orientation="vertical"
                    aria-valuemin={SIDE_PANEL_MIN}
                    aria-valuemax={Math.max(SIDE_PANEL_MIN, placement?.width ?? SIDE_PANEL_MAX)}
                    aria-valuenow={sizing.width}
                    tabIndex={0}
                    onKeyDown={sizing.onKeyDown}
                    {...sizing.handle}
                />
            )}
            {!narrow && (
                <header className="mn_DocsPanel_head">
                    <div>
                        <strong>Docs</strong>
                        <small>{docs.documents.length} in this chat</small>
                    </div>
                    {closeControl}
                </header>
            )}
            <div className="mn_DocsPanel_switcher" role="group" aria-label="Switch document">
                {docs.documents.map((doc) => (
                    <button
                        key={doc.id}
                        type="button"
                        aria-pressed={doc.id === selected.id}
                        onClick={() => docs.open(doc.id, null)}
                    >
                        {doc.id === selected.id && <FileIcon aria-hidden />}
                        {doc.title}
                    </button>
                ))}
            </div>
            <div className="mn_DocsPanel_version">
                <span>
                    v{selected.version} · {docs.agent}
                    {hasTime && (
                        <>
                            {" "}
                            · <time dateTime={updated.toISOString()}>{formatClockTime(updated.getTime())}</time>
                        </>
                    )}
                </span>
                <button
                    ref={deleteButton}
                    className="mn_DocsDelete"
                    type="button"
                    aria-label="Delete document"
                    onClick={() => setDeleting("confirm")}
                >
                    Delete
                </button>
                {narrow && closeControl}
            </div>
            {deleting && (
                <div
                    className="mn_DocsConfirm"
                    role="alertdialog"
                    aria-label="Delete document"
                    onKeyDown={(event) => {
                        if (event.key === "Escape") {
                            event.stopPropagation();
                            setDeleting(undefined);
                            deleteButton.current?.focus();
                        }
                    }}
                >
                    <strong>Delete “{selected.title}”?</strong>
                    <p>This cannot be undone.</p>
                    {deleting === "failed" && <p role="alert">Couldn’t delete this document.</p>}
                    <button
                        ref={cancelButton}
                        type="button"
                        disabled={deleting === "pending"}
                        onClick={() => {
                            setDeleting(undefined);
                            deleteButton.current?.focus();
                        }}
                    >
                        Cancel
                    </button>
                    <button type="button" disabled={deleting === "pending"} onClick={() => void remove()}>
                        {deleting === "failed" ? "Retry" : deleting === "pending" ? "Deleting…" : "Delete permanently"}
                    </button>
                </div>
            )}
            {source.notice && (
                <p className="mn_DocsLoading" role="alert">
                    {source.notice}
                </p>
            )}
            {source.status === "failed" && (
                <button type="button" onClick={source.retry}>
                    Couldn’t refresh docs · Retry
                </button>
            )}
            {Reader ? (
                <Reader
                    key={selected.id}
                    source={source}
                    conversationId={conversationId}
                    summary={selected}
                    visible={!narrow || docs.reading}
                    onTrackerLink={onTrackerLink}
                />
            ) : (
                <p className="mn_DocsLoading" role="status">
                    {Reader === null ? (
                        <>
                            Couldn’t load the document{" "}
                            <button type="button" onClick={() => retry(attempt + 1)}>
                                Retry
                            </button>
                        </>
                    ) : (
                        "Loading document…"
                    )}
                </p>
            )}
        </aside>
    );
}
