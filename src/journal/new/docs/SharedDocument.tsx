/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    useLayoutEffect,
    useReducer,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentProps,
    type ReactNode,
} from "react";
import { YOUR_AGENT } from "../../agent-name";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { copyText } from "../../clipboard";
import { formatClockTime } from "../../date-format";
import { useFeedback } from "../../feedback";
import type { Session } from "../../types";
import { quoteExcerpt, WHOLE_MESSAGE_CHARS } from "../../quote-lists";
import { Sheet } from "../primitives/primitives";
import { clearShareQuotes } from "./comment-quote";
import { exceedsMarkdownRenderLimit } from "../../markdown";
import { DocSharePicker } from "./deferred-picker";
import { DocumentEditor } from "./DocumentEditor";
import { DocumentMessage, type AskAgent } from "./DocumentMessage";
import { downloadDocument } from "./document";
import { dropEditDrafts, hasEditDraft, unsentDrafts, unsentWords } from "./edit-drafts";
import type { PageEdit } from "./editor/EditorPage";
import { SaveLine } from "./editor/SaveLine";
import { leavePages, usePage } from "./editor/save-state";
import { useDeletion } from "./Deletion";
import { useOwnPage } from "./own-page";
import { OwnerVersion } from "./OwnerVersion";
import { ShareAccess } from "./ShareAccess";
import { ShareComments } from "./ShareComments";
import { clearShareDrafts } from "./share-drafts";
import { cardsRoot, docPath, receivedPath, type OwnerSharing, type Received, type ShareCard } from "./share-api";
import { shareRevision, useShareView } from "./share-view";
import type { DocVersion } from "./source";
import "./docs-panel.pcss";

export interface SharedTarget {
    /** Null for a document of the reader's own that isn't shared: its last thread, if any, shows. */
    shareId: string | null;
    docId?: string;
    threadId?: string;
    card?: ShareCard;
    ownerName?: string;
}

