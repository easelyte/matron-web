/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ComponentProps,
    type RefObject,
} from "react";

import type { MatronJournalClient } from "../../client";
import { reportChunkError } from "../../chunk-error";
import { formatClockTime } from "../../date-format";
import { CloseIcon, FileIcon } from "../../icons";
import { deferred } from "../../lazy";
import { failedSends } from "../../stay-reading";
import type { TrackerLinkHandler } from "../../types";
import { placePreview, previewRoom, type PreviewPlacement } from "../file-preview/place";
import { PillButton, Sheet } from "../primitives/primitives";
import { SPLIT_DETAIL_MIN } from "../shell/split";
import { SIDE_PANEL_MAX, SIDE_PANEL_MIN } from "../side-panel/side-panel";
import { useSidePanelEscape, useSidePanelWidth } from "../side-panel/use-side-panel";
import type { ChatDocs } from "./context";
import { docPath } from "./doc-request";
import type { PageEdit } from "./editor/EditorPage";
import { usePage } from "./editor/save-state";
import { OwnerVersion } from "./OwnerVersion";
import type { DocSummary } from "./source";
import "./docs-panel.pcss";

const OwnerSharing = lazy(() => import("./OwnerSharing"));
const GoogleLine = deferred<ComponentProps<typeof import("./GoogleLine").default>>(
    () => import(/* webpackChunkName: "docs-google" */ "./google").then((ui) => ui.GoogleLine),
    () => null,
    false,
);

type ReaderBody = typeof import("./version-body").default;

