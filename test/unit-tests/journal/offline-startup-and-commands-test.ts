/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Starting up with a poor network, and commands typed without a connection. A first sign-in
// whose snapshot cannot be fetched keeps its session and fetches the snapshot once connected;
// a command (`!esc`, `/stop`, ...) is never held to be sent later. Runs against the real store
// (on fake-indexeddb) with the socket replaced.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { CONFIG_FETCH_TIMEOUT_MS, JournalApi, JournalApiError, loadMatronConfig } from "../../../src/journal/api";
import { DROPPED_COMMAND_NOTICE, MatronJournalClient, OFFLINE_COMMAND_NOTICE } from "../../../src/journal/client";
import {
    JournalConnection,
    type JournalConnectionCallbacks as ConnectionCallbacks,
} from "../../../src/journal/connection";
import { JournalDatabase } from "../../../src/journal/database";
import type { Conversation, ConnectionState, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION_KEY = "matron_journal_session_v1";
const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

function conversation(id: string): Omit<Conversation, "read_up_to_seq"> {
    return {
        id,
        title: "Agent",
        session_state: "running",
        session_outcome: null,
        last_seq: 5,
        unread_count: 0,
        snippet: "",
        created_at: 1,
    };
}

interface ClientInternals {
    startSession(session: Session): Promise<void>;
    handleReady(): Promise<void>;
    database?: JournalDatabase;
    connection?: JournalConnection;
}

function internals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

/** The callbacks the client gave its connection: the tests play the connection's part. */
function connectionCallbacks(client: MatronJournalClient): ConnectionCallbacks {
    return (internals(client).connection as unknown as { callbacks: ConnectionCallbacks }).callbacks;
}

const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
};

let clients: MatronJournalClient[] = [];
let send: jest.SpyInstance;
/** Whether the stand-in socket takes frames: `send` answers as the real connection would. */
let socketOpen = false;
const realFetch = globalThis.fetch;

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    localStorage.clear();
    clients = [];
    jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
    jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
    jest.spyOn(JournalConnection.prototype, "stop").mockImplementation(() => undefined);
    socketOpen = false;
    send = jest.spyOn(JournalConnection.prototype, "send").mockImplementation(() => socketOpen);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
    for (const client of clients) internals(client).database?.close();
    globalThis.fetch = realFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
});

function newClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    clients.push(client);
    return client;
}

/** A signed-in client with one conversation, its connection in the given state. */
async function signedIn(state: ConnectionState = "online"): Promise<MatronJournalClient> {
    jest.spyOn(JournalApi.prototype, "snapshot").mockResolvedValue({ seq: 5, conversations: [conversation("c1")] });
    const client = newClient();
    await internals(client).startSession(SESSION);
    connectionBecomes(client, state);
    if (state === "online") await internals(client).handleReady();
    return client;
}

/** The connection reports a new state to the client, and its socket opens or closes with it. */
function connectionBecomes(client: MatronJournalClient, state: ConnectionState): void {
    socketOpen = state === "online";
    connectionCallbacks(client).onState(state, state === "online" ? undefined : "notice");
}

/** The send frames the socket took (one offered while it was closed never left). */
function sends(): Record<string, unknown>[] {
    return send.mock.calls
        .filter((_call, index) => send.mock.results[index]?.value === true)
        .map(([frame]) => frame as Record<string, unknown>)
        .filter((frame) => frame.op === "send");
}

