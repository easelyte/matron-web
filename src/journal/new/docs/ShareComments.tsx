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
    useId,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { formatClockTime } from "../../date-format";
import { CloseIcon } from "../../icons";
import type { Session } from "../../types";
import { PillButton } from "../primitives/primitives";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { Ask, composer } from "./Ask";
import { quoteDraftKey } from "../../quote-reply";
import { addCommentQuote, addShareQuote } from "./comment-quote";
import type { ChatDocs } from "./context";
import { documentQuote } from "./document";
import { anchorFor, rangeFor, type Anchor } from "./share-anchor";
import type { Comment, ShareApi, Thread } from "./share-api";
import { commentRequest } from "./share-read";
import { useShareWrite } from "./share-write";
import type { DocVersion } from "./source";
import { DocumentPaper } from "./version-body";
import "./docs-share.pcss";

const ChatPicker = lazy(() => import("./CommentChatPicker"));
const EMPTY: Thread[] = [];

type ThreadSelection = "list" | { thread: string } | { anchor: Anchor; version: number };
type Highlight = { thread: Thread; boxes: { left: number; top: number; width: number; height: number }[] };

function useHighlights(
    paper: RefObject<HTMLElement | null>,
    body: RefObject<HTMLDivElement | null>,
    threads: Thread[],
    markdown: string,
) {
    const [highlights, setHighlights] = useState<Highlight[]>([]);
    useLayoutEffect(() => {
        const node = body.current;
        const outer = paper.current;
        if (!node || !outer) return;
        const measure = () => {
            const origin = outer.getBoundingClientRect();
            setHighlights(
                threads.flatMap((thread) => {
                    const range = rangeFor(node, thread.anchor);
                    if (!range) return [];
                    const boxes = Array.from(range.getClientRects?.() ?? [])
                        .filter(({ width }) => width > 0)
                        .map((rect) => ({
                            left: rect.left - origin.left,
                            top: rect.top - origin.top,
                            width: rect.width,
                            height: rect.height,
                        }));
                    return [{ thread, boxes }];
                }),
            );
        };
        measure();
        const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
        resize?.observe(node);
        const mutation = new MutationObserver(measure);
        mutation.observe(node, { childList: true, subtree: true, characterData: true });
        return () => {
            resize?.disconnect();
            mutation.disconnect();
        };
    }, [paper, body, threads, markdown]);
    return highlights;
}

