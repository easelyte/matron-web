/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { SHELL_PHONE_MAX, useWindowAtMost } from "./new/shell/shell-layout";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PeopleActivity, PeopleChatPanel } from "./PeopleChatPanel";
import {
    ChangeWorkChat,
    FinishedRow,
    LinkedMission,
    LinkSheet,
    openWorkItem,
    WorkRow,
    type LinkChoices,
    type PeopleWork,
} from "./PeopleChatWork";
import { finishedWork, isAllowCard, isWorkCard, newFiles, workFolds, workLine, workView } from "./people-chat-work";
import { NameLine, Row } from "./people-chat-row";
import { Portrait } from "./people-portrait";
import { PeopleMentionPicker, type PeoplePickerProps } from "./PeopleMentionPicker";
import { PeopleChatCard, isPeopleCardMarker } from "./PeopleChatCard";
import { rememberedTo } from "./people-mention-drafts";
import {
    changedDoc,
    DocChange,
    docError,
    DocumentSheet,
    foldWords,
    messageDocs,
    PeopleDocCard,
    PeopleDocsHeader,
    useDocWindow,
    usePeopleDocs,
    type DocWords,
    type PeopleDocs,
} from "./people-docs";
import { AskCard, askCards, askError, isTheirs, useAnswerAsks } from "./people-asks";
import { boxWritesTo, carriedFiles } from "./people-send";
import { OwnAnswer, usedWords } from "./people-own-answer";
import { placeTurns, sessionTurns, useOwnSession } from "./people-session";
import { messageMentions } from "./people-mentions";
import { JournalApi } from "./api";
import { useChatsSkin } from "./chats-look";
import type { MatronJournalClient } from "./client";
import { useRowContextMenu } from "./context-menu";
import { EventContent, EventRowMenu, HeaderShell, MessageTime, type TimelineRow } from "./components";
import { dateTimeFormat, formatClockTime } from "./date-format";
import { MarkdownBody, RichTextContext } from "./markdown";
import { DeviceSheet } from "./DevicesSettings";
import { useFeedback } from "./feedback";
import { CheckIcon, PromptPeopleGlyph } from "./icons";
import { relativeAge } from "./new/chats/model";
import { PillButton } from "./new/primitives/primitives";
import { rowPreviewText } from "./plain-text";
import {
    agentName,
    expiredPeopleInvite,
    firstMessageDraftEvents,
    messageAuthor,
    noticeKind,
    peerOf,
    peerServer,
    peopleChatError,
    peopleMessageTime,
} from "./people-chat-model";
import {
    agentsHere,
    capitalised,
    foldKind,
    ownAgentName,
    ownAgentReady,
    readersLine,
    unansweredAsk,
} from "./people-chat-to";
import { isOperatorEvent, type Turn } from "./turn-assembly";
import type { ClientState, Conversation, JournalEvent, MessageTo, PendingMessage, PeopleChat } from "./types";
import "./people-chat.pcss";

type Action = "open" | "not_now" | "block" | "retry" | "end" | "unlink" | "link";

export interface PeopleTimeline {
    emptyLabel?: string;
    visible: (event: JournalEvent) => boolean;
    folds: typeof foldKind;
    announce: (event: JournalEvent) => string | undefined;
    /** Whether `event` goes under the name line of `previous`. */
    continues: (previous: JournalEvent, event: JournalEvent) => boolean;
    row(event: JournalEvent, key: string, continuation: boolean): React.ReactNode;
    pending(message: PendingMessage, key: string): React.ReactNode;
    /** `open` is whether the row shows its messages, or the one message that opens it. */
    fold(row: { events: JournalEvent[]; key: string }, open: boolean | number | undefined): React.ReactNode;
    /** The session of the reader's own agent, once there is one, and its work between the messages. */
    session?: Conversation;
    turns(events: readonly JournalEvent[]): Turn[];
    /** What the media viewer goes through: files here are parts of messages. */
    media: JournalEvent[];
    place(chat: TimelineRow[], work: TimelineRow[]): TimelineRow[];
}

export interface PeopleComposer {
    label: string;
    hint: string;
    Picker: typeof PeopleMentionPicker;
    picker: PeoplePickerProps;
    disabledReason?: string;
    sendBlocked: boolean;
    /** The reader's own agent works on something now. */
    running: boolean;
    /** Opens the list of the reader's documents. Absent where a message carries no documents, files or voice. */
    attachDocument?: () => void;
    /** Under the box while files wait in it. */
    trayNote?: React.ReactNode;
}

export { sendPeopleVoice } from "./people-send";