describe("commands without a connection", () => {
    it.each(["!esc", "/stop", "/compact keep the plan"])(
        "refuses %s offline and keeps nothing to send later",
        async (body) => {
            const client = await signedIn("offline");

            await expect(client.sendMessage(body, "c1")).resolves.toBe(false);

            expect(client.getSnapshot().controlError).toBe(OFFLINE_COMMAND_NOTICE);
            expect(await internals(client).database?.outbox()).toEqual([]);
            expect(sends()).toEqual([]);

            // Back online, nothing fires on its own.
            connectionBecomes(client, "online");
            await internals(client).handleReady();
            expect(sends()).toEqual([]);
        },
    );

    it("still queues an ordinary message offline and sends it once connected", async () => {
        const client = await signedIn("offline");

        await expect(client.sendMessage("please /stop when done", "c1")).resolves.toBe(true);
        expect(client.getSnapshot().controlError).toBeUndefined();
        expect(await internals(client).database?.outbox()).toHaveLength(1);

        connectionBecomes(client, "online");
        await internals(client).handleReady();
        expect(sends()).toEqual([
            expect.objectContaining({
                type: "text",
                payload: expect.objectContaining({ body: "please /stop when done" }),
            }),
        ]);
    });

    it("sends a command at once when online", async () => {
        const client = await signedIn("online");

        await expect(client.sendMessage("!esc", "c1")).resolves.toBe(true);

        const [row] = (await internals(client).database?.outbox()) ?? [];
        expect(sends()).toEqual([
            expect.objectContaining({ local_id: row.localId, payload: expect.objectContaining({ body: "!esc" }) }),
        ]);
    });

    it("does not send a command again after the connection drops: it is marked not sent", async () => {
        const client = await signedIn("online");
        await client.sendMessage("!esc", "c1");
        await client.sendMessage("hello", "c1");
        const [command, text] = (await internals(client).database?.outbox()) ?? [];
        send.mockClear();

        connectionBecomes(client, "connecting");
        await settle();
        connectionBecomes(client, "online");
        await internals(client).handleReady();

        // The message whose delivery was never confirmed goes again; the command does not.
        expect(sends().map((frame) => frame.local_id)).toEqual([text.localId]);
        const stored = (await internals(client).database?.outbox())?.find((row) => row.localId === command.localId);
        expect(stored).toMatchObject({
            attachState: "error",
            errorKind: "send_failed",
            errorMessage: DROPPED_COMMAND_NOTICE,
        });

        // Sending it again is the user's call, and keeps its identity so it cannot land twice.
        send.mockClear();
        await client.retryAttachment(command.localId);
        expect(sends().map((frame) => frame.local_id)).toEqual([command.localId]);
    });

    it("does not send an unconfirmed command after a reload", async () => {
        const first = await signedIn("online");
        await first.sendMessage("/stop", "c1");
        send.mockClear();

        const second = newClient();
        await internals(second).startSession(SESSION);
        connectionBecomes(second, "online");
        await internals(second).handleReady();

        expect(sends()).toEqual([]);
        expect(await internals(second).database?.outbox()).toEqual([
            expect.objectContaining({ body: "/stop", attachState: "error", errorMessage: DROPPED_COMMAND_NOTICE }),
        ]);
    });

    describe("with another tab open", () => {
        /** The browser's locks, shared by the tabs: a tab's go when it closes. */
        const held = new Set<string>();
        beforeEach(() => {
            held.clear();
            Object.defineProperty(navigator, "locks", {
                configurable: true,
                value: {
                    request: async (name: string, run: () => Promise<never>) => {
                        held.add(name);
                        return run();
                    },
                    query: async () => ({ held: [...held].map((name) => ({ name })) }),
                },
            });
        });
        afterEach(() => {
            delete (navigator as unknown as { locks?: unknown }).locks;
        });

        /** Another tab of the same session: it starts, connects and sends what it finds waiting. */
        async function openTab(): Promise<MatronJournalClient> {
            const tab = newClient();
            await internals(tab).startSession(SESSION);
            connectionBecomes(tab, "online");
            await internals(tab).handleReady();
            await settle();
            return tab;
        }

        it("leaves that tab's command to it", async () => {
            const first = await signedIn("online");
            await first.sendMessage("/stop", "c1");
            send.mockClear();

            const second = await openTab();
            await second.sendMessage("hello", "c1");
            connectionBecomes(second, "connecting");
            await settle();

            // Neither sent again nor marked not sent by the second tab.
            expect(sends().map((frame) => (frame.payload as { body: string }).body)).toEqual(["hello"]);
            const [command] = (await internals(first).database?.outbox()) ?? [];
            expect(command).toMatchObject({ body: "/stop" });
            expect(command.attachState).toBeUndefined();

            // The tab it was typed in still marks it when its own connection drops.
            connectionBecomes(first, "connecting");
            await settle();
            expect(await internals(first).database?.outbox()).toContainEqual(
                expect.objectContaining({ body: "/stop", errorMessage: DROPPED_COMMAND_NOTICE }),
            );
        });

        it("marks the command not sent once that tab has gone", async () => {
            const first = await signedIn("online");
            await first.sendMessage("/stop", "c1");
            held.clear();

            const second = await openTab();

            expect(await internals(second).database?.outbox()).toEqual([
                expect.objectContaining({ body: "/stop", errorMessage: DROPPED_COMMAND_NOTICE }),
            ]);
        });
    });
});

