/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// A reconnect that has missed too much reloads the journal from a snapshot. What is stored and
// on screen is let go only once the new snapshot is in hand, and a message that arrived while
// the echo was lost does not stay "sending" for ever. Runs against the real store (on
// fake-indexeddb) with the socket replaced.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { JournalApi } from "../../../src/journal/api";
import { MatronJournalClient } from "../../../src/journal/client";
import { JournalConnection, type JournalConnectionCallbacks } from "../../../src/journal/connection";
import { JournalDatabase } from "../../../src/journal/database";
import type { Conversation, JournalEvent, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

function conversation(id: string, lastSeq = 5): Omit<Conversation, "read_up_to_seq"> {
    return {
        id,
        title: `Chat ${id}`,
        session_state: "running",
        session_outcome: null,
        last_seq: lastSeq,
        unread_count: 0,
        snippet: "",
        created_at: 1,
    };
}

function text(seq: number, body: string, extra: Record<string, unknown> = {}, sender = "agent:dev"): JournalEvent {
    return { kind: "journal", seq, convo_id: "c1", ts: seq * 1_000, sender, type: "text", payload: { body, ...extra } };
}

interface ClientInternals {
    startSession(session: Session): Promise<void>;
    handleReady(): Promise<void>;
    database?: JournalDatabase;
    connection?: JournalConnection;
    history: Map<string, { initialized: boolean }>;
    scheduleRead(conversationId: string, upToSeq: number, delay?: number): void;
    readHighWater: Map<string, number>;
}

function internals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

function connectionCallbacks(client: MatronJournalClient): JournalConnectionCallbacks {
    return (internals(client).connection as unknown as { callbacks: JournalConnectionCallbacks }).callbacks;
}

const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
};

let client: MatronJournalClient;
let snapshot: jest.SpyInstance;
let messages: jest.SpyInstance;
let send: jest.SpyInstance;

beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    localStorage.clear();
    snapshot = jest
        .spyOn(JournalApi.prototype, "snapshot")
        .mockResolvedValue({ seq: 5, conversations: [conversation("c1")] });
    messages = jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [text(5, "before")] });
    jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
    jest.spyOn(JournalConnection.prototype, "stop").mockImplementation(() => undefined);
    send = jest.spyOn(JournalConnection.prototype, "send").mockReturnValue(true);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);

    client = new MatronJournalClient();
    await internals(client).startSession(SESSION);
    connectionCallbacks(client).onState("online");
    await internals(client).handleReady();
    await settle();
    expect(client.getSnapshot().events.map((event) => event.payload.body)).toEqual(["before"]);
});

afterEach(() => {
    internals(client).database?.close();
    jest.restoreAllMocks();
});

describe("reloading the journal from a snapshot", () => {
    it("keeps what is stored and on screen when the snapshot cannot be fetched", async () => {
        send.mockReturnValue(false);
        connectionCallbacks(client).onState("connecting", "Connection lost. Reconnecting…");
        await client.sendMessage("typed while away", "c1");
        await settle();
        snapshot.mockRejectedValue(new TypeError("Failed to fetch"));

        await expect(connectionCallbacks(client).onSnapshotRequired()).rejects.toThrow("Failed to fetch");

        const state = client.getSnapshot();
        expect(state.conversations.map((row) => row.id)).toEqual(["c1"]);
        expect(state.events.map((event) => event.payload.body)).toEqual(["before"]);
        expect(state.pendingMessages.map((row) => row.body)).toEqual(["typed while away"]);
        const database = internals(client).database;
        expect((await database?.events("c1"))?.map((event) => event.payload.body)).toEqual(["before"]);
        expect(await database?.cursor()).toBe(5);
        expect((await database?.outbox())?.map((row) => row.body)).toEqual(["typed while away"]);
        // The open chat still knows which pages it has loaded, so "Load earlier" carries on from them.
        expect(internals(client).history.get("c1")?.initialized).toBe(true);
    });

    it("keeps a read made while the snapshot is on its way", async () => {
        let arrive: (value: { seq: number; conversations: Omit<Conversation, "read_up_to_seq">[] }) => void = () => {};
        snapshot.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
        const reloading = connectionCallbacks(client).onSnapshotRequired();
        await settle();

        internals(client).scheduleRead("c1", 5, 60_000);
        arrive({ seq: 900, conversations: [conversation("c1", 900)] });
        await reloading;

        expect(internals(client).readHighWater.get("c1")).toBe(5);
    });

    it("shows the old chat until the new snapshot is in, then swaps to it with unsent rows kept", async () => {
        send.mockReturnValue(false);
        connectionCallbacks(client).onState("connecting", "Connection lost. Reconnecting…");
        await client.sendMessage("typed while away", "c1");
        await settle();
        let arrive: (value: { seq: number; conversations: Omit<Conversation, "read_up_to_seq">[] }) => void = () => {};
        snapshot.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
        messages.mockResolvedValue({ events: [text(5, "before"), text(900, "after")] });

        const reloading = connectionCallbacks(client).onSnapshotRequired();
        await settle();
        // Still waiting: nothing has been cleared.
        expect(client.getSnapshot().events.map((event) => event.payload.body)).toEqual(["before"]);
        expect(client.getSnapshot().pendingMessages).toHaveLength(1);

        arrive({ seq: 900, conversations: [conversation("c1", 900), conversation("c2", 899)] });
        await reloading;
        await settle();

        const state = client.getSnapshot();
        expect(state.conversations.map((row) => row.id).sort()).toEqual(["c1", "c2"]);
        expect(state.events.map((event) => event.payload.body)).toEqual(["before", "after"]);
        expect(state.pendingMessages.map((row) => row.body)).toEqual(["typed while away"]);
        expect(await internals(client).database?.cursor()).toBe(900);
    });

    it("clears a sent message whose echo was lost once the reloaded history shows it arrived", async () => {
        // Sent on a socket that died before the echo came back.
        await client.sendMessage("did it arrive?", "c1");
        await settle();
        const [row] = (await internals(client).database?.outbox()) ?? [];
        expect(client.getSnapshot().pendingMessages).toHaveLength(1);
        connectionCallbacks(client).onState("connecting", "Connection lost. Reconnecting…");

        // It had arrived: the journal's history has it, under the id it was sent with.
        snapshot.mockResolvedValue({ seq: 900, conversations: [conversation("c1", 900)] });
        messages.mockResolvedValue({
            events: [text(5, "before"), text(900, "did it arrive?", { local_id: row.localId }, "user:alice")],
        });
        await connectionCallbacks(client).onSnapshotRequired();
        await settle();

        expect(await internals(client).database?.outbox()).toEqual([]);
        const state = client.getSnapshot();
        expect(state.pendingMessages).toEqual([]);
        expect(state.events.map((event) => event.payload.body)).toEqual(["before", "did it arrive?"]);
    });
});
