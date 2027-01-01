/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { agentKindName } from "../../../agent-name";
import type { MatronJournalClient } from "../../../client";
import type { ClientState, Session, TrackerViewState } from "../../../types";
import { commentChats } from "../comment-chats";
import SharedDocument from "../SharedDocument";

/** The document open on the Docs page. The page knows no other document component than this one. */
export function OpenDocument({
    client,
    account,
    state,
    doc,
    ownerName,
    chatId,
    beside,
    typing,
    close,
    onDeleted,
}: {
    client: MatronJournalClient;
    account: Session;
    state: ClientState;
    doc: NonNullable<TrackerViewState["selectedDoc"]>;
    /** Whose it is, for one shared with the reader. */
    ownerName?: string;
    /** The chat a document of the reader's own came from. */
    chatId?: string;
    /** In the pane beside the list, not over the whole screen. */
    beside: boolean;
    typing: boolean;
    close: () => void;
    /** A document of the reader's own is gone. */
    onDeleted: () => void;
}): React.ReactElement {
    const chat = chatId ? commentChats(state, true).find(({ id }) => id === chatId) : undefined;
    return (
        <SharedDocument
            client={client}
            account={account}
            target={doc.shared ? { shareId: doc.id, ownerName } : { shareId: null, docId: doc.id }}
            ask={chat && { name: agentKindName(chat.agent_kind), convoId: chat.id }}
            homeChat={chatId ? () => void client.selectConversation(chatId) : undefined}
            place={beside ? "beside" : undefined}
            typing={typing}
            close={close}
            onDeleted={doc.shared ? undefined : onDeleted}
            // Going to a chat leaves the page by itself, so Back comes back to the document.
            onChat={() => undefined}
        />
    );
}
