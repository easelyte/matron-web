/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, MatronJournalClient } from "../client";
import { applyIdChanges, idBatches, parseIdDelta, readSince, writeSince } from "../server-archive";
import { autoArchiveLabel } from "../SettingsSheet";
import type { ClientState, JournalControlFrame, ServerFrame, Session } from "../types";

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

describe("server archive helpers", () => {
    it("parses a delta, dropping malformed changes", () => {
        expect(
            parseIdDelta({
                changes: [
                    { convo_id: "a", archived_at: 5, auto: true },
                    { convo_id: "b", archived_at: null },
                    { convo_id: "", archived_at: 1 },
                    { convo_id: "c" },
                ],
                at: 9,
            }),
        ).toEqual({
            changes: [
                { convo_id: "a", on: true },
                { convo_id: "b", on: false },
            ],
            at: 9,
        });
        expect(parseIdDelta({ at: 1 })).toBeUndefined();
        expect(parseIdDelta(null)).toBeUndefined();
    });

    it("applies changes in order and keeps the same set when nothing changes", () => {
        const ids = new Set(["a"]);
        expect(applyIdChanges(ids, [{ convo_id: "a", on: true }])).toBe(ids);
        const next = applyIdChanges(ids, [
            { convo_id: "a", on: false },
            { convo_id: "b", on: true },
        ]);
        expect([...next]).toEqual(["b"]);
        expect([...ids]).toEqual(["a"]);
    });

    it("batches at the journal's limit, labels the setting and stores the cursor", () => {
        const ids = Array.from({ length: 1001 }, (_, i) => `c${i}`);
        expect(idBatches(ids).map((b) => b.length)).toEqual([500, 500, 1]);
        expect(autoArchiveLabel(0)).toBe("Off");
        expect(autoArchiveLabel(30)).toBe("After 30 days");
        expect(readSince("archive", SESSION)).toBeUndefined();
        writeSince("archive", SESSION, 42);
        expect(readSince("archive", SESSION)).toBe(42);
    });
});

type Internals = {
    state: ClientState;
    api: { setSynced: jest.Mock };
    onJournal: { archive: boolean; unread_marks: boolean };
    handleReady(hello?: JournalControlFrame): Promise<void>;
    applyHelloSynced(name: "archive" | "unread_marks", hello: JournalControlFrame): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
};

function client(archived: string[] = []): { c: MatronJournalClient; i: Internals } {
    const c = new MatronJournalClient();
    const i = c as unknown as Internals;
    archiveStore.write(SESSION, new Set(archived));
    i.state = { ...c.getSnapshot(), phase: "signed-in", session: SESSION, archivedIds: new Set(archived) };
    i.api = { setSynced: jest.fn().mockResolvedValue({ changes: [] }) };
    return { c, i };
}

const hello = (archive: unknown): JournalControlFrame => ({ kind: "control", op: "hello_ok", archive });

