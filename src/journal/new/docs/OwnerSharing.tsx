/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { PillButton, Sheet } from "../primitives/primitives";
import type { ChatDocs } from "./context";
import { downloadDocument } from "./document";
import { ShareComments } from "./ShareComments";
import { docPath, type OwnerSharing as OwnerState } from "./share-api";
import { recordShareEnd, shareRevision, useShareView } from "./share-view";
import { useShareWrite } from "./share-write";
import type { DocSummary } from "./source";

const SharePicker = lazy(() => import("./SharePicker"));

export default function OwnerSharing({
    client,
    shareSlot,
    docs,
    summary,
    host,
    onDownload,
    children,
    ask,
}: {
    client: MatronJournalClient;
    shareSlot: HTMLElement | null;
    docs: ChatDocs;
    summary: DocSummary;
    host?: RefObject<HTMLElement | null>;
    onDownload: (download?: { summary: DocSummary; save: () => void }) => void;
    children: ReactNode;
    ask?: ChatDocs;
}) {
    const [dialog, setDialog] = useState<"share" | "stop">();
    const [archive, setArchive] = useState("");
    const [showHistory, setShowHistory] = useState(false);
    const [pending, setPending] = useState(false);
    const path = docPath(summary.id) + "/sharing";
    const view = useShareView<OwnerState>(
        client,
        docs.account,
        path + (archive ? "?archive=" + encodeURIComponent(archive) : ""),
        {
            docId: summary.id,
            accept: ({ share, version }) => {
                if (version < summary.version || !share) return version >= summary.version;
                const known = shareRevision(docs.account, share.share_id);
                return !known || (!known.ended && share.revision >= known.revision);
            },
            extra: (frame) => frame.kind === "docs" && (frame.op === "refresh" || frame.doc_id === summary.id),
        },
    );
    const data = view.state.value;
    const live = data?.share;
    const current = data && { ...summary, title: data.title, version: data.version, markdown: data.markdown };
    const recipients = useRef(new Map<string, string>());
    useLayoutEffect(() => {
        if (live) recipients.current.set(live.share_id, live.recipient_label);
    }, [live]);
    const download = useRef<(() => void) | undefined>(undefined);
    useLayoutEffect(() => {
        if (!live || !current || current.version !== summary.version) return;
        onDownload({
            summary,
            save: () => {
                download.current?.();
                download.current = downloadDocument(current);
            },
        });
        return () => {
            download.current?.();
            onDownload(undefined);
        };
    }, [data, live, summary, onDownload]);
    useLayoutEffect(() => {
        if (data) setPending(false);
    }, [data]);
    function changed() {
        setDialog(undefined);
        setShowHistory(false);
        setArchive("");
        setPending(true);
        view.clear();
        view.refresh();
    }
    const stop = useShareWrite(changed);
    const archived = data?.archives.some((entry) => entry.share_id === data.thread_share_id);
    const archivePicker = data && data.archives.length > 0 && (
        <select aria-label="Comment history" value={archive} onChange={(event) => setArchive(event.target.value)}>
            <option value="">Current comments</option>
            {data.archives.map((entry) => (
                <option value={entry.share_id} key={entry.share_id}>
                    {new Date(entry.ended_at).toLocaleString()}
                </option>
            ))}
        </select>
    );
    return (
        <>
            {shareSlot &&
                !live &&
                data &&
                !showHistory &&
                createPortal(
                    <>
                        <button type="button" className="mn_DocsAction" onClick={() => setDialog("share")}>
                            Share
                        </button>
                        {archived && (
                            <button
                                type="button"
                                className="mn_DocsAction"
                                aria-label={`${data.threads.length} comment ${data.threads.length === 1 ? "thread" : "threads"}`}
                                onClick={() => setShowHistory(true)}
                            >
                                <ChatBubbleIcon aria-hidden /> {data.threads.length}
                            </button>
                        )}
                    </>,
                    shareSlot,
                )}
            {view.state.stale && (
                <p className="mn_DocsLoading" role="status">
                    Not up to date
                </p>
            )}
            {view.state.failed && (
                <div className="mn_DocShare_bar">
                    <button type="button" className="mn_DocsAction" onClick={view.refresh}>
                        Retry sharing status
                    </button>
                </div>
            )}
            {data && current && data.thread_share_id && (live || (archived && showHistory)) ? (
                <ShareComments
                    key={data.thread_share_id}
                    api={view.api}
                    client={client}
                    account={docs.account}
                    doc={current}
                    threads={data.threads}
                    path={path}
                    shareId={data.thread_share_id}
                    other={
                        live?.share_id === data.thread_share_id
                            ? live.recipient_label
                            : (recipients.current.get(data.thread_share_id) ?? "Contact")
                    }
                    writable={live?.share_id === data.thread_share_id}
                    refresh={view.refresh}
                    onMissing={view.refresh}
                    ask={ask}
                    host={host}
                    startInList={!live}
                    header={
                        live ? (
                            <>
                                <span>
                                    <strong>Shared with {live.recipient_label}</strong> · can comment
                                </span>
                                <button
                                    type="button"
                                    className="mn_DocsAction mn_DocShare_stop"
                                    onClick={() => setDialog("stop")}
                                >
                                    Stop sharing
                                </button>
                                {archivePicker}
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="mn_DocsAction"
                                    onClick={() => {
                                        setShowHistory(false);
                                        setArchive("");
                                    }}
                                >
                                    Back to document
                                </button>
                                {archivePicker}
                            </>
                        )
                    }
                />
            ) : pending ? (
                <p className="mn_DocsLoading" role="status">
                    Updating sharing…
                </p>
            ) : (
                children
            )}
            {dialog === "share" && (
                <Suspense fallback={null}>
                    <SharePicker
                        client={client}
                        api={view.api}
                        id={summary.id}
                        title={summary.title}
                        version={summary.version}
                        close={() => setDialog(undefined)}
                        done={changed}
                    />
                </Suspense>
            )}
            {dialog === "stop" && live && (
                <Sheet
                    confirmation
                    title="Stop sharing?"
                    busy={stop.busy}
                    onClose={() => {
                        stop.reset();
                        setDialog(undefined);
                    }}
                    footer={
                        <>
                            <PillButton
                                variant="outline"
                                disabled={stop.busy}
                                onClick={() => {
                                    stop.reset();
                                    setDialog(undefined);
                                }}
                            >
                                Cancel
                            </PillButton>
                            <PillButton
                                className="mn_PillButton_danger"
                                disabled={stop.busy}
                                onClick={() => {
                                    if (stop.status === "failed") return void stop.run();
                                    void stop.run(async (signal) => {
                                        await view.api(
                                            docPath(summary.id) + "/share/" + encodeURIComponent(live.share_id),
                                            { method: "DELETE", signal },
                                        );
                                        if (!signal.aborted) recordShareEnd(docs.account, live.share_id, summary.id);
                                    });
                                }}
                            >
                                {stop.status === "failed" ? "Retry" : "Stop sharing"}
                            </PillButton>
                        </>
                    }
                >
                    <p className="mn_SheetText">
                        {live.recipient_label} will lose access to this document and its comments. You can still see the
                        comments.
                    </p>
                    {stop.status === "failed" && <p role="alert">{stop.error}</p>}
                </Sheet>
            )}
        </>
    );
}