export function ShareComments({
    api,
    account,
    client,
    doc,
    threads = EMPTY,
    path,
    shareId,
    other,
    received = false,
    writable,
    fullPage = false,
    initialThread,
    startInList,
    refresh,
    onMissing,
    header,
    ask,
    host,
    onChat,
}: {
    api: ShareApi;
    account: Session;
    client: MatronJournalClient;
    doc: Pick<DocVersion, "title" | "id" | "version" | "markdown">;
    threads?: Thread[];
    path: string;
    shareId: string;
    other: string;
    received?: boolean;
    writable: boolean;
    fullPage?: boolean;
    initialThread?: string;
    startInList?: boolean;
    refresh: () => void;
    onMissing: () => void;
    header?: ReactNode;
    ask?: ChatDocs;
    host?: RefObject<HTMLElement | null>;
    onChat?: () => void;
}) {
    const [selection, select] = useState<ThreadSelection | undefined>(
        initialThread ? { thread: initialThread } : startInList ? "list" : undefined,
    );
    const [picker, pickChat] = useState<{ thread: Thread; comment: Comment } | { text: string; section: string }>();
    const [error, setError] = useState<string>();
    const paper = useRef<HTMLElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const count = useRef<HTMLButtonElement>(null);
    const opener = useRef<HTMLElement | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const tray = useRef<HTMLElement>(null);
    const titleId = useId();
    useLayoutEffect(() => {
        const node = body.current;
        return () => {
            const selection = document.getSelection();
            if (node?.contains(selection?.anchorNode ?? null)) selection?.removeAllRanges();
        };
    }, []);
    const highlights = useHighlights(paper, body, threads, doc.markdown);
    const thread =
        selection && selection !== "list" && "thread" in selection
            ? threads.find(({ id }) => id === selection.thread)
            : undefined;
    const draft = selection && selection !== "list" && "anchor" in selection ? selection : undefined;
    const active = thread?.id ?? (draft ? "draft" : selection ? "list" : undefined);
    const seen = new Set(highlights.map(({ thread }) => thread.id));
    useLayoutEffect(() => {
        if (active) heading.current?.focus({ preventScroll: true });
    }, [active]);
    const close = useCallback(() => {
        select(undefined);
        const target = opener.current?.isConnected ? opener.current : count.current;
        target?.focus({ preventScroll: true });
    }, []);
    useEffect(() => {
        if (!active || picker) return;
        const escape = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
            const modal = [...document.querySelectorAll('[aria-modal="true"]')].at(-1);
            if (modal && !modal.contains(tray.current)) return;
            if (
                event.target !== document.body &&
                event.target instanceof Node &&
                !tray.current?.contains(event.target) &&
                !paper.current?.contains(event.target)
            )
                return;
            event.preventDefault();
            event.stopPropagation();
            close();
        };
        document.addEventListener("keydown", escape, true);
        return () => document.removeEventListener("keydown", escape, true);
    }, [active, picker, close]);
    function open(id: string, from: HTMLElement | null) {
        opener.current = from;
        select({ thread: id });
    }
    function quote(source: NonNullable<typeof picker>, destination?: string) {
        if (!destination) {
            pickChat(source);
            return;
        }
        const draftKey = quoteDraftKey(account, destination)!;
        const status =
            "thread" in source
                ? addCommentQuote(client, account, destination, shareId, source.thread, source.comment, other, received)
                : addShareQuote(
                      client,
                      account,
                      shareId,
                      received,
                      documentQuote(doc, draftKey, destination, source.section, source.text),
                  );
        if (status === "full") {
            setError("Three quotes at most. Remove one first.");
            return;
        }
        if (!status) return;
        pickChat(undefined);
        if (ask && destination === ask.conversationId && composer(host)) {
            const input = composer(host);
            close();
            if (ask.narrow) flushSync(() => ask.setReading(false));
            input?.focus();
        } else {
            onChat?.();
            client.closeTrackerView();
            void client.selectConversation(destination).then(() => {
                requestAnimationFrame(() => {
                    if (client.getSnapshot().selectedConversationId === destination)
                        document.querySelector<HTMLTextAreaElement>(".mj_ComposerInput_input")?.focus();
                });
            });
        }
    }
    return (
        <>
            <div className="mn_DocShare_bar">
                {header}
                <button
                    ref={count}
                    type="button"
                    className="mn_DocsAction mn_DocShare_count"
                    aria-label={`${threads.length} comment ${threads.length === 1 ? "thread" : "threads"}`}
                    onClick={(event) => {
                        opener.current = event.currentTarget;
                        select("list");
                    }}
                >
                    <ChatBubbleIcon aria-hidden /> {threads.length}
                </button>
            </div>
            <div className="mn_DocShare_layout" data-full={fullPage || undefined}>
                <div className="mn_DocsPanel_scroll" role="region" aria-label="Document content" tabIndex={0}>
                    <article
                        ref={paper}
                        className="mn_DocsPanel_paper mn_DocShare_paper"
                        onClick={(event) => {
                            if (!document.getSelection()?.isCollapsed) return;
                            const origin = event.currentTarget.getBoundingClientRect();
                            const x = event.clientX - origin.left;
                            const y = event.clientY - origin.top;
                            const hit = highlights.find(({ boxes }) =>
                                boxes.some(
                                    ({ left, top, width, height }) =>
                                        x >= left && x <= left + width && y >= top && y <= top + height,
                                ),
                            );
                            if (!hit) return;
                            event.preventDefault();
                            open(
                                hit.thread.id,
                                paper.current?.querySelector(`[data-highlight="${CSS.escape(hit.thread.id)}"]`) ?? null,
                            );
                        }}
                    >
                        <DocumentPaper version={doc} body={body} />
                        {highlights.map(({ thread: entry, boxes }) =>
                            boxes.map((box, index) =>
                                index === 0 ? (
                                    <button
                                        key={`${entry.id}-${index}`}
                                        className="mn_DocShare_highlight"
                                        style={box}
                                        type="button"
                                        data-highlight={entry.id}
                                        data-resolved={entry.state === "resolved" || undefined}
                                        aria-label={`Open comment thread on ${entry.anchor.quote}`}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            open(entry.id, event.currentTarget);
                                        }}
                                    />
                                ) : (
                                    <span
                                        key={`${entry.id}-${index}`}
                                        className="mn_DocShare_highlight"
                                        style={box}
                                        data-resolved={entry.state === "resolved" || undefined}
                                        aria-hidden
                                    />
                                ),
                            ),
                        )}
                        {(ask || writable) && (
                            <Ask
                                docs={ask}
                                version={doc}
                                body={body}
                                host={host}
                                onAsk={
                                    fullPage && writable ? (text, section) => pickChat({ text, section }) : undefined
                                }
                                onComment={
                                    writable
                                        ? (range) => {
                                              const anchor = body.current && anchorFor(body.current, range);
                                              if (!anchor) {
                                                  setError("Select up to 500 characters to comment.");
                                                  return;
                                              }
                                              setError(undefined);
                                              opener.current = count.current;
                                              select({ anchor, version: doc.version });
                                          }
                                        : undefined
                                }
                            />
                        )}
                    </article>
                </div>
                {active && (
                    <section ref={tray} className="mn_DocShare_thread" aria-labelledby={titleId}>
                        <header>
                            <h2 id={titleId} ref={heading} tabIndex={-1}>
                                {draft ? "New comment" : thread ? "Comment thread" : "Comments"}
                            </h2>
                            <button
                                className="mn_Sheet_close"
                                type="button"
                                aria-label="Close comments"
                                onClick={close}
                            >
                                <CloseIcon aria-hidden />
                            </button>
                        </header>
                        {error && <p role="alert">{error}</p>}
                        {thread || draft ? (
                            <ThreadBody
                                key={active}
                                api={api}
                                path={path}
                                shareId={shareId}
                                thread={thread}
                                draft={draft}
                                other={other}
                                writable={writable}
                                detached={!!thread && !seen.has(thread.id)}
                                onMissing={onMissing}
                                refresh={refresh}
                                open={open}
                                quote={(entry, comment) =>
                                    quote({ thread: entry, comment }, composer(host) ? ask?.conversationId : undefined)
                                }
                                back={thread && (() => select("list"))}
                            />
                        ) : (
                            <div className="mn_DocShare_threadList">
                                {threads.map((entry) => (
                                    <button
                                        key={entry.id}
                                        type="button"
                                        className="mn_DocShare_contact"
                                        onClick={() => select({ thread: entry.id })}
                                    >
                                        <span>
                                            <strong>{entry.anchor.quote}</strong>
                                            {entry.state === "resolved" && <small>Resolved</small>}
                                            {!seen.has(entry.id) && <small>The text it was about has changed</small>}
                                        </span>
                                    </button>
                                ))}
                                {!threads.length && <p>No comments yet.</p>}
                            </div>
                        )}
                    </section>
                )}
            </div>
            {error && !active && <p role="status">{error}</p>}
            {picker && (
                <Suspense fallback={null}>
                    <ChatPicker
                        client={client}
                        close={() => pickChat(undefined)}
                        pick={(destination) => quote(picker, destination)}
                    />
                </Suspense>
            )}
        </>
    );
}

