/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useMemo, useRef, useState } from "react";

import { JournalApi } from "./api";
import type { MatronJournalClient } from "./client";
import { HeaderShell } from "./components";
import { dateTimeFormat } from "./date-format";
import { formatFullTime, formatMessageTime } from "./room-sender";
import { useConnectionWarning } from "./mobile-shell";
import { DeviceSheet } from "./DevicesSettings";
import { Icon, PromptPeopleGlyph } from "./icons";
import { relativeAge } from "./new/chats/model";
import { PillButton } from "./new/primitives/primitives";
import { rowPreviewText } from "./plain-text";
import {
    checkPeopleChatText,
    expiredPeopleInvite,
    foldsNotice,
    messageAuthor,
    noticeKind,
    peerOf,
    peerServer,
    peopleChatError,
    peopleMessageTime,
    readersLine,
} from "./people-chat-model";
import type { ClientState, Conversation, JournalEvent, PendingMessage, PeopleChat } from "./types";
import "./people-chat.pcss";

type Action = "open" | "not_now" | "block" | "retry";

export interface PeopleTimeline {
    chat: PeopleChat;
    emptyLabel?: string;
    visible: (event: JournalEvent) => boolean;
    folds: typeof foldsNotice;
    announce: (event: JournalEvent) => string | undefined;
    Row: typeof PeopleMessage;
    PendingRow: typeof PeoplePendingRow;
    Updates: typeof Updates;
}

export interface PeopleComposer {
    label: string;
    disabledReason?: string;
    sendBlocked: boolean;
    validate: typeof checkPeopleChatText;
}

