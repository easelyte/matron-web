/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { JournalDatabase } from "../database";
import type { Conversation, JournalEvent } from "../types";

function conversation(id: string, extra: Partial<Conversation> = {}): Omit<Conversation, "read_up_to_seq"> {
    return {
        id,
        title: id,
        session_state: "waiting",
        last_seq: 0,
        unread_count: 0,
        snippet: "",
        created_at: 1,
        parent_convo_id: null,
        ...extra,
    };
}

function status(seq: number, payload: Record<string, unknown>): JournalEvent {
    return {
        kind: "journal",
        seq,
        convo_id: "chat",
        ts: seq * 1_000,
        sender: "agent:bridge",
        type: "session_status",
        payload,
    } as JournalEvent;
}

describe("background work on a waiting session", () => {
    beforeEach(() => {
        globalThis.indexedDB = new IDBFactory();
    });

    const read = async (database: JournalDatabase): Promise<Conversation> =>
        (await database.conversations()).find((c) => c.id === "chat")!;

    it("keeps the lease from the snapshot and follows every status event", async () => {
        const database = await JournalDatabase.open("https://journal.example", 1, "tester");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [conversation("chat", { background_until: 5_000 })],
        });
        expect((await read(database)).background_until).toBe(5_000);

        await database.applyJournal(status(1, { state: "running" }));
        expect((await read(database)).background_until).toBeUndefined();

        await database.applyJournal(status(2, { state: "waiting", background_until: 9_000, silent: true }));
        expect((await read(database)).background_until).toBe(9_000);

        // The work is gone: a waiting status without the key clears it.
        await database.applyJournal(status(3, { state: "waiting", silent: true }));
        expect((await read(database)).background_until).toBeUndefined();

        // Only a waiting status keeps it, and only a positive integer is a lease.
        await database.applyJournal(status(4, { state: "done", background_until: 9_000 }));
        expect((await read(database)).background_until).toBeUndefined();
        await database.applyJournal(status(5, { state: "waiting", background_until: "9000" }));
        expect((await read(database)).background_until).toBeUndefined();
    });
});
