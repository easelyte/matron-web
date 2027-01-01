/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    Fragment,
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useEffectEvent,
    useId,
    useLayoutEffect,
    useReducer,
    useRef,
    useState,
    useSyncExternalStore,
    type ReactNode,
    type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { copyText } from "../../clipboard";
import { useFeedback } from "../../feedback";
import { formatClockTime } from "../../date-format";
import { ChevronLeftIcon, CloseIcon } from "../../icons";
import type { Session } from "../../types";
import { SendGlyph } from "../composer-glyphs";
import "../composer.pcss";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { Ask, askChat, AskSparkle, canAskChat } from "./Ask";
import { composer } from "./composer";
import { quoteDraftKey } from "../../quote-reply";
import { addCommentQuote, addShareQuote } from "./comment-quote";
import type { ChatDocs } from "./context";
import { documentQuote } from "./document";
import { anchorFor, anchorRanges } from "./share-anchor";
import type { ShareApi, Thread } from "./share-api";
import { draftsFor, type DraftUpdate, type Passage } from "./share-drafts";
import { commentUnavailable, useShareWrites } from "./share-write";
import type { DocVersion } from "./source";
import type { PageEdit } from "./editor/EditorPage";
import { SaveError } from "./editor/SaveLine";
import { DocPage, DocumentPaper } from "./version-body";
import "./docs-share.pcss";
import { midSentence } from "../../agent-name";
import { askedAgent } from "./comment-chats";

const ChatPicker = lazy(() => import("./CommentChatPicker"));
const EMPTY: Thread[] = [];

function draftAction(label: string, run: () => void, disabled?: boolean) {
    return (
        <button type="button" className="mn_DocsAction" onClick={run} disabled={disabled}>
            {label}
        </button>
    );
}

const copyDraft = (text: string) => draftAction("Copy", () => void copyText(text));