describe("a Cancel the device could not carry out", () => {
    it("holds the message back, and sends it only on Retry", async () => {
        const client = await signedIn("offline");
        await client.sendMessage("never mind", "c1");
        const [row] = (await internals(client).database?.outbox()) ?? [];
        jest.spyOn(JournalDatabase.prototype, "discardOutboxRow").mockRejectedValueOnce(new Error("disk error"));

        await expect(client.dismissAttachment(row.localId)).rejects.toThrow("disk error");
        connectionBecomes(client, "online");
        await internals(client).handleReady();
        await settle();
        expect(sends()).toEqual([]);

        // Cancelling again works once the device can write.
        await client.dismissAttachment(row.localId);
        expect(await internals(client).database?.outbox()).toEqual([]);
    });

    it("can be sent after all when it had failed", async () => {
        const client = await signedIn("online");
        await client.sendMessage("!esc", "c1");
        connectionBecomes(client, "connecting");
        await settle();
        connectionBecomes(client, "online");
        await internals(client).handleReady();
        const [row] = (await internals(client).database?.outbox()) ?? [];
        jest.spyOn(JournalDatabase.prototype, "discardOutboxRow").mockRejectedValueOnce(new Error("disk error"));
        await expect(client.dismissAttachment(row.localId)).rejects.toThrow("disk error");
        send.mockClear();

        await client.retryAttachment(row.localId);

        expect(sends().map((frame) => frame.local_id)).toEqual([row.localId]);
    });
});

describe("attachments queued beside messages", () => {
    /** A file whose bytes arrive when the test says so (jsdom's File cannot be read). */
    function slowFile(): { file: File; arrive: () => void } {
        let arrive: () => void = () => undefined;
        const bytes = new Promise<ArrayBuffer>((resolve) => {
            arrive = () => resolve(new TextEncoder().encode("abc").buffer as ArrayBuffer);
        });
        const file = Object.assign(new File(["abc"], "notes.txt", { type: "text/plain" }), {
            arrayBuffer: () => bytes,
        });
        return { file, arrive };
    }

    it("holds a message typed while an earlier attachment is still being stored", async () => {
        jest.spyOn(JournalApi.prototype, "uploadMedia").mockResolvedValue({
            media_id: "m1",
            size: 3,
            content_type: "text/plain",
        });
        const client = await signedIn("online");
        const { file, arrive } = slowFile();

        const attaching = client.sendAttachment(file, "c1");
        await settle();
        await client.sendMessage("about that file", "c1");
        await settle();
        expect(sends()).toEqual([]);

        arrive();
        await attaching;
        await settle();
        expect(sends().map((frame) => frame.type)).toEqual(["file", "text"]);
    });

    it("leaves queued attachments to upload when their stored bytes cannot be listed at start-up", async () => {
        const upload = jest
            .spyOn(JournalApi.prototype, "uploadMedia")
            .mockRejectedValue(new TypeError("Failed to fetch"));
        const first = await signedIn("offline");
        const { file, arrive } = slowFile();
        arrive();
        await first.sendAttachment(file, "c1");
        await settle();

        jest.spyOn(JournalDatabase.prototype, "storedMediaIds").mockRejectedValue(new Error("read failed"));
        const second = newClient();
        await internals(second).startSession(SESSION);
        expect(await internals(second).database?.outbox()).toEqual([
            expect.objectContaining({ filename: "notes.txt", attachState: "uploading" }),
        ]);

        upload.mockResolvedValue({ media_id: "m1", size: 3, content_type: "text/plain" });
        connectionBecomes(second, "online");
        await internals(second).handleReady();
        await settle();
        expect(sends().map((frame) => frame.type)).toEqual(["file"]);
    });
});

