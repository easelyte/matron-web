/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Channels: conversations that scripts post alerts and digests into. The journal has no field for
 * them yet, so the app tells them apart by their id. A bridge session or a room always gets a
 * UUID (a subagent's id adds `:sub:` or `:codex:` to its parent's), the journal mints its own
 * People, inbound and guest-room ids, and a script posts under an id it chose ("box-a-alerts").
 * A channel also has no agent behind it, so no agent kind, and is never a room or the
 * Coordinator. Kept apart from the Channels screen so the client and the chat list can ask
 * without loading that screen.
 */

import { isJoinedRoom } from "./conversation-rooms";
import { getLook } from "./look";
import { isAgentRoomTitle } from "./needs-you";
import type { ClientState, Conversation } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids the journal mints itself (People, inbound sources, guest rooms): never channels. */
const JOURNAL_ID = /^(?:people|inbound|room)_[0-9a-f]{24}$/;
/** A subagent's id: its parent's id plus `:sub:` or `:codex:` and its own. */
const SUBAGENT_ID = /:(?:sub|codex):/;

export type ChannelCandidate = Pick<Conversation, "id" | "agent_kind" | "parent_convo_id"> &
    Partial<Pick<Conversation, "title" | "participant_convos">>;

/**
 * Whether a conversation is a channel: a top-level row with no agent kind, under an id that is
 * neither a UUID, a subagent's nor one the journal mints, and not a room or the Coordinator.
 */
export function isChannel(conversation: ChannelCandidate, coordinatorId?: string | null): boolean {
    const { id } = conversation;
    return (
        !UUID.test(id) &&
        !JOURNAL_ID.test(id) &&
        !SUBAGENT_ID.test(id) &&
        id !== coordinatorId &&
        !conversation.agent_kind &&
        !conversation.parent_convo_id &&
        !isJoinedRoom(conversation) &&
        !isAgentRoomTitle(conversation.title ?? "")
    );
}

/** Whether Channels is its own destination: the new frame with the Channels screen in the new look. */
export function channelsDestination(): boolean {
    return getLook("shell") === "new" && getLook("channels") === "new";
}

/**
 * Whether Channels is on screen: its view is open and its looks are still on. Turning a look off
 * while there leaves `channelsView` set; every reader goes through this, so the app falls back to
 * Chats instead of a page it no longer draws.
 */
export function channelsShown(state: Pick<ClientState, "channelsView">): boolean {
    return !!state.channelsView?.open && channelsDestination();
}
