/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Starting on a local store a later build has upgraded (a rollback, or a cached copy of an older
// build): the user stays signed in and keeps everything queued. Runs against the real store (on
// fake-indexeddb) with no network.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { JournalApi } from "../../../src/journal/api";
import { DROPPED_COMMAND_NOTICE, MatronJournalClient } from "../../../src/journal/client";
import { JournalConnection } from "../../../src/journal/connection";
import { JournalDatabase, LocalStoreError } from "../../../src/journal/database";
import type { PendingMessage, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION_KEY = "matron_journal_session_v1";
const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const NAME = `matron-journal:${SESSION.serverUrl}:${SESSION.userId}`;
const LATER = 99;

const TEXT: PendingMessage = { localId: "a", convoId: "c1", body: "queued", createdAt: 1 };
const FILE: PendingMessage = {
    localId: "b",
    convoId: "c1",
    body: "",
    createdAt: 2,
    kind: "file",
    filename: "notes.txt",
    attachState: "uploading",
    blobRef: null,
};
const COMMAND = { localId: "c", convoId: "c1", body: "!esc", createdAt: 3, command: true } as PendingMessage;

function openRaw(version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(NAME, version);
        request.onupgradeneeded = () => upgrade?.(request.result);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** A store with a chat and three queued sends, then upgraded by a later build that adds a store. */
async function laterStore(): Promise<void> {
    const store = await JournalDatabase.open(SESSION.serverUrl, SESSION.userId, SESSION.username);
    const chat = { id: "c1", title: "Agent", session_state: "idle", last_seq: 5, unread_count: 0, snippet: "" };
    await store.replaceWithSnapshot({ seq: 5, conversations: [{ ...chat, session_outcome: null, created_at: 1 }] });
    for (const row of [TEXT, FILE, COMMAND]) await store.addToOutbox(row);
    store.close();
    const later = await openRaw(LATER, (db) => db.createObjectStore("later").put("kept by the later build", "k"));
    later.close();
}

interface ClientInternals {
    handleReady(): Promise<void>;
    database?: JournalDatabase;
    connection?: JournalConnection;
}

const clients: MatronJournalClient[] = [];

function internals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    localStorage.clear();
    localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(JournalApi.prototype, "snapshot").mockRejectedValue(new TypeError("Failed to fetch"));
});

afterEach(() => {
    for (const client of clients.splice(0)) {
        internals(client).connection?.stop();
        internals(client).database?.close();
    }
    jest.restoreAllMocks();
});

async function started(): Promise<MatronJournalClient> {
    const client = new MatronJournalClient();
    clients.push(client);
    await client.initialise();
    return client;
}

describe("a local store a later build upgraded", () => {
    it("opens as it is: still signed in, with the chats and the queue", async () => {
        await laterStore();

        const client = await started();

        expect(client.getSnapshot()).toMatchObject({ phase: "signed-in", session: SESSION });
        expect(client.getSnapshot().conversations.map((chat) => chat.id)).toEqual(["c1"]);
        expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(SESSION));
        // Untouched, the unfinished upload included: the later build still has its file. The command
        // was dropped with its connection, and says so.
        expect(await internals(client).database!.outbox()).toEqual([
            TEXT,
            FILE,
            { ...COMMAND, attachState: "error", errorKind: "send_failed", errorMessage: DROPPED_COMMAND_NOTICE },
        ]);
        const raw = await openRaw();
        expect(raw.version).toBe(LATER);
        raw.close();
    });

    it("sends what was queued, but not a command typed on an earlier connection", async () => {
        await laterStore();
        const sent: Record<string, unknown>[] = [];
        jest.spyOn(JournalConnection.prototype, "send").mockImplementation((frame) => {
            sent.push(frame as Record<string, unknown>);
            return true;
        });
        const client = await started();

        await internals(client).handleReady();

        expect(sent.filter((frame) => frame.op === "send").map((frame) => frame.local_id)).toEqual(["a"]);
    });

    it("clears every store on reset, those of the later build too", async () => {
        await laterStore();
        const store = await JournalDatabase.open(SESSION.serverUrl, SESSION.userId, SESSION.username);
        await store.reset();
        store.close();

        const raw = await openRaw();
        const count = raw.transaction("later").objectStore("later").count();
        await new Promise((resolve) => (count.onsuccess = resolve));
        expect(count.result).toBe(0);
        raw.close();
    });
});

it("keeps the session and says so when the store will not open for another reason", async () => {
    const refuse = (): never => {
        throw new DOMException("no access", "SecurityError");
    };
    jest.spyOn(indexedDB, "open").mockImplementation(refuse);
    await expect(JournalDatabase.open(SESSION.serverUrl, 2, "alice")).rejects.toBeInstanceOf(LocalStoreError);

    const client = await started();

    expect(client.getSnapshot()).toMatchObject({ phase: "signed-out", startProblem: "storage" });
    expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(SESSION));
});