describe("a first sign-in on a poor network", () => {
    it("keeps the session when the first snapshot cannot be fetched, and fetches it once connected", async () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
        globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        const snapshot = jest
            .spyOn(JournalApi.prototype, "snapshot")
            .mockRejectedValue(new TypeError("Failed to fetch"));
        const client = newClient();

        await client.initialise();

        expect(client.getSnapshot()).toMatchObject({ phase: "signed-in", session: SESSION, conversations: [] });
        expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(SESSION));
        const callbacks = connectionCallbacks(client);
        expect(callbacks.needsSnapshot?.()).toBe(true);

        snapshot.mockResolvedValue({ seq: 5, conversations: [conversation("c1")] });
        await callbacks.onSnapshotRequired();

        expect(callbacks.needsSnapshot?.()).toBe(false);
        expect(client.getSnapshot().conversations.map((row) => row.id)).toEqual(["c1"]);
        expect(await internals(client).database?.cursor()).toBe(5);
    });

    it("ends the session if the journal refuses the token when the deferred snapshot is fetched", async () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
        globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        const snapshot = jest
            .spyOn(JournalApi.prototype, "snapshot")
            .mockRejectedValue(new TypeError("Failed to fetch"));
        const client = newClient();
        await client.initialise();
        expect(client.getSnapshot().phase).toBe("signed-in");

        snapshot.mockRejectedValue(new JournalApiError("unauthorized", 401));
        await expect(connectionCallbacks(client).onSnapshotRequired()).rejects.toThrow("unauthorized");
        await settle();

        expect(client.getSnapshot().phase).toBe("signed-out");
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it("gives up waiting for a first snapshot that never answers", async () => {
        jest.spyOn(JournalApi.prototype, "snapshot").mockImplementation(
            (signal?: AbortSignal) =>
                new Promise((_resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
                }),
        );
        // Only the snapshot's own deadline is held back; the store's timers run as usual.
        const realSetTimeout = window.setTimeout.bind(window);
        let deadline: (() => void) | undefined;
        jest.spyOn(window, "setTimeout").mockImplementation(((handler: () => void, timeout?: number) => {
            if (timeout !== 30_000) return realSetTimeout(handler, timeout);
            deadline = handler;
            return 0;
        }) as typeof window.setTimeout);
        const client = newClient();

        let done = false;
        const starting = internals(client)
            .startSession(SESSION)
            .then(() => (done = true));
        await settle();
        expect(done).toBe(false);
        expect(deadline).toBeDefined();
        deadline?.();
        await starting;

        expect(client.getSnapshot().phase).toBe("signed-in");
        expect(connectionCallbacks(client).needsSnapshot?.()).toBe(true);
    });

    it("ends the session when the journal refuses the token", async () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
        globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        jest.spyOn(JournalApi.prototype, "snapshot").mockRejectedValue(new JournalApiError("unauthorized", 401));
        const client = newClient();

        await client.initialise();

        expect(client.getSnapshot().phase).toBe("signed-out");
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it("keeps the session when the local store will not open", async () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
        globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        jest.spyOn(JournalDatabase, "open").mockRejectedValue(new Error("storage unavailable"));
        const client = newClient();

        await client.initialise();

        expect(client.getSnapshot()).toMatchObject({ phase: "signed-out", connectionError: "storage unavailable" });
        expect(client.getSnapshot().startProblem).toBeUndefined();
        expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(SESSION));
    });

    it("stays signed in behind a tab on an older version, and opens by itself once that tab is gone", async () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
        globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        const older = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(`matron-journal:${SESSION.serverUrl}:${SESSION.userId}`, 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const client = newClient();

        await client.initialise();

        expect(client.getSnapshot()).toMatchObject({ phase: "signed-out", startProblem: "older-tab" });
        expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(SESSION));

        const signedIn = new Promise<void>((resolve) => {
            client.subscribe(() => client.getSnapshot().phase === "signed-in" && resolve());
        });
        older.close();
        await signedIn;

        expect(client.getSnapshot()).toMatchObject({ phase: "signed-in", session: SESSION });
        expect(client.getSnapshot().startProblem).toBeUndefined();
    });

    it("says the storage failed, still signed in, when the upgrade aborts after the older tab is gone", async () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
        globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
        const older = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(`matron-journal:${SESSION.serverUrl}:${SESSION.userId}`, 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const client = newClient();
        await client.initialise();
        expect(client.getSnapshot().startProblem).toBe("older-tab");

        // The disk refuses the upgrade's first write.
        const create = IDBDatabase.prototype.createObjectStore;
        IDBDatabase.prototype.createObjectStore = () => {
            throw new DOMException("disk full", "QuotaExceededError");
        };
        try {
            const told = new Promise<void>((resolve) => {
                client.subscribe(() => client.getSnapshot().startProblem !== "older-tab" && resolve());
            });
            older.close();
            await told;
        } finally {
            IDBDatabase.prototype.createObjectStore = create;
        }

        expect(client.getSnapshot()).toMatchObject({ phase: "signed-out", startProblem: "storage" });
        expect(localStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(SESSION));
        // The next load tries again, and opens.
        const next = newClient();
        await next.initialise();
        expect(next.getSnapshot()).toMatchObject({ phase: "signed-in", session: SESSION });
    });
});

describe("loading the app configuration", () => {
    it("carries on without it when the request never answers", async () => {
        jest.useFakeTimers();
        const fetchMock = jest.fn(
            (_input: RequestInfo | URL, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
                }),
        );
        globalThis.fetch = fetchMock;

        const loading = loadMatronConfig();
        let config: unknown;
        void loading.then((value) => (config = value));
        await jest.advanceTimersByTimeAsync(CONFIG_FETCH_TIMEOUT_MS - 1);
        expect(config).toBeUndefined();
        await jest.advanceTimersByTimeAsync(1);

        await expect(loading).resolves.toEqual({});
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
