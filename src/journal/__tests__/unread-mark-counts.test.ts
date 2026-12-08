/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { MatronJournalClient, unreadStore } from "../client";
import { effectiveUnread } from "../conversation-flags";
import { JournalDatabase } from "../database";
import type { ClientState, Conversation, JournalControlFrame, JournalEvent, ServerFrame, Session } from "../types";
import { readSince, writeSince } from "../server-archive";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

type Internals = {
    state: ClientState;
    database?: JournalDatabase;
    api: { setSynced: jest.Mock };
    onJournal: { archive?: boolean; unread_marks?: boolean };
    handleFrame(frame: ServerFrame): Promise<void>;
    refreshConversations(): Promise<void>;
    countsMark: (id: string) => boolean;
    applyHelloSynced(name: "unread_marks", hello: JournalControlFrame): Promise<void>;
    sendSynced(name: "unread_marks", conversationId: string, on: boolean): Promise<void>;
    sessionGen: number;
};

const readMarker = (seq: number, sender: string): JournalEvent => ({
    kind: "journal",
    seq,
    convo_id: "x",
    ts: seq * 1_000,
    sender,
    type: "read_marker",
    payload: { up_to_seq: seq - 1 },
});

const agentText = (seq: number): JournalEvent => ({
    kind: "journal",
    seq,
    convo_id: "x",
    ts: seq * 1_000,
    sender: "agent:test",
    type: "text",
    payload: { body: `m${seq}` },
});

beforeAll(() => {
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    localStorage.clear();
});

// A journal that counts a marked chat with nothing unread as 1 sends `unread_count` with each change.
async function markedChat(): Promise<{ c: MatronJournalClient; i: Internals; x: () => Conversation }> {
    const db = await JournalDatabase.open(SESSION.serverUrl, SESSION.userId, SESSION.username);
    await db.replaceWithSnapshot({
        seq: 5,
        conversations: [
            { id: "x", title: "x", last_seq: 5, unread_count: 1, read_up_to_seq: 5, created_at: 1 } as Conversation,
        ],
    });
    const c = new MatronJournalClient();
    const i = c as unknown as Internals;
    unreadStore.write(SESSION, new Set(["x"]));
    writeSince("unread_marks", SESSION, 1);
    i.state = { ...c.getSnapshot(), phase: "signed-in", session: SESSION, unreadOverrideIds: new Set(["x"]) };
    i.database = db;
    db.marked = i.countsMark;
    i.api = { setSynced: jest.fn().mockResolvedValue({ changes: [] }) };
    await i.refreshConversations();
    const x = (): Conversation => i.state.conversations.find((conversation) => conversation.id === "x")!;
    return { c, i, x };
}