export function PeopleSection({
    rows,
    state,
    open,
    quiet,
    now,
}: {
    rows: Conversation[];
    quiet: boolean;
    now: number;
    state: ClientState;
    open: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
    const ordered = [...rows].sort((a, b) => Number(!!a.people_chat?.hidden) - Number(!!b.people_chat?.hidden));
    return (
        <section className="mj_ConversationListGroup" data-look="new" aria-label="People">
            <div className="mj_ConversationListGroup_label mj_PeopleSection_label" aria-hidden="true">
                <PromptPeopleGlyph /> People
            </div>
            <div role="list">
                {ordered.map((row) => {
                    const chat = row.people_chat;
                    if (!chat) return null;
                    const peer = peerOf(chat);
                    const unread = chat.hidden
                        ? 0
                        : Math.max(row.unread_count, Number(state.unreadOverrideIds.has(row.id)));
                    const status = {
                        open: "People chat",
                        invited: chat.hidden ? "Invite saved for later" : "Invited",
                        waiting: "Waiting",
                        not_delivered: "Not delivered",
                        ended: "Ended",
                    }[chat.state];
                    const selected = row.id === state.selectedConversationId;
                    const timestamp = row.last_ts ?? row.created_at;
                    const preview = rowPreviewText(row.snippet);
                    return (
                        <div className="mj_ConversationListItem_wrapper" key={row.id} role="listitem">
                            <button
                                className={`mj_ConversationListItem mn_ChatRow mj_PeopleRow${selected ? " mj_ConversationListItem_selected" : ""}`}
                                type="button"
                                aria-current={selected ? "page" : undefined}
                                aria-label={`Open chat with ${peer.name}, ${status}${unread ? `, ${unread} unread` : ""}`}
                                onClick={(event) => open(row.id, event)}
                            >
                                <Portrait name={peer.name} starter={chat.role === "invitee"} />
                                <span className={`mn_ChatRow_text${unread ? " mn_ChatRow_unread" : ""}`}>
                                    <span className="mn_ChatRow_title" title={peer.name}>
                                        <span className="mn_ChatRow_titleLabel" dir="auto">
                                            {peer.name}
                                        </span>
                                    </span>
                                    <span className="mn_ChatRow_meta">
                                        <span className="mn_ChatRow_box">
                                            {peer.address && peer.address !== peer.name && `${peer.address} · `}
                                            {status}
                                        </span>
                                    </span>
                                    {preview && (
                                        <span className="mn_ChatRow_preview" title={preview} dir="auto">
                                            {preview}
                                        </span>
                                    )}
                                </span>
                                <span className="mn_ChatRow_side">
                                    <span
                                        className="mn_ChatRow_time"
                                        title={dateTimeFormat(undefined, {
                                            dateStyle: "medium",
                                            timeStyle: "short",
                                        }).format(timestamp)}
                                    >
                                        {relativeAge(now - timestamp)}
                                    </span>
                                    {unread > 0 && (
                                        <span className="mn_ChatRow_badges">
                                            <span className="mn_ChatRow_unreadCount" aria-hidden="true">
                                                {quiet && unread > 9 ? "9+" : unread}
                                            </span>
                                        </span>
                                    )}
                                </span>
                            </button>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}

interface TextNode {
    type: string;
    value?: string;
    position?: { start: { offset?: number }; end: { offset?: number } };
    children?: TextNode[];
    data?: object;
}

/** Marks the people and agents a message names. */
function markMentions(body: string, mentions: ReturnType<typeof messageMentions>) {
    const walk = (node: TextNode): void => {
        node.children = node.children?.flatMap((child) => {
            if (child.children) walk(child);
            const { type, value = "", position } = child;
            const from = position?.start.offset;
            // Text the parser changed (an escape, an entity) no longer sits where the mention says.
            if (type !== "text" || from === undefined || body.slice(from, position?.end.offset) !== value) return child;
            let cursor = 0;
            const text = (end?: number): TextNode => ({ type, value: value.slice(cursor, end) });
            const marked = mentions.flatMap(({ start, len }) => {
                const at = start - from;
                if (at < cursor || at + len > value.length) return [];
                const before = text(at);
                cursor = at;
                const children = [text(at + len)];
                cursor += len;
                return [before, { type: "mention", data: MENTION, children }];
            });
            return [...marked, text()];
        });
    };
    return () => walk;
}

const MENTION = { hName: "span", hProperties: { className: "mj_PeopleMention" } };

/** Message text, drawn as in every other chat. */
function MessageText({ body, mentions, id }: { body: string; mentions: unknown; id: string }) {
    const plugins = useMemo(() => [markMentions(body, messageMentions(body, mentions))], [body, mentions]);
    return <MarkdownBody text={body} label={id} chatMessage remarkPlugins={plugins} />;
}

const ANSWER_LIMIT = 35 * 60_000;

/** Under a message to the reader's own agent until something answers it. One timer, for the moment the words change. */
function AgentWait({
    since,
    name,
    peer,
    starting,
}: {
    since: number;
    name: string;
    peer: string;
    /** Its session shows the rest, so nothing here runs out. */
    starting: boolean;
}) {
    const [, setLapsed] = useState(false);
    const left = since + ANSWER_LIMIT - Date.now();
    const waiting = starting || left > 0;
    useEffect(() => {
        if (!waiting || starting) return;
        const timer = setTimeout(() => setLapsed(true), since + ANSWER_LIMIT - Date.now());
        return () => clearTimeout(timer);
    }, [since, waiting, starting]);
    return (
        <span className="mj_SendingLabel">
            {starting
                ? `${capitalised(name)} is starting…`
                : waiting
                  ? `Waiting for ${name}…`
                  : `${capitalised(name)} didn't answer. Send it again, or tap Talk to ${peer}.`}
        </span>
    );
}

// Whether the press now under way began with text selected: letting go of a selection is not a tap.
let selecting = false;
// Whether the last click was a tap, which a second one that selects a word takes back.
let tapped = false;
const textSelected = (): boolean => getSelection()?.isCollapsed === false;

const NO_REPLIES: ReadonlyMap<string, { choice?: string }> = new Map();

const PeopleMessage = React.memo(function PeopleMessage({
    chat,
    event,
    client,
    online,
    closed,
    continuation,
    waiting,
    starting,
    reply,
    docs,
    words,
    menu,
    hasSession,
}: {
    chat: PeopleChat;
    event: JournalEvent;
    client: MatronJournalClient;
    online: boolean;
    closed: boolean;
    continuation: boolean;
    waiting: boolean;
    starting: boolean;
    /** Switches the box to the other person; `undo` takes that back. Absent when it can't. */
    reply?: (undo?: boolean) => void;
    /** The chat's documents, for a message that carries some. */
    docs?: PeopleDocs;
    words?: DocWords;
    /** Opens the menu of a message the reader's own agent can be given. */
    menu?: ReturnType<typeof useRowContextMenu<JournalEvent>>["rowHandlers"];
    /** The reader's own agent works in this chat itself. */
    hasSession: boolean;
}) {
    if (isPeopleCardMarker(event))
        return (
            <Row>
                <PeopleChatCard
                    event={event}
                    client={client}
                    online={online}
                    closed={closed}
                    coordinator={!hasSession}
                />
            </Row>
        );
    const body = typeof event.payload.body === "string" ? event.payload.body : "";
    if (event.sender === "journal") {
        return (
            <Row kind="mj_EventTile_systemNotice" seq={event.seq}>
                <div className="mj_QuietLine">
                    <span dir="auto">{body}</span>
                </div>
            </Row>
        );
    }
    const author = messageAuthor(chat, event);
    const self = author.mine && !author.agent;
    const time = <MessageTime seq={event.seq} ts={peopleMessageTime(event)} now={event.ts} />;
    const server = !author.agent && !self ? peerServer(chat) : undefined;
    const peer = peerOf(chat).name;
    const forPeer = event.payload.to === "peer";
    const tap = author.mine || (author.agent && foldKind(event)) ? undefined : reply;
    // Each in a row of its own under the words, as the next message of the same writer.
    const cards =
        docs && words
            ? [
                  ...messageDocs(event).map((id) => <PeopleDocCard key={id} id={id} docs={docs} words={words} />),
                  ...carriedFiles(event).map((file) => (
                      // By its own id: a later version takes the place of this one.
                      <EventContent
                          key={String(file.payload.id ?? file.payload.blob_ref)}
                          client={client}
                          event={file}
                          answeredPromptReplies={NO_REPLIES}
                      />
                  )),
              ]
            : [];
    const after = (
        <>
            {self && forPeer && <span className="mj_SendingLabel">To {peer}</span>}
            {forPeer && author.agent && author.mine && (
                <span className="mj_SendingLabel mj_PeopleNote">{peer} gets a notification</span>
            )}
            {waiting && <AgentWait since={event.ts} name={ownAgentName(chat)} peer={peer} starting={starting} />}
        </>
    );
    const text = (
        <div
            className={`mj_Markdown${author.agent ? "" : " mj_PeopleTyped"}`}
            dir="auto"
            onPointerDown={tap && (() => (selecting = textSelected()))}
            onClick={
                tap &&
                ((click) => {
                    const undo = tapped && click.detail > 1;
                    tapped = false;
                    if (selecting || (click.target as Element).closest("a, button")) return;
                    // The second click of a double click selects a word: the first was no reply.
                    if (textSelected()) {
                        if (undo) tap(true);
                    } else if (click.detail <= 1) {
                        tapped = true;
                        tap();
                    }
                })
            }
        >
            <MessageText id={`${event.convo_id}:${event.seq}`} body={body} mentions={event.payload.mentions} />
        </div>
    );
    // Words the journal put in for a reader without cards.
    const parts = cards.length && event.payload.auto_body === true ? cards : [text, ...cards];
    return parts.map((part, index) => (
        <Row
            key={part.key ?? index}
            kind={`${continuation || index ? "mj_EventTile_continuation " : ""}${index ? "mj_PeopleAttached " : ""}mj_EventTile_lastInSection mj_PeopleMessage`}
            self={self}
            seq={index ? undefined : event.seq}
            time={self && !index && time}
            menu={menu && !index ? (row) => menu(event, row) : undefined}
            before={
                !index && (
                    <>
                        {!self && !continuation && (
                            <NameLine name={author.label} agent={author.agent} time={time}>
                                {server && <span className="mj_SenderName_detail">{server}</span>}
                                {author.badge && <span className="mj_SenderName_side">{author.badge}</span>}
                                {forPeer && author.agent && !author.mine && (
                                    <span className="mj_SenderName_side">For you</span>
                                )}
                            </NameLine>
                        )}
                        {tap && (
                            <button type="button" className="mj_ScreenReaderOnly mj_PeopleReply" onClick={() => tap()}>
                                Reply to {peer}
                            </button>
                        )}
                    </>
                )
            }
            after={index === parts.length - 1 && after}
        >
            {part}
        </Row>
    ));
});

function PeoplePendingRow({ client, message }: { client: MatronJournalClient; message: PendingMessage }) {
    const attachment = message.kind === "image" || message.kind === "file";
    const name = message.filename || "Attachment";
    const reason = attachment ? "People chats only send text." : message.errorMessage;
    return (
        <Row
            kind="mj_EventTile_pending mj_EventTile_sending mj_EventTile_lastInSection"
            self
            after={
                <span className="mj_SendingLabel" role={reason ? "alert" : undefined}>
                    {reason ? capitalised(reason) : "Awaiting confirmation…"}
                    <button
                        type="button"
                        className="mj_SendingLabel_cancel"
                        aria-label={attachment ? `Remove ${name}` : undefined}
                        onClick={() => void client.dismissAttachment(message.localId)}
                    >
                        {attachment ? "Remove" : "Dismiss"}
                    </button>
                </span>
            }
        >
            <div className="mj_Markdown mj_PeopleTyped" dir="auto">
                {attachment ? (
                    name
                ) : (
                    <>
                        {message.body && (
                            <MessageText id={message.localId} body={message.body} mentions={message.mentions} />
                        )}
                        {message.files?.map((file) => (
                            <p key={file.blob_ref}>{file.name}</p>
                        ))}
                    </>
                )}
            </div>
        </Row>
    );
}

/** A run folded into the line every chat folds quiet rows into, opened to the rows themselves. */
function Fold({
    label,
    ts,
    expanded,
    messages,
    children,
}: {
    label: string;
    ts: number;
    expanded: boolean;
    /** Holds messages rather than notices, so its rows wait until it is opened. */
    messages: boolean;
    children: () => React.ReactNode;
}) {
    const [open, setOpen] = useState(expanded);
    const [asked, setAsked] = useState(expanded);
    if (asked !== expanded) {
        setAsked(expanded);
        if (expanded) setOpen(true);
    }
    return (
        <li className="mj_SystemGroupRow">
            <details
                className="mj_SystemGroup"
                data-people-messages={messages || undefined}
                open={open}
                onToggle={(event) => setOpen(event.currentTarget.open)}
            >
                <summary>
                    <span dir="auto">{label}</span>
                    <time>{formatClockTime(ts)}</time>
                </summary>
                {(open || !messages) && <ol>{children()}</ol>}
            </details>
        </li>
    );
}

/** What the reader's own agent told only them. */
const isOwnAnswer = (event: JournalEvent): boolean => noticeKind(event) === "chat.private";

function visible(event: JournalEvent): boolean {
    return event.type === "text" && ["journal", "user", "agent", "person"].includes(event.sender.split(":", 1)[0]);
}

const switchedOff = "People chats are turned off on this Matron.";

export function PeopleScreen({
    chat,
    client,
    state,
    reloadDraft,
    draftRevisions,
    render,
}: {
    chat: PeopleChat;
    client: MatronJournalClient;
    state: ClientState;
    reloadDraft: (convoId: string) => void;
    draftRevisions: React.RefObject<Map<string, number>>;
    render: (
        header: React.ReactNode,
        timeline: PeopleTimeline,
        composer: PeopleComposer,
        /** What the timeline draws from. */
        state: ClientState,
    ) => React.ReactNode;
}) {
    const [busy, setBusy] = useState<Action>();
    const pending = useRef(false);
    const [confirm, setConfirm] = useState<"block" | "end" | "unlink">();
    const [picking, setPicking] = useState<"mission" | "chat">();
    const [openedItems, setOpenedItems] = useState<ReadonlySet<string>>(new Set());
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [desktopOpen, setDesktopOpen] = useState(true);
    const [attaching, setAttaching] = useState(false);
    const [activity, setActivity] = useState<{ name: string; id: string }>();
    const [actionError, setFailure] = useState<{ chat: PeopleChat; failure: ReturnType<typeof peopleChatError> }>();
    // Expiring an invite broadcasts its ended metadata as well as returning the HTTP error.
    const failure =
        actionError && (actionError.chat === chat || actionError.failure.message === expiredPeopleInvite)
            ? actionError.failure
            : undefined;
    const [response, setResponse] = useState<{ before: PeopleChat; after: PeopleChat; action: Action }>();
    const header = useRef<HTMLElement>(null);
    const current = response?.before === chat ? response.after : chat;
    const peer = peerOf(current);
    const online = state.connection === "online";
    const available = state.peopleChatEnabled === true;
    const off = state.peopleChatEnabled === false;
    const invited = current.state === "invited";
    const retry = current.state === "not_delivered" || (current.state === "open" && current.undelivered);
    const ended = current.state === "ended";
    const enabled = online && available && !failure?.readOnly;
    const { link } = current;
    const session = state.session;
    const skin = useChatsSkin();
    const own = useOwnSession(client, state, current);
    const hasSession = !!own;
    // An agent with a session works right here: there is no mission or other chat to pass work to.
    const working = available && state.features?.people_chat_work === 1 && !hasSession;
    const { convo: ownConvo, running = false } = own ?? {};
    const shown = own?.state ?? state;
    useEffect(() => {
        if (!session) return;
        const events = firstMessageDraftEvents(session);
        const id = chat.convo_id;
        const load = (): void => {
            const revisions = draftRevisions.current;
            revisions.set(id, (revisions.get(id) ?? 0) + 1);
            reloadDraft(id);
        };
        events.addEventListener(chat.convo_id, load);
        return () => events.removeEventListener(chat.convo_id, load);
    }, [session, chat.convo_id, reloadDraft, draftRevisions]);
    const expired =
        ended &&
        state.events.some(
            (event) =>
                noticeKind(event) === "chat.expired" ||
                (noticeKind(event) === "chat.ended" && event.payload.body === `${peer.name} didn't open the chat.`),
        );

    useEffect(() => {
        if (!enabled || ended) setConfirm(undefined);
        if (!enabled || !working || current.state !== "open") setPicking(undefined);
    }, [ended, enabled, working, current.state]);
    useEffect(() => {
        if (link) return;
        setConfirm((now) => (now === "unlink" ? undefined : now));
        setPicking((now) => (now === "chat" ? undefined : now));
    }, [link]);

    const send = useCallback(
        async (
            method: "GET" | "PUT" | "POST" | "DELETE",
            path: string,
            body?: object,
            signal?: AbortSignal,
        ): Promise<unknown> => {
            if (!session) throw new Error("Not signed in.");
            const api = new JournalApi(session.serverUrl, session.token);
            const out = await api.request(`/people-chats/${encodeURIComponent(chat.id)}${path}`, {
                method,
                body,
                signal,
            });
            return JSON.parse(new TextDecoder().decode(out.body));
        },
        [session, chat.id],
    );
    const applyChat = useCallback(
        (after: PeopleChat) => {
            if (client.getSnapshot().session === session) setResponse({ before: chat, after, action: "link" });
        },
        [client, session, chat],
    );
    const canWork = working && enabled && !busy && current.state === "open";
    const work = useMemo<PeopleWork | undefined>(
        () =>
            working
                ? {
                      chat: current,
                      client,
                      enabled: canWork,
                      request: async (method, path, body) => {
                          const { people_chat: after } = (await send(method, path, body)) as {
                              people_chat?: PeopleChat;
                          };
                          if (after) applyChat(after);
                      },
                      pick: setPicking,
                      openItem: async (id) => {
                          await openWorkItem(client, id, { id: chat.convo_id, peer: peer.name });
                          setOpenedItems((ids) => new Set(ids).add(id));
                          setDetailsOpen(false);
                      },
                  }
                : undefined,
        [working, current, client, canWork, send, applyChat, chat.convo_id, peer.name],
    );
    const lines = useMemo(() => (working ? workView(state.events) : undefined), [working, state.events]);
    // Answers only the reader saw that they sent on to the other person.
    const sentOn = useMemo(() => new Set(state.events.map((event) => event.payload.work_shown)), [state.events]);
    const fresh = useMemo(() => newFiles(state.events, Date.now(), openedItems), [state.events, openedItems]);

    const answerAsks = useAnswerAsks(send, applyChat);
    const canAsk = hasSession && enabled && current.state === "open";
    const menu = useRowContextMenu<JournalEvent>();
    const { rowHandlers } = menu;
    const feedback = useFeedback();

    const docs = usePeopleDocs(client, send, hasSession, state.events);
    const [openDoc, docWindow] = useDocWindow(client, session, peer.name);
    const docWords = useMemo<DocWords>(
        () => ({ agent: capitalised(ownAgentName(current)), peer: peer.name, open: openDoc }),
        [current, peer.name, openDoc],
    );

    const act = async (action: Action): Promise<void> => {
        if (pending.current || !enabled || !session) return;
        pending.current = true;
        setBusy(action);
        setFailure(undefined);
        try {
            let result: { people_chat?: PeopleChat };
            if (action === "block" && !invited) {
                const address = peer.address ?? peer.name;
                const contact = (await client.listContacts()).find((row) => row.address === address);
                if (!contact) throw new Error("Contact unavailable");
                if (client.getSnapshot().session !== session || !client.getSnapshot().peopleChatEnabled) return;
                await client.contactAction(contact.id, "block");
                result = { people_chat: { ...current, state: "ended" } };
            } else {
                result = (await (action === "end" || action === "unlink"
                    ? send("DELETE", action === "end" ? "" : "/link")
                    : action === "retry"
                      ? send("POST", "/retry", {})
                      : send("POST", "/answer", { decision: action }))) as typeof result;
            }
            if (client.getSnapshot().session !== session) return;
            if (result.people_chat?.id !== current.id) throw new Error("Missing people chat in response");
            setResponse({ before: chat, after: result.people_chat, action });
            header.current?.focus({ preventScroll: true });
        } catch (error) {
            setFailure({ chat, failure: peopleChatError(error, peer.name) });
        } finally {
            pending.current = false;
            setBusy(undefined);
            setConfirm(undefined);
        }
    };
    const unreachable =
        hasSession && current.agents.some((agent) => agent.mine && agent.session?.state === "unavailable");
    const stillUndelivered =
        response?.action === "retry" &&
        retry &&
        (response.after.state === "not_delivered" || response.after.undelivered);
    const deliveryPrefix = stillUndelivered ? "Still not delivered. " : "";
    const status = off
        ? switchedOff
        : failure?.readOnly
          ? failure.message
          : expired
            ? expiredPeopleInvite
            : ended
              ? "This chat has ended."
              : invited
                ? current.hidden
                    ? `You can open the chat with ${peer.name} any time.`
                    : `${peer.name} wants to chat with you.`
                : current.state === "waiting"
                  ? `Waiting for ${peer.name} to open the chat.`
                  : current.state === "not_delivered"
                    ? `${deliveryPrefix}${peer.name}'s Matron can't take people chats yet.`
                    : retry
                      ? `${deliveryPrefix}Some messages haven’t reached ${peer.name} yet.`
                      : unreachable
                        ? `${capitalised(ownAgentName(current))} can't be reached from this chat right now.`
                        : undefined;
    const cooldown =
        failure?.cooldown || (ended && state.events.some((event) => noticeKind(event) === "chat.cooldown"));
    const disabledReason = off
        ? "People chats are turned off"
        : cooldown
          ? "You can ask again tomorrow"
          : expired || failure?.message === expiredPeopleInvite
            ? "Invite expired"
            : ended
              ? "Chat ended"
              : failure?.readOnly
                ? "Chat unavailable"
                : busy
                  ? "Please wait…"
                  : undefined;
    const addressed = state.peopleChatTo ?? (session !== undefined && rememberedTo(session));
    const [to, setTo] = useState<MessageTo>(addressed && ownAgentReady(current) ? "own" : "peer");
    useEffect(() => boxWritesTo(chat.convo_id, to), [chat.convo_id, to]);
    const replyRef = useRef<(undo?: boolean) => void>(null);
    const reply = useCallback((undo?: boolean) => replyRef.current?.(undo), []);
    const canReply = addressed && !disabledReason;
    const waitingSeq = useMemo(() => {
        const seq = addressed && current.state === "open" ? unansweredAsk(state.events)?.seq : undefined;
        // The first thing its session does, or says about itself, takes the place of the wait.
        const live =
            running ||
            shown.events.some(
                (event) => event.seq > (seq ?? 0) && event.convo_id !== chat.convo_id && !isOperatorEvent(event),
            );
        return live ? undefined : seq;
    }, [addressed, current.state, state.events, shown.events, running, chat.convo_id]);
    const canAttach = hasSession && enabled && !disabledReason && current.state === "open";
    const label = `Message ${to === "own" ? ownAgentName(current) : peer.name}`;
    const mine = current.agents.find((agent) => agent.mine);
    const phone = useWindowAtMost(SHELL_PHONE_MAX);
    // Below this the details open in a sheet, and the column beside the chat is not drawn.
    const narrow = useWindowAtMost(1000);
    const hint = addressed ? `${label}…` : mine && !phone ? `${label} · type @ to ask ${agentName(mine)}` : label;
    const agents = useMemo(
        () => agentsHere(current, state.events).sort((a, b) => Number(b.mine) - Number(a.mine)),
        [current, state.events],
    );
    const panelProps = {
        chat: current,
        agents,
        addressed,
        enabled: enabled && !busy,
        end: () => setConfirm("end"),
        block: () => setConfirm("block"),
        mission: work && (link || current.state === "open") && (
            <LinkedMission work={work} fresh={fresh} last={lines?.last ?? 0} unlink={() => setConfirm("unlink")} />
        ),
        hasSession,
        activity: (name: string, id: string) => setActivity({ name, id }),
    };
    const address = peer.address && peer.address !== peer.name ? peer.address : undefined;
    const participants = current.agents.length
        ? `${current.people.length} people${agents.length ? `, ${agents.length} ${agents.length === 1 ? "agent" : "agents"}` : ""}`
        : undefined;
    const closedCards = useMemo(
        () =>
            new Set(
                state.events
                    .filter(
                        (event) =>
                            event.type === "item" &&
                            event.payload.consent === "people_chat_card" &&
                            event.payload.action === "closed",
                    )
                    .map((event) => event.payload.item_id),
            ),
        [state.events],
    );
    const media = useMemo(
        () => shown.events.flatMap((event) => (event.payload.files ? carriedFiles(event) : event)),
        [shown.events],
    );
    const timeline = useMemo<PeopleTimeline>(() => {
        const folds = work ? workFolds : foldKind;
        const row: PeopleTimeline["row"] = (event, key, continuation) => {
            if (work && workLine(event))
                return <WorkRow key={key} event={event} work={work} shown={!!lines?.shown.has(event.seq)} />;
            if (changedDoc(event)) return <DocChange key={key} event={event} docs={docs.byId} />;
            if (isOwnAnswer(event)) {
                const agent = current.agents.find(({ ref, mine }) => mine && ref === event.payload.agent_ref);
                return (
                    <OwnAnswer
                        key={key}
                        event={event}
                        name={agent ? agentName(agent) : "Your agent"}
                        text={String(event.payload.body ?? "")}
                        peer={peerOf(current).name}
                        used={usedWords(event.payload.used)}
                        shown={sentOn.has(event.seq)}
                        show={
                            enabled && current.state === "open"
                                ? () => send("POST", "/show", { seq: event.seq })
                                : undefined
                        }
                        say={(error) =>
                            docError(error, peerOf(current).name) ??
                            peopleChatError(error, peerOf(current).name).message
                        }
                    >
                        {hasSession &&
                            messageDocs(event).map((id) => (
                                <PeopleDocCard key={id} id={id} docs={docs} words={docWords} />
                            ))}
                    </OwnAnswer>
                );
            }
            if (work && finishedWork(event)) return <FinishedRow key={key} event={event} work={work} />;
            if (work && isWorkCard(event))
                return (
                    <Row key={key}>
                        <PeopleChatCard
                            event={event}
                            client={client}
                            online={online}
                            closed={false}
                            revision={lines?.cards.get(event.payload.item_id)}
                            more={isAllowCard(event) && <ChangeWorkChat work={work} />}
                        />
                    </Row>
                );
            const message = (
                <PeopleMessage
                    key={key}
                    chat={current}
                    client={client}
                    online={online}
                    closed={closedCards.has(event.payload.item_id)}
                    event={event}
                    continuation={continuation}
                    waiting={event.seq === waitingSeq}
                    starting={hasSession}
                    hasSession={hasSession}
                    reply={canReply ? reply : undefined}
                    docs={hasSession && (event.payload.docs || event.payload.files) ? docs : undefined}
                    words={docWords}
                    menu={canAsk && isTheirs(current, event) && !folds(event) ? rowHandlers : undefined}
                />
            );
            const asks = cards.get(event.seq);
            return asks ? (
                <React.Fragment key={key}>
                    {message}
                    <AskCard chat={current} asks={asks} answer={canAsk ? answerAsks : undefined} />
                </React.Fragment>
            ) : (
                message
            );
        };
        // What the name line says.
        const heading = (event: JournalEvent): string =>
            JSON.stringify([event.sender, foldKind(event), messageAuthor(current, event), event.payload.to === "peer"]);
        const drawnApart = (event: JournalEvent): boolean =>
            isOwnAnswer(event) || (work !== undefined && !!(workLine(event) || finishedWork(event)));
        const continues: PeopleTimeline["continues"] = (previous, event) =>
            !cards.has(previous.seq) &&
            !drawnApart(previous) &&
            !drawnApart(event) &&
            heading(previous) === heading(event);
        const shows: PeopleTimeline["visible"] = (event) =>
            event.convo_id === current.convo_id &&
            !lines?.hidden.has(event.seq) &&
            ((visible(event) && !(invited && noticeKind(event) === "chat.invited")) ||
                (available && isPeopleCardMarker(event) && event.payload.action === "created") ||
                (work !== undefined && isWorkCard(event)));
        const cards = askCards(
            current,
            hasSession ? state.events.filter((event) => shows(event) && !folds(event)) : [],
        );
        return {
            emptyLabel: current.state === "open" ? "No messages yet." : undefined,
            visible: shows,
            folds,
            session: ownConvo,
            media,
            turns: (events) =>
                hasSession
                    ? sessionTurns(events, current.convo_id, (event) => shows(event) && !folds(event), running, skin)
                    : [],
            place: (chatRows, workRows) =>
                placeTurns(
                    chatRows,
                    workRows,
                    skin && ((rows) => skin.groupTimelineRows(rows, shown.events, shown.events, client, running)),
                ),
            announce: (event) => {
                if (folds(event) || typeof event.payload.body !== "string") return;
                const line = work && workLine(event);
                if (line?.text)
                    return line.state === "done"
                        ? `${current.link?.agent ?? "Your agent"}: ${line.text}`
                        : `${line.body}. ${line.text}`;
                if (isOwnAnswer(event)) return `Only you see this: ${event.payload.body}`;
                if (event.sender === "journal" || (work && finishedWork(event))) return event.payload.body;
                const author = messageAuthor(current, event);
                return `${author.label}${author.badge ? ` · ${author.badge}` : ""}: ${event.payload.body}`;
            },
            continues,
            row,
            pending: (message, key) => <PeoplePendingRow key={key} client={client} message={message} />,
            fold: ({ events, key }, open) => {
                const agent = foldKind(events[0]) === "agent";
                return (
                    <Fold
                        key={key}
                        label={
                            agent
                                ? foldWords(events, docs.byId, peerOf(current).name)
                                : `${events.length} update${events.length === 1 ? "" : "s"}`
                        }
                        ts={events[0].ts}
                        expanded={open === true || events.some((event) => event.seq === open)}
                        messages={agent}
                    >
                        {() =>
                            events.map((event, index) =>
                                row(event, String(event.seq), index > 0 && continues(events[index - 1], event)),
                            )
                        }
                    </Fold>
                );
            },
        };
    }, [
        current,
        invited,
        available,
        closedCards,
        client,
        online,
        waitingSeq,
        canReply,
        reply,
        work,
        lines,
        sentOn,
        enabled,
        send,
        docs,
        docWords,
        hasSession,
        ownConvo,
        media,
        running,
        shown.events,
        skin,
        state.events,
        canAsk,
        answerAsks,
        rowHandlers,
    ]);

    const chatContent = render(
        <>
            <div className="mj_PeopleHead">
                <HeaderShell
                    elementRef={header}
                    mode="parent"
                    onBack={() => client.clearSelection()}
                    backLabel="Back to conversations"
                    title={peer.name}
                    subtitle={
                        <span className="mj_PeopleSubtitle" dir={work && link ? "auto" : undefined}>
                            {work && link ? (
                                link.title
                            ) : (
                                <>
                                    People chat
                                    {address && <span className="mj_PeopleSubtitle_address"> · {address}</span>}
                                    {participants && ` · ${participants}`}
                                </>
                            )}
                        </span>
                    }
                    hasSubtitle
                    collapse={{ titleCollapsed: false, usageCollapsed: false }}
                    persistentControls={
                        available && (
                            <>
                                <PeopleDocsHeader docs={docs} words={docWords} />
                                <button
                                    className="mj_IconButton mj_PeopleDetailsDesktop"
                                    type="button"
                                    aria-label="Chat details"
                                    aria-expanded={desktopOpen}
                                    onClick={() => setDesktopOpen(!desktopOpen)}
                                >
                                    <PromptPeopleGlyph />
                                </button>
                                <button
                                    className="mj_IconButton mj_PeopleDetailsPhone"
                                    type="button"
                                    aria-label="Chat details"
                                    aria-haspopup="dialog"
                                    aria-expanded={detailsOpen}
                                    onClick={() => setDetailsOpen(true)}
                                >
                                    <Portrait name={peer.name} starter={current.role === "invitee"} />
                                    {agents.length > 0 && (
                                        <Portrait
                                            name=""
                                            agent
                                            starter={
                                                agents.some((agent) => agent.mine) === (current.role === "starter")
                                            }
                                        />
                                    )}
                                </button>
                            </>
                        )
                    }
                />
            </div>
            <div className="mj_PeopleContext">
                <div className="mj_PeopleReaders">{readersLine(current, addressed)}</div>
                {(status || failure) && (
                    <div className="mj_PeopleBanner">
                        {status && <strong role="status">{status}</strong>}
                        {current.state === "waiting" && enabled && (
                            <span>{peer.name} will see your messages when they open the chat.</span>
                        )}
                        {invited && enabled && (
                            <div className="mj_PeopleBanner_actions">
                                <PillButton disabled={!!busy} onClick={() => void act("open")}>
                                    Open chat
                                </PillButton>
                                {!current.hidden && (
                                    <PillButton variant="outline" disabled={!!busy} onClick={() => void act("not_now")}>
                                        Not now
                                    </PillButton>
                                )}
                                <PillButton variant="outline" disabled={!!busy} onClick={() => setConfirm("block")}>
                                    Block
                                </PillButton>
                            </div>
                        )}
                        {retry && enabled && (
                            <div className="mj_PeopleBanner_actions">
                                <PillButton variant="outline" disabled={!!busy} onClick={() => void act("retry")}>
                                    Retry
                                </PillButton>
                            </div>
                        )}
                        {failure && !failure.readOnly && <span role="alert">{failure.message}</span>}
                    </div>
                )}
            </div>
        </>,
        timeline,
        {
            label,
            hint: disabledReason ?? hint,
            Picker: PeopleMentionPicker,
            picker: {
                client,
                chat: current,
                disabled: !!disabledReason || !available,
                refused: state.pendingMessages.find(
                    (message) =>
                        message.convoId === current.convo_id &&
                        message.peopleDeviceId !== undefined &&
                        // The box can't take files back: their row keeps the reason.
                        !message.files &&
                        message.errorMessage,
                ),
                recipient: disabledReason ? undefined : { addressed, to, change: setTo, reply: replyRef },
            },
            disabledReason,
            // Text for the own agent waits for a journal that can say so.
            sendBlocked: !!disabledReason || !online || !available || (!addressed && to === "own"),
            running,
            attachDocument: canAttach ? () => setAttaching(true) : undefined,
            trayNote: to === "own" && <div className="mj_PeopleTrayNote">{peer.name} can open this too.</div>,
        },
        shown,
    );
    return (
        <div className="mj_PeopleLayout" data-panel={available && desktopOpen ? "" : undefined}>
            <RichTextContext.Provider value>{chatContent}</RichTextContext.Provider>
            {available && desktopOpen && (
                <aside className="mj_PeoplePanel" aria-label="Chat details">
                    <PeopleChatPanel {...panelProps} mission={!narrow && panelProps.mission} />
                </aside>
            )}
            {available && detailsOpen && !confirm && !activity && !picking && (
                <DeviceSheet
                    id="mj-people-details"
                    title="Chat details"
                    look="new"
                    showClose
                    className="mj_PeopleDetailsSheet"
                    onClose={() => setDetailsOpen(false)}
                >
                    <PeopleChatPanel {...panelProps} />
                </DeviceSheet>
            )}
            {docWindow}
            {canAsk && menu.state && (
                <EventRowMenu
                    menu={menu}
                    newLook
                    first={{
                        label: `Let ${ownAgentName(current)} do this`,
                        icon: <CheckIcon aria-hidden />,
                        run: ({ seq }) =>
                            void answerAsks([seq], "yes").catch((error: unknown) =>
                                feedback?.({ message: askError(error, current), failed: true }),
                            ),
                    }}
                />
            )}
            {canAttach && attaching && (
                <DocumentSheet send={send} to={to} chat={current} close={() => setAttaching(false)} />
            )}
            {available && activity && session && (
                <PeopleActivity {...activity} session={session} close={() => setActivity(undefined)} />
            )}
            {work && picking && (
                <LinkSheet
                    what={picking}
                    work={work}
                    load={(signal) => send("GET", "/link", undefined, signal) as Promise<LinkChoices>}
                    close={() => setPicking(undefined)}
                />
            )}
            {available && confirm && (
                <DeviceSheet
                    look="new"
                    id="mj-people-block-title"
                    title={
                        confirm === "block"
                            ? `Block ${peer.name}?`
                            : confirm === "unlink"
                              ? `Unlink ${link?.title ?? "the mission"}?`
                              : "End chat?"
                    }
                    role="alertdialog"
                    describedBy="mj-people-block-body"
                    onClose={() => {
                        if (!pending.current) setConfirm(undefined);
                    }}
                >
                    <p id="mj-people-block-body">
                        {confirm === "block"
                            ? "This ends the chat and removes this person from your contacts."
                            : confirm === "unlink"
                              ? `The mission stays shared. Work still open from this chat ends for you and ${peer.name}.`
                              : `This ends the chat for you and ${peer.name}.`}
                    </p>
                    <div className="mj_UploadConfirm_actions">
                        <button type="button" data-autofocus disabled={!!busy} onClick={() => setConfirm(undefined)}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="mj_DeviceSheet_destructive"
                            disabled={!!busy}
                            onClick={() => void act(confirm)}
                        >
                            {confirm === "block" ? `Block ${peer.name}` : confirm === "unlink" ? "Unlink" : "End chat"}
                        </button>
                    </div>
                </DeviceSheet>
            )}
        </div>
    );
}
