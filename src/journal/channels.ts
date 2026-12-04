/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Channels: conversations that scripts post alerts and digests into. The journal has no field for
 * them yet, so the app tells them apart by their id. A bridge session or a room always gets a
 * UUID, and a script posts under an id it chose ("box-a-alerts"); a channel also has no agent
 * behind it, so no agent kind. Kept apart from the Channels screen so the client and the chat list
 * can ask without loading that screen.
 */

import { getLook } from "./look";
import type { Conversation } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids the journal mints itself (People, inbound sources, guest rooms): never channels. */
const JOURNAL_ID = /^(?:people|inbound|room)_[0-9a-f]{24}$/;

/**
 * Whether a conversation is a channel: a top-level row with no agent kind, under an id that is
 * neither a UUID nor one the journal mints.
 */
export function isChannel(conversation: Pick<Conversation, "id" | "agent_kind" | "parent_convo_id">): boolean {
    const { id } = conversation;
    return !UUID.test(id) && !JOURNAL_ID.test(id) && !conversation.agent_kind && !conversation.parent_convo_id;
}

/** Whether Channels is its own destination: the new frame with the Channels screen in the new look. */
export function channelsDestination(): boolean {
    return getLook("shell") === "new" && getLook("channels") === "new";
}
