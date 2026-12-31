/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ConvoPin, Conversation } from "../../types";

// Bridge titles may carry a spawned marker, a room marker and a two-character session short.
const TITLE_PREFIX =
    /^(?:🐣\uFE0F?(?:\s+|$))?(?:(↔️?|🔗)(?:\s+|$))?(?:\[[\p{L}\p{N}]{2}\](?:\s+|$))?(?:🐣\uFE0F?(?:\s+|$))?/u;

function chatTitleParts(raw: string): [room: string, title: string] {
    const text = raw.trim();
    const [prefix, room = ""] = TITLE_PREFIX.exec(text)!;
    return [room, text.slice(prefix.length)];
}

function titleWithRoom(room: string, title: string): string {
    return room && title ? `${room} ${title}` : room || title;
}

/** A bridge title for a new-look surface, with room markers kept. */
export function newRawChatTitle(raw: string): string {
    return titleWithRoom(...chatTitleParts(raw));
}

/** The agent's title, using the chat topic when the snapshot has both a topic and a mission. */
function chatAutoTitle(conversation: Conversation): string {
    const [room, title] = chatTitleParts(conversation.title);
    const [topicRoom, topic] = chatTitleParts(conversation.auto_title ?? "");
    return titleWithRoom((topic && topicRoom) || room || topicRoom, topic || title || conversation.id);
}

/** The new Chats title: the user's own name for the chat, else the agent's title. */
export function chatTopicTitle(conversation: Conversation): string {
    return conversation.own_name || chatAutoTitle(conversation);
}

/** The list and header both use the same names. Where a journal has chat names, a pin's label is
 *  the chat's own name or the start of its title, so it stands in only where there are none. */
export function chatRowTitle(conversation: Conversation, pinLabel?: string, coordinator?: boolean): string {
    if (coordinator) return conversation.own_name || "Coordinator";
    return (conversation.own_name === undefined && pinLabel) || chatTopicTitle(conversation);
}

/** Additional title aliases in the new list, after its raw title, ID and snippet match. */
export function chatTitleMatches(
    conversation: Conversation,
    query: string,
    pin: ConvoPin | undefined,
    coordinator: boolean,
): boolean {
    return (
        (coordinator && "coordinator".includes(query)) ||
        Boolean(pin && !pin.missing && pin.label.toLocaleLowerCase().includes(query)) ||
        chatTopicTitle(conversation).toLocaleLowerCase().includes(query) ||
        chatAutoTitle(conversation).toLocaleLowerCase().includes(query)
    );
}