export default function DocsPanel({
    docs,
    narrow,
    onTrackerLink,
    host,
    client,
    composerConversationId,
    writable: canWrite = false,
}: {
    docs: ChatDocs;
    narrow: boolean;
    writable?: boolean;
    client?: MatronJournalClient;
    composerConversationId?: string | null;
    host?: RefObject<HTMLElement | null>;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const { conversationId, selected, source, close } = docs;
    const state = client?.getSnapshot();
    const sessionState = client?.selectedConversation()?.session_state;
    const writable = state
        ? composerConversationId === conversationId &&
          state.connection === "online" &&
          !state.archivedIds.has(conversationId) &&
          sessionState !== "closed" &&
          sessionState !== "archived" &&
          !failedSends(state.pendingMessages, state.composerAttachments[conversationId]).size
        : canWrite;
    const openTrackerLink = useCallback<TrackerLinkHandler>(
        (kind, target) => {
            if (!client) return;
            close();
            client.openTrackerLink(kind, target);
        },
        [client, close],
    );
    const [shareSlot, setShareSlot] = useState<HTMLDivElement | null>(null);
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const [placement, setPlacement] = useState<PreviewPlacement>();
    const [Reader, setReader] = useState<ReaderBody | null>();
    const open = selected !== undefined;
    const [deleting, setDeleting] = useState<"confirm" | "pending" | "failed">();
    const [stale, setStale] = useState(false);
    const [download, setDownload] = useState<{ summary: DocSummary; save: () => void }>();
    const deleteButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => setStale(false), [selected?.id]);
    const [attempt, retry] = useState(0);
    const page = usePage(docPath(selected?.id ?? ""));
    /** A download waits for the version that has the words just typed. */
    const [wanted, want] = useState<number>();
    useEffect(() => {
        if (wanted === undefined || !download || download.summary.version < wanted) return;
        want(undefined);
        download.save();
    }, [wanted, download]);
    function startDownload() {
        if (page.save !== "saving" || !page.flush) download?.save();
        else void page.flush().then((version = 0) => want(version));
    }
    /** Set while this document has a Google copy: opens its version history. */
    const [history, setHistory] = useState<{ open: () => void }>();
    const busy = deleting === "pending";
    const pending = useRef<DocSummary | undefined>(undefined);
    const cancel = () => setDeleting(undefined);
    useLayoutEffect(() => {
        pending.current = undefined;
        setDeleting(docs.confirmDelete ? "confirm" : undefined);
    }, [docs.confirmDelete, selected?.id, selected?.version]);
    async function remove() {
        if (!selected) return;
        pending.current = selected;
        setDeleting("pending");
        try {
            const result = await source.remove(selected);
            if (pending.current !== selected) return;
            setDeleting(undefined);
            if (result === "stale") {
                setStale(true);
                deleteButton.current?.focus({ preventScroll: true });
            }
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
    const versionLabel = (
        <>
            {docs.agent}
            {hasTime && (
                <>
                    {" "}
                    · <time dateTime={updated.toISOString()}>{formatClockTime(updated.getTime())}</time>
                </>
            )}
        </>
    );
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
    const reader = (editing: boolean, edit?: PageEdit) =>
        Reader ? (
            <Reader
                key={JSON.stringify([selected.id, editing ? "" : selected.version])}
                editing={editing}
                edit={edit}
                onDownload={setDownload}
                ask={writable && !deleting ? docs : undefined}
                host={host}
                source={source}
                conversationId={conversationId}
                summary={selected}
                visible={!narrow || docs.reading}
                onTrackerLink={client ? openTrackerLink : onTrackerLink}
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
            <div className="mn_DocsPanel_version" data-editing={!!docs.editClient || undefined}>
                <span>
                    {docs.editClient ? (
                        <OwnerVersion
                            key={selected.id}
                            client={docs.editClient}
                            account={docs.account}
                            id={selected.id}
                            summary={selected}
                            fallback={
                                selected.updated_by === "user"
                                    ? "You"
                                    : selected.updated_by === "agent"
                                      ? docs.agent
                                      : undefined
                            }
                            changed={source.retry}
                        />
                    ) : history ? (
                        <button
                            type="button"
                            className="mn_DocsAction mn_Google_version"
                            title="Version history"
                            onClick={history.open}
                        >
                            {versionLabel}
                        </button>
                    ) : (
                        versionLabel
                    )}
                </span>
                {(docs.shareClient || docs.googleClient) && (
                    <div ref={setShareSlot} className="mn_DocsPanel_shareSlot" />
                )}
                <button
                    className="mn_DocsAction"
                    type="button"
                    aria-label="Download document"
                    title="Download Markdown"
                    disabled={download?.summary.id !== selected.id || download.summary.version !== selected.version}
                    onClick={startDownload}
                >
                    Download
                </button>
                <button
                    ref={deleteButton}
                    className="mn_DocsAction"
                    type="button"
                    aria-label="Delete document"
                    onClick={() => setDeleting("confirm")}
                >
                    Delete
                </button>
                {narrow && closeControl}
            </div>
            {deleting && (
                <Sheet
                    confirmation
                    className="mn_DocsConfirm"
                    title="Delete document?"
                    busy={busy}
                    onClose={cancel}
                    footer={
                        <>
                            <PillButton variant="outline" disabled={busy} onClick={cancel}>
                                Cancel
                            </PillButton>
                            <PillButton className="mn_PillButton_danger" disabled={busy} onClick={() => void remove()}>
                                {deleting === "failed" ? "Retry" : busy ? "Deleting…" : "Delete permanently"}
                            </PillButton>
                        </>
                    }
                >
                    <p className="mn_SheetText">Deleting “{selected.title}” cannot be undone.</p>
                    {deleting === "failed" && <p role="alert">Couldn’t delete this document.</p>}
                </Sheet>
            )}
            {stale && (
                <p className="mn_DocsLoading" role="alert">
                    The document changed. Review it before deleting.
                </p>
            )}
            {source.status === "failed" && (
                <button type="button" onClick={source.retry}>
                    Couldn’t refresh docs · Retry
                </button>
            )}
            {docs.googleClient && (
                <GoogleLine
                    key={"google:" + selected.id}
                    client={docs.googleClient}
                    docs={docs}
                    summary={selected}
                    host={host}
                    shareSlot={docs.shareClient ? null : shareSlot}
                    onHistory={setHistory}
                />
            )}
            {docs.shareClient ? (
                <Suspense fallback={reader(!!docs.editClient)}>
                    <OwnerSharing
                        shareSlot={shareSlot}
                        key={selected.id}
                        client={docs.shareClient}
                        docs={docs}
                        summary={selected}
                        host={host}
                        onDownload={setDownload}
                        ask={writable && !deleting ? docs : undefined}
                        google={docs.googleClient && !!history}
                    >
                        {reader}
                    </OwnerSharing>
                </Suspense>
            ) : (
                reader(false)
            )}
        </aside>
    );
}