describe("journal-synced archive in the client", () => {
    it("first sync: adopts the journal's set, carries local-only ids over, then stores the cursor", async () => {
        const { i } = client(["local", "both"]);
        await i.applyHelloSynced(
            "archive",
            hello({
                changes: [
                    { convo_id: "both", archived_at: 1, auto: false },
                    { convo_id: "remote", archived_at: 2, auto: true },
                ],
                at: 2,
            }),
        );
        expect([...i.state.archivedIds].sort()).toEqual(["both", "local", "remote"]);
        expect(i.api.setSynced).toHaveBeenCalledWith("archive", ["local"], true);
        expect(readSince("archive", SESSION)).toBe(2);
        expect([...archiveStore.read(SESSION).ids].sort()).toEqual(["both", "local", "remote"]);
    });

    it("first sync: a failed carry-over leaves the cursor unset, so it is tried again", async () => {
        const { i } = client(["local"]);
        i.api.setSynced.mockRejectedValue(new Error("offline"));
        await i.applyHelloSynced("archive", hello({ changes: [], at: 0 }));
        expect(readSince("archive", SESSION)).toBeUndefined();
        expect([...i.state.archivedIds]).toEqual(["local"]);
    });

    it("later syncs and frames apply changes and advance the cursor", async () => {
        writeSince("archive", SESSION, 10);
        const { i } = client(["a"]);
        await i.applyHelloSynced(
            "archive",
            hello({ changes: [{ convo_id: "a", archived_at: null, auto: false }], at: 20 }),
        );
        expect([...i.state.archivedIds]).toEqual([]);
        expect(readSince("archive", SESSION)).toBe(20);
        await i.handleFrame({ kind: "archive", changes: [{ convo_id: "b", archived_at: 30, auto: true }], at: 30 });
        expect([...i.state.archivedIds]).toEqual(["b"]);
        expect(readSince("archive", SESSION)).toBe(30);
        expect(i.api.setSynced).not.toHaveBeenCalled();
    });

    it("an older journal (no archive in hello_ok) keeps the browser-local archive", async () => {
        const { c, i } = client([]);
        await i.applyHelloSynced("archive", hello(undefined));
        expect(i.onJournal.archive).toBe(false);
        c.archiveConversation("x");
        expect([...i.state.archivedIds]).toEqual(["x"]);
        expect(i.api.setSynced).not.toHaveBeenCalled();
    });

    it("Archive on a syncing journal is sent, and put back when the journal refuses", async () => {
        writeSince("archive", SESSION, 1);
        const { c, i } = client([]);
        i.onJournal.archive = true;
        c.archiveConversation("x");
        expect(i.api.setSynced).toHaveBeenCalledWith("archive", ["x"], true);
        i.api.setSynced.mockRejectedValueOnce(new Error("nope"));
        c.unarchiveConversation("x");
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect([...i.state.archivedIds]).toEqual(["x"]);
        expect(i.state.controlError).toMatch(/Couldn't unarchive/);
    });

    it("sends taps on one conversation one at a time, ending on the latest choice", async () => {
        writeSince("archive", SESSION, 1);
        const { c, i } = client([]);
        i.onJournal.archive = true;
        const calls: boolean[] = [];
        let release!: () => void;
        i.api.setSynced.mockImplementation(async (_name: string, _ids: string[], archived: boolean) => {
            calls.push(archived);
            if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve));
            return { changes: [] };
        });
        c.archiveConversation("x");
        c.unarchiveConversation("x");
        c.archiveConversation("x");
        c.unarchiveConversation("x");
        expect(calls).toEqual([true]);
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(calls).toEqual([true, false]);
        expect([...i.state.archivedIds]).toEqual([]);
    });

    it("a refused write does not undo a newer choice", async () => {
        writeSince("archive", SESSION, 1);
        const { c, i } = client([]);
        i.onJournal.archive = true;
        let fail!: (e: Error) => void;
        i.api.setSynced
            .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
            .mockResolvedValue({ changes: [] });
        c.archiveConversation("x");
        c.unarchiveConversation("x");
        fail(new Error("nope"));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect([...i.state.archivedIds]).toEqual([]);
        expect(i.state.controlError).toBeUndefined();
        expect(i.api.setSynced).toHaveBeenLastCalledWith("archive", ["x"], false);
    });

    it("an archive-less hello_ok turns journal sync off again", async () => {
        writeSince("archive", SESSION, 5);
        const { c, i } = client([]);
        i.onJournal.archive = true;
        await i.applyHelloSynced("archive", hello(undefined));
        expect(i.onJournal.archive).toBe(false);
        c.archiveConversation("y");
        expect(i.api.setSynced).not.toHaveBeenCalled();
        expect(readSince("archive", SESSION)).toBe(5);
    });

    it("an unchanged set that was never saved is saved before the cursor moves", async () => {
        writeSince("archive", SESSION, 10);
        const { i } = client(["b"]);
        (i as unknown as { storeWritable: { archive: boolean } }).storeWritable.archive = false;
        const write = jest.spyOn(archiveStore, "write").mockImplementation(() => {
            throw new Error("quota");
        });
        await i.handleFrame({ kind: "archive", changes: [{ convo_id: "b", archived_at: 30, auto: true }], at: 30 });
        expect(readSince("archive", SESSION)).toBe(10);
        write.mockRestore();
        await i.handleFrame({ kind: "archive", changes: [{ convo_id: "b", archived_at: 30, auto: true }], at: 30 });
        expect(readSince("archive", SESSION)).toBe(30);
    });

    it("re-saving an unchanged set keeps an archived chat the user has open", async () => {
        writeSince("archive", SESSION, 10);
        const { i } = client(["b"]);
        i.state = { ...i.state, selectedConversationId: "b" };
        (i as unknown as { storeWritable: { archive: boolean } }).storeWritable.archive = false;
        await i.handleFrame({ kind: "archive", changes: [{ convo_id: "b", archived_at: 30, auto: true }], at: 30 });
        expect(i.state.selectedConversationId).toBe("b");
        expect(readSince("archive", SESSION)).toBe(30);
    });

    it("does not advance the cursor when the archived set cannot be saved", async () => {
        writeSince("archive", SESSION, 10);
        const { i } = client([]);
        const write = jest.spyOn(archiveStore, "write").mockImplementation(() => {
            throw new Error("quota");
        });
        await i.handleFrame({ kind: "archive", changes: [{ convo_id: "b", archived_at: 30, auto: true }], at: 30 });
        write.mockRestore();
        expect(readSince("archive", SESSION)).toBe(10);
    });
});
