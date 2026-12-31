/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useId, useSyncExternalStore } from "react";
import type { ClientState } from "../../types";
import type { MatronJournalClient } from "../../client";
import { ConversationChooserFilter, useConversationChooser } from "../../PinDialogs";
import { isAgentRoomTitle } from "../../needs-you";
import { displayTitle } from "../../SessionTag";
import { SearchCapsule, Sheet } from "../primitives/primitives";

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

export default function CommentChatPicker({
    client,
    close,
    pick,
    title = "Ask your agent in a chat",
    forDocument,
}: {
    client: MatronJournalClient;
    close: () => void;
    pick: (id: string) => void;
    title?: string;
    forDocument?: boolean;
}) {
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const inputId = useId();
    const chooser = useConversationChooser(commentChats(state, forDocument), state.agents);
    return (
        <Sheet className="mn_DocShare_picker" confirmation title={title} onClose={close}>
            <div className="mn_DocShare_chooser">
                <ConversationChooserFilter
                    inputId={inputId}
                    placeholder="Search chats"
                    chooser={chooser}
                    field={
                        <SearchCapsule
                            id={inputId}
                            value={chooser.query}
                            onChange={chooser.setQuery}
                            label="Conversation"
                            placeholder="Search chats"
                            autoFocus
                            autoComplete="off"
                        />
                    }
                />
            </div>
            <div className="mn_DocShare_contacts" role="group" aria-label="Your chats">
                {chooser.view.conversations.map((chat) => (
                    <button className="mn_DocShare_contact" key={chat.id} type="button" onClick={() => pick(chat.id)}>
                        {displayTitle(chat)}
                    </button>
                ))}
                {!chooser.view.conversations.length && <p>No chats found.</p>}
            </div>
        </Sheet>
    );
}
