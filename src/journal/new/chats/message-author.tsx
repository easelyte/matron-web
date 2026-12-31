/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Whose name goes above work that names no model itself: cards, steps and a reply still being
 * written. `events` are the chat's as the transcript shows them, so an event it leaves out never
 * names an author.
 */

import React, { useContext, useSyncExternalStore } from "react";

import { StructuredChatEvents, TranscriptEvents } from "../../chats-look";
import { type MatronJournalClient, workerKind } from "../../client";
import type { RoomSenderLabel } from "../../room-sender";
import { stampedSession } from "../../system-notice";
import { isTurnBoundary } from "../../turn-assembly";
import { type ClientState, type Conversation, displaySender, type JournalEvent } from "../../types";
import { SenderInitial } from "./ChatScreen";
import { isRoomConversation } from "./model";
import { isAgentMessage } from "./quiet-system";
import { chatHeaderModel, fromAgent, messageAgentName, ownAgentModel } from "./screen-model";

const sameAuthor = (a: JournalEvent, b: JournalEvent): boolean =>
    a.sender === b.sender && stampedSession(a) === stampedSession(b);

/** The name on the author's last message before `end` that says its model; the box name when its
 * messages say none, and undefined when it has written nothing yet. */
function nameBefore(events: readonly JournalEvent[], end: number, author: JournalEvent, structuredOnly: boolean) {
    let wrote = false;
    for (let index = end - 1; index >= 0; index -= 1) {
        const event = events[index];
        if (!sameAuthor(event, author)) continue;
        if (ownAgentModel(event)) return messageAgentName(event);
        wrote ||= isAgentMessage(event, structuredOnly);
    }
    return wrote ? messageAgentName(author) : undefined;
}

/**
 * The name above an event. Work goes by the agent's message in the same turn, else by its last
 * one that says its model. `session`, the model of a chat at work, names only the open turn of an
 * agent that has written nothing yet: a later switch must not rename work that is over.
 */
export function eventAgentName(
    event: JournalEvent,
    events: readonly JournalEvent[],
    session?: string,
    structuredOnly = false,
): string {
    const own = messageAgentName(event);
    if (ownAgentModel(event) || !fromAgent(event) || isAgentMessage(event, structuredOnly)) return own;
    const index = events.findIndex((other) => other.seq === event.seq && other.convo_id === event.convo_id);
    if (index < 0) return own;
    let next = index + 1;
    for (; next < events.length && !isTurnBoundary(events[next]); next += 1)
        if (sameAuthor(events[next], event) && isAgentMessage(events[next], structuredOnly))
            return messageAgentName(events[next]);
    return nameBefore(events, index, event, structuredOnly) ?? ((next === events.length && session) || own);
}

/** A streaming reply goes by its agent's last message, so the name stays when the reply lands. */
export function streamAgentName(events: readonly JournalEvent[], session?: string): string {
    let end = events.length;
    while (end > 0 && !fromAgent(events[end - 1])) end -= 1;
    const last = events[end - 1];
    return (last && nameBefore(events, end, last, false)) ?? session ?? (last ? messageAgentName(last) : "agent");
}

/** The model of the open chat's session, for what its agent does before its first message. */
function sessionAgentName(state: ClientState, conversation: Conversation | undefined): string | undefined {
    return conversation && conversation.id === state.selectedConversationId && !isRoomConversation(conversation)
        ? chatHeaderModel(state.sessionStatus, workerKind(conversation) === "codex")
        : undefined;
}

/** The streaming reply's name in the open chat. */
export function streamName(state: ClientState, events: readonly JournalEvent[]): string {
    const conversation = state.conversations.find((row) => row.id === state.selectedConversationId);
    return streamAgentName(events, sessionAgentName(state, conversation));
}

/** The names already read from a transcript, so that a header reads them again only when it changes. */
const authors = new WeakMap<readonly JournalEvent[], Map<string, string>>();

/** "Opus 5.6", and on a second line the box in a room of the user's own agents, where two agents
 * can run the same model. */
function eventAuthor(
    state: ClientState,
    event: JournalEvent,
    events: readonly JournalEvent[],
    roomWithPerson: boolean,
    structuredOnly: boolean,
): string {
    let names = authors.get(events);
    if (!names) authors.set(events, (names = new Map()));
    const conversation = state.conversations.find((row) => row.id === event.convo_id);
    const session = conversation?.session_state === "running" ? sessionAgentName(state, conversation) : undefined;
    const key = `${event.convo_id}:${event.seq}:${structuredOnly}:${session}`;
    let name = names.get(key);
    if (name === undefined) names.set(key, (name = eventAgentName(event, events, session, structuredOnly)));
    const box = displaySender(event.sender);
    const ownRoom = !roomWithPerson && conversation && isRoomConversation(conversation);
    return ownRoom && name !== box && event.sender.startsWith("agent:") ? `${name}\n${box}` : name;
}

/** Who wrote a message: the avatar and the name, and what tells two agents in a room apart. */
export function MessageAuthor({
    client,
    event,
    label,
    coordinator,
    roomWithPerson,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    /** The name in a room with another person. */
    label: RoomSenderLabel | null;
    coordinator: boolean;
    roomWithPerson: boolean;
}): React.ReactElement {
    const events = useContext(TranscriptEvents);
    const structuredOnly = useContext(StructuredChatEvents);
    const author = useSyncExternalStore(client.subscribe, () =>
        coordinator
            ? "Coordinator"
            : (label?.name ?? eventAuthor(client.getSnapshot(), event, events, roomWithPerson, structuredOnly)),
    );
    const [name, box] = author.split("\n");
    const detail = coordinator ? undefined : label?.detail;
    return (
        <>
            {label?.side !== "system" && (
                <SenderInitial
                    client={client}
                    name={name}
                    coordinator={coordinator}
                    event={event}
                    roomWithPerson={roomWithPerson}
                />
            )}
            <span className="mj_SenderName_displayName">{name}</span>
            {box && <span className="mj_SenderName_detail mn_SenderName_box">{box}</span>}
            {detail && <span className="mj_SenderName_detail">{detail}</span>}
        </>
    );
}