function ThreadBody({
    api,
    path,
    shareId,
    thread,
    draft,
    other,
    writable,
    detached,
    refresh,
    open,
    onMissing,
    quote,
    back,
}: {
    api: ShareApi;
    path: string;
    shareId: string;
    thread?: Thread;
    draft?: { anchor: Anchor; version: number };
    other: string;
    writable: boolean;
    detached: boolean;
    refresh: () => void;
    open: (id: string, from: HTMLElement | null) => void;
    onMissing: () => void;
    quote: (thread: Thread, comment: Comment) => void;
    back?: () => void;
}) {
    const [text, setText] = useState("");
    const anchor = thread?.anchor ?? draft?.anchor;
    const write = useShareWrite(refresh, onMissing);
    const base = path + "/threads" + (thread ? "/" + encodeURIComponent(thread.id) : "");
    function mutate(method: "POST" | "PATCH" | "DELETE", endpoint: string, data = {}, comment = false) {
        if (write.busy) return;
        const key = crypto.randomUUID();
        void write.run(async (signal) => {
            const send = commentRequest(
                { share_id: shareId, ...data },
                (body) => api<{ thread_id: string }>(endpoint, { method, body, signal }),
                key,
            );
            const value = await send();
            if (signal.aborted) return;
            if (comment) setText("");
            if (draft) open(value.thread_id, null);
        });
    }
    return (
        <>
            <div className="mn_DocShare_threadContent">
                {anchor && <blockquote>{anchor.quote}</blockquote>}
                {detached && <small>The text it was about has changed</small>}
                {thread?.comments.map((comment) => (
                    <div className="mn_DocShare_comment" key={comment.id}>
                        <div className="mn_DocShare_commentHead">
                            <span>
                                <strong>{comment.mine ? "You" : other}</strong>{" "}
                                <small>{formatClockTime(comment.created_at)}</small>
                            </span>
                            {comment.text && writable && (
                                <div className="mn_DocShare_actions">
                                    <button
                                        type="button"
                                        className="mn_DocsAction"
                                        onClick={() => quote(thread, comment)}
                                    >
                                        Ask Claude
                                    </button>
                                    {comment.mine && (
                                        <button
                                            type="button"
                                            className="mn_DocsAction"
                                            disabled={write.busy}
                                            aria-label="Delete your comment"
                                            onClick={() =>
                                                mutate("DELETE", base + "/comments/" + encodeURIComponent(comment.id))
                                            }
                                        >
                                            Delete
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                        <p>{comment.text ?? "Comment deleted"}</p>
                    </div>
                ))}
            </div>
            {writable && (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (write.status === "failed") return void write.run();
                        if (!text.trim()) return;
                        mutate(
                            "POST",
                            thread ? base + "/comments" : base,
                            {
                                text,
                                ...(draft && { anchor: draft.anchor, base_version: draft.version }),
                            },
                            true,
                        );
                    }}
                >
                    <textarea
                        aria-label={draft ? "Comment" : "Reply"}
                        rows={1}
                        placeholder={draft ? "Write a comment…" : `Reply to ${other}`}
                        maxLength={2000}
                        value={text}
                        readOnly={write.busy}
                        onChange={(event) => {
                            write.reset();
                            setText(event.target.value);
                        }}
                    />
                    {write.status === "failed" && <p role="alert">{write.error}</p>}
                    <div className="mn_DocShare_actions">
                        <PillButton type="submit" disabled={write.busy || (!text.trim() && write.status !== "failed")}>
                            {write.status === "failed" ? "Retry" : draft ? "Send comment" : "Reply"}
                        </PillButton>
                        {thread && (
                            <button
                                type="button"
                                className="mn_DocsAction"
                                disabled={write.busy}
                                onClick={() =>
                                    mutate("PATCH", base, { state: thread.state === "open" ? "resolved" : "open" })
                                }
                            >
                                {thread.state === "open" ? "Resolve" : "Reopen"}
                            </button>
                        )}
                        {back && (
                            <button type="button" className="mn_DocsAction" onClick={back}>
                                All comments
                            </button>
                        )}
                    </div>
                </form>
            )}
            {!writable && back && (
                <button type="button" className="mn_DocsAction" onClick={back}>
                    All comments
                </button>
            )}
        </>
    );
}
