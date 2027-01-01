/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { agentKindName } from "../../agent-name";
import { isAgentRoomTitle } from "../../needs-you";
import type { ClientState } from "../../types";

/** The chats a comment or a document can be taken to. */
export function commentChats(state: ClientState, forDocument = false) {
    return state.conversations.filter(
        (chat) =>
            !chat.people_chat &&
            !chat.people_chat_agent &&
            !chat.chat_kind &&
            !chat.system &&
            !chat.kind &&
            !chat.parent_convo_id &&
            !chat.participants?.length &&
            !chat.participant_convos?.length &&
            !state.archivedIds.has(chat.id) &&
            (!forDocument ||
                (!isAgentRoomTitle(chat.title) &&
                    !/^(?:bridge-|room_|people_|inbound_)/.test(chat.id) &&
                    !/:(?:sub|codex):/.test(chat.id))),
    );
}

/** The agent a document opened outside a chat is asked about: the open chat's, or the only kind there is. */
export function askedAgent(state: ClientState): string {
    const chats = commentChats(state, true);
    const current = chats.find((chat) => chat.id === state.selectedConversationId);
    const kinds = new Set(chats.map((chat) => chat.agent_kind));
    return agentKindName(current?.agent_kind ?? (kinds.size === 1 ? chats[0].agent_kind : undefined));
}
