/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { DocSharePicker } from "../../deferred-ui";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { PillButton, Sheet } from "../primitives/primitives";
import type { ChatDocs } from "./context";
import { downloadDocument } from "./document";
import { ShareComments } from "./ShareComments";
import { clearShareDrafts } from "./share-drafts";
import { docPath, type OwnerSharing as OwnerState } from "./share-api";
import { recordShareEnd, shareRevision, useShareView } from "./share-view";
import { useShareWrites } from "./share-write";
import type { DocSummary } from "./source";

export default function OwnerSharing({
    client,
    shareSlot,
    docs,
    summary,
    host,
    onDownload,
    children,
    ask,
    google,
}: {
    /** Google Docs is on; true when it already has a copy of this document. */
    google?: boolean;
    client: MatronJournalClient;
    shareSlot: HTMLElement | null;
    docs: ChatDocs;
    summary: DocSummary;
    host?: RefObject<HTMLElement | null>;
    onDownload: (download?: { summary: DocSummary; save: () => void }) => void;
    children: ReactNode;
    ask?: ChatDocs;
}) {
    const [dialog, setDialog] = useState<"share" | { id: string; name: string }>();
    const [archive, setArchive] = useState<string>();
    const showHistory = archive !== undefined;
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
    const stopTarget = typeof dialog === "object" ? dialog : undefined;
    const data = view.state.value;
    const live = data?.share;
    const current = data && { ...summary, title: data.title, version: data.version, markdown: data.markdown };
    const recipients = useRef(new Map<string, string>());
    const lastShare = useRef<string | undefined>(undefined);
    useLayoutEffect(() => {
        if (lastShare.current && (view.state.paused || (data && !archive && lastShare.current !== live?.share_id)))
            clearShareDrafts(docs.account, lastShare.current);
        if (live) {
            lastShare.current = live.share_id;
            recipients.current.set(live.share_id, live.recipient_label);
        }
    }, [live, data, archive, view.state.paused, docs.account]);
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
    function changed(ended?: string) {
        setDialog(undefined);
        setArchive(undefined);
        if (ended) recordShareEnd(docs.account, ended, summary.id);
        else {
            view.clear();
            view.refresh();
        }
    }
    const stop = useShareWrites({ refresh: view.refresh, peer: stopTarget?.name })(stopTarget?.id);
    const cancelStop = () => {
        stop.reset();
        setDialog(undefined);
    };
    const archived = data?.archives.some((entry) => entry.share_id === data.thread_share_id);
    const archivePicker = data && data.archives.length > 0 && (
        <select aria-label="Comment history" value={archive ?? ""} onChange={(event) => setArchive(event.target.value)}>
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
                (!live || google !== undefined) &&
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
                                onClick={() => setArchive("")}
                            >
                                <ChatBubbleIcon aria-hidden /> {data.threads.length}
                            </button>
                        )}
                    </>,
                    shareSlot,
                )}
            {live && view.state.stale && (
                <p className="mn_DocsLoading" role="status">
                    Not up to date
                </p>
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
                                    onClick={() => setDialog({ id: live.share_id, name: live.recipient_label })}
                                >
                                    Stop sharing
                                </button>
                                {archivePicker}
                            </>
                        ) : (
                            <>
                                <button type="button" className="mn_DocsAction" onClick={() => setArchive(undefined)}>
                                    Back to document
                                </button>
                                {archivePicker}
                            </>
                        )
                    }
                />
            ) : (
                children
            )}
            {dialog === "share" && (
                <DocSharePicker
                    client={client}
                    api={view.api}
                    id={summary.id}
                    title={summary.title}
                    version={data?.version ?? summary.version}
                    google={google === undefined ? undefined : { first: google, only: !!live }}
                    close={() => setDialog(undefined)}
                    done={changed}
                />
            )}
            {stopTarget && (
                <Sheet
                    confirmation
                    title="Stop sharing?"
                    busy={!!stop.busy}
                    onClose={cancelStop}
                    footer={
                        <>
                            <PillButton variant="outline" disabled={!!stop.busy} onClick={cancelStop}>
                                Cancel
                            </PillButton>
                            <PillButton
                                className="mn_PillButton_danger"
                                disabled={!!stop.busy}
                                onClick={() => {
                                    void stop.run(async (signal) => {
                                        const current = (await view.api<OwnerState>(path, { signal })).share;
                                        if (signal.aborted) return;
                                        if (current?.share_id !== stopTarget.id) {
                                            changed();
                                            return;
                                        }
                                        await view.api(
                                            docPath(summary.id) + "/share/" + encodeURIComponent(stopTarget.id),
                                            { method: "DELETE", signal },
                                        );
                                        if (!signal.aborted) changed(stopTarget.id);
                                    });
                                }}
                            >
                                {stop.error ? "Retry" : "Stop sharing"}
                            </PillButton>
                        </>
                    }
                >
                    <p className="mn_SheetText">
                        {stopTarget.name} will lose access to this document and its comments. You can still see the
                        comments.
                    </p>
                    {stop.error && <p role="alert">{stop.error}</p>}
                </Sheet>
            )}
        </>
    );
}
