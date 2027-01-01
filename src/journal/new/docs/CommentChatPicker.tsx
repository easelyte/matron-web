/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useId, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { ConversationChooserFilter, useConversationChooser } from "../../PinDialogs";
import { displayTitle } from "../../SessionTag";
import { SearchCapsule, Sheet } from "../primitives/primitives";
import { commentChats } from "./comment-chats";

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