export default function SharedDocument({
    client,
    account,
    target,
    ask,
    close: leave,
    onChat,
    origin,
    google,
    place,
    typing = false,
    onDeleted,
}: {
    client: MatronJournalClient;
    account: Session;
    target: SharedTarget;
    /** The agent of the chat it was opened in; null where that has none to ask. Without it the reader picks a chat. */
    ask?: AskAgent | null;
    close: () => void;
    onChat?: () => void;
    /** The line that says what the document belongs to. */
    origin?: ReactNode;
    /** It has a copy in Google Docs. */
    google?: boolean;
    /** Drawn in the room it is given, beside a list, not over the whole screen. */
    place?: "beside";
    /** Opens with its text ready to be written: a document that was just started. */
    typing?: boolean;
    /** Set where the reader can delete a document of their own. */
    onDeleted?: () => void;
}) {
    const close = () => leavePages(leave);
    const editing = useSyncExternalStore(client.subscribe, () => client.getSnapshot().docsEditEnabled === true);
    const sharing = useSyncExternalStore(client.subscribe, () => client.getSnapshot().docsShareEnabled === true);
    const { shareId: given, docId, threadId, card } = target;
    const asked = given ?? "";
    // A journal that shares nothing still has the reader's own documents, without comments.
    const path = docId ? docPath(docId) + (sharing ? "/sharing" : "") : receivedPath(asked);
    const [editOpen, setEditOpen] = useState(false);
    const [noPage, setNoPage] = useState(false);
    const [started] = useState(typing);
    const [titleShown, setTitleShown] = useState(false);
    const [archive, setArchive] = useState(false);
    const [inviting, invite] = useState(false);
    const [message, setMessage] = useState("");
    const messageBox = useRef<HTMLTextAreaElement>(null);
    const view = useShareView<Received | OwnerSharing>(
        client,
        account,
        docId || sharing ? path + (archive ? "?archive=" + encodeURIComponent(asked) : "") : undefined,
        docId
            ? {
                  docId,
                  enabled: (state) => state.docsShareEnabled === true || state.features?.docs_list_v1 === true,
                  extra: (frame) => frame.kind === "docs" && (frame.op === "refresh" || frame.doc_id === docId),
                  load: sharing
                      ? undefined
                      : async (api, signal) => ({
                            ...(await api<DocVersion>(path, { signal })),
                            share: null,
                            thread_share_id: null,
                            revision: null,
                            threads: [],
                            archives: [],
                        }),
                  onEnd: () => clearShareDrafts(account, asked),
                  accept(value) {
                      if (!("share" in value) || !value.share) return true;
                      const known = shareRevision(account, value.share.share_id);
                      return !known || (!known.ended && value.share.revision >= known.revision);
                  },
              }
            : {
                  shareId: asked,
                  onEnd() {
                      clearShareDrafts(account, asked);
                      clearShareQuotes(account, asked);
                      setEditOpen(false);
                      document.getSelection()?.removeAllRanges();
                      revoke.current?.();
                      revoke.current = undefined;
                      download.current = undefined;
                  },
              },
    );
    const value = view.state.value;
    const shareId = given ?? (value && "thread_share_id" in value ? value.thread_share_id : null) ?? "";
    const revoke = useRef<(() => void) | undefined>(undefined);
    const download = useRef<Received | OwnerSharing | undefined>(undefined);
    useLayoutEffect(() => () => revoke.current?.(), []);
    useLayoutEffect(() => {
        if (!download.current || (!view.state.stale && download.current === value)) return;
        download.current = undefined;
        if (!value || view.state.stale) return;
        revoke.current?.();
        revoke.current = downloadDocument(value);
    }, [value, view.state.stale]);
    useLayoutEffect(() => {
        if (!docId || archive || !value || !("share" in value)) return;
        if (value.thread_share_id !== shareId && value.archives.some((entry) => entry.share_id === shareId))
            setArchive(true);
    }, [docId, archive, value, shareId]);
    const authorized = !!value && (!("thread_share_id" in value) || (value.thread_share_id ?? "") === shareId);
    useLayoutEffect(() => {
        if (!card?.unread || !(authorized || view.state.paused || view.state.failed)) return;
        const request = new AbortController();
        void view
            .api(cardsRoot + "/" + encodeURIComponent(card.id), {
                method: "PATCH",
                body: { alert_revision: card.alert_revision },
                signal: request.signal,
            })
            .then(
                () => {
                    if (!request.signal.aborted) void client.loadInbox();
                },
                () => undefined,
            );
        return () => request.abort();
    }, [card, authorized, view.state.paused, view.state.failed, view.api, client]);
    const owner = value && "share" in value ? value : undefined;
    const received = value && "owner_label" in value ? value : undefined;
    const ownerName = target.ownerName ?? received?.owner_label;
    const base = received?.role === "edit" && received.editable ? received.base : undefined;
    useLayoutEffect(() => {
        if (view.state.ended) setMessage("");
    }, [view.state.ended]);
    const title = authorized && value ? value.title : docId ? "Document" : "Shared document";
    const shown = useRef(false);
    useLayoutEffect(() => {
        shown.current = true;
        return () => {
            shown.current = false;
        };
    }, []);
    const own = useOwnPage({
        client,
        editing,
        account,
        id: docId,
        title,
        updated: view.restart,
        unsent: () => shown.current,
    });
    // A lost answer leaves open whether it is gone: the same request then says so again.
    const mutation = useRef<{ base_version: number; mutation_key: string } | undefined>(undefined);
    const deletion = useDeletion(
        docId && value ? { id: docId, title: value.title, version: value.version } : undefined,
        async ({ id, version }) => {
            if (mutation.current?.base_version !== version)
                mutation.current = { base_version: version, mutation_key: crypto.randomUUID() };
            try {
                await view.api(docPath(id), { method: "DELETE", body: mutation.current });
            } catch (failure) {
                const { status = 0, code } = failure instanceof JournalApiError ? failure : {};
                if (status === 409 && code === "stale_version") {
                    view.restart();
                    return "stale";
                }
                if (status !== 404) throw failure;
            }
            onDeleted?.();
        },
        account,
        false,
        {
            sharedWith: value && "share" in value ? value.share?.recipient_label : undefined,
            google,
            comments: value?.threads.length,
        },
    );
    const editPath = docId ? docPath(docId) : path;
    const { save, flush } = usePage(editPath);
    // Deleted elsewhere: what was typed here and not saved has no other way out.
    const unsaid = docId && view.state.ended ? unsentDrafts(account, editPath) : [];
    const [, dropped] = useReducer((count: number) => count + 1, 0);
    const feedback = useFeedback();
    const typable = !!received && base !== undefined && !noPage && !exceedsMarkdownRenderLimit(received.markdown);
    function headOf({ base, version, editable, role, markdown, title, last_by }: Received) {
        if (role !== "edit" || !editable || base === undefined) return;
        return { base, version, markdown, title, by: last_by ? lastBy(last_by) : undefined };
    }
    const lastBy = (who: NonNullable<Received["last_by"]>) =>
        ({
            owner: ownerName ?? "",
            owner_agent: `${ownerName}’s agent`,
            you: "You",
            your_agent: YOUR_AGENT,
            other: "",
        })[who];
    let edit: PageEdit | undefined;
    if (editing && owner && !archive) edit = own.edit;
    else if (editing && typable)
        edit = {
            client,
            account,
            path,
            received: {
                share: shareId,
                owner: ownerName ?? "the owner",
                head: (value) => headOf(value as Received),
            },
            head: headOf(received)!,
            joins: received.joins_saves === true,
            named: false,
            paused: editOpen,
            markdown: () => setEditOpen(true),
            saved: (revision) => (revision ? view.changed(revision) : view.restart()),
            refused: view.refresh,
            failed: () => setNoPage(true),
        };
    const unsent = !!received && hasEditDraft(account, path, base === undefined ? undefined : false);
    const by =
        editing &&
        received?.last_by &&
        {
            owner: ownerName,
            owner_agent: `${ownerName}'s agent`,
            you: "You",
            your_agent: YOUR_AGENT,
            other: "Edited earlier",
        }[received.last_by];
    const Frame = place ? DocPane : Sheet;
    // Who else has it, which is also where a document only the reader has is shared.
    const whose = !authorized ? undefined : received ? (
        <span>
            From <strong>{ownerName}</strong> · can {editing && base !== undefined ? "edit" : "comment"}
        </span>
    ) : editing && docId && owner?.share?.share_id === shareId ? (
        <ShareAccess
            key={shareId}
            account={account}
            id={docId}
            live={owner.share}
            api={view.api}
            refresh={view.restart}
            editing
        />
    ) : owner?.share ? (
        <span>
            Shared with <strong>{owner.share.recipient_label}</strong> · can {owner.share.role ?? "comment"}
        </span>
    ) : editing && sharing && owner && !archive ? (
        <button type="button" className="mn_DocsAction mn_DocShare_access" onClick={() => invite(true)}>
            Share
        </button>
    ) : undefined;
    const version =
        value &&
        (editing && docId ? (
            <OwnerVersion
                key={docId}
                client={client}
                account={account}
                id={docId}
                summary={value}
                changed={view.restart}
            />
        ) : (
            <SaveLine path={path}>
                {by && `${by} · `}
                <time dateTime={new Date(value.updated_at).toISOString()}>{formatClockTime(value.updated_at)}</time>
            </SaveLine>
        ));
    return (
        <Frame
            className={"mn_DocShare_page" + (titleShown ? " mn_DocShare_titleInPage" : "")}
            title={title}
            onClose={close}
            back
            subtitle={
                (whose || origin) && (
                    <>
                        {whose && <div className="mn_DocShare_from">{whose}</div>}
                        {origin}
                    </>
                )
            }
        >
            {view.state.ended || !(docId || sharing) ? (
                <>
                    <p className="mn_DocsLoading" role="status">
                        {docId
                            ? "This document is no longer available."
                            : "This document is no longer shared with you."}
                    </p>
                    {!!unsaid.length && (
                        <p className="mn_DocsLoading" role="alert">
                            Your last words in it weren’t saved.{" "}
                            <button
                                type="button"
                                className="mn_DocsAction"
                                onClick={() =>
                                    void copyText(unsentWords(unsaid)).then((copyOk) => feedback?.({ copyOk }))
                                }
                            >
                                Copy
                            </button>{" "}
                            <button
                                type="button"
                                className="mn_DocsAction"
                                onClick={() => void dropEditDrafts(client, account, editPath, unsaid).then(dropped)}
                            >
                                Discard
                            </button>
                        </p>
                    )}
                </>
            ) : view.state.paused ? (
                <p className="mn_DocsLoading" role="status">
                    Sharing is paused.{" "}
                    <button type="button" className="mn_DocsAction mj_RetryButton" onClick={view.refresh}>
                        Retry
                    </button>
                </p>
            ) : !value || !authorized ? (
                <p className="mn_DocsLoading" role="status">
                    {view.state.failed ? (
                        <>
                            Document unavailable{" "}
                            <button
                                type="button"
                                className="mn_DocsAction mn_DocsRetry mj_RetryButton"
                                onClick={view.refresh}
                            >
                                Retry
                            </button>
                        </>
                    ) : value && !archive && !owner?.archives.some(({ share_id }) => share_id === shareId) ? (
                        "This comment thread is unavailable."
                    ) : (
                        "Loading document…"
                    )}
                </p>
            ) : (
                <>
                    {deletion.notice}
                    <ShareComments
                        key={shareId}
                        client={client}
                        account={account}
                        api={view.api}
                        shareId={shareId}
                        path={path}
                        doc={{ ...value, id: docId ?? shareId }}
                        threads={value.threads}
                        writable={!!received || owner?.share?.share_id === shareId}
                        received={!!received}
                        fullPage
                        other={
                            ownerName ?? (owner?.share?.share_id === shareId ? owner.share.recipient_label : "Contact")
                        }
                        refresh={view.refresh}
                        onPaused={received ? view.pause : undefined}
                        header={
                            <>
                                {place ? (
                                    <div className="mn_DocShare_words">
                                        <div>
                                            {version}
                                            {whose && <div className="mn_DocShare_from">{whose}</div>}
                                        </div>
                                        {origin}
                                    </div>
                                ) : (
                                    version
                                )}
                                {view.state.stale && <span role="status">Not up to date</span>}
                                <button
                                    type="button"
                                    className="mn_DocsAction mn_DocShare_download"
                                    disabled={view.state.stale}
                                    onClick={() => {
                                        const read = () => {
                                            download.current = value;
                                            view.refresh();
                                        };
                                        // The file holds what is on the page, not what was saved last.
                                        if (save === "saving") void flush?.().then(read);
                                        else read();
                                    }}
                                >
                                    Download
                                </button>
                                {onDeleted && owner && !archive && deletion.button}
                                {editing && docId && own.button()}
                                {editing && received && (unsent || (base !== undefined && !typable)) && (
                                    <button type="button" className="mn_DocsAction" onClick={() => setEditOpen(true)}>
                                        {base === undefined || typable ? "View unsent text" : "Edit"}
                                    </button>
                                )}
                            </>
                        }
                        initialThread={threadId}
                        onChat={onChat ?? close}
                        editing={editing}
                        edit={edit}
                        started={started}
                        onTitle={setTitleShown}
                        agent={
                            ask && editing
                                ? {
                                      name: ask.name,
                                      about(passage) {
                                          setMessage(`“${quoteExcerpt(passage, WHOLE_MESSAGE_CHARS)}”\n`);
                                          messageBox.current?.focus();
                                      },
                                  }
                                : ask && null
                        }
                    />
                    {editing && (ask || (received && ask !== null)) && (
                        <DocumentMessage
                            key={`message-${shareId}`}
                            client={client}
                            doc={{ share_id: shareId, ...value, role: received?.role ?? "edit" }}
                            ask={ask ?? undefined}
                            field={messageBox}
                            text={message}
                            setText={setMessage}
                            owner={ownerName ?? "the owner"}
                            openChat={onChat ?? close}
                        />
                    )}
                    {editing && received && editOpen && (
                        <DocumentEditor
                            key={`edit-${shareId}`}
                            client={client}
                            account={account}
                            path={path}
                            share={shareId}
                            title={title}
                            head={base === undefined ? undefined : { base, markdown: received.markdown }}
                            readOnly={base === undefined}
                            owner={ownerName ?? "the owner"}
                            api={view.api}
                            refresh={view.refresh}
                            close={() => setEditOpen(false)}
                            saved={view.restart}
                        />
                    )}
                </>
            )}
            {deletion.sheet}
            {editing && docId && own.window}
            {inviting && docId && value && (
                <DocSharePicker
                    client={client}
                    api={view.api}
                    id={docId}
                    title={value.title}
                    version={value.version}
                    close={() => invite(false)}
                    done={() => {
                        invite(false);
                        view.restart();
                    }}
                />
            )}
        </Frame>
    );
}

/** The document's frame beside a list: its own bar and paper, without a sheet's header. */
function DocPane({ className, title, children }: ComponentProps<typeof Sheet>) {
    return (
        <section className={`${className} mn_DocPane`} data-look="new" aria-label={title}>
            {children}
        </section>
    );
}
