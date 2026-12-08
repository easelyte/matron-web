/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextEncoder as NodeTextEncoder } from "node:util";

import { MatronJournalClient, unreadStore } from "../client";
import { JournalConnection } from "../connection";
import { parseIdDelta, readSince, writeSince } from "../server-archive";
import type { ClientState, Conversation, JournalControlFrame, ServerFrame, Session } from "../types";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

beforeAll(() => {
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});
beforeEach(() => localStorage.clear());

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("marked-unread deltas", () => {
    it("parses marked_unread changes and keeps the cursor apart from the archive's", () => {
        expect(
            parseIdDelta({
                changes: [
                    { convo_id: "a", marked_unread: true },
                    { convo_id: "b", marked_unread: false },
                    { convo_id: "c" },
                    { convo_id: "", marked_unread: true },
                ],
                at: 7,
            }),
        ).toEqual({
            changes: [
                { convo_id: "a", on: true },
                { convo_id: "b", on: false },
            ],
            at: 7,
        });
        writeSince("unread_marks", SESSION, 3);
        expect(readSince("unread_marks", SESSION)).toBe(3);
        expect(readSince("archive", SESSION)).toBeUndefined();
    });
});

describe("hello asks for marked-unread changes", () => {
    class FakeSocket {
        public static OPEN = 1;
        public static last?: FakeSocket;
        public readyState = 0;
        public sent: Record<string, unknown>[] = [];
        public onopen?: () => void;
        public constructor() {
            FakeSocket.last = this;
        }
        public send(data: string): void {
            this.sent.push(JSON.parse(data));
        }
        public close(): void {}
    }

    it("sends each set's cursor as `<name>_since`", async () => {
        const saved = globalThis.WebSocket;
        (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;
        try {
            const connection = new JournalConnection(SESSION.serverUrl, SESSION.token, {
                cursor: jest.fn().mockResolvedValue(4),
                helloSince: () => ({ archive_since: 0, unread_marks_since: 12 }),
                onFrame: jest.fn(),
                onReady: jest.fn(),
                onSnapshotRequired: jest.fn(),
                onRevoked: jest.fn(),
                onState: jest.fn(),
            });
            connection.start();
            const socket = FakeSocket.last!;
            socket.readyState = FakeSocket.OPEN;
            socket.onopen?.();
            await flush();
            expect(socket.sent[0]).toMatchObject({
                op: "hello",
                token: "t",
                cursor: 4,
                archive_since: 0,
                unread_marks_since: 12,
            });
            connection.stop();
        } finally {
            (globalThis as { WebSocket: unknown }).WebSocket = saved;
        }
    });
});

type Internals = {
    state: ClientState;
    api: { setSynced: jest.Mock };
    onJournal: { archive: boolean; unread_marks: boolean };
    applyHelloSynced(name: "archive" | "unread_marks", hello: JournalControlFrame): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
    scheduleRead(conversationId: string, upToSeq: number, delay?: number): void;
    readHighWater: Map<string, number>;
    database?: unknown;
    connection?: unknown;
    refreshConversations(): Promise<void>;
    clearUnreadOverride(id: string, quiet?: boolean): boolean;
    sessionGen: number;
};

const convo = (id: string): Conversation => ({ id, title: id, unread_count: 0, last_seq: 1 }) as Conversation;

function client(marked: string[] = []): { c: MatronJournalClient; i: Internals } {
    const c = new MatronJournalClient();
    const i = c as unknown as Internals;
    unreadStore.write(SESSION, new Set(marked));
    i.state = {
        ...c.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [convo("a"), convo("b"), convo("x")],
        unreadOverrideIds: new Set(marked),
    };
    i.api = { setSynced: jest.fn().mockResolvedValue({ changes: [] }) };
    return { c, i };
}

const hello = (unreadMarks: unknown): JournalControlFrame => ({
    kind: "control",
    op: "hello_ok",
    unread_marks: unreadMarks,
});
const marked = (i: Internals): string[] => [...i.state.unreadOverrideIds].sort();

describe("journal-synced marked unread in the client", () => {
    it("first sync: adopts the journal's marks, carries local-only marks over once, then stores the cursor", async () => {
        const { i } = client(["local", "both"]);
        await i.applyHelloSynced(
            "unread_marks",
            hello({
                changes: [
                    { convo_id: "both", marked_unread: true },
                    { convo_id: "remote", marked_unread: true },
                ],
                at: 5,
            }),
        );
        expect(marked(i)).toEqual(["both", "local", "remote"]);
        expect(i.api.setSynced).toHaveBeenCalledWith("unread_marks", ["local"], true);
        expect(readSince("unread_marks", SESSION)).toBe(5);
        expect([...unreadStore.read(SESSION).ids].sort()).toEqual(["both", "local", "remote"]);
    });

    it("first sync: a failed carry-over leaves the cursor unset, so it is tried again", async () => {
        const { i } = client(["local"]);
        i.api.setSynced.mockRejectedValue(new Error("offline"));
        await i.applyHelloSynced("unread_marks", hello({ changes: [], at: 0 }));
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
        expect(marked(i)).toEqual(["local"]);
    });

    it("hello_ok changes and live frames apply and advance the cursor, without writing back", async () => {
        writeSince("unread_marks", SESSION, 10);
        const { i } = client(["a"]);
        await i.applyHelloSynced(
            "unread_marks",
            hello({
                changes: [
                    { convo_id: "a", marked_unread: false },
                    { convo_id: "b", marked_unread: true },
                ],
                at: 20,
            }),
        );
        expect(marked(i)).toEqual(["b"]);
        expect(readSince("unread_marks", SESSION)).toBe(20);
        await i.handleFrame({ kind: "unread_marks", changes: [{ convo_id: "b", marked_unread: false }], at: 30 });
        expect(marked(i)).toEqual([]);
        expect(readSince("unread_marks", SESSION)).toBe(30);
        expect(unreadStore.read(SESSION).ids.size).toBe(0);
        expect(i.api.setSynced).not.toHaveBeenCalled();
    });

    it("a mark from another device leaves the open chat open", async () => {
        writeSince("unread_marks", SESSION, 1);
        const { i } = client([]);
        i.state = { ...i.state, selectedConversationId: "a" };
        await i.handleFrame({ kind: "unread_marks", changes: [{ convo_id: "a", marked_unread: true }], at: 2 });
        expect(marked(i)).toEqual(["a"]);
        expect(i.state.selectedConversationId).toBe("a");
    });

    it("Mark unread and Mark read are sent to a syncing journal", async () => {
        writeSince("unread_marks", SESSION, 1);
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        c.markConversationUnread("x");
        expect(marked(i)).toEqual(["x"]);
        expect(i.api.setSynced).toHaveBeenLastCalledWith("unread_marks", ["x"], true);
        await flush();
        c.markConversationRead("x");
        expect(marked(i)).toEqual([]);
        expect(i.api.setSynced).toHaveBeenLastCalledWith("unread_marks", ["x"], false);
        await flush();
        // Reading a chat that was not marked sends nothing.
        c.markConversationRead("a");
        expect(i.api.setSynced).toHaveBeenCalledTimes(2);
    });

    it("a refused mark is put back with an error", async () => {
        writeSince("unread_marks", SESSION, 1);
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        i.api.setSynced.mockRejectedValueOnce(new Error("nope"));
        c.markConversationUnread("x");
        await flush();
        expect(marked(i)).toEqual([]);
        expect(unreadStore.read(SESSION).ids.size).toBe(0);
        expect(i.state.controlError).toBe("Couldn't mark unread: nope");
    });

    it("an older journal (no unread_marks in hello_ok) keeps marks on this device only", async () => {
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        await i.applyHelloSynced("unread_marks", hello(undefined));
        expect(i.onJournal.unread_marks).toBe(false);
        c.markConversationUnread("x");
        expect(marked(i)).toEqual(["x"]);
        expect(unreadStore.read(SESSION).ids.has("x")).toBe(true);
        c.markConversationRead("x");
        expect(marked(i)).toEqual([]);
        expect(i.api.setSynced).not.toHaveBeenCalled();
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
    });

    it("the archive and marked unread sync independently", async () => {
        const { i } = client([]);
        await i.applyHelloSynced("archive", { kind: "control", op: "hello_ok", archive: { changes: [], at: 4 } });
        await i.applyHelloSynced("unread_marks", hello(undefined));
        expect(i.onJournal).toEqual({ archive: true, unread_marks: false });
        expect(readSince("archive", SESSION)).toBe(4);
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
    });

    it("an implicit clear (opening the chat) that the journal refuses stays cleared, without an error", async () => {
        writeSince("unread_marks", SESSION, 1);
        const { i } = client(["x"]);
        i.onJournal.unread_marks = true;
        i.api.setSynced.mockRejectedValueOnce(new Error("offline"));
        // selectConversation clears the mark this way.
        i.clearUnreadOverride("x", true);
        await flush();
        expect(i.api.setSynced).toHaveBeenCalledWith("unread_marks", ["x"], false);
        expect(marked(i)).toEqual([]);
        expect(i.state.controlError).toBeUndefined();
    });

    it("an explicit Mark read that the journal refuses also stays cleared, without an error", async () => {
        writeSince("unread_marks", SESSION, 1);
        const { c, i } = client(["x"]);
        i.onJournal.unread_marks = true;
        i.api.setSynced.mockRejectedValueOnce(new Error("nope"));
        c.markConversationRead("x");
        await flush();
        expect(marked(i)).toEqual([]);
        expect(i.state.controlError).toBeUndefined();
    });

    it("first sync: a mark the journal has cleared is not carried over", async () => {
        const { i } = client(["cleared", "local"]);
        await i.applyHelloSynced(
            "unread_marks",
            hello({ changes: [{ convo_id: "cleared", marked_unread: false }], at: 6 }),
        );
        expect(marked(i)).toEqual(["local"]);
        expect(i.api.setSynced).toHaveBeenCalledWith("unread_marks", ["local"], true);
        expect(i.api.setSynced).toHaveBeenCalledTimes(1);
    });
});

describe("no read marker for a chat marked unread", () => {
    afterEach(() => jest.useRealTimers());

    function reading(marks: string[] = []): { c: MatronJournalClient; i: Internals; send: jest.Mock } {
        const { c, i } = client(marks);
        const send = jest.fn(() => true);
        i.connection = { send };
        i.database = { markLocallyRead: jest.fn().mockResolvedValue(undefined) };
        i.refreshConversations = jest.fn().mockResolvedValue(undefined);
        i.state = { ...i.state, selectedConversationId: "x" };
        return { c, i, send };
    }
    const readMarkers = (send: jest.Mock): unknown[] =>
        send.mock.calls.map(([op]) => op).filter((op) => op.op === "read_marker");

    it("Mark unread inside the read timer's window drops the pending read", async () => {
        jest.useFakeTimers();
        const { c, i, send } = reading();
        i.scheduleRead("x", 5);
        c.markConversationUnread("x");
        await jest.runAllTimersAsync();
        expect(readMarkers(send)).toEqual([]);
        expect(i.readHighWater.has("x")).toBe(false);
    });

    it("a new message in the open, marked chat sends no read marker; opening it again resumes reads", async () => {
        jest.useFakeTimers();
        const { c, i, send } = reading();
        c.markConversationUnread("x");
        i.scheduleRead("x", 6);
        await jest.runAllTimersAsync();
        expect(readMarkers(send)).toEqual([]);
        c.markConversationRead("x");
        i.scheduleRead("x", 7, 0);
        await jest.runAllTimersAsync();
        expect(readMarkers(send)).toEqual([{ op: "read_marker", convo_id: "x", up_to_seq: 7 }]);
    });

    it("Mark read's read is held again when another device marks the chat before it goes out", async () => {
        jest.useFakeTimers();
        const { c, i, send } = reading(["x"]);
        i.state = { ...i.state, conversations: [{ ...convo("x"), unread_count: 1, last_seq: 7 }] };
        c.markConversationRead("x");
        await i.handleFrame({ kind: "unread_marks", changes: [{ convo_id: "x", marked_unread: true }], at: 2 });
        await jest.runAllTimersAsync();
        expect(readMarkers(send)).toEqual([]);
    });
});

describe("synced-set writes in edge cases", () => {
    const pending = (): { promise: Promise<unknown>; release: () => void; fail: () => void } => {
        let release!: () => void;
        let fail!: () => void;
        const promise = new Promise((resolve, reject) => {
            release = () => resolve({ changes: [] });
            fail = () => reject(new Error("nope"));
        });
        return { promise, release, fail };
    };

    it("a local mark after an unsaved journal change keeps that change", async () => {
        writeSince("unread_marks", SESSION, 1);
        const { c, i } = client([]);
        const write = jest.spyOn(unreadStore, "write").mockImplementationOnce(() => {
            throw new Error("quota");
        });
        await i.handleFrame({ kind: "unread_marks", changes: [{ convo_id: "a", marked_unread: true }], at: 2 });
        write.mockRestore();
        expect(readSince("unread_marks", SESSION)).toBe(1);
        c.markConversationUnread("b");
        expect([...unreadStore.read(SESSION).ids].sort()).toEqual(["a", "b"]);
    });

    it("a refused write follows the latest choice's policy: a quiet clear stays cleared", async () => {
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        const first = pending();
        i.api.setSynced.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error("offline"));
        c.markConversationUnread("x");
        i.clearUnreadOverride("x", true);
        first.release();
        await flush();
        expect(i.api.setSynced).toHaveBeenLastCalledWith("unread_marks", ["x"], false);
        expect(marked(i)).toEqual([]);
        expect(i.state.controlError).toBeUndefined();
    });

    it("a refused write follows the latest choice's policy: an explicit mark is put back", async () => {
        const { c, i } = client(["x"]);
        i.onJournal.unread_marks = true;
        const first = pending();
        i.api.setSynced.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error("nope"));
        i.clearUnreadOverride("x", true);
        c.markConversationUnread("x");
        first.release();
        await flush();
        expect(marked(i)).toEqual([]);
        expect(i.state.controlError).toBe("Couldn't mark unread: nope");
    });

    it("after signing in again, a choice goes out through the new session even while an old write is in flight", async () => {
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        const old = pending();
        const oldApi = i.api;
        oldApi.setSynced.mockReturnValueOnce(old.promise);
        c.markConversationUnread("x");
        i.sessionGen += 1;
        i.api = { setSynced: jest.fn().mockResolvedValue({ changes: [] }) };
        i.state = { ...i.state, session: { ...SESSION } };
        c.markConversationRead("x");
        expect(i.api.setSynced).toHaveBeenCalledWith("unread_marks", ["x"], false);
        old.fail();
        await flush();
        expect(oldApi.setSynced).toHaveBeenCalledTimes(1);
        expect(marked(i)).toEqual([]);
    });

    it("first sync: an unreadable local set is left alone and the cursor stays unset", async () => {
        const { i } = client(["local"]);
        const read = jest.spyOn(unreadStore, "read").mockReturnValueOnce({ ids: new Set(), ok: false });
        await i.applyHelloSynced("unread_marks", hello({ changes: [{ convo_id: "r", marked_unread: true }], at: 3 }));
        read.mockRestore();
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
        expect(i.api.setSynced).not.toHaveBeenCalled();
        expect([...unreadStore.read(SESSION).ids]).toEqual(["local"]);
    });

    it("first sync: a mark cleared while the carry-over runs is not sent back", async () => {
        const ids = Array.from({ length: 501 }, (_, n) => `c${n}`);
        const { i } = client(ids);
        const first = pending();
        i.api.setSynced.mockReturnValueOnce(first.promise);
        const sync = i.applyHelloSynced("unread_marks", hello({ changes: [], at: 4 }));
        await flush();
        i.clearUnreadOverride("c500", true);
        first.release();
        await sync;
        await flush();
        const calls = i.api.setSynced.mock.calls;
        expect(calls.map(([, batch, on]) => [batch.length, on])).toEqual([
            [500, true],
            [1, false],
        ]);
        expect(readSince("unread_marks", SESSION)).toBe(4);
    });

    it("a refused clear makes the next hello ask for the whole set, which brings the journal's mark back", async () => {
        writeSince("unread_marks", SESSION, 10);
        const { i } = client(["x"]);
        i.onJournal.unread_marks = true;
        i.api.setSynced.mockRejectedValueOnce(new Error("offline"));
        i.clearUnreadOverride("x");
        await flush();
        expect(marked(i)).toEqual([]);
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
        await i.applyHelloSynced("unread_marks", hello({ changes: [{ convo_id: "x", marked_unread: true }], at: 12 }));
        expect(marked(i)).toEqual(["x"]);
        expect(i.api.setSynced).toHaveBeenCalledTimes(1);
        expect(readSince("unread_marks", SESSION)).toBe(12);
    });

    it("a choice queued before signing out is not sent through the old session", async () => {
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        const first = pending();
        const oldApi = i.api;
        oldApi.setSynced.mockReturnValueOnce(first.promise);
        c.markConversationUnread("x");
        c.markConversationRead("x");
        i.sessionGen += 1;
        i.api = { setSynced: jest.fn().mockResolvedValue({ changes: [] }) };
        i.state = { ...i.state, session: { ...SESSION } };
        first.release();
        await flush();
        expect(oldApi.setSynced).toHaveBeenCalledTimes(1);
    });

    it("a refused mark is not put back over a journal change that arrived meanwhile", async () => {
        writeSince("unread_marks", SESSION, 10);
        const { c, i } = client([]);
        i.onJournal.unread_marks = true;
        const first = pending();
        i.api.setSynced.mockReturnValueOnce(first.promise);
        c.markConversationUnread("x");
        await i.handleFrame({ kind: "unread_marks", changes: [{ convo_id: "x", marked_unread: true }], at: 11 });
        first.fail();
        await flush();
        expect(marked(i)).toEqual(["x"]);
        expect(unreadStore.read(SESSION).ids.has("x")).toBe(true);
        expect(i.state.controlError).toBeUndefined();
        expect(readSince("unread_marks", SESSION)).toBeUndefined();
    });
});
