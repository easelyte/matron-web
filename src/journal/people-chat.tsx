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
import { Portrait } from "./people-portrait";
import { PeopleMentionPicker, type PeoplePickerProps } from "./PeopleMentionPicker";
import { PeopleChatCard, isPeopleCardMarker } from "./PeopleChatCard";
import { rememberedTo } from "./people-mention-drafts";
import { messageMentions } from "./people-mentions";
import { JournalApi } from "./api";
import type { MatronJournalClient } from "./client";
import { HeaderShell } from "./components";
import { dateTimeFormat } from "./date-format";
import { formatFullTime, formatMessageTime } from "./room-sender";
import { useConnectionWarning } from "./mobile-shell";
import { DeviceSheet } from "./DevicesSettings";
import { ChevronRightIcon, PromptPeopleGlyph } from "./icons";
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
import type { ClientState, Conversation, JournalEvent, MessageTo, PendingMessage, PeopleChat } from "./types";
import "./people-chat.pcss";

type Action = "open" | "not_now" | "block" | "retry" | "end" | "unlink" | "link";

export interface PeopleTimeline {
    emptyLabel?: string;
    visible: (event: JournalEvent) => boolean;
    folds: typeof foldKind;
    announce: (event: JournalEvent) => string | undefined;
    row(event: JournalEvent, key: string): React.ReactNode;
    pending(message: PendingMessage, key: string): React.ReactNode;
    /** `open` is whether the row shows its messages, or the one message that opens it. */
    fold(row: { events: JournalEvent[]; key: string }, open: boolean | number | undefined): React.ReactNode;
}

export interface PeopleComposer {
    label: string;
    hint: string;
    Picker: typeof PeopleMentionPicker;
    picker: PeoplePickerProps;
    disabledReason?: string;
    sendBlocked: boolean;
}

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

function MentionedText({ body, mentions }: { body: string; mentions: unknown }) {
    let cursor = 0;
    return (
        <>
            {messageMentions(body, mentions).map(({ start, len }) => {
                const prefix = body.slice(cursor, start);
                cursor = start + len;
                return (
                    <React.Fragment key={start}>
                        {prefix}
                        <span className="mj_PeopleMention">{body.slice(start, cursor)}</span>
                    </React.Fragment>
                );
            })}
            {body.slice(cursor)}
        </>
    );
}

const ANSWER_LIMIT = 35 * 60_000;