type ThreadSelection = "list" | { thread: string } | Passage;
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
        if (!threads.length) return setHighlights([]);
        const measure = () => {
            const origin = outer.getBoundingClientRect();
            const rangeFor = anchorRanges(node);
            setHighlights(
                threads.flatMap((thread) => {
                    const range = rangeFor(thread.anchor);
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
        // One measurement for all a keystroke changes.
        let frame = 0;
        const mutation = new MutationObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(measure);
        });
        mutation.observe(node, { childList: true, subtree: true, characterData: true });
        return () => {
            resize?.disconnect();
            mutation.disconnect();
            cancelAnimationFrame(frame);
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
    onPaused,
    header,
    ask,
    agent,
    host,
    onChat,
    editing = false,
    edit,
    started,
    onTitle,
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
    onPaused?: () => void;
    header?: ReactNode;
    ask?: ChatDocs;
    /** Takes a passage or comment to the agent of the chat this is open in; null where there is none. */
    agent?: { name: string; about: (text: string) => void } | null;
    host?: RefObject<HTMLElement | null>;
    onChat?: () => void;
    /** Documents can be edited here; `edit` where the reader may change this one. */
    editing?: boolean;
    edit?: PageEdit;
    started?: boolean;
    onTitle?: (shown: boolean) => void;
}) {
    const feedback = useFeedback();
    const [selection, select] = useState<ThreadSelection | undefined>(
        initialThread ? { thread: initialThread } : startInList ? "list" : undefined,
    );
    const [picker, pickChat] = useState<{ thread: Thread } | { text: string; section: string }>();
    const [error, setError] = useState<string>();
    const paper = useRef<HTMLElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const count = useRef<HTMLButtonElement>(null);
    const opener = useRef<HTMLElement | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const tray = useRef<HTMLElement>(null);
    const titleId = useId();
    const replyFocus = useRef<string | undefined>(undefined);
    useLayoutEffect(() => {
        const node = body.current;
        return () => {
            const selection = document.getSelection();
            if (node?.contains(selection?.anchorNode ?? null)) selection?.removeAllRanges();
        };
    }, []);
    const highlights = useHighlights(paper, body, threads, doc.markdown);
    const drafts = draftsFor(client, account, shareId, api, path, received);
    const [, render] = useReducer((current: number) => current + 1, 0);
    const reply = selection && selection !== "list" && "thread" in selection ? selection.thread : undefined;
    const thread = reply ? threads.find(({ id }) => id === reply) : undefined;
    const draft = selection && selection !== "list" && "anchor" in selection ? selection : undefined;
    const active = thread?.id ?? draft?.key ?? (reply && drafts.entries.has(reply) ? reply : selection && "list");
    const send = writable && active ? drafts.entries.get(active) : undefined;
    const missing = !!reply && !!send && (send.missing || !thread);
    const saved = [];
    let unsent = 0;
    for (const [key, entry] of writable ? drafts.entries : []) {
        if (entry.busy) continue;
        const orphan = !entry.passage && (entry.missing || !threads.some(({ id }) => id === key));
        if (orphan || entry.error) unsent++;
        if (orphan || entry.error || entry.passage) saved.push({ key, entry, orphan });
    }
    const action = useShareWrites({ refresh, peer: other })(active);
    const updateDrafts = useEffectEvent(({ key, threadId, paused, refresh: changed }: DraftUpdate) => {
        if (threadId && key === active) {
            if (draft) {
                replyFocus.current = threadId;
                open(threadId, null);
            } else field.current?.focus();
        }
        if (paused) (onPaused ?? refresh)();
        else if (changed) refresh();
        render();
    });
    useLayoutEffect(() => drafts.subscribe((update) => updateDrafts(update)), [drafts]);
    const ordered = [...threads].sort((a, b) => Number(a.state === "resolved") - Number(b.state === "resolved"));
    const seen = new Set(highlights.map(({ thread }) => thread.id));
    useLayoutEffect(() => {
        if (!active) return;
        const field = replyFocus.current === active && tray.current?.querySelector("textarea");
        if (field) replyFocus.current = undefined;
        (field || heading.current)?.focus({ preventScroll: true });
    }, [active]);
    useLayoutEffect(() => {
        const node = tray.current;
        const viewport = window.visualViewport;
        if (!active || !node || !viewport) return;
        const update = () => {
            const covered = window.innerHeight - viewport.height;
            const keyboard = viewport.scale === 1 && covered > 100;
            node.style.setProperty(
                "--mn-comments-keyboard",
                keyboard ? `${Math.max(0, covered - viewport.offsetTop)}px` : "",
            );
            node.style.setProperty("--mn-comments-viewport", keyboard ? `${viewport.height}px` : "");
        };
        viewport.addEventListener("resize", update);
        viewport.addEventListener("scroll", update);
        update();
        return () => {
            viewport.removeEventListener("resize", update);
            viewport.removeEventListener("scroll", update);
        };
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
    function openDraft(passage: Passage) {
        const node = body.current;
        if (node)
            anchorRanges(node)(passage.anchor)?.startContainer.parentElement?.scrollIntoView?.({ block: "nearest" });
        select(passage);
    }
    function quote(source: NonNullable<typeof picker>, destination?: string) {
        if (agent) {
            close();
            agent.about(
                "thread" in source
                    ? (source.thread.comments.filter(({ text }) => text).at(-1)?.text ?? "")
                    : source.text,
            );
            return;
        }
        if (!destination) {
            pickChat(source);
            return;
        }
        const draftKey = quoteDraftKey(account, destination)!;
        const status =
            "thread" in source
                ? addCommentQuote(client, account, destination, shareId, source.thread, other, received)
                : addShareQuote(
                      client,
                      account,
                      shareId,
                      received,
                      documentQuote(
                          doc,
                          draftKey,
                          destination,
                          source.section,
                          source.text,
                          received ? other : undefined,
                      ),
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
            // Closes the page as well, in one step of the Back history.
            void client.selectConversation(destination).then(() => {
                requestAnimationFrame(() => {
                    if (client.getSnapshot().selectedConversationId === destination)
                        document.querySelector<HTMLTextAreaElement>(".mj_ComposerInput_input")?.focus();
                });
            });
        }
    }
    function comment(range: Range, holds?: Passage["holds"]) {
        const anchor = body.current && anchorFor(body.current, range);
        if (!anchor) {
            setError("Select up to 500 characters to comment.");
            return;
        }
        setError(undefined);
        opener.current = count.current;
        const key = JSON.stringify([doc.version, anchor]);
        const passage: Passage = { key, anchor, version: doc.version, holds };
        drafts.reselect(passage);
        select(passage);
    }
    /** The version that has a comment's words. They may have been typed just now, or be gone again. */
    async function versionOf({ anchor, version, holds }: Passage) {
        if (!holds) return version;
        // The save can bring in what others changed, so the words are looked for again after it.
        const saved = await holds(() => (body.current ? anchorRanges(body.current)(anchor) : undefined));
        if (saved === "gone") throw new JournalApiError("The words have changed", 409, "words_gone");
        if (saved === undefined) throw new JournalApiError("The words are not saved", 0, "unsaved");
        return Math.max(saved, doc.version);
    }
    // The same name in the bar over chosen words, on a comment and in the field under the page.
    const known = agent?.name ?? ask?.agent;
    const asked = useSyncExternalStore(client.subscribe, () => known ?? askedAgent(client.getSnapshot()));
    const askText = fullPage && writable && agent !== null ? quote : undefined;
    const text = send?.text ?? "";
    const canSend = text.trim() && !missing && !send?.stale;
    const anchor = thread?.anchor ?? draft?.anchor;
    const content = useRef<HTMLDivElement>(null);
    const field = useRef<HTMLTextAreaElement>(null);
    const latest = thread?.comments.at(-1)?.id;
    useLayoutEffect(() => {
        const node = content.current;
        if (node) node.scrollTop = node.scrollHeight;
    }, [active, latest]);
    useLayoutEffect(() => {
        const node = field.current;
        if (!node) return;
        node.style.height = "auto";
        node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
    }, [active, text]);
    const base = path + "/threads" + (thread ? "/" + encodeURIComponent(thread.id) : "");
    function mutate(method: "PATCH" | "DELETE", endpoint: string, data = {}) {
        void action.run(async (signal) => {
            await api(endpoint, { method, body: { share_id: shareId, ...data }, signal });
            if (!signal.aborted) refresh();
        });
    }
    const bodyOfThread = (
        <>
            <div ref={content} className="mn_DocShare_threadContent">
                {anchor && <blockquote>“{anchor.quote}”</blockquote>}
                {thread && !seen.has(thread.id) && <small>The text it was about has changed</small>}
                {thread?.comments.map((comment) => (
                    <div className="mn_DocShare_comment" key={comment.id}>
                        <div className="mn_DocShare_commentHead">
                            <span>
                                <strong>{comment.mine ? "You" : other}</strong>{" "}
                                <small>{formatClockTime(comment.created_at)}</small>
                            </span>
                            {comment.text && writable && !missing && comment.mine && (
                                <button
                                    type="button"
                                    className="mn_DocsAction mn_DocShare_delete"
                                    disabled={!!action.busy}
                                    aria-label="Delete your comment"
                                    onClick={() =>
                                        mutate("DELETE", base + "/comments/" + encodeURIComponent(comment.id))
                                    }
                                >
                                    Delete
                                </button>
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
                        if (!active || !canSend) return;
                        if (send?.retry) return void drafts.send(active, other);
                        const body = { share_id: shareId, text, mutation_key: crypto.randomUUID() };
                        const endpoint = thread ? base + "/comments" : base;
                        // Sent again, it is the same request.
                        let version: number | undefined;
                        void drafts.send(active, other, async (signal) => {
                            if (draft) version ??= await versionOf(draft);
                            return api<{ thread_id: string }>(endpoint, {
                                method: "POST",
                                body: {
                                    ...body,
                                    ...(draft && { anchor: draft.anchor, base_version: version }),
                                },
                                signal,
                            });
                        });
                    }}
                >
                    <div className="mn_DocShare_reply mj_Composer_wrapper" data-look="new">
                        <textarea
                            ref={field}
                            aria-label={draft ? "Comment" : "Reply"}
                            rows={1}
                            placeholder={draft ? "Write a comment…" : `Reply to ${other}`}
                            maxLength={2000}
                            value={text}
                            readOnly={!!send?.busy || missing}
                            onChange={(event) => active && drafts.edit(active, event.target.value, draft)}
                        />
                        {canSend && !send?.retry && (
                            <button
                                type="submit"
                                className="mj_ComposerSend"
                                disabled={!!send?.busy}
                                aria-label={draft ? "Send comment" : "Reply"}
                            >
                                <SendGlyph />
                            </button>
                        )}
                    </div>
                    {(missing || send?.error) && (
                        <p role="alert">
                            {missing ? commentUnavailable : send?.error}{" "}
                            {missing && (
                                <>
                                    {copyDraft(text)}{" "}
                                    {draftAction(
                                        "Discard",
                                        () => {
                                            drafts.edit(reply, "");
                                            select("list");
                                        },
                                        !!send?.busy,
                                    )}
                                </>
                            )}
                            {!missing && send?.retry && (
                                <button type="submit" className="mn_DocsAction">
                                    Retry
                                </button>
                            )}
                        </p>
                    )}
                    {action.error && (
                        <p role="alert">
                            {action.error} {action.retry && draftAction("Retry", () => void action.run())}
                        </p>
                    )}
                    {thread && !missing && (
                        <div className="mn_DocShare_actions">
                            {agent !== null && (
                                <button
                                    type="button"
                                    className="mn_DocsAction mn_DocShare_ask"
                                    onClick={() => quote({ thread }, composer(host) ? ask?.conversationId : undefined)}
                                >
                                    <AskSparkle /> Ask {midSentence(asked)}
                                </button>
                            )}
                            <button
                                type="button"
                                className="mn_DocsAction"
                                disabled={!!action.busy}
                                onClick={() =>
                                    mutate("PATCH", base, { state: thread.state === "open" ? "resolved" : "open" })
                                }
                            >
                                {thread.state === "open" ? "Resolve" : "Reopen"}
                            </button>
                        </div>
                    )}
                </form>
            )}
        </>
    );
    return (
        <>
            <div className="mn_DocShare_bar">
                {header}
                <button
                    ref={count}
                    type="button"
                    className="mn_DocsAction mn_DocShare_count"
                    aria-label={`${threads.length} comment thread${threads.length === 1 ? "" : "s"}${unsent ? `, ${unsent} unsent` : ""}`}
                    onClick={(event) => {
                        opener.current = event.currentTarget;
                        select("list");
                    }}
                >
                    <ChatBubbleIcon aria-hidden /> {threads.length}
                    {unsent ? " · Not sent" : ""}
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
                        {editing ? (
                            <DocPage
                                version={doc}
                                body={body}
                                edit={edit}
                                started={started}
                                agent={asked}
                                onComment={writable ? comment : undefined}
                                askable={() => !!askText || canAskChat(ask, host)}
                                onAsk={(text, section) =>
                                    askText
                                        ? askText({ text, section })
                                        : ask && askChat({ docs: ask, host, version: doc, text, section, feedback })
                                }
                                onTitle={onTitle}
                            />
                        ) : (
                            <DocumentPaper version={doc} body={body} />
                        )}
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
                        {!editing && (ask || writable) && (
                            <Ask
                                docs={ask}
                                agent={asked}
                                version={doc}
                                body={body}
                                host={host}
                                onAsk={askText && ((text, section) => askText({ text, section }))}
                                onComment={writable ? comment : undefined}
                            />
                        )}
                    </article>
                </div>
                {active && (
                    <section ref={tray} className="mn_DocShare_thread" aria-labelledby={titleId}>
                        <header>
                            {(thread || missing) && (
                                <button
                                    className="mn_Sheet_close"
                                    type="button"
                                    aria-label="All comments"
                                    onClick={() => select("list")}
                                >
                                    <ChevronLeftIcon aria-hidden />
                                </button>
                            )}
                            <h2 id={titleId} ref={heading} tabIndex={-1}>
                                <ChatBubbleIcon aria-hidden />
                                {draft
                                    ? "New comment"
                                    : thread
                                      ? `Comment ${ordered.indexOf(thread) + 1} of ${ordered.length}`
                                      : missing
                                        ? "Reply"
                                        : "Comments"}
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
                        {active !== "list" ? (
                            <Fragment key={active}>{bodyOfThread}</Fragment>
                        ) : (
                            <div className="mn_DocShare_threadList">
                                {saved.map(({ key, entry, orphan }) => {
                                    const passage = entry.passage;
                                    if (passage && !entry.error)
                                        return (
                                            <button
                                                key={key}
                                                type="button"
                                                className="mn_DocShare_contact"
                                                onClick={() => openDraft(passage)}
                                            >
                                                <span>
                                                    <small>Draft</small>
                                                    <span className="mn_DocShare_threadExcerpt">{entry.text}</span>
                                                </span>
                                            </button>
                                        );
                                    return (
                                        <div key={key} className="mn_DocShare_comment">
                                            <small>{entry.error ? "Not sent" : "Draft"}</small>
                                            <p>{entry.text}</p>
                                            <p>{orphan ? commentUnavailable : entry.error}</p>
                                            {orphan
                                                ? copyDraft(entry.text)
                                                : entry.retry
                                                  ? draftAction("Retry", () => void drafts.send(key, other))
                                                  : draftAction("Open", () =>
                                                        passage ? openDraft(passage) : select({ thread: key }),
                                                    )}{" "}
                                            {draftAction("Discard", () => drafts.edit(key, ""))}
                                        </div>
                                    );
                                })}
                                {ordered.map((entry) => {
                                    const latest = [...entry.comments].reverse().find(({ text }) => text !== null);
                                    const note = [
                                        entry.state === "resolved" && "Resolved",
                                        !seen.has(entry.id) && "The text it was about has changed",
                                    ]
                                        .filter(Boolean)
                                        .join(" · ");
                                    return (
                                        <button
                                            key={entry.id}
                                            type="button"
                                            className="mn_DocShare_contact"
                                            onClick={() => select({ thread: entry.id })}
                                        >
                                            <span>
                                                <small className="mn_DocShare_threadExcerpt">
                                                    “{entry.anchor.quote}”
                                                </small>
                                                {latest && (
                                                    <span className="mn_DocShare_threadExcerpt">
                                                        <strong>{latest.mine ? "You" : other}</strong> ·{" "}
                                                        {latest.text?.split("\n")[0]}
                                                    </span>
                                                )}
                                                {note && <small className="mn_DocShare_threadExcerpt">{note}</small>}
                                            </span>
                                            {latest && (
                                                <time dateTime={new Date(latest.created_at).toISOString()}>
                                                    {formatClockTime(latest.created_at)}
                                                </time>
                                            )}
                                        </button>
                                    );
                                })}
                                {!threads.length && !saved.length && <p>No comments yet.</p>}
                            </div>
                        )}
                    </section>
                )}
            </div>
            {error && !active && <p role="status">{error}</p>}
            {edit && <SaveError path={edit.path} />}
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