function Portrait({ name, agent, starter }: { name: string; agent?: boolean; starter?: boolean }) {
    return (
        <span
            className="mj_PeoplePortrait"
            data-agent={agent || undefined}
            data-starter={starter || undefined}
            aria-hidden="true"
        >
            {agent ? (
                <Icon>
                    <rect x="4" y="7" width="16" height="12" rx="3" />
                    <path d="M12 7V4m-4 8v2m8-2v2" />
                </Icon>
            ) : (
                Array.from(name.trim())[0]?.toLocaleUpperCase()
            )}
        </span>
    );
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

const PeopleMessage = React.memo(function PeopleMessage({ chat, event }: { chat: PeopleChat; event: JournalEvent }) {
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
                    {server && <span className="mj_PeoplePeerServer">{server}</span>}
                    <time dateTime={new Date(time).toISOString()}>{formatMessageTime(time, event.ts)}</time>
                </span>
            )}
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content" dir="auto">
                    {body}
                    {self && (
                        <time
                            className="mj_MessageTimestamp"
                            dateTime={new Date(time).toISOString()}
                            title={formatFullTime(time)}
                        >
                            {formatMessageTime(time, event.ts)}
                        </time>
                    )}
                </div>
            </div>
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
                    {attachment ? name : message.body}
                </div>
            </div>
            <span className="mj_SendingLabel" role={reason ? "alert" : undefined}>
                {reason ?? "Awaiting confirmation…"}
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

function visible(event: JournalEvent): boolean {
    // Cards and other future shared content can be admitted here by type.
    return event.type === "text" && ["journal", "user", "agent", "person"].includes(event.sender.split(":", 1)[0]);
}

const switchedOff = "People chats are turned off on this Matron.";

export function PeopleScreen({
    chat,
    client,
    state,
    render,
}: {
    chat: PeopleChat;
    client: MatronJournalClient;
    state: ClientState;
    render: (header: React.ReactNode, timeline: PeopleTimeline, composer: PeopleComposer) => React.ReactNode;
}) {
    const [busy, setBusy] = useState<Action>();
    const pending = useRef(false);
    const [confirm, setConfirm] = useState(false);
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
    const off = state.peopleChatEnabled === false || (online && !state.peopleChatEnabled);
    const invited = current.state === "invited";
    const retry = current.state === "not_delivered" || (current.state === "open" && current.undelivered);
    const ended = current.state === "ended";
    const enabled = online && !off && !failure?.readOnly;
    const session = state.session;
    const expired =
        ended &&
        state.events.some(
            (event) =>
                noticeKind(event) === "chat.expired" ||
                (noticeKind(event) === "chat.ended" && event.payload.body === `${peer.name} didn't open the chat.`),
        );

    useEffect(() => {
        if (!invited || !enabled) setConfirm(false);
    }, [invited, enabled]);

    const act = async (action: Action): Promise<void> => {
        if (pending.current || !enabled || !session) return;
        pending.current = true;
        setBusy(action);
        setFailure(undefined);
        try {
            const api = new JournalApi(session.serverUrl, session.token);
            const base = `/people-chats/${encodeURIComponent(current.id)}`;
            const response = await api.request(action === "retry" ? `${base}/retry` : `${base}/answer`, {
                method: "POST",
                body: action === "retry" ? {} : { decision: action },
            });
            if (client.getSnapshot().session !== session) return;
            const result = JSON.parse(new TextDecoder().decode(response.body)) as { people_chat?: PeopleChat };
            if (result.people_chat?.id !== current.id) throw new Error("Missing people chat in response");
            setResponse({ before: chat, after: result.people_chat, action });
            header.current?.focus({ preventScroll: true });
        } catch (error) {
            setFailure({ chat, failure: peopleChatError(error, peer.name) });
        } finally {
            pending.current = false;
            setBusy(undefined);
            setConfirm(false);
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
    const label = `Message ${peer.name}`;
    const address = peer.address && peer.address !== peer.name ? peer.address : undefined;
    const participants = current.agents.length
        ? `${current.people.length} people, ${current.agents.length} ${current.agents.length === 1 ? "agent" : "agents"}`
        : undefined;
    const timeline = useMemo<PeopleTimeline>(
        () => ({
            chat: current,
            emptyLabel: current.state === "open" ? "No messages yet." : undefined,
            visible: (event) => visible(event) && !(invited && noticeKind(event) === "chat.invited"),
            folds: foldsNotice,
            announce: (event) => {
                if (foldsNotice(event) || typeof event.payload.body !== "string") return;
                if (event.sender === "journal") return event.payload.body;
                const author = messageAuthor(current, event);
                return `${author.label}${author.badge ? ` · ${author.badge}` : ""}: ${event.payload.body}`;
            },
            Row: PeopleMessage,
            PendingRow: PeoplePendingRow,
            Updates,
        }),
        [current, invited],
    );

    return render(
        <>
            <HeaderShell
                elementRef={header}
                mode="parent"
                onBack={() => client.clearSelection()}
                backLabel="Back to conversations"
                title={peer.name}
                subtitle={
                    <span className="mj_PeopleSubtitle">
                        People chat
                        {address && <span className="mj_PeopleSubtitle_address"> · {address}</span>}
                        {participants && ` · ${participants}`}
                    </span>
                }
                hasSubtitle
                collapse={{ titleCollapsed: false, usageCollapsed: false }}
                avatar={<Portrait name={peer.name} starter={current.role === "invitee"} />}
            />
            <div className="mj_PeopleReaders">{readersLine(current)}</div>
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
                            <PillButton variant="outline" disabled={!!busy} onClick={() => setConfirm(true)}>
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
            {confirm && (
                <DeviceSheet
                    id="mj-people-block-title"
                    title={`Block ${peer.name}?`}
                    role="alertdialog"
                    describedBy="mj-people-block-body"
                    onClose={() => {
                        if (!pending.current) setConfirm(false);
                    }}
                >
                    <p id="mj-people-block-body">This ends the chat and removes this person from your contacts.</p>
                    <div className="mj_UploadConfirm_actions">
                        <button type="button" data-autofocus disabled={!!busy} onClick={() => setConfirm(false)}>
                            Cancel
                        </button>
                        <button type="button" disabled={!!busy} onClick={() => void act("block")}>
                            Block {peer.name}
                        </button>
                    </div>
                </DeviceSheet>
            )}
        </>,
        timeline,
        { label, disabledReason, sendBlocked: !online, validate: checkPeopleChatText },
    );
}
