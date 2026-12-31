/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { DocSharePicker } from "./deferred-picker";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { ShareAccess } from "./ShareAccess";
import type { ChatDocs } from "./context";
import { downloadDocument } from "./document";
import type { PageEdit } from "./editor/EditorPage";
import { ShareComments } from "./ShareComments";
import { clearShareDrafts } from "./share-drafts";
import { docPath, type OwnerSharing as OwnerState } from "./share-api";
import { shareRevision, useShareView } from "./share-view";
import { useOwnPage } from "./own-page";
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
    /** The page while nobody else sees it. It can be typed in once that is known. */
    children: (editing: boolean, edit?: PageEdit) => ReactNode;
    ask?: ChatDocs;
}) {
    const [dialog, setDialog] = useState<"share">();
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
    const data = view.state.value;
    const live = data?.share;
    const current = data && { ...summary, title: data.title, version: data.version, markdown: data.markdown };
    const { editClient } = docs;
    const own = useOwnPage({
        client,
        editing: !!editClient,
        account: docs.account,
        id: summary.id,
        title: summary.title,
        updated: () => {
            view.restart();
            docs.source.retry();
        },
    });
    const known = !!data || !!view.state.failed || !!view.state.paused;
    const recipients = useRef(new Map<string, string>());
    const lastShare = useRef<string | undefined>(undefined);
    useLayoutEffect(() => {
        if (lastShare.current && (view.state.paused || (data && !archive && lastShare.current !== live?.share_id)))
            clearShareDrafts(docs.account, lastShare.current);
        if (data && !archive) lastShare.current = live?.share_id;
        if (live) {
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
    function changed() {
        setDialog(undefined);
        setArchive(undefined);
        view.clear();
        view.refresh();
    }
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
            {shareSlot && createPortal(own.button(), shareSlot)}
            {own.window}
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
                    editing={!!editClient}
                    edit={live ? own.edit : undefined}
                    startInList={!live}
                    header={
                        live ? (
                            <>
                                <ShareAccess
                                    key={JSON.stringify([live.share_id, !!docs.editClient])}
                                    live={live}
                                    account={docs.account}
                                    id={summary.id}
                                    api={view.api}
                                    refresh={view.restart}
                                    ended={() => setArchive(undefined)}
                                    editing={!!docs.editClient}
                                />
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
                children(!!editClient, known ? own.edit : undefined)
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
        </>
    );
}
