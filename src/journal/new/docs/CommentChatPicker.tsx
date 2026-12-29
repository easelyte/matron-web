/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useId, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { ConversationChooserFilter, useConversationChooser } from "../../PinDialogs";
import { displayTitle } from "../../SessionTag";
import { Sheet } from "../primitives/primitives";

export default function CommentChatPicker({
    client,
    close,
    pick,
}: {
    client: MatronJournalClient;
    close: () => void;
    pick: (id: string) => void;
}) {
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const inputId = useId();
    const eligible = state.conversations.filter(
        (chat) =>
            !chat.people_chat &&
            !chat.people_chat_agent &&
            !chat.chat_kind &&
            !chat.system &&
            !chat.kind &&
            !chat.parent_convo_id &&
            !chat.participants?.length &&
            !chat.participant_convos?.length &&
            !state.archivedIds.has(chat.id),
    );
    const chooser = useConversationChooser(eligible, state.agents);
    return (
        <Sheet className="mn_DocShare_picker" confirmation title="Ask Claude in a chat" onClose={close}>
            <ConversationChooserFilter inputId={inputId} placeholder="Search chats" chooser={chooser} />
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
