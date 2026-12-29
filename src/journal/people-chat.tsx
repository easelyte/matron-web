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
import { DeviceSheet } from "./DevicesSettings";
import { Icon, PromptPeopleGlyph } from "./icons";
import {
    checkPeopleChatText,
    expiredPeopleInvite,
    foldsNotice,
    messageAuthor,
    noticeKind,
    peerOf,
    peopleChatError,
    readersLine,
} from "./people-chat-model";
import type { ClientState, Conversation, JournalEvent, PeopleChat } from "./types";
import "./people-chat.pcss";

type Action = "open" | "not_now" | "block" | "retry";

export interface PeopleTimeline {
    chat: PeopleChat;
    emptyLabel?: string;
    visible: (event: JournalEvent) => boolean;
    folds: typeof foldsNotice;
    announce: (event: JournalEvent) => string | undefined;
    Row: typeof PeopleMessage;
    Updates: typeof Updates;
}

export interface PeopleComposer {
    label: string;
    disabled: boolean;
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
}: {
    rows: Conversation[];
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
                    return (
                        <div className="mj_ConversationListItem_wrapper" key={row.id} role="listitem">
                            <button
                                className={`mj_ConversationListItem mj_PeopleRow${selected ? " mj_ConversationListItem_selected" : ""}`}
                                type="button"
                                aria-current={selected ? "page" : undefined}
                                aria-label={`Open chat with ${peer.name}, ${status}${unread ? `, ${unread} unread` : ""}`}
                                onClick={(event) => open(row.id, event)}
                            >
                                <Portrait name={peer.name} starter={chat.role === "invitee"} />
                                <span
                                    className={`mj_ConversationListText${unread ? " mj_ConversationListText_unread" : ""}`}
                                >
                                    <span className="mj_ConversationListName" dir="auto">
                                        {peer.name}
                                    </span>
                                    <span className="mj_ConversationListMeta">
                                        {peer.address && peer.address !== peer.name && `${peer.address} · `}
                                        {status}
                                    </span>
                                    {row.snippet && (
                                        <span className="mj_ConversationListSnippet" dir="auto">
                                            {row.snippet}
                                        </span>
                                    )}
                                </span>
                                {unread > 0 && (
                                    <span className="mj_UnreadBadge" aria-hidden="true">
                                        {unread}
                                    </span>
                                )}
                            </button>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}

function PeopleMessage({ chat, event }: { chat: PeopleChat; event: JournalEvent }) {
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
    return (
        <li
            className="mj_EventTile mj_EventTile_lastInSection mj_PeopleMessage"
            data-layout="bubble"
            data-self={self}
            data-event-id={event.seq}
        >
            {!self && (
                <span className="mj_SenderName">
                    <Portrait
                        name={author.label}
                        agent={author.agent}
                        starter={author.mine === (chat.role === "starter")}
                    />
                    <span className="mj_SenderName_displayName" dir="auto">
                        {author.label}
                    </span>
                    <time>
                        {dateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
                            typeof event.payload.sent_at === "number" && Number.isFinite(event.payload.sent_at)
                                ? event.payload.sent_at
                                : event.ts,
                        )}
                    </time>
                </span>
            )}
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content" dir="auto">
                    {body}
                </div>
            </div>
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
    const [response, setResponse] = useState<{ before: PeopleChat; after: PeopleChat }>();
    const header = useRef<HTMLElement>(null);
    const current = response?.before === chat ? response.after : chat;
    const peer = peerOf(current);
    const online = state.connection === "online";
    const off = online && !state.peopleChatEnabled;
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
            setResponse({ before: chat, after: result.people_chat });
            header.current?.focus({ preventScroll: true });
        } catch (error) {
            setFailure({ chat, failure: peopleChatError(error, peer.name) });
        } finally {
            pending.current = false;
            setBusy(undefined);
            setConfirm(false);
        }
    };
    const status = off
        ? switchedOff
        : !online
          ? "You’re offline. You can read messages already loaded."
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
                      ? `${peer.name}'s Matron can't take people chats yet.`
                      : retry
                        ? "Not delivered"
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
                return event.sender === "journal"
                    ? event.payload.body
                    : `${messageAuthor(current, event).label}: ${event.payload.body}`;
            },
            Row: PeopleMessage,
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
                        <div className="mj_UploadConfirm_actions">
                            <button
                                type="button"
                                className="mj_UploadConfirm_send"
                                disabled={!!busy}
                                onClick={() => void act("open")}
                            >
                                Open chat
                            </button>
                            {!current.hidden && (
                                <button type="button" disabled={!!busy} onClick={() => void act("not_now")}>
                                    Not now
                                </button>
                            )}
                            <button type="button" disabled={!!busy} onClick={() => setConfirm(true)}>
                                Block
                            </button>
                        </div>
                    )}
                    {retry && enabled && (
                        <div className="mj_UploadConfirm_actions">
                            <button type="button" disabled={!!busy} onClick={() => void act("retry")}>
                                Retry
                            </button>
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
        { label, disabled: !enabled || ended || !!busy, validate: checkPeopleChatText },
    );
}
