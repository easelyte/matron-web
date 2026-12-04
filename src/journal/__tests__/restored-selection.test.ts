/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * What a resync reopens. The current frame opens the first chat when none was open. The new frame
 * keeps the list alone: Chats with no chat open is a place of its own there, and the first chat
 * is often the Coordinator, which would take the whole window.
 */

import { MatronJournalClient } from "../client";
import { setLook } from "../look";
import type { ClientState, Conversation, Session } from "../types";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 1,
    username: "tester",
};

const convo = (id: string): Conversation => ({
    id,
    title: `Chat ${id}`,
    session_state: "idle",
    last_seq: 5,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 5,
});

type Internals = {
    state: ClientState;
    database: unknown;
    api: unknown;
    replaceSnapshot(): Promise<void>;
};

function resyncingClient(selectedConversationId: string | undefined): MatronJournalClient {
    const conversations = [convo("coord"), convo("c1")];
    const client = new MatronJournalClient();
    const internals = client as unknown as Internals;
    internals.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        selectedConversationId,
        coordinatorConvoId: "coord",
        conversations,
        events: [],
    } as ClientState;
    internals.database = {
        replaceWithSnapshot: jest.fn().mockResolvedValue(undefined),
        reconcilePersistedOwnMessages: jest.fn().mockResolvedValue([]),
        conversations: jest.fn().mockResolvedValue(conversations),
        events: jest.fn().mockResolvedValue([]),
        outbox: jest.fn().mockResolvedValue([]),
    };
    internals.api = { snapshot: jest.fn().mockResolvedValue({ conversations: [] }) };
    jest.spyOn(client, "selectConversation").mockImplementation(async (id: string) => {
        internals.state = { ...internals.state, selectedConversationId: id };
    });
    return client;
}

afterEach(() => {
    setLook("shell", "current");
    localStorage.clear();
});

describe("the selection a resync restores", () => {
    it("keeps the list alone in the new frame when no chat was open", async () => {
        setLook("shell", "new");
        const client = resyncingClient(undefined);
        await (client as unknown as Internals).replaceSnapshot();
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
    });

    it("keeps the chat that was open", async () => {
        setLook("shell", "new");
        const client = resyncingClient("c1");
        await (client as unknown as Internals).replaceSnapshot();
        expect(client.getSnapshot().selectedConversationId).toBe("c1");
    });

    it("opens the first chat in the current frame, as before", async () => {
        const client = resyncingClient(undefined);
        await (client as unknown as Internals).replaceSnapshot();
        expect(client.getSnapshot().selectedConversationId).toBe("coord");
    });
});