describe("unread counts from marked-unread changes", () => {
    it("a clear from another device takes the journal's count, and a new message counts from there", async () => {
        const { i, x } = await markedChat();
        expect(x().unread_count).toBe(1);
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: false, unread_count: 0 }],
            at: 2,
        });
        expect(x().unread_count).toBe(0);
        expect(effectiveUnread(x(), i.state.unreadOverrideIds)).toBe(false);
        await i.database!.applyJournal(agentText(6));
        await i.refreshConversations();
        expect(x().unread_count).toBe(1);
    });

    it("this device's own mark takes its count from the live frame, not from a late answer", async () => {
        const { c, i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: false, unread_count: 0 }],
            at: 2,
        });
        let answer!: (value: unknown) => void;
        i.api.setSynced.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        c.markConversationUnread("x");
        expect(i.api.setSynced).toHaveBeenCalledWith("unread_marks", ["x"], true);
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }],
            at: 3,
        });
        await i.handleFrame(agentText(6));
        await i.handleFrame(agentText(7));
        expect(x().unread_count).toBe(2);
        answer({ changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }] });
        for (let tick = 0; tick < 5; tick++) await new Promise((resolve) => setTimeout(resolve, 0));
        expect(x().unread_count).toBe(2);
    });

    it("an older journal's change without a count leaves the count alone", async () => {
        const { i, x } = await markedChat();
        await i.handleFrame({ kind: "unread_marks", changes: [{ convo_id: "x", marked_unread: false }], at: 2 });
        expect(i.state.unreadOverrideIds.has("x")).toBe(false);
        expect(x().unread_count).toBe(1);
    });

    it("a bridge's read marker keeps a synced mark's count of 1; the user's own read marker clears it", async () => {
        const { i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.handleFrame(agentText(6));
        await i.handleFrame(readMarker(7, "agent:bridge"));
        expect(x().unread_count).toBe(1);
        await i.handleFrame(readMarker(8, "user:alice"));
        expect(x().unread_count).toBe(0);
    });

    it("without mark sync, a bridge's read marker counts only the messages", async () => {
        const { i, x } = await markedChat();
        await i.handleFrame(readMarker(6, "agent:bridge"));
        expect(x().unread_count).toBe(0);
    });

    it("the first message after a synced mark's own count takes its place; later ones count", async () => {
        const { i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.handleFrame(agentText(6));
        expect(x().unread_count).toBe(1);
        await i.handleFrame(agentText(7));
        expect(x().unread_count).toBe(2);
    });

    it("a mark on a chat with a real unread message adds nothing, so the next message counts", async () => {
        const { i, x } = await markedChat();
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: false, unread_count: 0 }],
            at: 2,
        });
        await i.handleFrame(agentText(6));
        i.onJournal.unread_marks = true;
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }],
            at: 3,
        });
        expect(x().unread_count).toBe(1);
        await i.handleFrame(agentText(7));
        expect(x().unread_count).toBe(2);
    });

    it("a resync snapshot takes a synced mark's lone count as the mark's own", async () => {
        const { i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.database!.replaceWithSnapshot({
            seq: 9,
            conversations: [{ id: "x", title: "x", last_seq: 9, unread_count: 1, created_at: 1 } as Conversation],
        });
        await i.database!.putHistory([agentText(3)]);
        await i.handleFrame(agentText(10));
        expect(x().unread_count).toBe(1);
    });

    it("a count-only change leaves a snapshot's unknown read point unknown for a later mark", async () => {
        const { i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.database!.replaceWithSnapshot({
            seq: 9,
            conversations: [{ id: "x", title: "x", last_seq: 9, unread_count: 0, created_at: 1 } as Conversation],
        });
        await i.database!.putHistory([agentText(3)]);
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: false, unread_count: 0 }],
            at: 5,
        });
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }],
            at: 6,
        });
        await i.handleFrame(agentText(10));
        expect(x().unread_count).toBe(1);
    });

    it("a clear on a snapshot's unknown read point reads up to the end, so a later real unread still counts", async () => {
        const { i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.database!.replaceWithSnapshot({
            seq: 9,
            conversations: [{ id: "x", title: "x", last_seq: 9, unread_count: 2, created_at: 1 } as Conversation],
        });
        await i.database!.putHistory([agentText(3)]);
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: false, unread_count: 0 }],
            at: 5,
        });
        await i.handleFrame(agentText(10));
        expect(x().unread_count).toBe(1);
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }],
            at: 6,
        });
        await i.handleFrame(agentText(11));
        expect(x().unread_count).toBe(2);
    });

    it("history fetched ahead of the replay does not count before its rows are applied", async () => {
        const { i, x } = await markedChat();
        i.onJournal.unread_marks = true;
        await i.database!.putHistory([agentText(6), agentText(7)]);
        await i.handleFrame(agentText(6));
        expect(x().unread_count).toBe(1);
        await i.handleFrame(agentText(7));
        expect(x().unread_count).toBe(2);
    });

    it("a hello's marks are adopted before any wait, so a read sent on connect sees them", async () => {
        const { i, x } = await markedChat();
        i.state = { ...i.state, unreadOverrideIds: new Set() };
        const hello = {
            seq: 5,
            unread_marks: { changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }], at: 4 },
        } as unknown as JournalControlFrame;
        const done = i.applyHelloSynced("unread_marks", hello);
        expect(i.state.unreadOverrideIds.has("x")).toBe(true);
        await done;
        expect(x().unread_count).toBe(1);
    });

    it("on first sign-in, a hello's lone count for a mark is taken as the mark's own", async () => {
        const { i, x } = await markedChat();
        i.state = { ...i.state, unreadOverrideIds: new Set() };
        localStorage.clear();
        await i.database!.replaceWithSnapshot({
            seq: 5,
            conversations: [{ id: "x", title: "x", last_seq: 5, unread_count: 1, created_at: 1 } as Conversation],
        });
        await i.database!.putHistory([agentText(3)]);
        await i.applyHelloSynced("unread_marks", {
            seq: 5,
            unread_marks: { changes: [{ convo_id: "x", marked_unread: true, unread_count: 1 }], at: 4 },
        } as unknown as JournalControlFrame);
        await i.handleFrame(agentText(6));
        expect(x().unread_count).toBe(1);
    });

    it("a hello whose session ends while the cursor is read applies no counts", async () => {
        const { i, x } = await markedChat();
        let cursor!: (seq: number) => void;
        jest.spyOn(i.database!, "cursor").mockReturnValue(new Promise((resolve) => (cursor = resolve)));
        const done = i.applyHelloSynced("unread_marks", {
            seq: 5,
            unread_marks: { changes: [{ convo_id: "x", marked_unread: false, unread_count: 0 }], at: 4 },
        } as unknown as JournalControlFrame);
        i.sessionGen += 1; // A new sign-in, as startSession does.
        cursor(5);
        await done;
        expect(x().unread_count).toBe(1);
    });

    it("a first-sync carry-over sends no further batch once its session has ended", async () => {
        const { i } = await markedChat();
        localStorage.clear();
        const ids = Array.from({ length: 501 }, (_, n) => `c${n}`);
        unreadStore.write(SESSION, new Set(ids));
        i.api.setSynced.mockImplementation(async () => {
            i.sessionGen += 1; // A new sign-in, as startSession does.
            return { changes: [] };
        });
        await i.applyHelloSynced("unread_marks", {
            seq: 5,
            unread_marks: { changes: [], at: 4 },
        } as unknown as JournalControlFrame);
        expect(i.api.setSynced).toHaveBeenCalledTimes(1);
    });

    it("a sign-out stops a first-sync carry-over while the local data is still being cleared", async () => {
        const { c, i } = await markedChat();
        localStorage.clear();
        unreadStore.write(SESSION, new Set(Array.from({ length: 501 }, (_, n) => `c${n}`)));
        jest.spyOn(i.database!, "reset").mockReturnValue(new Promise(() => {}));
        i.api.setSynced.mockImplementation(async () => {
            void c.logout();
            return { changes: [] };
        });
        await i.applyHelloSynced("unread_marks", {
            seq: 5,
            unread_marks: { changes: [], at: 4 },
        } as unknown as JournalControlFrame);
        expect(i.api.setSynced).toHaveBeenCalledTimes(1);
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
    });

    it("a sign-out stops a queued Mark unread choice while the local data is still being cleared", async () => {
        const { c, i } = await markedChat();
        i.onJournal.unread_marks = true;
        jest.spyOn(i.database!, "reset").mockReturnValue(new Promise(() => {}));
        let answer!: (value: unknown) => void;
        i.api.setSynced.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const sending = i.sendSynced("unread_marks", "y", true);
        void i.sendSynced("unread_marks", "y", false);
        void c.logout();
        answer({ changes: [] });
        await sending;
        expect(i.api.setSynced).toHaveBeenCalledTimes(1);
    });

    it("a chat that began live keeps its read point when another device marks it", async () => {
        const { i } = await markedChat();
        i.onJournal.unread_marks = true;
        const z = (): Conversation => i.state.conversations.find((conversation) => conversation.id === "z")!;
        await i.handleFrame({ ...agentText(6), convo_id: "z" });
        expect(z().unread_count).toBe(1);
        await i.handleFrame({
            kind: "unread_marks",
            changes: [{ convo_id: "z", marked_unread: true, unread_count: 1 }],
            at: 3,
        });
        await i.handleFrame({ ...agentText(7), convo_id: "z" });
        expect(z().unread_count).toBe(2);
    });
});
