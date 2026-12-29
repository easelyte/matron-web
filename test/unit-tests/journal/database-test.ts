/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { JournalDatabase } from "../../../src/journal/database";
import { type JournalEvent, type PendingMessage, TOOL_LOG_TTL_MS } from "../../../src/journal/types";

function event(
    seq: number,
    sender: string,
    type = "text",
    payload: Record<string, unknown> = { body: `m${seq}` },
): JournalEvent {
    return { kind: "journal", seq, convo_id: "c1", ts: seq * 1_000, sender, type, payload };
}

describe("JournalDatabase", () => {
    beforeEach(() => {
        globalThis.indexedDB = new IDBFactory();
    });

    it("keeps the snapshot box roster across cached starts", async () => {
        const database = await JournalDatabase.open("https://journal.example", 1, "alice");
        const agents = [{ device_id: 7, name: "box-a" }];
        await database.replaceWithSnapshot({ seq: 1, conversations: [], agents });
        database.close();
        const reopened = await JournalDatabase.open("https://journal.example", 1, "alice");
        expect(await reopened.snapshotAgents()).toEqual(agents);
        await reopened.replaceWithSnapshot({ seq: 2, conversations: [] });
        expect(await reopened.snapshotAgents()).toEqual(agents);
        await reopened.replaceWithSnapshot({ seq: 3, conversations: [], agents: [] });
        expect(await reopened.snapshotAgents()).toEqual([]);
        reopened.close();
    });

    it("lets exactly one of two tabs apply an event they both receive", async () => {
        // Two tabs open the same database; desktop notifications rely on only one applying it.
        const tabA = await JournalDatabase.open("https://journal.example", 1, "alice");
        const tabB = await JournalDatabase.open("https://journal.example", 1, "alice");
        const applied = await Promise.all([
            tabA.applyJournal(event(1, "agent:dev")),
            tabB.applyJournal(event(1, "agent:dev")),
        ]);
        expect(applied.filter(Boolean)).toHaveLength(1);
    });

    it.each([Number.NaN, 1.5, -1, "7"])("rejects a snapshot whose seq %p is not a usable cursor", async (seq) => {
        const database = await JournalDatabase.open("https://journal.example", 1, "alice");
        await database.replaceWithSnapshot({ seq: 3, conversations: [] });

        await expect(database.replaceWithSnapshot({ seq: seq as number, conversations: [] })).rejects.toThrow(
            "malformed snapshot seq",
        );
        expect(await database.cursor()).toBe(3);
    });

    it("applies ordered frames atomically and ignores replay duplicates", async () => {
        const database = await JournalDatabase.open("https://journal.example", 1, "alice");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                },
            ],
        });

        expect(await database.applyJournal(event(1, "agent:dev"))).toBe(true);
        expect(await database.applyJournal(event(1, "agent:dev"))).toBe(false);
        expect(await database.cursor()).toBe(1);
        expect(await database.events("c1")).toHaveLength(1);
        expect((await database.conversations())[0]).toMatchObject({ last_seq: 1, unread_count: 1, snippet: "m1" });
        database.close();
    });

    it("stores a silent event without counting it as unread, live or after a read marker", async () => {
        const database = await JournalDatabase.open("https://journal.example", 12, "alice");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                },
            ],
        });
        const card = { question: "Reminder set", options: ["Send now", "Cancel"], blocking: false, silent: true };

        await database.applyJournal(event(1, "agent:dev"));
        await database.applyJournal(event(2, "agent:dev", "prompt", card));
        await database.applyJournal(event(3, "agent:dev"));
        // Only a literal true is silent.
        await database.applyJournal(event(4, "agent:dev", "text", { body: "m4", silent: 1 }));
        expect(await database.events("c1")).toHaveLength(4);
        expect((await database.conversations())[0]).toMatchObject({ unread_count: 3 });

        // Still content: it is the row's latest line.
        await database.applyJournal(event(5, "agent:dev", "prompt", card));
        expect((await database.conversations())[0]).toMatchObject({ unread_count: 3, snippet: "? Reminder set" });

        await database.applyJournal(event(6, "user:alice", "read_marker", { convo_id: "c1", up_to_seq: 1 }));
        expect((await database.conversations())[0]).toMatchObject({ unread_count: 2 });
        database.close();
    });

    it("updates the preview for agent work and room lines while counting only the reply", async () => {
        const database = await JournalDatabase.open("https://journal.example", 12, "alice");
        const rows = [
            [event(1, "agent:dev", "tool_output", { snippet: "Tests passed" }), "Tests passed", 0],
            [event(2, "agent:dev", "text", { body: "Status update", notice: {} }), "Status update", 0],
            [event(3, "agent:dev", "text", { body: "For another agent", from: "agent" }), "For another agent", 0],
            [event(4, "agent:dev", "text", { body: "All done" }), "All done", 1],
        ] as const;

        for (const [message, snippet, unread_count] of rows) {
            await database.applyJournal(message);
            expect((await database.conversations())[0]).toMatchObject({ last_ts: message.ts, snippet, unread_count });
        }

        await database.applyJournal(event(5, "user:alice", "read_marker", { up_to_seq: 0 }));
        expect((await database.conversations())[0]).toMatchObject({ unread_count: 1 });
        database.close();
    });

    it("counts a text with a missing payload", async () => {
        const database = await JournalDatabase.open("https://journal.example", 12, "alice");
        await database.applyJournal({ ...event(1, "agent:dev"), payload: null } as unknown as JournalEvent);
        expect((await database.conversations())[0]).toMatchObject({ unread_count: 1, snippet: "" });
        database.close();
    });

    it("records the last message's tool call for the plain-English sidebar preview", async () => {
        const database = await JournalDatabase.open("https://last-step.example", 12, "dan");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                },
            ],
        });
        await database.applyJournal(
            event(1, "agent:dev", "tool_output", { command: "pnpm tsc --noEmit", snippet: "error TS2322" }),
        );
        expect((await database.conversations())[0]).toMatchObject({
            snippet: "error TS2322",
            last_step: { tool: "Bash", input: { command: "pnpm tsc --noEmit" } },
        });
        await database.applyJournal(event(2, "agent:dev", "text", { body: "📖 /repo/a.ts" }));
        expect((await database.conversations())[0].last_step).toEqual({ tool: "Read", input: { path: "/repo/a.ts" } });
        await database.applyJournal(event(3, "agent:dev", "text", { body: "All done." }));
        expect((await database.conversations())[0].last_step).toBeUndefined();
        database.close();
    });

    it("keeps the recorded last step across a snapshot of the same state, and only then", async () => {
        const database = await JournalDatabase.open("https://last-step-snapshot.example", 12, "dan");
        const row = (last_seq: number, snippet: string, last_ts: number) => ({
            id: "c1",
            title: "Agent",
            session_state: "running",
            last_seq,
            unread_count: 0,
            snippet,
            created_at: 1,
            last_ts,
        });
        await database.replaceWithSnapshot({ seq: 0, conversations: [row(0, "", 1)] });
        await database.applyJournal(event(1, "agent:dev", "text", { body: "📖 /repo/a.ts" }));
        await database.replaceWithSnapshot({ seq: 1, conversations: [row(1, "📖 /repo/a.ts", 1_000)] });
        expect((await database.conversations())[0].last_step).toEqual({ tool: "Read", input: { path: "/repo/a.ts" } });
        // A newer message with the same snippet and time: the step is not carried over.
        await database.replaceWithSnapshot({ seq: 2, conversations: [row(2, "📖 /repo/a.ts", 1_000)] });
        expect((await database.conversations())[0].last_step).toBeUndefined();
        database.close();
    });

    it("keeps a room's membership from the snapshot and replaces it from a membership convo_meta", async () => {
        const database = await JournalDatabase.open("https://journal.example", 11, "alice");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Room",
                    session_state: "waiting",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                    participants: [3],
                    participant_convos: [],
                },
            ],
        });
        expect((await database.conversations())[0]).toMatchObject({ participants: [3], participant_convos: [] });

        await database.applyJournal(
            event(1, "journal", "convo_meta", { participants: [3, 4], participant_convos: ["a1", "", 7, "b1"] }),
        );
        expect((await database.conversations())[0]).toMatchObject({
            participants: [3, 4],
            participant_convos: ["a1", "b1"],
        });

        // A convo_meta without the keys (a rename) leaves the membership alone.
        await database.applyJournal(event(2, "journal", "convo_meta", { title: "Room 2" }));
        expect((await database.conversations())[0]).toMatchObject({
            title: "Room 2",
            participant_convos: ["a1", "b1"],
        });
        database.close();
    });

    it("fills in room membership once for a store that synced before it was kept", async () => {
        const database = await JournalDatabase.open("https://journal.example", 12, "alice");
        const row = (id: string, lastSeq: number, extra: Record<string, unknown> = {}) => ({
            id,
            title: id,
            session_state: "waiting",
            last_seq: lastSeq,
            unread_count: 0,
            snippet: "",
            created_at: 1,
            ...extra,
        });
        // An old store: rows without membership, and no record of the backfill.
        await database.replaceWithSnapshot({ seq: 5, conversations: [row("room", 5), row("solo", 5), row("live", 5)] });
        expect(await database.roomMembershipBackfillDue()).toBe(false);
        const idb = (database as unknown as { database: IDBDatabase }).database;
        await new Promise<void>((resolve, reject) => {
            const transaction = idb.transaction("meta", "readwrite");
            transaction.objectStore("meta").delete("room_membership_backfill_v1");
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
        });
        expect(await database.roomMembershipBackfillDue()).toBe(true);
        // "live" got newer membership from a frame after the snapshot below was taken.
        await database.applyJournal({
            ...event(6, "journal", "convo_meta", { participants: [1, 2], participant_convos: ["x", "y"] }),
            convo_id: "live",
        });

        await database.backfillRoomMembership({
            seq: 5,
            conversations: [
                row("room", 5, { participants: [1, 2], participant_convos: ["a", "b"] }),
                row("solo", 5),
                row("live", 5, { participants: [1], participant_convos: [] }),
                row("unknown", 5, { participants: [1], participant_convos: ["a"] }),
            ],
        });
        const byId = new Map((await database.conversations()).map((c) => [c.id, c]));
        expect(byId.get("room")).toMatchObject({ participants: [1, 2], participant_convos: ["a", "b"], last_seq: 5 });
        expect(byId.get("solo")?.participant_convos).toBeUndefined();
        expect(byId.get("live")?.participant_convos).toEqual(["x", "y"]);
        expect(byId.has("unknown")).toBe(false);
        expect(await database.roomMembershipBackfillDue()).toBe(false);
        database.close();
    });

    it("sets the snippet for a successful spawn without counting it as unread", async () => {
        const database = await JournalDatabase.open("https://journal.example", 10, "alice");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                },
            ],
        });

        await database.applyJournal(
            event(1, "journal", "spawn_outcome", { request_id: "spawn-1", outcome: "started", room_id: "r1" }),
        );

        expect((await database.conversations())[0]).toMatchObject({
            unread_count: 0,
            snippet: "🚀 Spawned session started",
        });
        database.close();
    });

    it("learns a live-born conversation's box and title from its convo_meta", async () => {
        const database = await JournalDatabase.open("https://journal.example", 11, "alice");
        await database.applyJournal(event(1, "agent:box-a", "session_status", { state: "running" }));
        expect((await database.conversations())[0].agent_device_id).toBeUndefined();

        await database.applyJournal(
            event(2, "agent:box-a", "convo_meta", {
                title: "Fix the build",
                parent_convo_id: null,
                agent_device_id: 4,
            }),
        );
        expect((await database.conversations())[0]).toMatchObject({ title: "Fix the build", agent_device_id: 4 });

        // A meta without a box (a membership change) leaves the known one alone.
        await database.applyJournal(event(3, "journal", "convo_meta", { participants: [] }));
        expect((await database.conversations())[0].agent_device_id).toBe(4);
        database.close();
    });

    it("keeps own messages unread-free and converges read markers", async () => {
        const database = await JournalDatabase.open("https://journal.example", 2, "alice");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                },
            ],
        });
        await database.applyJournal(event(1, "user:alice"));
        await database.applyJournal(event(2, "agent:dev"));
        await database.applyJournal(event(3, "user:alice", "read_marker", { convo_id: "c1", up_to_seq: 2 }));
        expect((await database.conversations())[0]).toMatchObject({ unread_count: 0, read_up_to_seq: 2 });
        database.close();
    });

    it("persists and reconciles the idempotent send outbox", async () => {
        const database = await JournalDatabase.open("https://journal.example", 3, "alice");
        await database.replaceWithSnapshot({ seq: 0, conversations: [] });
        await database.addToOutbox({ localId: "local-1", convoId: "c1", body: "ship it", createdAt: 10 });
        expect(await database.outbox("c1")).toHaveLength(1);
        await database.reconcileOwnMessage(event(1, "user:alice", "text", { body: "ship it", local_id: "local-1" }));
        expect(await database.outbox("c1")).toHaveLength(0);
        database.close();
    });

    it("preserves explicit file intent and unmarked audio rows across reopening", async () => {
        const database = await JournalDatabase.open("https://journal.example", 1, "alice");
        const recording = {
            localId: "voice-1",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file" as const,
            filename: "voice-note.webm",
            contentType: "audio/webm",
            blobRef: "media-1",
            attachState: "sending" as const,
        };
        const audioFile = {
            ...recording,
            localId: "audio-1",
            filename: "music.mp3",
            contentType: "audio/mpeg",
            asFile: true,
        };
        await database.addToOutbox(recording);
        await database.addToOutbox(audioFile);
        database.close();

        const reopened = await JournalDatabase.open("https://journal.example", 1, "alice");
        expect(await reopened.outbox("c1")).toEqual(expect.arrayContaining([recording, audioFile]));
        expect((await reopened.outbox("c1")).find((row) => row.localId === "voice-1")).not.toHaveProperty("asFile");
        reopened.close();
    });

    it("reconciles repeated messages by their exact mirrored local id", async () => {
        const database = await JournalDatabase.open("https://journal.example", 4, "alice");
        await database.replaceWithSnapshot({ seq: 0, conversations: [] });
        await database.addToOutbox({ localId: "local-1", convoId: "c1", body: "same", createdAt: 10 });
        await database.addToOutbox({ localId: "local-2", convoId: "c1", body: "same", createdAt: 11 });

        await database.reconcileOwnMessage(event(1, "user:alice", "text", { body: "same" }));
        expect((await database.outbox("c1")).map((message) => message.localId)).toEqual(["local-1", "local-2"]);

        await database.reconcileOwnMessage(event(1, "user:alice", "text", { body: "same", local_id: "local-2" }));
        expect((await database.outbox("c1")).map((message) => message.localId)).toEqual(["local-1"]);

        await database.reconcileOwnMessage(event(2, "user:alice", "text", { body: "same", local_id: "local-1" }));
        expect(await database.outbox("c1")).toHaveLength(0);
        database.close();
    });

    it("reconciles only the authenticated user's matching conversation and pending kind", async () => {
        const database = await JournalDatabase.open("https://journal.example", 6, "alice");
        await database.replaceWithSnapshot({ seq: 0, conversations: [] });
        await database.addToOutbox({ localId: "text-1", convoId: "c1", body: "same", createdAt: 10 });
        await database.addToOutbox({
            localId: "image-1",
            convoId: "c1",
            body: "",
            createdAt: 11,
            kind: "image",
            attachState: "sending",
            blobRef: "media-1",
        });

        await database.reconcileOwnMessage(event(1, "user:bob", "text", { body: "same", local_id: "text-1" }));
        await database.reconcileOwnMessage({
            ...event(2, "user:alice", "text", { body: "same", local_id: "text-1" }),
            convo_id: "c2",
        });
        await database.reconcileOwnMessage(event(3, "user:alice", "file", { local_id: "image-1" }));
        expect((await database.outbox()).map((message) => message.localId)).toEqual(["text-1", "image-1"]);

        expect(await database.reconcileOwnMessage(event(4, "user:alice", "image", { local_id: "image-1" }))).toBe(
            "image-1",
        );
        expect((await database.outbox()).map((message) => message.localId)).toEqual(["text-1"]);
        database.close();
    });

    it("clears a persisted sending row when its own event is present after snapshot history loads", async () => {
        const database = await JournalDatabase.open("https://journal.example", 8, "alice");
        await database.replaceWithSnapshot({
            seq: 10,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 10,
                    unread_count: 0,
                    snippet: "[image]",
                    created_at: 1,
                },
            ],
        });
        await database.addToOutbox({
            localId: "persisted-image",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "image",
            attachState: "sending",
            blobRef: "media-1",
        });
        await database.putHistory([
            event(10, "user:alice", "image", { local_id: "persisted-image", blob_ref: "media-1" }),
        ]);

        expect(await database.reconcilePersistedOwnMessages()).toEqual(["persisted-image"]);
        expect(await database.outbox()).toEqual([]);
        database.close();
    });

    it("clears a text row whose message is found among stored events, and leaves the others", async () => {
        const database = await JournalDatabase.open("https://journal.example", 7, "alice");
        await database.replaceWithSnapshot({ seq: 0, conversations: [] });
        const text = (localId: string, createdAt: number) => ({ localId, convoId: "c1", body: localId, createdAt });
        await database.addToOutbox(text("arrived", 1));
        await database.addToOutbox(text("still-waiting", 2));
        // Same id, but in another chat and from someone else: neither is this device's message.
        await database.addToOutbox({ ...text("other-chat", 3), convoId: "c2" });
        await database.addToOutbox(text("someone-else", 4));
        await database.putHistory([
            event(10, "user:alice", "text", { body: "arrived", local_id: "arrived" }),
            event(11, "user:alice", "text", { body: "other-chat", local_id: "other-chat" }),
            event(12, "user:bob", "text", { body: "someone-else", local_id: "someone-else" }),
        ]);

        expect(await database.reconcilePersistedOwnMessages()).toEqual(["arrived"]);
        expect((await database.outbox()).map((row) => row.localId)).toEqual([
            "still-waiting",
            "other-chat",
            "someone-else",
        ]);
        database.close();
    });

    it("durably deletes a dismissed attachment outbox row", async () => {
        const serverUrl = "https://journal.example";
        const userId = 7;
        const database = await JournalDatabase.open(serverUrl, userId, "alice");
        await database.replaceWithSnapshot({ seq: 0, conversations: [] });
        await database.addToOutbox({
            localId: "dismissed-file",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            attachState: "error",
            errorKind: "upload_failed",
        });

        await database.discardOutboxRow("dismissed-file", new Set());
        database.close();

        const reopened = await JournalDatabase.open(serverUrl, userId, "alice");
        expect(await reopened.outbox()).toEqual([]);
        reopened.close();
    });

    it("drops pending messages for conversations removed by a replacement snapshot", async () => {
        const database = await JournalDatabase.open("https://journal.example", 5, "alice");
        const conversation = {
            title: "Agent",
            session_state: "running",
            last_seq: 0,
            unread_count: 0,
            snippet: "",
            created_at: 1,
        };
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                { ...conversation, id: "c1" },
                { ...conversation, id: "removed" },
            ],
        });
        await database.addToOutbox({ localId: "keep", convoId: "c1", body: "valid", createdAt: 10 });
        await database.addToOutbox({ localId: "drop", convoId: "removed", body: "orphan", createdAt: 11 });

        await database.replaceWithSnapshot({ seq: 20, conversations: [{ ...conversation, id: "c1" }] });

        expect((await database.outbox()).map((message) => message.localId)).toEqual(["keep"]);
        database.close();
    });

    it("normalizes an existing legacy self-parent during snapshot replacement", async () => {
        const database = await JournalDatabase.open("https://journal.example", 9, "alice");
        const conversation = {
            id: "c1",
            title: "Agent",
            session_state: "running",
            last_seq: 0,
            unread_count: 0,
            snippet: "",
            created_at: 1,
            read_up_to_seq: 0,
            parent_convo_id: "c1",
        };
        const rawDatabase = (database as unknown as { database: IDBDatabase }).database;
        const seed = rawDatabase.transaction("conversations", "readwrite");
        seed.objectStore("conversations").put(conversation);
        await new Promise<void>((resolve, reject) => {
            seed.oncomplete = () => resolve();
            seed.onerror = () => reject(seed.error);
            seed.onabort = () => reject(seed.error);
        });

        await database.replaceWithSnapshot({ seq: 1, conversations: [{ ...conversation, parent_convo_id: null }] });

        expect((await database.conversations())[0]).toMatchObject({ id: "c1", parent_convo_id: null });
        database.close();
    });

    it("orders conversations by last activity, newest first, with last_seq as the tie-break", async () => {
        const database = await JournalDatabase.open("https://journal.example", 10, "alice");
        const base = { session_state: "running", unread_count: 0, snippet: "", created_at: 1 };
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                { ...base, id: "old", title: "Old", last_seq: 5, last_ts: 1_000 },
                { ...base, id: "newest", title: "Newest", last_seq: 9, last_ts: 3_000 },
                { ...base, id: "mid", title: "Mid", last_seq: 7, last_ts: 2_000 },
                { ...base, id: "mid-tie", title: "MidTie", last_seq: 8, last_ts: 2_000 },
            ],
        });

        const ordered = (await database.conversations()).map((conversation) => conversation.id);
        // newest last_ts first; the two 2_000 rows tie-break on higher last_seq (8 before 7)
        expect(ordered).toEqual(["newest", "mid-tie", "mid", "old"]);
        database.close();
    });
    it("carries the pinned digest and its change time from the snapshot into storage", async () => {
        const database = await JournalDatabase.open("https://journal.example", 20, "dan");
        const base = { session_state: "running", unread_count: 0, snippet: "", created_at: 1, last_seq: 0 };
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    ...base,
                    id: "c1",
                    title: "Digested",
                    summary: "\u2022 a\n\u2022 b",
                    summary_updated_at: 1_700_000_000_000,
                },
                // An older/upstream server sends neither field; the row must still validate.
                { ...base, id: "c2", title: "Legacy" },
            ],
        });

        const stored = await database.conversations();
        expect(stored.find((conversation) => conversation.id === "c1")).toMatchObject({
            summary: "\u2022 a\n\u2022 b",
            summary_updated_at: 1_700_000_000_000,
        });
        const legacy = stored.find((conversation) => conversation.id === "c2")!;
        expect(legacy.summary).toBeUndefined();
        expect(legacy.summary_updated_at).toBeUndefined();
        database.close();
    });

    it("applies, preserves and clears the pinned digest through convo_meta", async () => {
        const database = await JournalDatabase.open("https://journal.example", 21, "dan");
        await database.replaceWithSnapshot({
            seq: 0,
            conversations: [
                {
                    id: "c1",
                    title: "Agent",
                    session_state: "running",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    created_at: 1,
                },
            ],
        });
        const meta = (seq: number, payload: Record<string, unknown>): JournalEvent => ({
            kind: "journal",
            seq,
            convo_id: "c1",
            ts: seq * 1_000,
            sender: "agent:dev",
            type: "convo_meta",
            payload,
        });

        await database.applyJournal(meta(1, { summary: "\u2022 first", summary_updated_at: 1_700_000_000_000 }));
        expect((await database.conversations())[0]).toMatchObject({
            summary: "\u2022 first",
            summary_updated_at: 1_700_000_000_000,
        });

        // A summary-less variant (a membership change, a spawn room) must not erase it.
        await database.applyJournal(meta(2, { title: "Renamed" }));
        expect((await database.conversations())[0]).toMatchObject({
            title: "Renamed",
            summary: "\u2022 first",
            summary_updated_at: 1_700_000_000_000,
        });

        // New text with no usable timestamp drops the age to unknown rather than dating the
        // new digest by the one it replaced.
        await database.applyJournal(meta(3, { summary: "\u2022 first\n\u2022 second" }));
        expect((await database.conversations())[0]).toMatchObject({
            summary: "\u2022 first\n\u2022 second",
            summary_updated_at: 0,
        });

        // A re-send of the SAME text with no timestamp keeps whatever age is recorded.
        await database.applyJournal(
            meta(4, { summary: "\u2022 first\n\u2022 second", summary_updated_at: 1_700_000_050_000 }),
        );
        await database.applyJournal(meta(5, { summary: "\u2022 first\n\u2022 second" }));
        expect((await database.conversations())[0]).toMatchObject({ summary_updated_at: 1_700_000_050_000 });

        // A non-finite timestamp is not a timestamp; the text still applies.
        await database.applyJournal(meta(6, { summary: "\u2022 third", summary_updated_at: Number.NaN }));
        expect((await database.conversations())[0]).toMatchObject({
            summary: "\u2022 third",
            summary_updated_at: 0,
        });

        // An explicit empty string clears the surface.
        await database.applyJournal(meta(7, { summary: "", summary_updated_at: 1_700_000_100_000 }));
        expect((await database.conversations())[0]).toMatchObject({
            summary: "",
            summary_updated_at: 1_700_000_100_000,
        });
        database.close();
    });

    describe("expireToolLogs", () => {
        function liveLog(seq: number): JournalEvent {
            return {
                ...event(seq, "agent:dev", "tool_output", {
                    live_log: true,
                    snippet: `out${seq}`,
                    blob_ref: `b${seq}`,
                }),
                ts: Date.now(),
            };
        }

        async function storedEvents(database: JournalDatabase): Promise<JournalEvent[]> {
            const idb = (database as unknown as { database: IDBDatabase }).database;
            return new Promise((resolve, reject) => {
                const request = idb.transaction("events").objectStore("events").getAll();
                request.onsuccess = () => resolve(request.result as JournalEvent[]);
                request.onerror = () => reject(request.error);
            });
        }

        it("expires every stale live log across several short transactions", async () => {
            const database = await JournalDatabase.open("https://journal.example", 21, "alice");
            await database.replaceWithSnapshot({
                seq: 0,
                conversations: [
                    {
                        id: "c1",
                        title: "One",
                        session_state: "running",
                        last_seq: 0,
                        unread_count: 0,
                        snippet: "",
                        created_at: 1,
                    },
                ],
            });
            for (let seq = 1; seq <= 7; seq += 1) await database.applyJournal(liveLog(seq));
            await database.applyJournal(event(8, "agent:dev"));
            const idb = (database as unknown as { database: IDBDatabase }).database;
            const transaction = jest.spyOn(idb, "transaction");

            await database.expireToolLogs(Date.now() + TOOL_LOG_TTL_MS + 60_000, 3);

            // 8 rows in chunks of 3: three full chunks' worth of work, each its own transaction.
            expect(transaction.mock.calls.length).toBeGreaterThanOrEqual(3);
            const stored = await storedEvents(database);
            const logs = stored.filter((row) => row.type === "tool_output");
            expect(logs).toHaveLength(7);
            for (const row of logs) {
                expect(row.payload).toMatchObject({ expired: true, blob_ref: null });
                expect(row.payload.snippet).toBeUndefined();
            }
            expect(stored.find((row) => row.seq === 8)?.payload).toEqual({ body: "m8" });
            database.close();
        });

        it("leaves fresh live logs alone", async () => {
            const database = await JournalDatabase.open("https://journal.example", 22, "alice");
            await database.replaceWithSnapshot({
                seq: 0,
                conversations: [
                    {
                        id: "c1",
                        title: "One",
                        session_state: "running",
                        last_seq: 0,
                        unread_count: 0,
                        snippet: "",
                        created_at: 1,
                    },
                ],
            });
            await database.applyJournal(liveLog(1));

            await database.expireToolLogs(Date.now(), 2);

            const [row] = await storedEvents(database);
            expect(row.payload).toMatchObject({ live_log: true, snippet: "out1", blob_ref: "b1" });
            database.close();
        });

        it("finishes on an empty store", async () => {
            const database = await JournalDatabase.open("https://journal.example", 23, "alice");
            await expect(database.expireToolLogs(Date.now(), 2)).resolves.toBeUndefined();
            database.close();
        });
    });

    describe("queued attachments", () => {
        const SERVER = "https://journal.example";
        const queued = (localId: string, extra: Partial<PendingMessage> = {}): PendingMessage => ({
            localId,
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: `${localId}.bin`,
            blobRef: null,
            attachState: "uploading",
            ...extra,
        });
        const bytes = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer;
        const read = async (database: JournalDatabase, localId: string): Promise<number[] | undefined> => {
            const stored = await database.mediaBytes(localId);
            return stored && [...new Uint8Array(stored)];
        };
        const snapshotWith = (...ids: string[]) => ({
            seq: 0,
            conversations: ids.map((id) => ({
                id,
                title: id,
                session_state: "running",
                session_outcome: null,
                last_seq: 0,
                unread_count: 0,
                snippet: "",
                created_at: 1,
                parent_convo_id: null,
            })),
        });

        it("keeps a queued attachment and its bytes across a reload", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            await database.replaceWithSnapshot(snapshotWith("c1"));
            await database.queueMedia([{ message: queued("note", { caption: "listen" }), bytes: bytes(1, 2, 3) }]);
            database.close();

            const reopened = await JournalDatabase.open(SERVER, 7, "alice");
            expect(await reopened.outbox("c1")).toEqual([queued("note", { caption: "listen" })]);
            expect(await read(reopened, "note")).toEqual([1, 2, 3]);
            expect(await reopened.storedMediaIds()).toEqual(new Set(["note"]));
            reopened.close();
        });

        it("stores a batch whole or not at all", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            const unstorable = (() => undefined) as unknown as ArrayBuffer;

            await expect(
                database.queueMedia([
                    { message: queued("a"), bytes: bytes(1) },
                    { message: queued("b"), bytes: unstorable },
                ]),
            ).rejects.toBeDefined();

            expect(await database.outbox()).toEqual([]);
            expect(await database.storedMediaIds()).toEqual(new Set());
            database.close();
        });

        it("drops the bytes, and only the bytes, once the upload has an id", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            await database.queueMedia([{ message: queued("note"), bytes: bytes(1) }]);

            await database.markMediaUploaded(queued("note", { blobRef: "media-1", attachState: "sending" }));

            expect(await database.outbox()).toEqual([queued("note", { blobRef: "media-1", attachState: "sending" })]);
            expect(await database.mediaBytes("note")).toBeUndefined();
            database.close();
        });

        it("keeps the batch place and caption a discard gave the row while it uploaded", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            const place = (index: number, total: number) => ({ batch: { id: "batch", index, total } });
            const first = queued("a", { caption: "look", ...place(1, 2) });
            const second = queued("b", { createdAt: 2, ...place(2, 2) });
            await database.queueMedia([
                { message: first, bytes: bytes(1) },
                { message: second, bytes: bytes(2) },
            ]);

            expect(await database.discardOutboxRow("a", new Set())).toEqual(first);
            // `second` is the row as it was read before the discard.
            await database.markMediaUploaded({ ...second, blobRef: "media-2", attachState: "sending" });

            expect(await database.outbox()).toEqual([
                queued("b", { createdAt: 2, caption: "look", blobRef: "media-2", attachState: "sending" }),
            ]);
            database.close();
        });

        it("does not bring back a row discarded while it uploaded", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            await database.queueMedia([{ message: queued("note"), bytes: bytes(1) }]);
            await database.discardOutboxRow("note", new Set());

            await database.markMediaUploaded(queued("note", { blobRef: "media-1" }));
            await database.markMediaRefused(queued("note", { attachState: "error", errorKind: "upload_failed" }));

            expect(await database.outbox()).toEqual([]);
            database.close();
        });

        it("marks a failed upload, unless another tab has finished it", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            await database.queueMedia([
                { message: queued("refused"), bytes: bytes(1) },
                { message: queued("elsewhere", { createdAt: 2 }), bytes: bytes(2) },
            ]);
            const failed: Partial<PendingMessage> = { attachState: "error", errorKind: "upload_failed" };
            const uploaded = queued("elsewhere", { createdAt: 2, blobRef: "media-2", attachState: "sending" });
            await database.markMediaUploaded(uploaded);

            await database.markMediaRefused(queued("refused", failed));
            await database.markMediaRefused(queued("elsewhere", { createdAt: 2, ...failed }));

            expect(await database.outbox()).toEqual([queued("refused", failed), uploaded]);
            database.close();
        });

        it("discards two files of a batch at once, leaving the third on its own with the text", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            await database.queueMedia(
                ["a", "b", "c"].map((id, index) => ({
                    message: queued(id, {
                        createdAt: index + 1,
                        batch: { id: "batch", index: index + 1, total: 3 },
                        ...(index === 0 ? { caption: "look" } : {}),
                    }),
                    bytes: bytes(index),
                })),
            );

            await Promise.all([database.discardOutboxRow("a", new Set()), database.discardOutboxRow("b", new Set())]);

            expect(await database.outbox()).toEqual([queued("c", { createdAt: 3, caption: "look" })]);
            expect(await database.storedMediaIds()).toEqual(new Set(["c"]));
            database.close();
        });

        it("leaves the tags of a batch that has started to go", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            const second = queued("b", { createdAt: 2, batch: { id: "batch", index: 2, total: 2 } });
            await database.queueMedia([
                { message: queued("a", { batch: { id: "batch", index: 1, total: 2 } }), bytes: bytes(1) },
                { message: second, bytes: bytes(2) },
            ]);

            await database.discardOutboxRow("a", new Set(["b"]));

            expect(await database.outbox()).toEqual([second]);
            database.close();
        });

        it("removes the bytes with the row: on its own echo, on discard, with its conversation and at sign-out", async () => {
            const database = await JournalDatabase.open(SERVER, 7, "alice");
            await database.replaceWithSnapshot(snapshotWith("c1", "c2"));
            await database.queueMedia([
                { message: queued("echoed", { blobRef: "media-1", attachState: "sending" }), bytes: bytes(1) },
                { message: queued("discarded"), bytes: bytes(2) },
                { message: queued("orphaned", { convoId: "c2" }), bytes: bytes(3) },
                { message: queued("kept"), bytes: bytes(4) },
            ]);

            await database.reconcileOwnMessage(
                event(1, "user:alice", "file", { local_id: "echoed", blob_ref: "media-1" }),
            );
            await database.discardOutboxRow("discarded", new Set());
            // A resync that no longer lists the conversation takes its queued rows with it.
            await database.replaceWithSnapshot(snapshotWith("c1"));

            expect((await database.outbox()).map((message) => message.localId)).toEqual(["kept"]);
            expect(await database.storedMediaIds()).toEqual(new Set(["kept"]));

            await database.reset();
            expect(await database.storedMediaIds()).toEqual(new Set());
            database.close();
        });

        it("says so when a tab on an older version holds the store, and opens once that tab is gone", async () => {
            const older = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(`matron-journal:${SERVER}:10`, 1);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            await expect(JournalDatabase.open(SERVER, 10, "alice")).rejects.toThrow("Matron is open in another tab");
            older.close();
            await new Promise((resolve) => setTimeout(resolve, 20));

            const database = await JournalDatabase.open(SERVER, 10, "alice");
            expect(await database.outbox()).toEqual([]);
            database.close();
        });

        it("opens a store made before attachments were queued, keeping its outbox", async () => {
            // The first version of the store: no place for attachment bytes.
            const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(`matron-journal:${SERVER}:9`, 1);
                request.onupgradeneeded = () => {
                    const db = request.result;
                    db.createObjectStore("meta");
                    db.createObjectStore("conversations", { keyPath: "id" });
                    const events = db.createObjectStore("events", { keyPath: ["convo_id", "seq"] });
                    events.createIndex("byConversation", "convo_id", { unique: false });
                    const outbox = db.createObjectStore("outbox", { keyPath: "localId" });
                    outbox.createIndex("byConversation", "convoId", { unique: false });
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const write = legacy.transaction("outbox", "readwrite");
            write.objectStore("outbox").put({ localId: "typed", convoId: "c1", body: "hello", createdAt: 1 });
            await new Promise<void>((resolve) => (write.oncomplete = () => resolve()));
            legacy.close();

            const database = await JournalDatabase.open(SERVER, 9, "alice");
            expect(await database.outbox()).toEqual([{ localId: "typed", convoId: "c1", body: "hello", createdAt: 1 }]);
            await database.queueMedia([{ message: queued("note"), bytes: bytes(5) }]);
            expect(await read(database, "note")).toEqual([5]);
            database.close();
        });
    });
});