/** Under a message to the reader's own agent until something answers it. One timer, for the moment the words change. */
function AgentWait({ since, name, peer }: { since: number; name: string; peer: string }) {
    const [, setLapsed] = useState(false);
    const left = since + ANSWER_LIMIT - Date.now();
    const waiting = left > 0;
    useEffect(() => {
        if (!waiting) return;
        const timer = setTimeout(() => setLapsed(true), since + ANSWER_LIMIT - Date.now());
        return () => clearTimeout(timer);
    }, [since, waiting]);
    return (
        <span className="mj_SendingLabel">
            {waiting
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

const PeopleMessage = React.memo(function PeopleMessage({
    chat,
    event,
    client,
    online,
    closed,
    waiting,
    reply,
}: {
    chat: PeopleChat;
    event: JournalEvent;
    client: MatronJournalClient;
    online: boolean;
    closed: boolean;
    waiting: boolean;
    /** Switches the box to the other person; `undo` takes that back. Absent when it can't. */
    reply?: (undo?: boolean) => void;
}) {
    if (isPeopleCardMarker(event))
        return <PeopleChatCard event={event} client={client} online={online} closed={closed} />;
    const body = typeof event.payload.body === "string" ? event.payload.body : "";
    if (event.sender === "journal") {
        return (
            <li className="mj_PeopleLine" data-event-id={event.seq} dir="auto">
                {body}
            </li>
        );
    }
    const author = messageAuthor(chat, event);
    const self = author.mine && !author.agent;
    const time = peopleMessageTime(event);
    const starter = author.mine === (chat.role === "starter");
    const server = !author.agent && !self ? peerServer(chat) : undefined;
    const peer = peerOf(chat).name;
    const forPeer = event.payload.to === "peer";
    const tap = author.mine || (author.agent && foldKind(event)) ? undefined : reply;
    return (
        <li
            className="mj_EventTile mj_EventTile_lastInSection mj_PeopleMessage"
            data-layout="bubble"
            data-self={self}
            data-event-id={event.seq}
        >
            {!self && (
                <span className="mj_SenderName">
                    <Portrait name={author.label} agent={author.agent} starter={starter} />
                    <span className="mj_SenderName_displayName" dir="auto">
                        {author.label}
                    </span>
                    {author.badge && (
                        <span className="mj_PeopleAgentBadge" data-starter={starter || undefined}>
                            {author.badge}
                        </span>
                    )}
                    {forPeer && author.agent && !author.mine && (
                        <span className="mj_PeopleAgentBadge" data-starter={starter || undefined}>
                            For you
                        </span>
                    )}
                    {server && <span className="mj_PeoplePeerServer">{server}</span>}
                    <time dateTime={new Date(time).toISOString()}>{formatMessageTime(time, event.ts)}</time>
                </span>
            )}
            {tap && (
                <button type="button" className="mj_ScreenReaderOnly mj_PeopleReply" onClick={() => tap()}>
                    Reply to {peer}
                </button>
            )}
            <div className="mj_EventTile_line">
                <div
                    className="mj_TextBody mj_EventTile_content"
                    dir="auto"
                    onPointerDown={tap && (() => (selecting = textSelected()))}
                    onClick={
                        tap &&
                        ((click) => {
                            const undo = tapped && click.detail > 1;
                            tapped = false;
                            if (selecting || (click.target as Element).closest("a")) return;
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
                    <MentionedText body={body} mentions={event.payload.mentions} />
                    {self && (
                        <span className="mj_PeopleStamp">
                            {forPeer && <span className="mj_MessageTimestamp">To {peer}</span>}
                            <time
                                className="mj_MessageTimestamp"
                                dateTime={new Date(time).toISOString()}
                                title={formatFullTime(time)}
                            >
                                {formatMessageTime(time, event.ts)}
                            </time>
                        </span>
                    )}
                </div>
            </div>
            {forPeer && author.agent && author.mine && (
                <span className="mj_PeopleNote">{peer} gets a notification</span>
            )}
            {waiting && <AgentWait since={event.ts} name={ownAgentName(chat)} peer={peer} />}
        </li>
    );
});

function PeoplePendingRow({ client, message }: { client: MatronJournalClient; message: PendingMessage }) {
    const attachment = message.kind === "image" || message.kind === "file";
    const name = message.filename || "Attachment";
    const reason = attachment ? "People chats only send text." : message.errorMessage;
    return (
        <li
            className="mj_EventTile mj_EventTile_sending mj_EventTile_lastInSection"
            data-layout="bubble"
            data-self="true"
        >
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content" dir="auto">
                    {attachment ? name : <MentionedText body={message.body} mentions={message.mentions} />}
                </div>
            </div>
            <span className="mj_SendingLabel" role={reason ? "alert" : undefined}>
                {reason ? capitalised(reason) : "Awaiting confirmation…"}
                <button
                    type="button"
                    aria-label={attachment ? `Remove ${name}` : undefined}
                    onClick={() => void client.dismissAttachment(message.localId)}
                >
                    {attachment ? "Remove" : "Dismiss"}
                </button>
            </span>
        </li>
    );
}

function Updates({ events, expanded }: { events: JournalEvent[]; expanded: boolean }) {
    return (
        <li className="mj_PeopleLine">
            <details className="mj_PeopleUpdates" open={expanded}>
                <summary>
                    <strong>
                        {events.length} {events.length === 1 ? "update" : "updates"}
                    </strong>
                    <span>
                        {events
                            .map((event) => event.payload.body)
                            .filter((body): body is string => typeof body === "string")
                            .join(" · ")}
                    </span>
                </summary>
                <ol>
                    {events.map((event) => (
                        <li key={event.seq} data-event-id={event.seq} dir="auto">
                            {String(event.payload.body ?? "")}
                        </li>
                    ))}
                </ol>
            </details>
        </li>
    );
}

/** The other person talking with their own agent: one line, opened to the messages themselves. */
function AgentFold({
    events,
    expanded,
    peer,
    row,
}: {
    events: JournalEvent[];
    expanded: boolean;
    peer: string;
    row: PeopleTimeline["row"];
}) {
    const [open, setOpen] = useState(expanded);
    const [asked, setAsked] = useState(expanded);
    if (asked !== expanded) {
        setAsked(expanded);
        if (expanded) setOpen(true);
    }
    return (
        <li className="mj_PeopleLine">
            <details
                className="mj_PeopleUpdates mj_PeopleFold"
                open={open}
                onToggle={(event) => setOpen(event.currentTarget.open)}
            >
                <summary>
                    <ChevronRightIcon />
                    <strong dir="auto">
                        {peer} and their agent · {events.length} {events.length === 1 ? "message" : "messages"}
                    </strong>
                </summary>
                {open && <ol>{events.map((event) => row(event, String(event.seq)))}</ol>}
            </details>
        </li>
    );
}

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
    render: (header: React.ReactNode, timeline: PeopleTimeline, composer: PeopleComposer) => React.ReactNode;
}) {
    const [busy, setBusy] = useState<Action>();
    const pending = useRef(false);
    const [confirm, setConfirm] = useState<"block" | "end" | "unlink">();
    const [picking, setPicking] = useState<"mission" | "chat">();
    const [openedItems, setOpenedItems] = useState<ReadonlySet<string>>(new Set());
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [desktopOpen, setDesktopOpen] = useState(true);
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
    const disconnected = useConnectionWarning(state.connection);
    const available = state.peopleChatEnabled === true;
    const off = state.peopleChatEnabled === false;
    const invited = current.state === "invited";
    const retry = current.state === "not_delivered" || (current.state === "open" && current.undelivered);
    const ended = current.state === "ended";
    const enabled = online && available && !failure?.readOnly;
    const working = available && state.peopleChatWork === true;
    const { link } = current;
    const session = state.session;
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
                          if (after && client.getSnapshot().session === session)
                              setResponse({ before: chat, after, action: "link" });
                      },
                      pick: setPicking,
                      openItem: async (id) => {
                          await openWorkItem(client, id, { id: chat.convo_id, peer: peer.name });
                          setOpenedItems((ids) => new Set(ids).add(id));
                          setDetailsOpen(false);
                      },
                  }
                : undefined,
        [working, current, client, canWork, send, session, chat, peer.name],
    );
    const lines = useMemo(() => (working ? workView(state.events) : undefined), [working, state.events]);
    const fresh = useMemo(() => newFiles(state.events, Date.now(), openedItems), [state.events, openedItems]);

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
    const stillUndelivered =
        response?.action === "retry" &&
        retry &&
        (response.after.state === "not_delivered" || response.after.undelivered);
    const deliveryPrefix = stillUndelivered ? "Still not delivered. " : "";
    const status = off
        ? switchedOff
        : disconnected
          ? state.connection === "offline"
              ? "You’re offline. You can read messages already loaded."
              : "Reconnecting…"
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
    const replyRef = useRef<(undo?: boolean) => void>(null);
    const reply = useCallback((undo?: boolean) => replyRef.current?.(undo), []);
    const canReply = addressed && !disabledReason;
    const waitingSeq = useMemo(
        () => (addressed && current.state === "open" ? unansweredAsk(state.events)?.seq : undefined),
        [addressed, current.state, state.events],
    );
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
    const timeline = useMemo<PeopleTimeline>(() => {
        const folds = work ? workFolds : foldKind;
        const row: PeopleTimeline["row"] = (event, key) => {
            if (work && workLine(event))
                return <WorkRow key={key} event={event} work={work} shown={!!lines?.shown.has(event.seq)} />;
            if (work && finishedWork(event)) return <FinishedRow key={key} event={event} work={work} />;
            if (work && isWorkCard(event))
                return (
                    <PeopleChatCard
                        key={key}
                        event={event}
                        client={client}
                        online={online}
                        closed={false}
                        revision={lines?.cards.get(event.payload.item_id)}
                        more={isAllowCard(event) && <ChangeWorkChat work={work} />}
                    />
                );
            return (
                <PeopleMessage
                    key={key}
                    chat={current}
                    client={client}
                    online={online}
                    closed={closedCards.has(event.payload.item_id)}
                    event={event}
                    waiting={event.seq === waitingSeq}
                    reply={canReply ? reply : undefined}
                />
            );
        };
        return {
            emptyLabel: current.state === "open" ? "No messages yet." : undefined,
            visible: (event) =>
                !lines?.hidden.has(event.seq) &&
                ((visible(event) && !(invited && noticeKind(event) === "chat.invited")) ||
                    (available && isPeopleCardMarker(event) && event.payload.action === "created") ||
                    (work !== undefined && isWorkCard(event))),
            folds,
            announce: (event) => {
                if (folds(event) || typeof event.payload.body !== "string") return;
                const line = work && workLine(event);
                if (line?.text)
                    return line.state === "done"
                        ? `${current.link?.agent ?? "Your agent"}: ${line.text}`
                        : `${line.body}. ${line.text}`;
                if (event.sender === "journal" || (work && finishedWork(event))) return event.payload.body;
                const author = messageAuthor(current, event);
                return `${author.label}${author.badge ? ` · ${author.badge}` : ""}: ${event.payload.body}`;
            },
            row,
            pending: (message, key) => <PeoplePendingRow key={key} client={client} message={message} />,
            fold: ({ events, key }, open) => {
                const expanded = open === true || events.some((event) => event.seq === open);
                return foldKind(events[0]) === "agent" ? (
                    <AgentFold key={key} events={events} expanded={expanded} peer={peerOf(current).name} row={row} />
                ) : (
                    <Updates key={key} events={events} expanded={expanded} />
                );
            },
        };
    }, [current, invited, available, closedCards, client, online, waitingSeq, canReply, reply, work, lines]);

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
                    avatar={<Portrait name={peer.name} starter={current.role === "invitee"} />}
                    persistentControls={
                        available && (
                            <>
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
                        message.errorMessage,
                ),
                recipient: disabledReason ? undefined : { addressed, to, change: setTo, reply: replyRef },
            },
            disabledReason,
            // Text for the own agent waits for a journal that can say so.
            sendBlocked: !!disabledReason || !online || !available || (!addressed && to === "own"),
        },
    );
    return (
        <div
            className="mj_PeopleLayout"
            data-panel={available && desktopOpen ? "" : undefined}
            data-addressed={addressed || undefined}
        >
            {chatContent}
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
