/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    archiveStore,
    collapsedSubagentStore,
    favoriteStore,
    MatronJournalClient,
    pinnedStore,
    RPC_CREATE_STALLED_NOTICE,
    RPC_CREATE_WATCHDOG_MS,
    STORAGE_FULL_NOTICE,
    unreadStore,
    UPLOAD_RETRY_BASE_MS,
} from "../../../src/journal/client";
import { isMediaExpiredError, JournalApi, JournalApiError } from "../../../src/journal/api";
import { JournalConnection } from "../../../src/journal/connection";
import { sessionStopState, stopSpawnedSession } from "../../../src/journal/coordinator-consent";
import { JournalDatabase, withoutQueuedRow } from "../../../src/journal/database";
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";
import {
    type BoxStatus,
    type ClientState,
    type Conversation,
    type DeviceDTO,
    type JournalControlFrame,
    type JournalEphemeralFrame,
    type JournalEvent,
    type PendingMessage,
    type SearchHit,
    type ServerFrame,
    type Session,
    type UserDefaults,
} from "../../../src/journal/types";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const CONVERSATIONS: Conversation[] = [
    {
        id: "c1",
        title: "One",
        session_state: "running",
        last_seq: 10,
        unread_count: 0,
        snippet: "",
        created_at: 1,
        read_up_to_seq: 0,
    },
    {
        id: "c2",
        title: "Two",
        session_state: "running",
        last_seq: 20,
        unread_count: 0,
        snippet: "",
        created_at: 2,
        read_up_to_seq: 0,
    },
];

interface FakeDatabase {
    reset?: () => Promise<void>;
    close: () => void;
    expireToolLogs: () => Promise<void>;
    events: (conversationId: string) => Promise<JournalEvent[]>;
    outbox: (conversationId?: string) => Promise<PendingMessage[]>;
    putHistory: (events: JournalEvent[]) => Promise<void>;
    replaceWithSnapshot: (snapshot: { seq: number; conversations: Conversation[] }) => Promise<void>;
    markLocallyRead: (conversationId: string, upToSeq: number) => Promise<void>;
    conversations: () => Promise<Conversation[]>;
    addToOutbox: (message: PendingMessage) => Promise<void>;
    queueMedia?: (entries: { message: PendingMessage; bytes: ArrayBuffer }[]) => Promise<void>;
    mediaBytes?: (localId: string) => Promise<ArrayBuffer | undefined>;
    storedMediaIds?: () => Promise<Set<string>>;
    markMediaUploaded?: (message: PendingMessage) => Promise<void>;
    discardOutboxRow: (localId: string, sent: ReadonlySet<string>) => Promise<PendingMessage | undefined>;
    cursor: () => Promise<number | undefined>;
    applyJournal: (event: JournalEvent) => Promise<boolean>;
    reconcileOwnMessage: (event: JournalEvent) => Promise<string | null>;
    applyJournalBatch?: (events: JournalEvent[]) => Promise<boolean[]>;
    reconcilePersistedOwnMessages: () => Promise<string[]>;
    backfillDone?: () => Promise<boolean>;
    outcomeBackfillDue?: () => Promise<boolean>;
    backfillParentLinks?: (snapshot: { seq: number; conversations: Conversation[] }) => Promise<void>;
}

interface ClientInternals {
    state: ClientState;
    database?: FakeDatabase;
    api?: {
        messages?: (conversationId: string, beforeSeq?: number, limit?: number) => Promise<{ events: JournalEvent[] }>;
        snapshot?: (signal?: AbortSignal) => Promise<{ seq: number; conversations: Conversation[] }>;
        uploadMedia?: (bytes: ArrayBuffer, contentType: string, signal?: AbortSignal) => Promise<{ media_id: string }>;
        media?: (mediaId: string) => Promise<Blob>;
        answerAgentSpawn?: (requestId: string, decision: "approve" | "deny", signal?: AbortSignal) => Promise<void>;
        search?: (query: string, limit?: number, signal?: AbortSignal) => Promise<{ hits: SearchHit[] }>;
        devices?: () => Promise<{ devices: DeviceDTO[] }>;
    };
    connection?: {
        send: ReturnType<typeof jest.fn>;
        stop?: ReturnType<typeof jest.fn>;
        agentRequest?: ReturnType<typeof jest.fn>;
    };
    history: Map<string, { initialized: boolean; hasMore: boolean; oldestSeq?: number }>;
    activities: Map<string, unknown>;
    statuses: Map<string, unknown>;
    textStreams: Map<string, Record<string, string>>;
    toolStreams: Map<string, Record<string, unknown>>;
    retiredStreamRefs: Set<string>;
    readHighWater: Map<string, number>;
    readTimers: Map<string, number>;
    pendingFiles: Map<string, File>;
    inFlightUploads: Map<string, AbortController>;
    uploadConvos: Map<string, string>;
    transientAttachmentErrors: Map<string, PendingMessage>;
    dismissedAttachments: Set<string>;
    pendingAck: number;
    sessionGen: number;
    selectionEpoch: number;
    startSession(session: Session): Promise<void>;
    scheduleRead(conversationId: string, upToSeq: number, delay?: number): void;
    flushRead(conversationId: string): Promise<void>;
    replaceSnapshot(): Promise<void>;
    handleReady(hello?: JournalControlFrame): Promise<void>;
    refreshSelectedConversation(conversationId: string, database?: FakeDatabase, generation?: number): Promise<void>;
    sendPendingMessage(message: PendingMessage, connection?: { send: ReturnType<typeof jest.fn> }): void;
    pumpConversation(convoId: string): Promise<void>;
    resumeQueuedUploads(): void;
    clearOutboxPumpState(): void;
    handleEphemeral(frame: JournalEphemeralFrame): void;
    handleJournal(event: JournalEvent): Promise<void>;
    handleJournalBatch(events: JournalEvent[]): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
}

function internals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

/** Sends files one after the other in the chat open at the start, as a batch of attachments does. */
async function attachFiles(client: MatronJournalClient, files: File[]): Promise<void> {
    const gen = internals(client).sessionGen;
    const convoId = client.getSnapshot().selectedConversationId!;
    for (const file of files) {
        if (internals(client).sessionGen !== gen) break;
        await client.sendAttachment(file, convoId).catch(() => undefined);
    }
}

function signedInState(client: MatronJournalClient, selectedConversationId = "c1"): ClientState {
    return {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: CONVERSATIONS,
        selectedConversationId,
        connection: "online",
    };
}

function fakeDatabase(overrides: Partial<FakeDatabase> = {}): FakeDatabase {
    return {
        close: jest.fn(),
        expireToolLogs: jest.fn().mockResolvedValue(undefined),
        events: jest.fn().mockResolvedValue([]),
        outbox: jest.fn().mockResolvedValue([]),
        putHistory: jest.fn().mockResolvedValue(undefined),
        replaceWithSnapshot: jest.fn().mockResolvedValue(undefined),
        markLocallyRead: jest.fn().mockResolvedValue(undefined),
        conversations: jest.fn().mockResolvedValue(CONVERSATIONS),
        addToOutbox: jest.fn().mockResolvedValue(undefined),
        discardOutboxRow: jest.fn().mockResolvedValue(undefined),
        cursor: jest.fn().mockResolvedValue(10),
        applyJournal: jest.fn().mockResolvedValue(true),
        reconcileOwnMessage: jest.fn().mockResolvedValue(null),
        reconcilePersistedOwnMessages: jest.fn().mockResolvedValue([]),
        ...overrides,
    };
}

function historyDatabase(initialEvents: JournalEvent[] = []): FakeDatabase {
    let conversations = CONVERSATIONS.map((conversation) => ({ ...conversation }));
    const storedEvents = new Map(initialEvents.map((event) => [event.seq, event]));
    const database = fakeDatabase();
    database.events = jest.fn(async (conversationId: string) =>
        [...storedEvents.values()].filter((event) => event.convo_id === conversationId),
    );
    database.putHistory = jest.fn(async (events: JournalEvent[]) => {
        for (const event of events) storedEvents.set(event.seq, event);
    });
    database.applyJournal = jest.fn(async (event: JournalEvent) => {
        storedEvents.set(event.seq, event);
        conversations = conversations.map((conversation) =>
            conversation.id === event.convo_id
                ? {
                      ...conversation,
                      last_seq: event.seq,
                      unread_count: event.sender.startsWith("user:")
                          ? conversation.unread_count
                          : conversation.unread_count + 1,
                  }
                : conversation,
        );
        return true;
    });
    database.applyJournalBatch = jest.fn(async (events: JournalEvent[]) => {
        const results: boolean[] = [];
        for (const event of events) results.push(await database.applyJournal(event));
        return results;
    });
    database.conversations = jest.fn(async () => conversations.map((conversation) => ({ ...conversation })));
    return database;
}

function textEvent(conversationId: string, seq: number, sender = "agent:test"): JournalEvent {
    return {
        kind: "journal",
        seq,
        convo_id: conversationId,
        ts: seq * 1_000,
        sender,
        type: "text",
        payload: { body: `message ${seq}` },
    };
}

function attachmentDatabase(): {
    database: FakeDatabase;
    rows: Map<string, PendingMessage>;
    writes: PendingMessage[];
    media: Map<string, ArrayBuffer>;
} {
    const rows = new Map<string, PendingMessage>();
    const writes: PendingMessage[] = [];
    // The stored bytes of queued attachments, as the real store keeps them beside the rows.
    const media = new Map<string, ArrayBuffer>();
    const put = (message: PendingMessage): void => {
        const stored = structuredClone(message);
        rows.set(message.localId, stored);
        writes.push(stored);
    };
    const database = fakeDatabase({
        addToOutbox: jest.fn(async (message: PendingMessage) => put(message)),
        queueMedia: jest.fn(async (entries: { message: PendingMessage; bytes: ArrayBuffer }[]) => {
            for (const { message, bytes } of entries) {
                media.set(message.localId, bytes);
                put(message);
            }
        }),
        mediaBytes: jest.fn(async (localId: string) => media.get(localId)),
        storedMediaIds: jest.fn(async () => new Set(media.keys())),
        markMediaUploaded: jest.fn(async (message: PendingMessage) => {
            put(message);
            media.delete(message.localId);
        }),
        discardOutboxRow: jest.fn(async (localId: string, sent: ReadonlySet<string>) => {
            const oldestFirst = [...rows.values()].sort((left, right) => left.createdAt - right.createdAt);
            const { gone, renumbered } = withoutQueuedRow(oldestFirst, localId, sent);
            rows.delete(localId);
            media.delete(localId);
            renumbered.forEach(put);
            return gone;
        }),
        // Copies, oldest first, as a read from the real store gives.
        outbox: jest.fn(async (conversationId?: string) =>
            [...rows.values()]
                .filter((message) => !conversationId || message.convoId === conversationId)
                .sort((left, right) => left.createdAt - right.createdAt)
                .map((message) => structuredClone(message)),
        ),
        reconcileOwnMessage: jest.fn(async (event: JournalEvent) => {
            const localId = typeof event.payload.local_id === "string" ? event.payload.local_id : undefined;
            if (!localId || event.sender !== "user:2" || !rows.has(localId)) return null;
            rows.delete(localId);
            media.delete(localId);
            return localId;
        }),
    });
    return { database, rows, writes, media };
}

function fileFixture(
    name: string,
    type: string,
    contents: number[],
    arrayBuffer: jest.MockedFunction<() => Promise<ArrayBuffer>> = jest.fn(),
): File {
    const bytes = new Uint8Array(contents);
    const file = new File([new Blob([bytes], { type })], name, { type });
    if (arrayBuffer.getMockImplementation() === undefined) arrayBuffer.mockResolvedValue(bytes.buffer);
    Object.defineProperty(file, "arrayBuffer", { value: arrayBuffer });
    return file;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((resolvePromise) => {
        resolve = resolvePromise;
    });
    return { promise, resolve };
}

describe("MatronJournalClient state handling", () => {
    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        jest.useRealTimers();
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("clears pending acknowledgements and every conversation read timer on logout", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        state.pendingAck = 91;
        state.scheduleRead("c1", 10);
        state.scheduleRead("c2", 20);
        expect(state.readTimers.size).toBe(2);

        await client.logout();

        expect(state.pendingAck).toBe(0);
        expect(state.readHighWater.size).toBe(0);
        expect(state.readTimers.size).toBe(0);
        expect(jest.getTimerCount()).toBe(0);
    });

    it("keeps the initial snapshot's box roster on sign-in", async () => {
        const client = new MatronJournalClient();
        const database = fakeDatabase({ cursor: jest.fn().mockResolvedValue(undefined) });
        const agents = [{ device_id: 11, name: "box-a" }];
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
        jest.spyOn(JournalApi.prototype, "snapshot").mockResolvedValue({
            seq: 10,
            conversations: CONVERSATIONS,
            agents,
        });
        try {
            await internals(client).startSession(SESSION);
            expect(client.getSnapshot().agents).toEqual(agents);
        } finally {
            await client.logout();
            jest.restoreAllMocks();
        }
    });

    it("hydrates the snapshot roster on a cached start without fetching a snapshot", async () => {
        const client = new MatronJournalClient();
        const agents = [{ device_id: 11, name: "box-a" }];
        const database = { ...fakeDatabase(), snapshotAgents: jest.fn().mockResolvedValue(agents) };
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
        const snapshot = jest.spyOn(JournalApi.prototype, "snapshot");
        try {
            await internals(client).startSession(SESSION);
            expect(client.getSnapshot().agents).toEqual(agents);
            expect(snapshot).not.toHaveBeenCalled();
        } finally {
            await client.logout();
            jest.restoreAllMocks();
        }
    });

    it("hydrates collapsed parents and folds a selected child after a cross-tab collapse", async () => {
        const client = new MatronJournalClient();
        const conversations = [
            CONVERSATIONS[0],
            { ...CONVERSATIONS[1], parent_convo_id: "c1", session_state: "running" as const },
        ];
        const database = fakeDatabase({ conversations: jest.fn().mockResolvedValue(conversations) });
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
        const key = collapsedSubagentStore.storageKey(SESSION);
        localStorage.setItem(key, JSON.stringify(["c1"]));
        try {
            await internals(client).startSession(SESSION);
            expect(client.getSnapshot().collapsedSubagentParentIds).toEqual(new Set(["c1"]));
            client.toggleSubagentCollapse("c1");
            expect(JSON.parse(localStorage.getItem(key)!)).toEqual([]);
            await client.selectConversation("c2");
            localStorage.setItem(key, JSON.stringify(["c1"]));
            window.dispatchEvent(new StorageEvent("storage", { key }));
            await Promise.resolve();
            expect(client.getSnapshot().collapsedSubagentParentIds).toEqual(new Set(["c1"]));
            expect(client.getSnapshot().selectedConversationId).toBe("c1");
        } finally {
            await client.logout();
        }
    });

    it("forgets every Stop session tap on logout, so the next account starts clean", async () => {
        const client = new MatronJournalClient();
        await stopSpawnedSession("child-1", jest.fn().mockResolvedValue(true));
        expect(sessionStopState("child-1")).toEqual({ kind: "sent" });

        await client.logout();

        expect(sessionStopState("child-1")).toEqual({ kind: "idle" });
    });

    it("aborts the snapshot transport when the startup backfill watchdog expires", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const database = fakeDatabase({
            backfillDone: jest.fn().mockResolvedValue(false),
            backfillParentLinks: jest.fn().mockResolvedValue(undefined),
        });
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
        let transportSignal: AbortSignal | undefined;
        jest.spyOn(JournalApi.prototype, "snapshot").mockImplementation(
            (signal) =>
                new Promise((_resolve, reject) => {
                    transportSignal = signal;
                    signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
                        once: true,
                    });
                }),
        );
        jest.spyOn(console, "warn").mockImplementation(() => undefined);

        const starting = internals(client).startSession(SESSION);
        await jest.advanceTimersByTimeAsync(0);
        expect(transportSignal?.aborted).toBe(false);

        await jest.advanceTimersByTimeAsync(10_000);
        await expect(starting).resolves.toBeUndefined();
        expect(transportSignal?.aborted).toBe(true);
        expect(database.backfillParentLinks).not.toHaveBeenCalled();

        await client.logout();
        jest.restoreAllMocks();
    });

    it("flushes a read marker even after another conversation is selected", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client, "c2");
        state.database = database;
        state.connection = { send };
        state.readHighWater.set("c1", 10);

        await state.flushRead("c1");

        expect(send).toHaveBeenCalledWith({ op: "read_marker", convo_id: "c1", up_to_seq: 10 });
        expect(database.markLocallyRead).toHaveBeenCalledWith("c1", 10);
        expect(state.readHighWater.has("c1")).toBe(false);
    });

    it("marks an unread conversation as read from the conversation list", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        const send = jest.fn().mockReturnValue(true);
        state.state = {
            ...signedInState(client),
            conversations: CONVERSATIONS.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, unread_count: 3 } : conversation,
            ),
        };
        state.database = database;
        state.connection = { send };

        client.markConversationRead("c1");
        await jest.runAllTimersAsync();

        expect(send).toHaveBeenCalledWith({ op: "read_marker", convo_id: "c1", up_to_seq: 10 });
        expect(database.markLocallyRead).toHaveBeenCalledWith("c1", 10);
    });

    it("marks every active unread conversation read and skips archived or already-read conversations", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const conversations: Conversation[] = [
            { ...CONVERSATIONS[0], unread_count: 3 },
            { ...CONVERSATIONS[1], unread_count: 2 },
            { ...CONVERSATIONS[0], id: "c3", last_seq: 30, unread_count: 1 },
            { ...CONVERSATIONS[0], id: "c4", last_seq: 40, unread_count: 0 },
        ];
        const database = fakeDatabase({ conversations: jest.fn().mockResolvedValue(conversations) });
        const send = jest.fn().mockReturnValue(true);
        state.state = {
            ...signedInState(client),
            conversations,
            archivedIds: new Set(["c2"]),
        };
        state.database = database;
        state.connection = { send };

        client.markAllRead();
        await jest.runAllTimersAsync();

        const readMarkers = send.mock.calls
            .map(([operation]) => operation)
            .filter((operation) => operation.op === "read_marker");
        expect(readMarkers).toEqual([
            { op: "read_marker", convo_id: "c1", up_to_seq: 10 },
            { op: "read_marker", convo_id: "c3", up_to_seq: 30 },
        ]);
        expect(database.markLocallyRead).toHaveBeenCalledTimes(2);
    });

    it("advances the read marker when an unread conversation is selected", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        const send = jest.fn().mockReturnValue(true);
        state.state = {
            ...signedInState(client, "c2"),
            conversations: CONVERSATIONS.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, unread_count: 3 } : conversation,
            ),
        };
        state.database = database;
        state.connection = { send };

        await client.selectConversation("c1");
        await jest.runAllTimersAsync();

        expect(send).toHaveBeenCalledWith({ op: "read_marker", convo_id: "c1", up_to_seq: 10 });
        expect(database.markLocallyRead).toHaveBeenCalledWith("c1", 10);
    });

    it("stores the open conversation and clears it when returning to the list", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.database = fakeDatabase();

        await client.selectConversation("c2");

        const selectionKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).find(
            (key) => key?.startsWith("matron_journal_selected_conversation_v1:"),
        );
        expect(selectionKey).toBeDefined();
        expect(localStorage.getItem(selectionKey!)).toBe("c2");

        client.clearSelection();
        expect(localStorage.getItem(selectionKey!)).toBeNull();
    });

    it.each([1, 2])("shows %i live background events immediately when returning to a conversation", async (count) => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const initialEvents = [textEvent("c1", 10)];
        const database = historyDatabase(initialEvents);
        const messages = jest.fn(async (conversationId: string) => ({
            events: conversationId === "c1" ? initialEvents : [],
        }));
        state.state = signedInState(client, "c2");
        state.database = database;
        state.api = { messages };
        state.connection = { send: jest.fn().mockReturnValue(true) };

        await client.selectConversation("c1");
        expect(state.history.get("c1")).toMatchObject({
            initialized: true,
        });
        expect(client.getSnapshot().events).toEqual(initialEvents);
        await client.selectConversation("c2");

        const liveEvents = Array.from({ length: count }, (_, index) => textEvent("c1", 21 + index));
        // The connection's batch handler delegates a single frame to handleJournal.
        await state.handleJournalBatch(liveEvents);
        expect(await database.events("c1")).toEqual([...initialEvents, ...liveEvents]);
        expect(client.getSnapshot()).toMatchObject({ selectedConversationId: "c2", events: [] });

        await client.selectConversation("c1");

        expect(client.getSnapshot().events).toEqual([...initialEvents, ...liveEvents]);
        expect(messages).toHaveBeenCalledTimes(2);
    });

    it("asks the journal for a new conversation's history without waiting for the local read", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const localRead = deferred<JournalEvent[]>();
        const event: JournalEvent = {
            seq: 7,
            convo_id: "c2",
            ts: 1,
            sender: "agent:box-a",
            type: "text",
            payload: { body: "hello" },
        } as JournalEvent;
        const messages = jest.fn().mockResolvedValue({ events: [event] });
        const database = fakeDatabase({
            events: jest.fn().mockReturnValueOnce(localRead.promise).mockResolvedValue([event]),
        });
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages };

        const selecting = client.selectConversation("c2");
        await Promise.resolve();
        // The request is out while the local read is still pending.
        expect(messages).toHaveBeenCalledWith("c2", undefined, expect.any(Number));
        localRead.resolve([]);
        await selecting;

        // The older, empty local read doesn't overwrite the history that arrived first.
        expect(client.getSnapshot().events).toEqual([event]);
        expect(client.getSnapshot().loadingHistory).toBe(false);
    });

    it.each(["session", "database", "account"])("discards history after a %s switch", async (switchKind) => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolve!: (response: { events: JournalEvent[] }) => void;
        const response = new Promise<{ events: JournalEvent[] }>((done) => {
            resolve = done;
        });
        const originalDatabase = fakeDatabase();
        const nextDatabase = fakeDatabase();
        state.state = signedInState(client);
        state.database = originalDatabase;
        state.api = { messages: jest.fn(() => response) };

        const loading = client.loadOlderHistory();
        if (switchKind !== "database") state.sessionGen += 1;
        if (switchKind !== "session") state.database = nextDatabase;
        if (switchKind === "account") {
            state.state = { ...state.state, session: { ...SESSION, userId: 3, username: "bob" } };
            state.api = { messages: jest.fn().mockResolvedValue({ events: [] }) };
        }
        // The new session may be loading the same conversation id already.
        state.state = { ...state.state, loadingHistory: true, connectionError: "Current session error" };
        resolve({ events: [textEvent("c1", 1)] });
        await loading;

        expect(originalDatabase.putHistory).not.toHaveBeenCalled();
        expect(nextDatabase.putHistory).not.toHaveBeenCalled();
        expect(state.history.has("c1")).toBe(false);
        expect(client.getSnapshot()).toMatchObject({ loadingHistory: true, connectionError: "Current session error" });
    });

    it("leaves Ops when selecting a conversation", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = { ...signedInState(client), opsView: { open: true } };
        state.database = fakeDatabase();

        await client.selectConversation("c2");

        expect(client.getSnapshot().selectedConversationId).toBe("c2");
        expect(client.getSnapshot().opsView).toBeUndefined();
    });

    it("clears a history error after a successful retry", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const messages = jest
            .fn()
            .mockRejectedValueOnce(new Error("History unavailable"))
            .mockResolvedValueOnce({ events: [] });
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = { messages };

        await client.loadOlderHistory();
        expect(client.getSnapshot().connectionError).toBe("History unavailable");

        await client.loadOlderHistory();
        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("bumps connectionErrorSeq on every error set including an identical repeat, never on clear", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const messages = jest
            .fn()
            .mockRejectedValueOnce(new Error("same message"))
            .mockRejectedValueOnce(new Error("same message"))
            .mockResolvedValueOnce({ events: [] });
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = { messages };

        expect(client.getSnapshot().connectionErrorSeq).toBe(0);

        await client.loadOlderHistory();
        expect(client.getSnapshot().connectionError).toBe("same message");
        expect(client.getSnapshot().connectionErrorSeq).toBe(1);

        await client.loadOlderHistory(); // identical string re-set on a non-clearing path
        expect(client.getSnapshot().connectionError).toBe("same message");
        expect(client.getSnapshot().connectionErrorSeq).toBe(2); // still bumps

        await client.loadOlderHistory(); // success clears the error
        expect(client.getSnapshot().connectionError).toBeUndefined();
        expect(client.getSnapshot().connectionErrorSeq).toBe(2); // clear does NOT bump
    });

    it("keeps initial pagination retryable when the summary says history exists", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const messages = jest.fn().mockResolvedValue({ events: [] });
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = { messages };

        await client.loadOlderHistory();
        await client.loadOlderHistory();

        expect(messages).toHaveBeenCalledTimes(2);
        expect(state.history.get("c1")).toEqual({
            initialized: false,
            hasMore: true,
            oldestSeq: undefined,
        });
        expect(client.getSnapshot().hasOlderHistory).toBe(true);
    });

    it("clears transient sync state before replacing a required snapshot", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        const snapshot = { seq: 30, conversations: CONVERSATIONS };
        state.state = {
            ...signedInState(client),
            activity: { state: "thinking" },
            sessionStatus: { model: "stale-model" },
            textStreams: { stale: "partial" },
            toolStreams: {},
            loadingHistory: true,
            hasOlderHistory: false,
        };
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            snapshot: jest.fn().mockResolvedValue(snapshot),
        };
        state.history.set("c1", { initialized: true, hasMore: false, oldestSeq: 3 });
        state.activities.set("c1", { state: "thinking" });
        state.statuses.set("c1", { model: "stale-model" });
        state.textStreams.set("c1", { stale: "partial" });
        state.toolStreams.set("c1", { stale: {} });
        state.retiredStreamRefs.add("c1:stale");
        state.pendingAck = 29;
        state.scheduleRead("removed-conversation", 999);

        await state.replaceSnapshot();

        expect(database.replaceWithSnapshot).toHaveBeenCalledWith(snapshot);
        expect(database.reconcilePersistedOwnMessages).toHaveBeenCalled();
        expect(state.pendingAck).toBe(0);
        expect(state.readHighWater.size).toBe(0);
        expect(state.readTimers.size).toBe(0);
        expect(state.history.get("removed-conversation")).toBeUndefined();
        expect(state.activities.size).toBe(0);
        expect(state.statuses.size).toBe(0);
        expect(state.textStreams.size).toBe(0);
        expect(state.toolStreams.size).toBe(0);
        expect(state.retiredStreamRefs.size).toBe(0);
        expect(client.getSnapshot()).toMatchObject({
            selectedConversationId: "c1",
            activity: undefined,
            sessionStatus: undefined,
            textStreams: {},
            toolStreams: {},
        });
    });

    it("does not hold the reconnect gate while the post-snapshot history load is stalled", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn(() => new Promise(() => undefined)),
            snapshot: jest.fn().mockResolvedValue({ seq: 30, conversations: CONVERSATIONS }),
        };

        let settled = false;
        void state.replaceSnapshot().then(() => {
            settled = true;
        });
        for (let i = 0; i < 20; i++) await Promise.resolve();

        expect(state.api.messages).toHaveBeenCalled();
        expect(settled).toBe(true);
    });

    it("lets only the newest overlapping history load touch loading and pagination state", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const pages: Array<(value: { events: unknown[] }) => void> = [];
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = {
            messages: jest.fn(() => new Promise((resolve) => pages.push(resolve as never))),
        } as never;

        const first = client.loadOlderHistory();
        // A resync resets the loading flag while the first load is still pending, then starts another.
        (client as unknown as { patch(u: object): void }).patch({ loadingHistory: false });
        const second = client.loadOlderHistory();
        expect(pages).toHaveLength(2);

        // The second load lands first and finds no more history.
        pages[1]({ events: [] });
        await second;
        expect(client.getSnapshot().loadingHistory).toBe(false);
        const afterSecond = { ...state.history.get(state.state.selectedConversationId!) };

        // The first load settles last with a full page: it must not rewrite pagination.
        pages[0]({ events: Array.from({ length: 80 }, (_, i) => ({ seq: i + 1 })) });
        await first;
        expect(state.history.get(state.state.selectedConversationId!)).toEqual(afterSecond);
        expect(client.getSnapshot().loadingHistory).toBe(false);
    });

    it("does not let an older history load clear the loading flag of a newer one", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const pages: Array<(value: { events: unknown[] }) => void> = [];
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = {
            messages: jest.fn(() => new Promise((resolve) => pages.push(resolve as never))),
        } as never;

        const first = client.loadOlderHistory();
        (client as unknown as { patch(u: object): void }).patch({ loadingHistory: false });
        const second = client.loadOlderHistory();
        expect(client.getSnapshot().loadingHistory).toBe(true);

        pages[0]({ events: [] });
        await first;
        expect(client.getSnapshot().loadingHistory).toBe(true);

        pages[1]({ events: [] });
        await second;
        expect(client.getSnapshot().loadingHistory).toBe(false);
    });

    it("moves every tracked item's revision on a resync, which skips the events that would have", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            snapshot: jest.fn().mockResolvedValue({ seq: 1, conversations: [] }),
        };
        const before = client.trackerItemRevision(7);
        const seen: string[] = [];
        client.subscribe(() => seen.push(client.trackerItemRevision(7)));

        await state.replaceSnapshot();

        expect(client.trackerItemRevision(7)).not.toBe(before);
        // Subscribers hear of it with the first change published once the snapshot is in; before that
        // only the connection state changes.
        expect(seen.filter((revision) => revision === before)).toHaveLength(1);
        expect(seen.length).toBeGreaterThan(1);
    });

    it("forgets history a load recorded while a resync snapshot was in flight", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const pages: Array<(value: { events: unknown[] }) => void> = [];
        let finishSnapshot: (value: unknown) => void = () => undefined;
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.api = {
            messages: jest.fn(() => new Promise((resolve) => pages.push(resolve as never))),
            snapshot: jest.fn(() => new Promise((resolve) => (finishSnapshot = resolve))),
        } as never;

        const load = client.loadOlderHistory();
        const resync = state.replaceSnapshot();
        // The page lands while the snapshot is still being fetched, then the replace wipes the stored events.
        pages[0]({ events: [] });
        await load;
        finishSnapshot({ seq: 1, conversations: [] });
        await resync;

        expect(state.history.get(state.state.selectedConversationId!)).toBeUndefined();
    });

    it("rejects a resync snapshot request that never settles, so the retry ladder takes over", async () => {
        jest.useFakeTimers();
        try {
            const client = new MatronJournalClient();
            const state = internals(client);
            const database = fakeDatabase();
            let signal: AbortSignal | undefined;
            state.state = signedInState(client);
            state.database = database;
            state.api = {
                snapshot: jest.fn((s?: AbortSignal) => {
                    signal = s;
                    return new Promise(() => undefined);
                }),
            };

            const done = state.replaceSnapshot();
            const outcome = expect(done).rejects.toThrow("snapshot timeout");
            await jest.advanceTimersByTimeAsync(30_000);
            await outcome;

            expect(signal?.aborted).toBe(true);
            expect(database.replaceWithSnapshot).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it("aborts an in-flight upload when a required snapshot first reveals its convo is a child", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        // The snapshot is the first place this tab observes sub-1's parent link (→ read-only child).
        const rows: Conversation[] = [
            ...CONVERSATIONS,
            {
                id: "sub-1",
                title: "Sub",
                session_state: "running",
                last_seq: 4,
                unread_count: 0,
                snippet: "",
                created_at: 3,
                parent_convo_id: "c1",
                read_up_to_seq: 0,
            },
        ];
        const snapshot = { seq: 30, conversations: rows };
        const database = fakeDatabase({ conversations: jest.fn().mockResolvedValue(rows) });
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            snapshot: jest.fn().mockResolvedValue(snapshot),
        };
        const controller = new AbortController();
        state.inFlightUploads.set("local-1", controller);
        state.uploadConvos.set("local-1", "sub-1");

        await state.replaceSnapshot();

        expect(controller.signal.aborted).toBe(true);
    });

    describe("replaceSnapshot across a session change", () => {
        const SNAPSHOT_A = { seq: 30, conversations: CONVERSATIONS };

        // Simulates logout → login: bumps the generation and swaps in a fresh database/api, the
        // way logout() + startSession() leave them, without driving a real login.
        function switchSession(
            state: ReturnType<typeof internals>,
            client: MatronJournalClient,
        ): { databaseB: ReturnType<typeof fakeDatabase> } {
            const databaseB = fakeDatabase({ conversations: jest.fn().mockResolvedValue([]) });
            state.sessionGen += 1;
            state.database = databaseB;
            state.api = {
                messages: jest.fn().mockResolvedValue({ events: [] }),
                snapshot: jest.fn().mockResolvedValue({ seq: 1, conversations: [] }),
            };
            state.state = { ...signedInState(client), conversations: [], selectedConversationId: undefined };
            return { databaseB };
        }

        it("drops a snapshot that resolves after logout + login as another account", async () => {
            const client = new MatronJournalClient();
            const state = internals(client);
            const databaseA = fakeDatabase();
            const pending = deferred<typeof SNAPSHOT_A>();
            state.state = signedInState(client);
            state.database = databaseA;
            state.api = {
                messages: jest.fn().mockResolvedValue({ events: [] }),
                snapshot: jest.fn().mockReturnValue(pending.promise),
            };

            const replacing = state.replaceSnapshot();
            await client.logout();
            const { databaseB } = switchSession(state, client);
            pending.resolve(SNAPSHOT_A);
            await replacing;

            expect(databaseA.replaceWithSnapshot).not.toHaveBeenCalled();
            expect(databaseB.replaceWithSnapshot).not.toHaveBeenCalled();
            expect(databaseB.reconcilePersistedOwnMessages).not.toHaveBeenCalled();
            expect(databaseB.conversations).not.toHaveBeenCalled();
            expect(client.getSnapshot().conversations).toEqual([]);
        });

        it("ignores callbacks a stopped connection delivers after the next session started", async () => {
            // A stopped connection keeps draining its queue: a snapshot_required, journal frame or
            // revoke queued on A must not act on B through the client's current database/api.
            const client = new MatronJournalClient();
            const state = internals(client);
            const databaseA = fakeDatabase();
            const databaseB = fakeDatabase();
            jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
            jest.spyOn(JournalDatabase, "open")
                .mockResolvedValueOnce(databaseA as unknown as JournalDatabase)
                .mockResolvedValueOnce(databaseB as unknown as JournalDatabase);
            await state.startSession(SESSION);
            const oldCallbacks = (
                state.connection as unknown as { callbacks: Record<string, (...a: unknown[]) => unknown> }
            ).callbacks;
            await state.startSession({ ...SESSION, token: "token-b", userId: 3, username: "pat" });
            const snapshot = jest.spyOn(JournalApi.prototype, "snapshot");
            (databaseB.replaceWithSnapshot as jest.Mock).mockClear();
            (databaseB.applyJournal as jest.Mock).mockClear();
            const stateBefore = client.getSnapshot();

            await oldCallbacks.onSnapshotRequired();
            await oldCallbacks.onFrame({
                kind: "journal",
                seq: 99,
                convo_id: "c1",
                ts: 1,
                sender: "user:dan",
                type: "text",
                payload: { body: "stale" },
            });
            oldCallbacks.onState("offline", "stale error");
            oldCallbacks.onRevoked();
            await Promise.resolve();

            expect(snapshot).not.toHaveBeenCalled();
            expect(databaseB.replaceWithSnapshot).not.toHaveBeenCalled();
            expect(databaseB.applyJournal).not.toHaveBeenCalled();
            expect(client.getSnapshot().session).toMatchObject({ username: "pat" });
            expect(client.getSnapshot().connection).toBe(stateBefore.connection);
            expect(client.getSnapshot().connectionError).toBe(stateBefore.connectionError);
        });

        it("stops after the database write when the session changes mid-replace (same account)", async () => {
            const client = new MatronJournalClient();
            const state = internals(client);
            const writing = deferred<void>();
            const databaseA = fakeDatabase({ replaceWithSnapshot: jest.fn().mockReturnValue(writing.promise) });
            state.state = signedInState(client);
            state.database = databaseA;
            state.api = {
                messages: jest.fn().mockResolvedValue({ events: [] }),
                snapshot: jest.fn().mockResolvedValue(SNAPSHOT_A),
            };

            const replacing = state.replaceSnapshot();
            // The snapshot read races a timeout, which takes a few more ticks to settle.
            for (let tick = 0; tick < 8; tick++) await Promise.resolve();
            expect(databaseA.replaceWithSnapshot).toHaveBeenCalledWith(SNAPSHOT_A);
            // Same account, new generation: the new session owns its own database now.
            const { databaseB } = switchSession(state, client);
            writing.resolve();
            await replacing;

            expect(databaseA.reconcilePersistedOwnMessages).not.toHaveBeenCalled();
            expect(databaseA.conversations).not.toHaveBeenCalled();
            expect(databaseB.replaceWithSnapshot).not.toHaveBeenCalled();
            expect(databaseB.reconcilePersistedOwnMessages).not.toHaveBeenCalled();
            expect(databaseB.conversations).not.toHaveBeenCalled();
            expect(client.getSnapshot().conversations).toEqual([]);
        });
    });

    it("applies every field from a combined ephemeral frame", () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);

        state.handleEphemeral({
            kind: "ephemeral",
            convo_id: "c1",
            message_ref: "stream-1",
            text: "partial answer",
            activity: { state: "thinking", detail: "Planning" },
            status: { model: "claude-sonnet", email: "alice@example.com" },
        });

        expect(client.getSnapshot()).toMatchObject({
            activity: { state: "thinking", detail: "Planning" },
            sessionStatus: { model: "claude-sonnet", email: "alice@example.com" },
            textStreams: { "stream-1": "partial answer" },
        });
    });

    it("mirrors the local id into the outgoing payload for exact reconciliation", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.connection = { send };

        await client.sendMessage("same message");

        const operation = send.mock.calls[0][0] as {
            local_id: string;
            payload: { body: string; local_id: string };
        };
        expect(operation.payload).toEqual({ body: "same message", local_id: operation.local_id });
    });

    it("enqueues under an explicit targetConvoId, not selectedConversationId", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client, "c1");
        state.database = database;

        await client.sendMessage("hi", "c2");

        expect(database.addToOutbox).toHaveBeenCalledWith(expect.objectContaining({ convoId: "c2", body: "hi" }));
    });

    it("returns false without dispatch when only the session generation changes during the outbox write", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const outboxWrite = deferred<void>();
        const database = fakeDatabase({ addToOutbox: jest.fn().mockReturnValue(outboxWrite.promise) });
        state.state = signedInState(client);
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };
        const dispatch = jest.spyOn(state, "sendPendingMessage");

        const send = client.sendMessage("hi");
        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
        state.sessionGen += 1;
        outboxWrite.resolve(undefined);

        await expect(send).resolves.toBe(false);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it("returns false without dispatch when only the database identity changes during the outbox write", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const outboxWrite = deferred<void>();
        const database = fakeDatabase({ addToOutbox: jest.fn().mockReturnValue(outboxWrite.promise) });
        state.state = signedInState(client);
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };
        const dispatch = jest.spyOn(state, "sendPendingMessage");

        const send = client.sendMessage("hi");
        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
        state.database = fakeDatabase();
        outboxWrite.resolve(undefined);

        await expect(send).resolves.toBe(false);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it("returns false without dispatch when only the connection identity changes during the outbox write", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const outboxWrite = deferred<void>();
        const database = fakeDatabase({ addToOutbox: jest.fn().mockReturnValue(outboxWrite.promise) });
        state.state = signedInState(client);
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };
        const dispatch = jest.spyOn(state, "sendPendingMessage");

        const send = client.sendMessage("hi");
        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
        state.connection = { send: jest.fn().mockReturnValue(true) };
        outboxWrite.resolve(undefined);

        await expect(send).resolves.toBe(false);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it("returns true and dispatches once on the captured connection when the session identity is unchanged", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const outboxWrite = deferred<void>();
        const database = fakeDatabase({ addToOutbox: jest.fn().mockReturnValue(outboxWrite.promise) });
        const connection = { send: jest.fn().mockReturnValue(true) };
        state.state = signedInState(client);
        state.database = database;
        state.connection = connection;
        const dispatch = jest.spyOn(state, "sendPendingMessage");

        const send = client.sendMessage("hi");
        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
        outboxWrite.resolve(undefined);

        await expect(send).resolves.toBe(true);
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ convoId: "c1", body: "hi" }), connection);
    });

    it("resolves true when refresh throws after addToOutbox", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client);
        state.database = database;
        jest.spyOn(state, "refreshSelectedConversation").mockRejectedValueOnce(new Error("db read failed"));

        await expect(client.sendMessage("hi")).resolves.toBe(true);

        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
    });

    it("resolves true without enabling a duplicate when a post-outbox subscriber throws", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase({
            addToOutbox: jest.fn(async () => {
                client.subscribe(() => {
                    throw new Error("subscriber failed");
                });
            }),
        });
        state.state = signedInState(client);
        state.database = database;
        jest.spyOn(state, "refreshSelectedConversation").mockReturnValue(new Promise(() => {}));
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

        try {
            await expect(client.sendMessage("hi")).resolves.toBe(true);

            expect(database.addToOutbox).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });

    it("resolves without awaiting a hung refresh", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client);
        state.database = database;
        jest.spyOn(state, "refreshSelectedConversation").mockReturnValue(new Promise(() => {}));

        await expect(client.sendMessage("hi")).resolves.toBe(true);

        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
    });

    it("uses selectedConversationId when targetConvoId is omitted", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client, "c1");
        state.database = database;

        await client.sendMessage("hi");

        expect(database.addToOutbox).toHaveBeenCalledWith(expect.objectContaining({ convoId: "c1" }));
    });

    it("bumps sendTick synchronously at send; the delayed refresh does not bump it again after switching conversations", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveRefresh!: (events: []) => void;
        let markRefreshStarted!: () => void;
        const refreshStarted = new Promise<void>((resolve) => (markRefreshStarted = resolve));
        const database = fakeDatabase({
            events: jest.fn((conversationId: string) => {
                if (conversationId !== "c1") return Promise.resolve([]);
                markRefreshStarted();
                return new Promise<[]>((resolve) => (resolveRefresh = resolve));
            }),
        });
        state.state = signedInState(client);
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };

        const send = client.sendMessage("message for A");
        await refreshStarted;
        await client.selectConversation("c2");
        resolveRefresh([]);
        await send;

        expect(client.getSnapshot().selectedConversationId).toBe("c2");
        // sendTick was bumped once, synchronously, in c1's context at send time (scroll c1 to bottom);
        // the now fire-and-forget refresh does NOT bump it again, and switching to c2 leaves it unchanged
        // (c2's scroll effect only fires on a sendTick change, so c2 does not scroll for c1's send).
        expect(client.getSnapshot().sendTick).toBe(1);
    });

    it("does not patch a refresh that completes after the database session changes", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveEvents!: (events: []) => void;
        let resolveOutbox!: (messages: PendingMessage[]) => void;
        const oldDatabase = fakeDatabase({
            events: jest.fn().mockReturnValue(new Promise<[]>((resolve) => (resolveEvents = resolve))),
            outbox: jest.fn().mockReturnValue(new Promise<PendingMessage[]>((resolve) => (resolveOutbox = resolve))),
        });
        const retained = { localId: "new-session", convoId: "c1", body: "keep", createdAt: 1 };
        state.state = { ...signedInState(client), pendingMessages: [retained] };
        state.database = oldDatabase;
        const refresh = state.refreshSelectedConversation("c1", oldDatabase, state.sessionGen);

        state.database = fakeDatabase();
        state.sessionGen += 1;
        resolveEvents([]);
        resolveOutbox([{ localId: "old-session", convoId: "c1", body: "leak", createdAt: 2 }]);
        await refresh;

        expect(client.getSnapshot().pendingMessages).toEqual([retained]);
    });

    it("does not let an older refresh overwrite a newer pending-message snapshot", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveOlderEvents!: (events: []) => void;
        const older = { localId: "attachment-a", convoId: "c1", body: "", createdAt: 1 };
        const newer = { localId: "attachment-b", convoId: "c1", body: "", createdAt: 2 };
        const database = fakeDatabase({
            events: jest
                .fn()
                .mockReturnValueOnce(new Promise<[]>((resolve) => (resolveOlderEvents = resolve)))
                .mockResolvedValueOnce([]),
            outbox: jest.fn().mockResolvedValueOnce([older]).mockResolvedValueOnce([older, newer]),
        });
        state.state = signedInState(client);
        state.database = database;

        const olderRefresh = state.refreshSelectedConversation("c1", database, state.sessionGen);
        const newerRefresh = state.refreshSelectedConversation("c1", database, state.sessionGen);
        await newerRefresh;
        expect(client.getSnapshot().pendingMessages.map((message) => message.localId)).toEqual([
            older.localId,
            newer.localId,
        ]);

        resolveOlderEvents([]);
        await olderRefresh;

        expect(client.getSnapshot().pendingMessages.map((message) => message.localId)).toEqual([
            older.localId,
            newer.localId,
        ]);
    });

    it("applies an older successful refresh when a newer refresh fails", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveOlderEvents!: (events: []) => void;
        const persisted = { localId: "attachment-a", convoId: "c1", body: "", createdAt: 1 };
        const database = fakeDatabase({
            events: jest
                .fn()
                .mockReturnValueOnce(new Promise<[]>((resolve) => (resolveOlderEvents = resolve)))
                .mockRejectedValueOnce(new Error("read failed")),
            outbox: jest.fn().mockResolvedValueOnce([persisted]).mockResolvedValueOnce([]),
        });
        state.state = signedInState(client);
        state.database = database;

        const olderRefresh = state.refreshSelectedConversation("c1", database, state.sessionGen);
        const newerRefresh = state.refreshSelectedConversation("c1", database, state.sessionGen);
        await expect(newerRefresh).rejects.toThrow("read failed");

        resolveOlderEvents([]);
        await olderRefresh;

        expect(client.getSnapshot().pendingMessages).toEqual([expect.objectContaining({ localId: persisted.localId })]);
    });

    it("queues nothing and says the device is full when the attachment cannot be stored", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const full = new DOMException("The quota has been exceeded.", "QuotaExceededError");
        database.queueMedia = jest.fn().mockRejectedValue(full);
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "unused" });
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };

        await expect(client.sendAttachment(fileFixture("notes.txt", "text/plain", [1]), "c1")).resolves.toBe(
            "storage-full",
        );

        expect(rows.size).toBe(0);
        expect(client.getSnapshot().pendingMessages).toEqual([]);
        expect(uploadMedia).not.toHaveBeenCalled();
        // Nothing was left half-saved, so there is nothing to warn about on leaving.
        expect(client.hasUnsavedAttachments()).toBe(false);
    });

    it("reports a save that failed for another reason as not saved", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        database.queueMedia = jest.fn().mockRejectedValue(new Error("store closed"));
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia: jest.fn() };

        await expect(client.sendAttachment(fileFixture("notes.txt", "text/plain", [1]), "c1")).resolves.toBe(
            "persist-failed",
        );
        expect(rows.size).toBe(0);
    });

    it("claims an attachment retry before reading the outbox", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const message: PendingMessage = {
            localId: "attachment-1",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "notes.txt",
            contentType: "text/plain",
            size: 8,
            blobRef: null,
            attachState: "error",
            errorKind: "upload_failed",
        };
        const database = fakeDatabase({ outbox: jest.fn().mockResolvedValue([message]) });
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "media-1" });
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn().mockReturnValue(true) };
        state.pendingFiles.set(message.localId, {
            name: "notes.txt",
            type: "text/plain",
            size: 8,
            arrayBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(8)),
        } as unknown as File);

        const first = client.retryAttachment(message.localId);
        const second = client.retryAttachment(message.localId);
        expect(database.outbox).toHaveBeenCalledTimes(1);
        await Promise.all([first, second]);

        expect(uploadMedia).toHaveBeenCalledTimes(1);
    });

    it("tombstones a dismissed attachment before an in-flight retry can replay it", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveOutbox!: (messages: PendingMessage[]) => void;
        const message: PendingMessage = {
            localId: "attachment-1",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "notes.txt",
            contentType: "text/plain",
            size: 8,
            blobRef: "media-1",
            attachState: "error",
            errorKind: "send_failed",
        };
        const database = fakeDatabase({
            outbox: jest.fn().mockReturnValue(
                new Promise<PendingMessage[]>((resolve) => {
                    resolveOutbox = resolve;
                }),
            ),
        });
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }) };
        state.connection = { send };

        const retry = client.retryAttachment(message.localId);
        const dismiss = client.dismissAttachment(message.localId);
        expect(state.dismissedAttachments.has(message.localId)).toBe(true);
        resolveOutbox([message]);
        await Promise.all([retry, dismiss]);

        expect(send).not.toHaveBeenCalled();
        expect(database.addToOutbox).not.toHaveBeenCalled();
        expect(database.discardOutboxRow).toHaveBeenCalledWith(message.localId, expect.any(Set));
    });

    it("aborts only the dismissed attachment's in-flight upload and never persists its failure", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows, media } = attachmentDatabase();
        let uploadStarted!: () => void;
        const started = new Promise<void>((resolve) => (uploadStarted = resolve));
        const uploadMedia = jest.fn(
            (_bytes: ArrayBuffer, _contentType: string, signal?: AbortSignal) =>
                new Promise<{ media_id: string }>((_resolve, reject) => {
                    uploadStarted();
                    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                        once: true,
                    });
                }),
        );
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };
        const file = {
            name: "notes.txt",
            type: "text/plain",
            size: 8,
            arrayBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(8)),
        } as unknown as File;

        const upload = client.sendAttachment(file, "c1");
        await started;
        const localId = [...rows.keys()][0];
        await client.dismissAttachment(localId);
        await upload;

        expect(database.discardOutboxRow).toHaveBeenCalledWith(localId, expect.any(Set));
        // The row and its stored bytes are gone, and its aborted upload saved nothing after them.
        expect(rows.size).toBe(0);
        expect(media.size).toBe(0);
        expect(database.addToOutbox).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it("does not reconnect-replay a stale row after it has been dismissed", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveOutbox!: (messages: PendingMessage[]) => void;
        const database = fakeDatabase({
            outbox: jest.fn().mockReturnValue(
                new Promise<PendingMessage[]>((resolve) => {
                    resolveOutbox = resolve;
                }),
            ),
        });
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.connection = { send };

        const ready = state.handleReady();
        const dismiss = client.dismissAttachment("attachment-1");
        resolveOutbox([
            {
                localId: "attachment-1",
                convoId: "c1",
                body: "",
                createdAt: 1,
                kind: "file",
                blobRef: "media-1",
                attachState: "sending",
            },
        ]);
        await dismiss;
        await ready;

        expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send" }));
    });

    it("does not replay an outbox after its session owner changes", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveOutbox!: (messages: PendingMessage[]) => void;
        const oldDatabase = fakeDatabase({
            outbox: jest.fn().mockReturnValue(
                new Promise<PendingMessage[]>((resolve) => {
                    resolveOutbox = resolve;
                }),
            ),
        });
        const oldSend = jest.fn().mockReturnValue(true);
        const newSend = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = oldDatabase;
        state.connection = { send: oldSend };

        const ready = state.handleReady();
        state.sessionGen += 1;
        state.database = fakeDatabase();
        state.connection = { send: newSend };
        resolveOutbox([
            {
                localId: "old-attachment",
                convoId: "c1",
                body: "",
                createdAt: 1,
                kind: "file",
                blobRef: "old-media",
                attachState: "sending",
            },
        ]);
        await ready;

        expect(oldSend).not.toHaveBeenCalled();
        expect(newSend).not.toHaveBeenCalled();
    });

    it("reloads the conversation list and the open chat from the store when a connection resumes", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };
        await state.handleReady();
        expect(database.conversations).toHaveBeenCalled();
        expect(database.events).toHaveBeenCalledWith("c1");
    });

    it("does not acknowledge a cursor after the replay connection changes", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let resolveCursor!: (cursor: number | undefined) => void;
        const database = fakeDatabase({
            cursor: jest.fn().mockReturnValue(
                new Promise<number | undefined>((resolve) => {
                    resolveCursor = resolve;
                }),
            ),
        });
        const oldSend = jest.fn().mockReturnValue(true);
        const newSend = jest.fn().mockReturnValue(true);
        state.state = signedInState(client, "");
        state.database = database;
        state.connection = { send: oldSend };

        const ready = state.handleReady();
        await Promise.resolve();
        state.connection = { send: newSend };
        resolveCursor(10);
        await ready;

        // The replay lost its connection while it reloaded the views: nothing more goes out on either one.
        expect(oldSend).not.toHaveBeenCalled();
        expect(newSend).not.toHaveBeenCalled();
    });
});

describe("MatronJournalClient answerAgentSpawn", () => {
    it("passes the request id and decision straight through to the api", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const answerAgentSpawn = jest.fn().mockResolvedValue(undefined);
        state.state = signedInState(client);
        state.api = { messages: jest.fn(), answerAgentSpawn };

        const controller = new AbortController();
        await client.answerAgentSpawn("spawn-1", "approve", controller.signal);

        expect(answerAgentSpawn).toHaveBeenCalledWith("spawn-1", "approve", controller.signal);
    });

    it("rethrows a JournalApiError from the api unchanged", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const error = new JournalApiError("Already resolved", 409);
        state.state = signedInState(client);
        state.api = { messages: jest.fn(), answerAgentSpawn: jest.fn().mockRejectedValue(error) };

        await expect(client.answerAgentSpawn("spawn-1", "approve")).rejects.toBe(error);
    });

    it("throws when signed out (no api instance)", async () => {
        const client = new MatronJournalClient();

        await expect(client.answerAgentSpawn("spawn-1", "approve")).rejects.toThrow();
    });
});

describe("MatronJournalClient attachment send state machine", () => {
    const PERSIST_TICK = async (): Promise<void> => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    };

    beforeEach(() => {
        localStorage.clear();
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        delete (globalThis as { fetch?: typeof fetch }).fetch;
    });

    it("includes the caption in the WS payload and omits the key when absent", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = attachmentDatabase().database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockResolvedValue({ media_id: "media-1" }),
        };
        state.connection = { send };

        await client.sendAttachment(fileFixture("shot.png", "image/png", [1, 2]), "c1", "look at this");
        await client.sendAttachment(fileFixture("plain.png", "image/png", [3]), "c1");

        const framesWithCaption = send.mock.calls.filter(([frame]) => frame.op === "send" && frame.payload?.caption);
        expect(framesWithCaption).toHaveLength(1);
        expect(framesWithCaption[0][0].payload).toEqual(
            expect.objectContaining({ caption: "look at this", filename: "shot.png" }),
        );
        const bare = send.mock.calls.find(([frame]) => frame.payload?.filename === "plain.png");
        expect(bare?.[0].payload).not.toHaveProperty("caption");
        expect(bare?.[0].payload).not.toHaveProperty("as_file");
    });

    it("marks a directly attached audio file as a file even if named like a voice note", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = attachmentDatabase().database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockResolvedValue({ media_id: "media-1" }),
        };
        state.connection = { send };

        await client.sendAttachment(fileFixture("voice-note.webm", "audio/webm", [1]), "c1");

        expect(send.mock.calls[0][0].payload).toMatchObject({ filename: "voice-note.webm", as_file: true });
    });

    it("replays legacy audio outbox rows without adding as_file", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        const row: PendingMessage = {
            localId: "L1",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "voice-note.webm",
            size: 2,
            contentType: "audio/webm",
            blobRef: "media-1",
            attachState: "sending",
        };
        state.state = signedInState(client);
        state.database = fakeDatabase({ outbox: jest.fn().mockResolvedValue([row]) });
        state.connection = { send };

        await state.handleReady();

        expect(send).toHaveBeenCalledWith({
            op: "send",
            convo_id: "c1",
            type: "file",
            blob_ref: "media-1",
            local_id: "L1",
            request_id: "L1",
            payload: {
                blob_ref: "media-1",
                name: "voice-note.webm",
                filename: "voice-note.webm",
                content_type: "audio/webm",
                size: 2,
                local_id: "L1",
            },
        });
    });

    it("re-sends the caption on reconnect replay (sendPendingMessage path)", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        const row: PendingMessage = {
            localId: "L1",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "image",
            filename: "shot.png",
            size: 2,
            contentType: "image/png",
            blobRef: "media-1",
            attachState: "sending",
            caption: "look at this",
        };
        state.state = signedInState(client);
        state.database = fakeDatabase({ outbox: jest.fn().mockResolvedValue([row]) });
        state.connection = { send };

        await (client as unknown as { handleReady: () => Promise<void> }).handleReady();

        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                op: "send",
                type: "image",
                payload: expect.objectContaining({ caption: "look at this", local_id: "L1" }),
            }),
        );
    });

    it("persists and shows a pending chip before the upload phase runs", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        let releaseUpload: (() => void) | undefined;
        const uploadMedia = jest.fn().mockImplementation(
            () =>
                new Promise((resolve) => {
                    releaseUpload = () => resolve({ media_id: "media-1" });
                }),
        );
        state.state = signedInState(client);
        const { database } = attachmentDatabase();
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn().mockReturnValue(true) };

        const inFlight = client.sendAttachment(fileFixture("slow.bin", "application/octet-stream", [1]), "c1");
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(client.getSnapshot().pendingMessages).toEqual([
            expect.objectContaining({ filename: "slow.bin", attachState: "uploading" }),
        ]);
        releaseUpload?.();
        await inFlight;
    });

    it("does not upload bytes when the conversation becomes a child during file reading", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        let releaseRead: (() => void) | undefined;
        const arrayBuffer = jest.fn(
            () =>
                new Promise<ArrayBuffer>((resolve) => {
                    releaseRead = () => resolve(new Uint8Array([1]).buffer);
                }),
        );
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "must-not-upload" });
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };

        const inFlight = client.sendAttachment(
            fileFixture("late-child.bin", "application/octet-stream", [1], arrayBuffer),
            "c1",
        );
        await PERSIST_TICK();
        state.state = {
            ...state.state,
            conversations: state.state.conversations.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, parent_convo_id: "parent" } : conversation,
            ),
        };
        releaseRead?.();
        await inFlight;

        expect(uploadMedia).not.toHaveBeenCalled();
        expect([...rows.values()]).toEqual([
            expect.objectContaining({
                convoId: "c1",
                attachState: "error",
                errorKind: "send_failed",
            }),
        ]);
    });

    it.each([
        ["aborts", "c1", true],
        ["does not abort", "c2", false],
    ] as const)(
        "%s an in-flight upload when a convo_meta event targets %s",
        async (_label, eventConvoId, shouldAbort) => {
            const client = new MatronJournalClient();
            const state = internals(client);
            const { database, rows } = attachmentDatabase();
            let uploadStarted!: () => void;
            let releaseUpload!: (value: { media_id: string }) => void;
            let uploadSignal: AbortSignal | undefined;
            const started = new Promise<void>((resolve) => (uploadStarted = resolve));
            const uploadMedia = jest.fn(
                (_bytes: ArrayBuffer, _contentType: string, signal?: AbortSignal) =>
                    new Promise<{ media_id: string }>((resolve, reject) => {
                        uploadSignal = signal;
                        releaseUpload = resolve;
                        uploadStarted();
                        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                            once: true,
                        });
                    }),
            );
            const childConversations = CONVERSATIONS.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, parent_convo_id: "parent" } : conversation,
            );
            database.conversations = jest
                .fn()
                .mockResolvedValue(eventConvoId === "c1" ? childConversations : CONVERSATIONS);
            state.state = signedInState(client);
            state.database = database;
            state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
            state.connection = { send: jest.fn().mockReturnValue(true) };

            const upload = client.sendAttachment(fileFixture("held.bin", "application/octet-stream", [1]), "c1");
            await started;

            await state.handleJournal({
                kind: "journal",
                seq: 21,
                convo_id: eventConvoId,
                ts: Date.now(),
                sender: "user:2",
                type: "convo_meta",
                payload: { parent_convo_id: "parent" },
            });

            expect(uploadSignal?.aborted).toBe(shouldAbort);
            if (!shouldAbort) releaseUpload({ media_id: "media-1" });
            await upload;
            if (shouldAbort) {
                expect([...rows.values()]).toEqual([
                    expect.objectContaining({
                        attachState: "error",
                        errorKind: "send_failed",
                        errorMessage: "Can't send to a read-only subagent transcript.",
                    }),
                ]);
            }
            expect(state.inFlightUploads.size).toBe(0);
            expect(state.uploadConvos.size).toBe(0);
        },
    );

    it("aborts an in-flight upload when a duplicate convo_meta reveals a child conversation", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        let uploadStarted!: () => void;
        let releaseUpload!: (value: { media_id: string }) => void;
        let uploadSignal: AbortSignal | undefined;
        const started = new Promise<void>((resolve) => (uploadStarted = resolve));
        const uploadMedia = jest.fn(
            (_bytes: ArrayBuffer, _contentType: string, signal?: AbortSignal) =>
                new Promise<{ media_id: string }>((resolve, reject) => {
                    uploadSignal = signal;
                    releaseUpload = resolve;
                    uploadStarted();
                    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                        once: true,
                    });
                }),
        );
        database.applyJournal = jest.fn().mockResolvedValue(false);
        database.conversations = jest
            .fn()
            .mockResolvedValue(
                CONVERSATIONS.map((conversation) =>
                    conversation.id === "c1" ? { ...conversation, parent_convo_id: "parent" } : conversation,
                ),
            );
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn().mockReturnValue(true) };

        const upload = client.sendAttachment(fileFixture("held.bin", "application/octet-stream", [1]), "c1");
        await started;
        expect(releaseUpload).toBeDefined();

        await state.handleJournal({
            kind: "journal",
            seq: 21,
            convo_id: "c1",
            ts: Date.now(),
            sender: "user:2",
            type: "convo_meta",
            payload: { parent_convo_id: "parent" },
        });

        expect(uploadSignal?.aborted).toBe(true);
        await upload;
        expect([...rows.values()]).toEqual([
            expect.objectContaining({
                attachState: "error",
                errorKind: "send_failed",
                errorMessage: "Can't send to a read-only subagent transcript.",
            }),
        ]);
        expect([...rows.values()]).not.toEqual([expect.objectContaining({ errorKind: "upload_failed" })]);
        expect(state.inFlightUploads.size).toBe(0);
        expect(state.uploadConvos.size).toBe(0);
    });

    it("keeps an attachment waiting, not failed, when the upload cannot reach the server", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows, media } = attachmentDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockRejectedValue(new JournalApiError("Failed to fetch", 0)),
        };

        await expect(
            client.sendAttachment(fileFixture("waiting.bin", "application/octet-stream", [1]), "c1"),
        ).resolves.toBe("sent");

        const [row] = rows.values();
        expect(row).toMatchObject({ attachState: "uploading", blobRef: null });
        expect(row).not.toHaveProperty("errorKind");
        // Its bytes are stored, so a reload loses nothing and there is nothing to warn about.
        expect(media.has(row.localId)).toBe(true);
        expect(client.hasUnsavedAttachments()).toBe(false);
        state.clearOutboxPumpState();
    });

    it.each([
        [new JournalApiError("File too large.", 413, "too_large"), "too_large", false],
        [new JournalApiError("Forbidden", 403), "upload_failed", true],
    ] as const)("fails an attachment the server refuses (%s)", async (refusal, errorKind, canRetry) => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const uploadMedia = jest.fn().mockRejectedValue(refusal);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };

        await client.sendAttachment(fileFixture("refused.bin", "application/octet-stream", [1]), "c1");

        expect([...rows.values()]).toEqual([expect.objectContaining({ attachState: "error", errorKind })]);
        expect(client.getSnapshot().pendingMessages).toEqual([
            expect.objectContaining({ attachState: "error", canRetry }),
        ]);
        // A refusal is not tried again by itself.
        expect(uploadMedia).toHaveBeenCalledTimes(1);
    });

    it.each([408, 429, 500, 503])("treats HTTP %i as a reason to wait and try again", async (status) => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockRejectedValue(new JournalApiError("busy", status)),
        };

        await client.sendAttachment(fileFixture("later.bin", "application/octet-stream", [1]), "c1");

        expect([...rows.values()][0]).toMatchObject({ attachState: "uploading" });
        state.clearOutboxPumpState();
    });

    it("tries a waiting upload again after a delay, with the same id, and sends it once", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows, media } = attachmentDatabase();
        const uploadMedia = jest
            .fn()
            .mockRejectedValueOnce(new JournalApiError("Failed to fetch", 0))
            .mockRejectedValueOnce(new JournalApiError("Failed to fetch", 0))
            .mockResolvedValue({ media_id: "media-1" });
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };

        await client.sendAttachment(fileFixture("note.webm", "audio/webm", [1, 2]), "c1");
        const localId = [...rows.keys()][0];
        expect(uploadMedia).toHaveBeenCalledTimes(1);

        await jest.advanceTimersByTimeAsync(UPLOAD_RETRY_BASE_MS - 1);
        expect(uploadMedia).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(uploadMedia).toHaveBeenCalledTimes(2);
        // The second wait is twice the first.
        await jest.advanceTimersByTimeAsync(UPLOAD_RETRY_BASE_MS * 2 - 1);
        expect(uploadMedia).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1);
        expect(uploadMedia).toHaveBeenCalledTimes(3);

        const sends = send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
        expect(sends).toEqual([
            expect.objectContaining({ local_id: localId, request_id: localId, blob_ref: "media-1", type: "file" }),
        ]);
        expect(rows.get(localId)).toMatchObject({ attachState: "sending", blobRef: "media-1" });
        // Uploaded: the bytes are no longer kept.
        expect(media.size).toBe(0);
    });

    it("tries waiting uploads at once when the network comes back", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const uploadMedia = jest
            .fn()
            .mockRejectedValueOnce(new JournalApiError("Failed to fetch", 0))
            .mockResolvedValue({ media_id: "media-1" });
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn().mockReturnValue(true) };

        await client.sendAttachment(fileFixture("photo.png", "image/png", [1]), "c1");
        expect(uploadMedia).toHaveBeenCalledTimes(1);

        state.resumeQueuedUploads();
        await jest.advanceTimersByTimeAsync(0);

        expect(uploadMedia).toHaveBeenCalledTimes(2);
        expect([...rows.values()][0]).toMatchObject({ attachState: "sending", blobRef: "media-1" });
    });

    it("uploads and sends an attachment queued before a reload, from its stored bytes", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows, media } = attachmentDatabase();
        rows.set("queued-note", {
            localId: "queued-note",
            convoId: "c1",
            body: "",
            createdAt: 5,
            kind: "file",
            filename: "voice-note.webm",
            contentType: "audio/webm",
            size: 3,
            blobRef: null,
            attachState: "uploading",
            caption: "listen",
        });
        media.set("queued-note", new Uint8Array([7, 8, 9]).buffer);
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "media-9" });
        const send = jest.fn().mockReturnValue(true);
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "uploadMedia").mockImplementation(uploadMedia);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] } as never);

        await state.startSession(SESSION);

        // Still waiting, not failed: the bytes survived the reload.
        expect(rows.get("queued-note")).toMatchObject({ attachState: "uploading" });
        expect(client.getSnapshot().pendingMessages).toEqual([
            expect.objectContaining({ localId: "queued-note", attachState: "uploading" }),
        ]);

        state.connection = { send, stop: jest.fn() };
        await state.handleReady();
        await state.pumpConversation("c1");

        expect(new Uint8Array(uploadMedia.mock.calls[0][0] as ArrayBuffer)).toEqual(new Uint8Array([7, 8, 9]));
        const sends = send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
        expect(sends).toEqual([
            expect.objectContaining({
                local_id: "queued-note",
                blob_ref: "media-9",
                payload: expect.objectContaining({ caption: "listen", local_id: "queued-note" }),
            }),
        ]);
        await client.logout();
    });

    it("keeps queued text behind an attachment that is still uploading, in the same conversation only", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const upload = deferred<{ media_id: string }>();
        const uploadMedia = jest.fn().mockReturnValue(upload.promise);
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };
        const sent = (): string[] =>
            send.mock.calls
                .map(([frame]) => frame)
                .filter((frame) => frame.op === "send")
                .map((frame) => `${frame.convo_id}:${frame.type}:${frame.payload.body ?? frame.blob_ref}`);

        const attaching = client.sendAttachment(fileFixture("photo.png", "image/png", [1]), "c1");
        await PERSIST_TICK();
        expect(uploadMedia).toHaveBeenCalledTimes(1);
        await client.sendMessage("after the photo", "c1");
        await client.sendMessage("elsewhere", "c2");
        await PERSIST_TICK();

        // The other conversation is not held up; this one waits for the photo.
        expect(sent()).toEqual(["c2:text:elsewhere"]);

        upload.resolve({ media_id: "media-1" });
        await attaching;
        await state.pumpConversation("c1");

        expect(sent()).toEqual(["c2:text:elsewhere", "c1:image:media-1", "c1:text:after the photo"]);
        expect(rows.size).toBe(3);
    });

    it("sends the whole outbox again in order on a new connection, and a failed row holds nothing back", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const text = (localId: string, createdAt: number, extra: Partial<PendingMessage> = {}): PendingMessage => ({
            localId,
            convoId: "c1",
            body: localId,
            createdAt,
            ...extra,
        });
        rows.set("third", text("third", 30));
        rows.set("first", text("first", 10));
        rows.set("refused", text("refused", 15, { attachState: "error", errorKind: "send_failed" }));
        rows.set("second", {
            ...text("second", 20),
            body: "",
            kind: "image",
            blobRef: "media-2",
            attachState: "sending",
        });
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia: jest.fn() };
        state.connection = { send };

        await state.handleReady();
        const order = (): string[] =>
            send.mock.calls
                .map(([frame]) => frame)
                .filter((frame) => frame.op === "send")
                .map((frame) => frame.local_id as string);
        expect(order()).toEqual(["first", "second", "third"]);

        // The same connection does not send them twice; the next one does (the journal drops repeats).
        await state.pumpConversation("c1");
        expect(order()).toEqual(["first", "second", "third"]);
        await state.handleReady();
        expect(order()).toEqual(["first", "second", "third", "first", "second", "third"]);
    });

    it("marks the row failed when the journal refuses the send, and retries it as it is", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia: jest.fn() };
        state.connection = { send };

        await client.sendMessage("hello", "c1");
        const localId = [...rows.keys()][0];
        await state.handleFrame({
            kind: "control",
            op: "error",
            code: "feed_read_only",
            ref: "send",
            request_id: localId,
            detail: "an integration feed is read-only",
        });

        expect(rows.get(localId)).toMatchObject({ attachState: "error", errorKind: "send_failed" });
        expect(client.getSnapshot().pendingMessages).toEqual([
            expect.objectContaining({
                localId,
                attachState: "error",
                canRetry: true,
                errorMessage: "Not sent: an integration feed is read-only.",
            }),
        ]);
        // The refusal is shown on the message, not as a connection problem.
        expect(client.getSnapshot().connectionError).toBeUndefined();

        send.mockClear();
        await client.retryAttachment(localId);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ op: "send", type: "text", local_id: localId }));
        expect(rows.get(localId)).not.toHaveProperty("attachState");

        await client.dismissAttachment(localId);
        expect(rows.size).toBe(0);
    });

    it("restart-recovery: two confirmed rows (second never uploaded) both surface as upload_failed after startSession", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        rows.set("row-a", {
            localId: "row-a",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "image",
            filename: "a.png",
            blobRef: null,
            attachState: "uploading",
        });
        rows.set("row-b", {
            localId: "row-b",
            convoId: "c1",
            body: "",
            createdAt: 2,
            kind: "image",
            filename: "b.png",
            blobRef: null,
            attachState: "uploading",
            caption: "b caption",
        });
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);

        await state.startSession(SESSION);

        expect(rows.get("row-a")).toMatchObject({ attachState: "error", errorKind: "upload_failed" });
        expect(rows.get("row-b")).toMatchObject({
            attachState: "error",
            errorKind: "upload_failed",
            caption: "b caption",
        });
        expect(client.getSnapshot().pendingMessages).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ localId: "row-a", attachState: "error" }),
                expect.objectContaining({ localId: "row-b", attachState: "error", caption: "b caption" }),
            ]),
        );
    });

    it("moves uploading to sending and removes the pending row on its own echo", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows, writes } = attachmentDatabase();
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockResolvedValue({ media_id: "media-1" }),
        };
        state.connection = { send };

        await client.sendAttachment(fileFixture("photo.png", "image/png", [1, 2, 3]), "c1");

        const pending = [...rows.values()][0];
        expect(writes.map((message) => message.attachState)).toEqual(["uploading", "sending"]);
        expect(database.queueMedia).toHaveBeenCalledTimes(1);
        expect(pending).toMatchObject({
            convoId: "c1",
            kind: "image",
            filename: "photo.png",
            blobRef: "media-1",
            attachState: "sending",
        });
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({
                op: "send",
                convo_id: "c1",
                type: "image",
                blob_ref: "media-1",
                local_id: pending.localId,
                payload: expect.objectContaining({
                    blob_ref: "media-1",
                    name: "photo.png",
                    filename: "photo.png",
                    local_id: pending.localId,
                }),
            }),
        );
        expect(state.pendingFiles.has(pending.localId)).toBe(false);

        await state.handleJournal({
            kind: "journal",
            seq: 11,
            convo_id: "c1",
            ts: Date.now(),
            sender: "user:2",
            type: "image",
            payload: { local_id: pending.localId, blob_ref: "media-1" },
        });

        expect(rows.size).toBe(0);
        expect(state.pendingFiles.has(pending.localId)).toBe(false);
        expect(client.getSnapshot().pendingMessages).toEqual([]);
    });

    it("reconciles an own echo even when the journal frame is already applied", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const pending: PendingMessage = {
            localId: "duplicate-image",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "image",
            attachState: "sending",
            blobRef: "media-1",
        };
        rows.set(pending.localId, pending);
        database.applyJournal = jest.fn().mockResolvedValue(false);
        state.state = { ...signedInState(client), pendingMessages: [pending] };
        state.database = database;

        await state.handleJournal({
            kind: "journal",
            seq: 10,
            convo_id: "c1",
            ts: 1,
            sender: "user:2",
            type: "image",
            payload: { local_id: pending.localId, blob_ref: "media-1" },
        });

        expect(database.reconcileOwnMessage).toHaveBeenCalledTimes(1);
        expect(rows.size).toBe(0);
        expect(client.getSnapshot().pendingMessages).toEqual([]);
    });

    it("keeps an uploaded attachment waiting, not failed, when there is no connection to send it on", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const offline = jest.fn().mockReturnValue(false);
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockResolvedValue({ media_id: "media-1" }),
        };
        state.connection = { send: offline };

        await client.sendAttachment(fileFixture("notes.txt", "text/plain", [1]), "c1");

        const [row] = rows.values();
        expect(row).toMatchObject({ blobRef: "media-1", attachState: "sending" });
        expect(row).not.toHaveProperty("errorKind");
        expect(state.pendingFiles.size).toBe(0);

        // The next connection sends it, without uploading again.
        const online = jest.fn().mockReturnValue(true);
        state.connection = { send: online };
        await state.handleReady();
        expect(online).toHaveBeenCalledWith(
            expect.objectContaining({ op: "send", local_id: row.localId, blob_ref: "media-1" }),
        );
        expect(state.api!.uploadMedia).toHaveBeenCalledTimes(1);
    });

    it.each(["logout", "startSession"] as const)(
        "guards cross-session egress after %s with no HTTP, database write, or websocket send",
        async (transition) => {
            const client = new MatronJournalClient();
            const state = internals(client);
            const { database: oldDatabase } = attachmentDatabase();
            const newDatabase = fakeDatabase();
            const oldSend = jest.fn().mockReturnValue(true);
            const oldStop = jest.fn();
            let uploadStarted!: () => void;
            let uploadSignal: AbortSignal | undefined;
            const started = new Promise<void>((resolve) => (uploadStarted = resolve));
            const oldUpload = jest.fn(
                (_bytes: ArrayBuffer, _contentType: string, signal?: AbortSignal) =>
                    new Promise<{ media_id: string }>((_resolve, reject) => {
                        uploadSignal = signal;
                        uploadStarted();
                        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                            once: true,
                        });
                    }),
            );
            const newUpload = jest.spyOn(JournalApi.prototype, "uploadMedia");
            const newSend = jest.spyOn(JournalConnection.prototype, "send").mockReturnValue(true);
            jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
            jest.spyOn(JournalDatabase, "open").mockResolvedValue(newDatabase as unknown as JournalDatabase);
            state.state = signedInState(client);
            state.database = oldDatabase;
            state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia: oldUpload };
            state.connection = { send: oldSend, stop: oldStop };

            const upload = client.sendAttachment(fileFixture("held.bin", "application/octet-stream", [1]), "c1");
            await started;
            expect(uploadSignal?.aborted).toBe(false);
            expect(oldDatabase.queueMedia).toHaveBeenCalledTimes(1);

            if (transition === "logout") {
                await client.logout();
            } else {
                await state.startSession({ ...SESSION, token: "token-b", userId: 3, username: "bob" });
            }
            await upload;

            expect(uploadSignal?.aborted).toBe(true);
            expect(oldUpload).toHaveBeenCalledTimes(1);
            expect(newUpload).not.toHaveBeenCalled();
            expect(oldDatabase.queueMedia).toHaveBeenCalledTimes(1);
            expect(oldDatabase.addToOutbox).not.toHaveBeenCalled();
            expect(newDatabase.addToOutbox).not.toHaveBeenCalled();
            expect(oldSend).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send" }));
            expect(newSend).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send" }));
            expect(state.pendingFiles.size).toBe(0);
        },
    );

    it("stops an attachment batch when the session changes during the first upload", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database: oldDatabase } = attachmentDatabase();
        const newDatabase = fakeDatabase();
        const oldSend = jest.fn().mockReturnValue(true);
        const oldStop = jest.fn();
        let uploadStarted!: () => void;
        const started = new Promise<void>((resolve) => (uploadStarted = resolve));
        const oldUpload = jest.fn(
            (_bytes: ArrayBuffer, _contentType: string, signal?: AbortSignal) =>
                new Promise<{ media_id: string }>((_resolve, reject) => {
                    uploadStarted();
                    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                        once: true,
                    });
                }),
        );
        const newUpload = jest.spyOn(JournalApi.prototype, "uploadMedia");
        const newSend = jest.spyOn(JournalConnection.prototype, "send").mockReturnValue(true);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(newDatabase as unknown as JournalDatabase);
        const secondRead = jest.fn<Promise<ArrayBuffer>, []>().mockResolvedValue(new Uint8Array([2]).buffer);
        state.state = signedInState(client);
        state.database = oldDatabase;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia: oldUpload };
        state.connection = { send: oldSend, stop: oldStop };

        const batch = attachFiles(client, [
            fileFixture("first.bin", "application/octet-stream", [1]),
            fileFixture("second.bin", "application/octet-stream", [2], secondRead),
        ]);
        await started;
        await state.startSession({ ...SESSION, token: "token-b", userId: 3, username: "bob" });
        await batch;

        expect(oldUpload).toHaveBeenCalledTimes(1);
        expect(secondRead).not.toHaveBeenCalled();
        expect(newUpload).not.toHaveBeenCalled();
        expect(oldDatabase.queueMedia).toHaveBeenCalledTimes(1);
        expect(oldDatabase.addToOutbox).not.toHaveBeenCalled();
        expect(newDatabase.addToOutbox).not.toHaveBeenCalled();
        expect(oldSend).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send" }));
        expect(newSend).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send" }));
    });

    it("keeps the captured conversation for every file when selection changes mid-batch", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database } = attachmentDatabase();
        const send = jest.fn().mockReturnValue(true);
        let firstUploadStarted!: () => void;
        let releaseFirstUpload!: (value: { media_id: string }) => void;
        const started = new Promise<void>((resolve) => (firstUploadStarted = resolve));
        const uploadMedia = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<{ media_id: string }>((resolve) => {
                        releaseFirstUpload = resolve;
                        firstUploadStarted();
                    }),
            )
            .mockResolvedValueOnce({ media_id: "media-2" });
        const secondRead = jest.fn<Promise<ArrayBuffer>, []>().mockResolvedValue(new Uint8Array([2]).buffer);
        state.state = signedInState(client, "c1");
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };

        const batch = attachFiles(client, [
            fileFixture("first.bin", "application/octet-stream", [1]),
            fileFixture("second.bin", "application/octet-stream", [2], secondRead),
        ]);
        await started;
        state.state = { ...state.state, selectedConversationId: "c2" };
        expect(secondRead).not.toHaveBeenCalled();
        releaseFirstUpload({ media_id: "media-1" });
        await batch;

        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls.map(([operation]) => operation.convo_id)).toEqual(["c1", "c1"]);
    });

    it("processes attachment batches sequentially and continues after one file errors", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        let rejectFirst!: (reason: Error) => void;
        const firstAttempt = new Promise<"sent">((_resolve, reject) => {
            rejectFirst = reject;
        });
        const sendAttachment = jest
            .spyOn(client, "sendAttachment")
            .mockImplementationOnce(() => firstAttempt)
            .mockResolvedValueOnce("sent");
        const first = fileFixture("first.bin", "application/octet-stream", [1]);
        const second = fileFixture("second.bin", "application/octet-stream", [2]);

        const batch = attachFiles(client, [first, second]);

        expect(sendAttachment).toHaveBeenCalledTimes(1);
        expect(sendAttachment).toHaveBeenNthCalledWith(1, first, "c1");
        rejectFirst(new Error("first file failed"));
        await batch;

        expect(sendAttachment).toHaveBeenCalledTimes(2);
        expect(sendAttachment).toHaveBeenNthCalledWith(2, second, "c1");

        // Accepted limitations, not regressions: an absent echo or snapshot_required can leave a row
        // sending (shared with text), and an ambiguous upload timeout can orphan a blob (shared with apple). Snapshot
        // snippets remain [file]/[image] until a live event nudges them (matron-journal snippetOf follow-up).
        // Rolling back with an unsent attachment row can replay it through the old text path; keeping the
        // database version unchanged avoids turning that narrow window into a persistent rollback login wedge.
    });

    it("starts an attachment upload even when the optimistic refresh fails", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        database.events = jest.fn().mockRejectedValueOnce(new Error("refresh failed")).mockResolvedValue([]);
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "media-1" });
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };

        await client.sendAttachment(fileFixture("photo.png", "image/png", [1]), "c1");

        expect(uploadMedia).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ local_id: [...rows.keys()][0] }));
        expect([...rows.values()][0]).toMatchObject({ attachState: "sending", blobRef: "media-1" });
    });

    it("fails a queued attachment whose stored bytes are gone, with nothing to retry", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows, media } = attachmentDatabase();
        const uploadMedia = jest.fn();
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn() };
        // A row from a build that kept the bytes in memory, met again after a reload.
        rows.set("lost", {
            localId: "lost",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "lost.bin",
            contentType: "application/octet-stream",
            size: 1,
            blobRef: null,
            attachState: "uploading",
        });

        await state.pumpConversation("c1");

        expect(media.size).toBe(0);
        expect(uploadMedia).not.toHaveBeenCalled();
        expect([...rows.values()][0]).toMatchObject({ attachState: "error", errorKind: "upload_failed" });
        expect(client.getSnapshot().pendingMessages).toContainEqual(
            expect.objectContaining({ attachState: "error", errorKind: "upload_failed", canRetry: false }),
        );
    });

    it("removes pending bytes on reconcile and dismiss", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase({ reconcileOwnMessage: jest.fn().mockResolvedValue("reconciled") });
        state.state = signedInState(client);
        state.database = database;
        state.pendingFiles.set("reconciled", fileFixture("echo.bin", "application/octet-stream", [1]));
        state.pendingFiles.set("dismissed", fileFixture("dismiss.bin", "application/octet-stream", [2]));

        await state.handleJournal({
            kind: "journal",
            seq: 11,
            convo_id: "c1",
            ts: Date.now(),
            sender: "user:2",
            type: "file",
            payload: { local_id: "reconciled", blob_ref: "media-1" },
        });
        await client.dismissAttachment("dismissed");

        expect(state.pendingFiles.size).toBe(0);
        expect(database.discardOutboxRow).toHaveBeenCalledWith("dismissed", expect.any(Set));
    });

    it("keeps retry bytes for a foreign attachment echo with a colliding local id", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const message: PendingMessage = {
            localId: "collision",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "retry.bin",
            blobRef: null,
            attachState: "error",
            errorKind: "upload_failed",
        };
        rows.set(message.localId, message);
        state.state = signedInState(client);
        state.database = database;
        state.pendingFiles.set(message.localId, fileFixture("retry.bin", "application/octet-stream", [1]));

        await state.handleJournal({
            kind: "journal",
            seq: 11,
            convo_id: "c1",
            ts: Date.now(),
            sender: "user:99",
            type: "file",
            payload: { local_id: message.localId, blob_ref: "foreign-media" },
        });

        expect(rows.has(message.localId)).toBe(true);
        expect(state.pendingFiles.has(message.localId)).toBe(true);

        await state.handleJournal({
            kind: "journal",
            seq: 12,
            convo_id: "c1",
            ts: Date.now(),
            sender: "user:2",
            type: "file",
            payload: { local_id: message.localId, blob_ref: "own-media" },
        });

        expect(rows.has(message.localId)).toBe(false);
        expect(state.pendingFiles.has(message.localId)).toBe(false);
    });

    it("replays only uploaded attachment rows as media events on reconnect", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const rows: PendingMessage[] = [
            {
                localId: "sending-file",
                convoId: "c1",
                body: "",
                createdAt: 1,
                kind: "file",
                filename: "notes.txt",
                blobRef: "media-1",
                attachState: "sending",
            },
            {
                localId: "failed-image",
                convoId: "c1",
                body: "",
                createdAt: 2,
                kind: "image",
                filename: "photo.png",
                blobRef: "media-2",
                attachState: "error",
                errorKind: "send_failed",
            },
            {
                localId: "uploading-file",
                convoId: "c1",
                body: "",
                createdAt: 3,
                kind: "file",
                filename: "waiting.bin",
                blobRef: null,
                attachState: "uploading",
            },
        ];
        const uploadMedia = jest.fn();
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = fakeDatabase({ outbox: jest.fn().mockResolvedValue(rows) });
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };

        await state.handleReady();

        const sends = send.mock.calls.map(([operation]) => operation).filter((operation) => operation.op === "send");
        // The refused one waits for the user's Retry; the one still to upload has no bytes here.
        expect(sends).toEqual([
            expect.objectContaining({ local_id: "sending-file", type: "file", blob_ref: "media-1" }),
        ]);
        expect(sends).not.toContainEqual(expect.objectContaining({ type: "text", payload: { body: "" } }));
        expect(uploadMedia).not.toHaveBeenCalled();
    });

    it("reaps persisted uploads before starting the connection", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        rows.set("orphaned-upload", {
            localId: "orphaned-upload",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "orphan.bin",
            blobRef: null,
            attachState: "uploading",
        });
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        const start = jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);

        await state.startSession(SESSION);

        expect(rows.get("orphaned-upload")).toMatchObject({
            attachState: "error",
            errorKind: "upload_failed",
        });
        expect((database.addToOutbox as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
            start.mock.invocationCallOrder[0],
        );
        expect(client.getSnapshot().pendingMessages).toContainEqual(
            expect.objectContaining({ localId: "orphaned-upload", attachState: "error", canRetry: false }),
        );
    });

    it("continues session startup and surfaces an in-memory error when an upload reap write fails", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        rows.set("orphaned-upload", {
            localId: "orphaned-upload",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "file",
            filename: "orphan.bin",
            blobRef: null,
            attachState: "uploading",
        });
        const successfulWrite = database.addToOutbox;
        database.addToOutbox = jest
            .fn()
            .mockRejectedValueOnce(new Error("reap write failed"))
            .mockImplementation(successfulWrite);
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        const start = jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);

        await state.startSession(SESSION);

        expect(client.getSnapshot().phase).toBe("signed-in");
        expect(start).toHaveBeenCalledTimes(1);
        expect(rows.get("orphaned-upload")?.attachState).toBe("uploading");
        expect(client.getSnapshot().pendingMessages).toContainEqual(
            expect.objectContaining({
                localId: "orphaned-upload",
                attachState: "error",
                errorKind: "storage_failed",
                canRetry: false,
            }),
        );
    });

    it("retries an upload in place with the original identity", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const message: PendingMessage = {
            localId: "retry-upload",
            convoId: "c1",
            body: "",
            createdAt: 123,
            kind: "file",
            filename: "retry.bin",
            contentType: "application/octet-stream",
            size: 1,
            blobRef: null,
            attachState: "error",
            errorKind: "upload_failed",
        };
        rows.set(message.localId, message);
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "media-retry" });
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };
        state.pendingFiles.set(message.localId, fileFixture("retry.bin", "application/octet-stream", [1]));

        await client.retryAttachment(message.localId);

        expect(rows.size).toBe(1);
        expect(rows.get(message.localId)).toMatchObject({
            localId: message.localId,
            convoId: message.convoId,
            createdAt: message.createdAt,
            blobRef: "media-retry",
            attachState: "sending",
        });
        expect(uploadMedia).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ local_id: message.localId }));
        expect(state.pendingFiles.has(message.localId)).toBe(false);
    });

    it("offers dismiss only when upload bytes are gone or an error is permanent", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const messages: PendingMessage[] = (["upload_failed", "too_large", "empty"] as const).map(
            (errorKind, index) => ({
                localId: errorKind,
                convoId: "c1",
                body: "",
                createdAt: index,
                kind: "file",
                blobRef: null,
                attachState: "error",
                errorKind,
            }),
        );
        const database = fakeDatabase({ outbox: jest.fn().mockResolvedValue(messages) });
        const uploadMedia = jest.fn();
        const send = jest.fn();
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };

        await state.refreshSelectedConversation("c1");
        await Promise.all(messages.map((message) => client.retryAttachment(message.localId)));

        expect(client.getSnapshot().pendingMessages).toEqual(
            messages.map((message) => expect.objectContaining({ localId: message.localId, canRetry: false })),
        );
        expect(uploadMedia).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(database.addToOutbox).not.toHaveBeenCalled();
    });

    it("retries send_failed without re-uploading and clears it on its own echo", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const message: PendingMessage = {
            localId: "retry-send",
            convoId: "c1",
            body: "",
            createdAt: 1,
            kind: "image",
            filename: "photo.png",
            contentType: "image/png",
            size: 1,
            blobRef: "media-1",
            attachState: "error",
            errorKind: "send_failed",
        };
        rows.set(message.localId, message);
        const uploadMedia = jest.fn();
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };

        await client.retryAttachment(message.localId);

        expect(uploadMedia).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ local_id: message.localId, type: "image", blob_ref: message.blobRef }),
        );
        expect(rows.get(message.localId)).toMatchObject({ attachState: "sending", blobRef: "media-1" });

        await state.handleJournal({
            kind: "journal",
            seq: 11,
            convo_id: "c1",
            ts: Date.now(),
            sender: "user:2",
            type: "image",
            payload: { local_id: message.localId, blob_ref: "media-1" },
        });

        expect(rows.has(message.localId)).toBe(false);
        expect(client.getSnapshot().pendingMessages).toEqual([]);
    });

    it("gives up on a file read that never settles and goes on to the next file", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "media-2" });
        const heldRead = jest.fn(() => new Promise<ArrayBuffer>(() => undefined));
        const nextRead = jest.fn<Promise<ArrayBuffer>, []>().mockResolvedValue(new Uint8Array([2]).buffer);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn().mockReturnValue(true) };

        const batch = attachFiles(client, [
            fileFixture("held.bin", "application/octet-stream", [1], heldRead),
            fileFixture("next.bin", "application/octet-stream", [2], nextRead),
        ]);
        await jest.advanceTimersByTimeAsync(0);
        expect(heldRead).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        await batch;

        // The file that could not be read was never queued.
        expect([...rows.values()].map((row) => row.filename)).toEqual(["next.bin"]);
        expect([...rows.values()][0]).toMatchObject({ blobRef: "media-2", attachState: "sending" });
        expect(nextRead).toHaveBeenCalledTimes(1);
        expect(uploadMedia).toHaveBeenCalledTimes(1);
        expect(client.hasUnsavedAttachments()).toBe(false);
    });

    it("leaves an upload that hits its deadline waiting, and sends it before the files after it", async () => {
        jest.useFakeTimers();
        const fetchMock = jest
            .fn()
            .mockImplementationOnce(
                (_url: string, init: RequestInit) =>
                    new Promise((_resolve, reject) => {
                        init.signal?.addEventListener(
                            "abort",
                            () => reject(new DOMException("The operation was aborted.", "AbortError")),
                            { once: true },
                        );
                    }),
            )
            .mockImplementation(async (_url: string, init: RequestInit) => ({
                status: 200,
                headers: new Headers({ "Content-Type": "application/json" }),
                arrayBuffer: async () =>
                    new NodeTextEncoder().encode(
                        JSON.stringify({
                            media_id: `media-${new Uint8Array(init.body as ArrayBuffer)[0]}`,
                            size: 1,
                            content_type: "application/octet-stream",
                        }),
                    ).buffer,
            }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.database = database;
        state.api = new JournalApi("https://journal.example", "token") as unknown as ClientInternals["api"];
        state.connection = { send };

        const batch = attachFiles(client, [
            fileFixture("stalled.bin", "application/octet-stream", [1]),
            fileFixture("next.bin", "application/octet-stream", [2]),
        ]);
        await jest.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60_000);
        await batch;

        // Timed out is not refused: the first file went again, and the two left in the order made.
        expect([...rows.values()].find((row) => row.filename === "stalled.bin")).toMatchObject({
            blobRef: "media-1",
            attachState: "sending",
        });
        expect([...rows.values()].find((row) => row.filename === "next.bin")).toMatchObject({
            blobRef: "media-2",
            attachState: "sending",
        });
        expect(send.mock.calls.map(([frame]) => frame.blob_ref)).toEqual(["media-1", "media-2"]);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("allows files above the old client policy limit when the server accepts them", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const arrayBuffer = jest.fn().mockResolvedValue(new Uint8Array([1]).buffer);
        const uploadMedia = jest.fn().mockResolvedValue({ media_id: "media-large" });
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn().mockReturnValue(true) };
        const file = {
            name: "server-accepted.bin",
            type: "application/octet-stream",
            size: 50 * 1024 * 1024 + 1,
            arrayBuffer,
        } as unknown as File;

        await client.sendAttachment(file, "c1");

        expect(arrayBuffer).toHaveBeenCalledTimes(1);
        expect(uploadMedia).toHaveBeenCalledTimes(1);
        expect([...rows.values()][0]).toMatchObject({ attachState: "sending", blobRef: "media-large" });
    });

    it("rejects a file above the browser memory-safety ceiling before reading it", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const arrayBuffer = jest.fn();
        const uploadMedia = jest.fn();
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send: jest.fn() };
        const file = {
            name: "oversized.bin",
            type: "application/octet-stream",
            size: 512 * 1024 * 1024 + 1,
            arrayBuffer,
        } as unknown as File;

        await client.sendAttachment(file, "c1");

        expect([...rows.values()][0]).toMatchObject({ attachState: "error", errorKind: "browser_memory_limit" });
        expect(arrayBuffer).not.toHaveBeenCalled();
        expect(uploadMedia).not.toHaveBeenCalled();
        expect(state.pendingFiles.size).toBe(0);
    });

    it("preserves a structured upload error code in the attachment state", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn().mockRejectedValue(new JournalApiError("File too large.", 413, "too_large")),
        };
        state.connection = { send: jest.fn() };

        await client.sendAttachment(fileFixture("server-rejected.bin", "application/octet-stream", [1]), "c1");

        expect([...rows.values()][0]).toMatchObject({ attachState: "error", errorKind: "too_large" });
        expect(state.pendingFiles.size).toBe(0);
    });

    it("preserves Electron's unsupported upload as a terminal error with its original message", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest
                .fn()
                .mockRejectedValue(
                    new JournalApiError(
                        "Attachments aren't supported in the desktop build yet.",
                        0,
                        "electron_binary_unsupported",
                    ),
                ),
        };
        state.connection = { send: jest.fn() };

        await client.sendAttachment(fileFixture("desktop.bin", "application/octet-stream", [1]), "c1");

        expect([...rows.values()][0]).toMatchObject({
            attachState: "error",
            errorKind: "electron_binary_unsupported",
            errorMessage: "Attachments aren't supported in the desktop build yet.",
        });
        expect(client.getSnapshot().pendingMessages[0]?.canRetry).toBe(false);
        expect(state.pendingFiles.size).toBe(0);
    });

    it("does not retain pending bytes for an empty-file terminal error", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const file = fileFixture("empty.txt", "text/plain", []);
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia: jest.fn(),
        };

        await client.sendAttachment(file, "c1");

        expect([...rows.values()][0]).toMatchObject({ attachState: "error", errorKind: "empty" });
        expect(state.pendingFiles.size).toBe(0);
    });
});

describe("MatronJournalClient attachment tray", () => {
    const png = (name: string, byte = 1): File => fileFixture(name, "image/png", [byte]);
    const flush = async (): Promise<void> => {
        for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    };

    function trayClient(uploadMedia: jest.Mock = jest.fn().mockResolvedValue({ media_id: "m" })): {
        client: MatronJournalClient;
        state: ClientInternals;
        send: jest.Mock;
        uploadMedia: jest.Mock;
        database: FakeDatabase;
        rows: Map<string, PendingMessage>;
        media: Map<string, ArrayBuffer>;
    } {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        const { database, rows, media } = attachmentDatabase();
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }), uploadMedia };
        state.connection = { send };
        return { client, state, send, uploadMedia, database, rows, media };
    }

    const tray = (client: MatronJournalClient, convoId = "c1") =>
        client.getSnapshot().composerAttachments[convoId] ?? [];
    const frames = (send: jest.Mock) =>
        send.mock.calls
            .map(([frame]) => frame as { op: string; blob_ref: string; payload: Record<string, unknown> })
            .filter((frame) => frame.op === "send");

    it("stages files per conversation without uploading, and removes one on request", () => {
        const { client, state, uploadMedia } = trayClient();

        client.stageFiles([png("a.png"), png("b.png")]);
        state.state = { ...state.state, selectedConversationId: "c2" };
        client.stageFiles([png("c.png")]);

        expect(tray(client, "c1").map((item) => [item.file.name, item.state])).toEqual([
            ["a.png", "staged"],
            ["b.png", "staged"],
        ]);
        expect(tray(client, "c2").map((item) => item.file.name)).toEqual(["c.png"]);
        expect(uploadMedia).not.toHaveBeenCalled();

        client.removeStagedFile("c1", tray(client, "c1")[0].id);
        expect(tray(client, "c1").map((item) => item.file.name)).toEqual(["b.png"]);
        client.removeStagedFile("c1", tray(client, "c1")[0].id);
        expect(client.getSnapshot().composerAttachments).toEqual({ c2: [expect.anything()] });
    });

    it("marks an empty file unsendable, and holds the send until it is removed", async () => {
        const { client, uploadMedia } = trayClient();

        client.stageFiles([png("a.png"), fileFixture("empty.txt", "text/plain", [])]);
        expect(tray(client)[1]).toMatchObject({ state: "failed", unsendable: true, error: "That file is empty." });

        await expect(client.sendStagedFiles("c1", "hi")).resolves.toEqual({
            outcome: "skipped",
            captionDelivered: false,
        });
        expect(uploadMedia).not.toHaveBeenCalled();

        client.removeStagedFile("c1", tray(client)[1].id);
        await expect(client.sendStagedFiles("c1", "hi")).resolves.toEqual({ outcome: "sent", captionDelivered: true });
    });

    it("sends a lone file with the text as its caption and no batch keys", async () => {
        const { client, state, send } = trayClient();

        client.stageFiles([png("a.png")]);
        await expect(client.sendStagedFiles("c1", "  look at this  ")).resolves.toEqual({
            outcome: "sent",
            captionDelivered: true,
        });
        // Queued: out of the tray at once, whatever the upload does next.
        expect(client.getSnapshot().composerAttachments).toEqual({});
        await state.pumpConversation("c1");

        expect(frames(send)).toHaveLength(1);
        expect(frames(send)[0]).toMatchObject({ op: "send", type: "image", blob_ref: "m" });
        expect(frames(send)[0].payload).toMatchObject({ caption: "look at this", name: "a.png" });
        expect(frames(send)[0].payload).not.toHaveProperty("batch_id");
    });

    it("sends picked audio as a file, including on reconnect replay", async () => {
        const { client, state, send, rows } = trayClient();
        send.mockReturnValueOnce(false);

        client.stageFiles([fileFixture("music.mp3", "audio/mpeg", [1])]);
        await client.sendStagedFiles("c1", "listen to this");
        await state.pumpConversation("c1");

        // No connection took it: it waits, uploaded, and is not a failure.
        const [row] = rows.values();
        expect(row).toMatchObject({ attachState: "sending", blobRef: "m", asFile: true });
        expect(row).not.toHaveProperty("errorKind");

        send.mockClear();
        await state.handleReady();
        expect(frames(send)).toEqual([
            expect.objectContaining({
                op: "send",
                local_id: row.localId,
                payload: expect.objectContaining({
                    filename: "music.mp3",
                    content_type: "audio/mpeg",
                    caption: "listen to this",
                    local_id: row.localId,
                    as_file: true,
                }),
            }),
        ]);
    });

    it("uploads several files in order under one batch, with the caption on the first only", async () => {
        const order: number[] = [];
        const uploadMedia = jest.fn().mockImplementation(async (bytes: ArrayBuffer) => {
            const byte = new Uint8Array(bytes)[0];
            order.push(byte);
            return { media_id: `m${byte}` };
        });
        const { client, state, send } = trayClient(uploadMedia);

        client.stageFiles([png("a.png", 1), fileFixture("b.mp3", "audio/mpeg", [2]), png("c.png", 3)]);
        await client.sendStagedFiles("c1", "three things");
        await state.pumpConversation("c1");

        expect(order).toEqual([1, 2, 3]);
        const sent = frames(send);
        expect(sent.map((frame) => frame.blob_ref)).toEqual(["m1", "m2", "m3"]);
        const batchId = sent[0].payload.batch_id;
        expect(typeof batchId).toBe("string");
        expect(
            sent.map((frame) => [frame.payload.batch_id, frame.payload.batch_index, frame.payload.batch_total]),
        ).toEqual([
            [batchId, 1, 3],
            [batchId, 2, 3],
            [batchId, 3, 3],
        ]);
        expect(sent.map((frame) => frame.payload.caption)).toEqual(["three things", undefined, undefined]);
        expect(sent[0].payload).not.toHaveProperty("as_file");
        expect(sent[1].payload).toMatchObject({ filename: "b.mp3", as_file: true });
        expect(sent[2].payload).not.toHaveProperty("as_file");
    });

    it("stores a batch with its bytes in one write, and sends none of it until every file is uploaded", async () => {
        const second = deferred<{ media_id: string }>();
        const uploadMedia = jest
            .fn()
            .mockResolvedValueOnce({ media_id: "m1" })
            .mockReturnValueOnce(second.promise)
            .mockResolvedValue({ media_id: "m3" });
        const { client, state, send, database, rows, media } = trayClient(uploadMedia);

        client.stageFiles([png("a.png", 1), png("b.png", 2), png("c.png", 3)]);
        await client.sendStagedFiles("c1", "all three");
        await flush();

        expect(database.queueMedia).toHaveBeenCalledTimes(1);
        expect((database.queueMedia as jest.Mock).mock.calls[0][0]).toHaveLength(3);
        // The first is uploaded, the second is on its way: nothing has been sent yet.
        expect([...rows.values()].map((row) => row.blobRef)).toEqual(["m1", null, null]);
        expect(frames(send)).toEqual([]);
        expect(media.size).toBe(2);
        // The tray is free again while they upload.
        expect(tray(client)).toEqual([]);

        second.resolve({ media_id: "m2" });
        await state.pumpConversation("c1");

        expect(frames(send).map((frame) => frame.blob_ref)).toEqual(["m1", "m2", "m3"]);
        expect(media.size).toBe(0);
    });

    it("holds the whole batch while one of its files has failed, and sends the rest renumbered once it is discarded", async () => {
        const uploadMedia = jest
            .fn()
            .mockRejectedValueOnce(new JournalApiError("File too large.", 413, "too_large"))
            .mockImplementation(async (bytes: ArrayBuffer) => ({ media_id: `m${new Uint8Array(bytes)[0]}` }));
        const { client, state, send, rows } = trayClient(uploadMedia);

        client.stageFiles([png("a.png", 1), png("b.png", 2), png("c.png", 3)]);
        await expect(client.sendStagedFiles("c1", "caption")).resolves.toEqual({
            outcome: "sent",
            captionDelivered: true,
        });
        await state.pumpConversation("c1");

        const refused = [...rows.values()].find((row) => row.filename === "a.png")!;
        expect(refused).toMatchObject({ attachState: "error", errorKind: "too_large" });
        expect(frames(send)).toEqual([]);
        // Text sent after the stuck batch is not held back by it.
        await client.sendMessage("and a note", "c1");
        await state.pumpConversation("c1");
        expect(frames(send).map((frame) => frame.payload.body)).toEqual(["and a note"]);

        send.mockClear();
        await client.dismissAttachment(refused.localId);
        await state.pumpConversation("c1");

        const sent = frames(send);
        expect(sent.map((frame) => frame.blob_ref)).toEqual(["m2", "m3"]);
        expect(sent.map((frame) => [frame.payload.batch_index, frame.payload.batch_total])).toEqual([
            [1, 2],
            [2, 2],
        ]);
        // The words that rode on the discarded file go with the first that is left.
        expect(sent.map((frame) => frame.payload.caption)).toEqual(["caption", undefined]);
    });

    it("keeps a file being saved in the tray until it is stored, and will not send the tray twice", async () => {
        const { client, database } = trayClient();
        const stored = deferred<void>();
        database.queueMedia = jest.fn().mockReturnValue(stored.promise);
        client.stageFiles([png("a.png"), png("b.png")]);

        const sending = client.sendStagedFiles("c1", "");
        await flush();
        expect(tray(client).map((item) => item.state)).toEqual(["queued", "queued"]);
        // A file part of the send in flight can't be removed from under it.
        client.removeStagedFile("c1", tray(client)[0].id);
        expect(tray(client)).toHaveLength(2);
        // Nor can the tray be sent twice.
        await expect(client.sendStagedFiles("c1", "")).resolves.toEqual({
            outcome: "skipped",
            captionDelivered: false,
        });
        // Until the bytes are stored, leaving would lose them.
        expect(client.hasUnsafeUnsentWork()).toBe(true);

        stored.resolve();
        await sending;
        expect(tray(client)).toEqual([]);
        expect(client.hasUnsafeUnsentWork()).toBe(false);
    });

    it("keeps every file in the tray with a clear message when the device has no room to queue them", async () => {
        const { client, send, database, rows, uploadMedia } = trayClient();
        database.queueMedia = jest
            .fn()
            .mockRejectedValue(new DOMException("The quota has been exceeded.", "QuotaExceededError"));

        client.stageFiles([png("a.png", 1), png("b.png", 2)]);
        await expect(client.sendStagedFiles("c1", "caption")).resolves.toEqual({
            outcome: "failed",
            captionDelivered: false,
        });

        expect(rows.size).toBe(0);
        expect(uploadMedia).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(tray(client).map((item) => [item.file.name, item.state, item.error])).toEqual([
            ["a.png", "failed", STORAGE_FULL_NOTICE],
            ["b.png", "failed", STORAGE_FULL_NOTICE],
        ]);
        expect(client.getSnapshot().sendTick).toBe(0);

        // Once there is room, the same tray sends.
        database.queueMedia = jest.fn(async (entries: { message: PendingMessage }[]) => {
            for (const { message } of entries) rows.set(message.localId, message);
        });
        await expect(client.sendStagedFiles("c1", "caption")).resolves.toEqual({
            outcome: "sent",
            captionDelivered: true,
        });
        expect(tray(client)).toEqual([]);
        expect(rows.size).toBe(2);
    });

    it("queues the tray with no network at all, and the caption with it", async () => {
        const { client, state, send, rows, media } = trayClient(
            jest.fn().mockRejectedValue(new JournalApiError("Failed to fetch", 0)),
        );

        client.stageFiles([png("a.png")]);
        await expect(client.sendStagedFiles("c1", "caption")).resolves.toEqual({
            outcome: "sent",
            captionDelivered: true,
        });
        await state.pumpConversation("c1");

        expect(send).not.toHaveBeenCalled();
        expect(tray(client)).toEqual([]);
        expect([...rows.values()]).toEqual([
            expect.objectContaining({ attachState: "uploading", caption: "caption", blobRef: null }),
        ]);
        expect(media.size).toBe(1);
        expect(client.hasUnsafeUnsentWork()).toBe(false);
        state.clearOutboxPumpState();
    });
});

describe("MatronJournalClient voice notes", () => {
    beforeEach(() => {
        localStorage.clear();
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it("routes an audio file to the explicit conversation without staging it", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client, "c2");
        const sendAttachment = jest.spyOn(client, "sendAttachment").mockResolvedValue("sent");
        const blob = new Blob(["voice"], { type: "audio/mp4" });

        await expect(client.sendVoiceNote(blob, "c1")).resolves.toBe("sent");

        expect(sendAttachment).toHaveBeenCalledTimes(1);
        const [file, convoId] = sendAttachment.mock.calls[0];
        expect(convoId).toBe("c1");
        expect(file).toBeInstanceOf(File);
        expect(file.name).toBe("voice-note.m4a");
        expect(file.type).toBe("audio/mp4");
        expect(file.type).toMatch(/^audio\//);
    });

    it("sends the typed draft as the voice note's caption, trimmed, and none when blank", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client, "c1");
        const sendAttachment = jest.spyOn(client, "sendAttachment").mockResolvedValue("sent");
        const blob = new Blob(["voice"], { type: "audio/webm" });

        await client.sendVoiceNote(blob, "c1", client.sessionGeneration, "  see https://example.com  ");
        await client.sendVoiceNote(blob, "c1", client.sessionGeneration, "   ");

        expect(sendAttachment.mock.calls[0][2]).toBe("see https://example.com");
        expect(sendAttachment.mock.calls[1][2]).toBeUndefined();
    });

    it("rejects a voice note captured by an earlier session before attachment dispatch", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        const capturedSessionGen = client.sessionGeneration;
        state.sessionGen += 1;
        const sendAttachment = jest.spyOn(client, "sendAttachment").mockResolvedValue("sent");

        await expect(
            client.sendVoiceNote(new Blob(["voice"], { type: "audio/webm" }), "c1", capturedSessionGen),
        ).resolves.toBe("skipped");

        expect(sendAttachment).not.toHaveBeenCalled();
    });

    it("skips empty, unselected, child, and archived voice notes before attachment dispatch", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const sendAttachment = jest.spyOn(client, "sendAttachment").mockResolvedValue("sent");
        const audio = new Blob(["voice"], { type: "audio/webm" });

        state.state = { ...signedInState(client), selectedConversationId: undefined };
        await expect(client.sendVoiceNote(audio)).resolves.toBe("skipped");
        await expect(client.sendVoiceNote(new Blob([], { type: "audio/webm" }), "c1")).resolves.toBe("skipped");

        state.state = {
            ...signedInState(client),
            conversations: [
                ...CONVERSATIONS,
                {
                    ...CONVERSATIONS[0],
                    id: "child",
                    parent_convo_id: "c1",
                },
            ],
        };
        await expect(client.sendVoiceNote(audio, "child")).resolves.toBe("skipped");

        state.state = { ...signedInState(client), archivedIds: new Set(["c1"]) };
        await expect(client.sendVoiceNote(audio, "c1")).resolves.toBe("skipped");

        expect(sendAttachment).not.toHaveBeenCalled();
    });

    it.each(["sent", "persisted-terminal", "persist-failed"] as const)(
        "forwards the %s attachment outcome",
        async (outcome) => {
            const client = new MatronJournalClient();
            const state = internals(client);
            state.state = signedInState(client);
            jest.spyOn(client, "sendAttachment").mockResolvedValue(outcome);

            await expect(client.sendVoiceNote(new Blob(["voice"], { type: "audio/ogg" }), "c1")).resolves.toBe(outcome);
        },
    );

    it("returns persist-failed when the voice outbox write fails", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.database = fakeDatabase({ addToOutbox: jest.fn().mockRejectedValue(new Error("storage full")) });
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }) };

        await expect(client.sendVoiceNote(new Blob(["voice"], { type: "audio/webm" }), "c1")).resolves.toBe(
            "persist-failed",
        );
    });

    it("keeps a voice note recorded offline waiting, and sends it once on reconnect without as_file", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const { database, rows } = attachmentDatabase();
        const send = jest.fn().mockReturnValue(true);
        const uploadMedia = jest
            .fn()
            .mockRejectedValueOnce(new JournalApiError("Failed to fetch", 0))
            .mockResolvedValue({ media_id: "m" });
        const arrayBufferDescriptor = Object.getOwnPropertyDescriptor(File.prototype, "arrayBuffer");
        Object.defineProperty(File.prototype, "arrayBuffer", {
            configurable: true,
            value: jest.fn().mockResolvedValue(new Uint8Array([1, 2, 3]).buffer),
        });
        state.state = signedInState(client);
        state.database = database;
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            uploadMedia,
        };
        state.connection = { send };

        try {
            await expect(client.sendVoiceNote(new Blob(["voice"], { type: "audio/webm" }), "c1")).resolves.toBe("sent");

            expect(client.getSnapshot().pendingMessages).toEqual([
                expect.objectContaining({
                    filename: "voice-note.webm",
                    contentType: "audio/webm",
                    attachState: "uploading",
                }),
            ]);
            const [row] = rows.values();
            expect(row).not.toHaveProperty("asFile");
            expect(row).not.toHaveProperty("errorKind");
            expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ op: "send" }));

            await state.handleReady();
            await state.pumpConversation("c1");
            const sends = send.mock.calls.map(([frame]) => frame).filter((frame) => frame.op === "send");
            expect(sends).toHaveLength(1);
            const payload = sends[0].payload;
            expect(payload).toMatchObject({ filename: "voice-note.webm", content_type: "audio/webm" });
            expect(payload).not.toHaveProperty("as_file");

            send.mockClear();
            await state.handleReady();
            expect(send).toHaveBeenCalledWith(
                expect.objectContaining({ op: "send", local_id: row.localId, request_id: row.localId, payload }),
            );
        } finally {
            if (arrayBufferDescriptor) Object.defineProperty(File.prototype, "arrayBuffer", arrayBufferDescriptor);
            else delete (File.prototype as Partial<File>).arrayBuffer;
        }
    });
});

describe("session-controls flags", () => {
    function withConvos(convos: Conversation[]): { client: MatronJournalClient; state: ClientInternals } {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = { ...signedInState(client), conversations: convos, selectedConversationId: undefined };
        state.database = fakeDatabase({ conversations: jest.fn().mockResolvedValue(convos) });
        return { client, state };
    }

    beforeEach(() => localStorage.clear());

    afterEach(() => jest.restoreAllMocks());

    it("seeds pinned/favorite/unread sets from storage on startSession", async () => {
        pinnedStore.write(SESSION, new Set(["c1"]));
        favoriteStore.write(SESSION, new Set(["c2"]));
        unreadStore.write(SESSION, new Set(["c3"]));
        const client = new MatronJournalClient();
        const database = fakeDatabase();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        await internals(client).startSession(SESSION);
        const snapshot = client.getSnapshot();
        expect(snapshot.pinnedIds).toEqual(new Set(["c1"]));
        expect(snapshot.favoriteIds).toEqual(new Set(["c2"]));
        expect(snapshot.unreadOverrideIds).toEqual(new Set(["c3"]));
    });

    it("keeps preferences unavailable when one bootstrap read fails and an unrelated write succeeds", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        const originalGetItem = Storage.prototype.getItem;
        const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
            if (key === pinnedStore.storageKey(SESSION)) throw new Error("unavailable");
            return originalGetItem.call(this, key);
        });
        await internals(client).startSession(SESSION);
        getItem.mockRestore();

        expect(client.getSnapshot().preferencesUnavailable).toBe(true);
        client.favoriteConversation("c1");
        expect(client.getSnapshot().preferencesUnavailable).toBe(true);
    });

    it("keeps preferences unavailable after a write failure and an unrelated write succeeds", () => {
        const { client } = withConvos(CONVERSATIONS);
        const originalSetItem = Storage.prototype.setItem;
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (
            this: Storage,
            key,
            value,
        ) {
            if (key === pinnedStore.storageKey(SESSION)) throw new Error("full");
            return originalSetItem.call(this, key, value);
        });

        client.pinConversation("c1");
        expect(client.getSnapshot().preferencesUnavailable).toBe(true);
        client.favoriteConversation("c2");

        expect(client.getSnapshot().preferencesUnavailable).toBe(true);
        setItem.mockRestore();
    });

    it("probes write availability across relogin and clears the warning only after recovery", async () => {
        const client = new MatronJournalClient();
        const database = fakeDatabase();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        await internals(client).startSession(SESSION);

        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("full");
        });
        client.pinConversation("c1");
        expect(client.getSnapshot().preferencesUnavailable).toBe(true);

        await client.logout();
        await internals(client).startSession(SESSION);
        expect(client.getSnapshot().preferencesUnavailable).toBe(true);

        setItem.mockRestore();
        await client.logout();
        await internals(client).startSession(SESSION);

        expect(client.getSnapshot().preferencesUnavailable).toBe(false);
    });

    it("preserves prior in-memory flag sets when replaceSnapshot re-read throws", async () => {
        const { client, state } = withConvos(CONVERSATIONS);
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            snapshot: jest.fn().mockResolvedValue({ seq: 1, conversations: CONVERSATIONS }),
        };
        state.state = { ...client.getSnapshot(), pinnedIds: new Set(["c1"]) };
        const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new Error("unavailable");
        });
        await state.replaceSnapshot();
        getItem.mockRestore();
        expect(client.getSnapshot().pinnedIds).toEqual(new Set(["c1"]));
    });

    it("degrades on a failed snapshot re-read and recovers after every re-read succeeds", async () => {
        const { client, state } = withConvos(CONVERSATIONS);
        state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            snapshot: jest.fn().mockResolvedValue({ seq: 1, conversations: CONVERSATIONS }),
        };
        const originalGetItem = Storage.prototype.getItem;
        const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
            if (key === favoriteStore.storageKey(SESSION)) throw new Error("unavailable");
            return originalGetItem.call(this, key);
        });

        await state.replaceSnapshot();
        expect(client.getSnapshot().preferencesUnavailable).toBe(true);

        getItem.mockRestore();
        await state.replaceSnapshot();
        expect(client.getSnapshot().preferencesUnavailable).toBe(false);
    });

    it("patches the matching set when a foreign-tab storage event fires for each of the four keys", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        await internals(client).startSession(SESSION);
        const fire = (key: string, ids: string[]): void => {
            localStorage.setItem(key, JSON.stringify(ids));
            window.dispatchEvent(new StorageEvent("storage", { key, newValue: JSON.stringify(ids) }));
        };
        fire(archiveStore.storageKey(SESSION), ["c2"]);
        expect(client.getSnapshot().archivedIds).toEqual(new Set(["c2"]));
        fire(pinnedStore.storageKey(SESSION), ["c1"]);
        expect(client.getSnapshot().pinnedIds).toEqual(new Set(["c1"]));
        fire(favoriteStore.storageKey(SESSION), ["c1"]);
        expect(client.getSnapshot().favoriteIds).toEqual(new Set(["c1"]));
        fire(unreadStore.storageKey(SESSION), ["c1"]);
        expect(client.getSnapshot().unreadOverrideIds).toEqual(new Set(["c1"]));
    });

    it("recovers failed write provenance after a matching foreign-tab write succeeds", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        await internals(client).startSession(SESSION);
        const originalSetItem = Storage.prototype.setItem;
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (
            this: Storage,
            key,
            value,
        ) {
            if (key === pinnedStore.storageKey(SESSION)) throw new Error("full");
            return originalSetItem.call(this, key, value);
        });
        client.pinConversation("c1");
        expect(client.getSnapshot().preferencesUnavailable).toBe(true);
        setItem.mockRestore();

        localStorage.setItem(pinnedStore.storageKey(SESSION), JSON.stringify(["c1"]));
        window.dispatchEvent(
            new StorageEvent("storage", {
                key: pinnedStore.storageKey(SESSION),
                newValue: JSON.stringify(["c1"]),
            }),
        );

        expect(client.getSnapshot().pinnedIds).toEqual(new Set(["c1"]));
        expect(client.getSnapshot().preferencesUnavailable).toBe(false);
    });

    it("does not recover from a parseable storage event when the backing store read still fails", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        await internals(client).startSession(SESSION);
        const originalGetItem = Storage.prototype.getItem;
        const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
            if (key === pinnedStore.storageKey(SESSION)) throw new Error("unavailable");
            return originalGetItem.call(this, key);
        });

        window.dispatchEvent(
            new StorageEvent("storage", {
                key: pinnedStore.storageKey(SESSION),
                newValue: JSON.stringify(["c1"]),
            }),
        );

        expect(client.getSnapshot().preferencesUnavailable).toBe(true);
        expect(client.getSnapshot().pinnedIds).toEqual(new Set());
        getItem.mockRestore();
    });

    it("pins/unpins, persisting to the pinned store and patching pinnedIds", () => {
        const { client } = withConvos(CONVERSATIONS);
        client.pinConversation("c1");
        expect(client.getSnapshot().pinnedIds.has("c1")).toBe(true);
        expect(pinnedStore.read(SESSION).ids.has("c1")).toBe(true);
        client.unpinConversation("c1");
        expect(client.getSnapshot().pinnedIds.has("c1")).toBe(false);
        expect(pinnedStore.read(SESSION).ids.has("c1")).toBe(false);
    });

    it("favorites/unfavorites symmetrically", () => {
        const { client } = withConvos(CONVERSATIONS);
        client.favoriteConversation("c1");
        expect(client.getSnapshot().favoriteIds.has("c1")).toBe(true);
        expect(favoriteStore.read(SESSION).ids.has("c1")).toBe(true);
        client.unfavoriteConversation("c1");
        expect(client.getSnapshot().favoriteIds.has("c1")).toBe(false);
    });

    it("markConversationUnread adds to unreadOverrideIds and persists", () => {
        const { client } = withConvos(CONVERSATIONS);
        client.markConversationUnread("c1");
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(true);
        expect(unreadStore.read(SESSION).ids.has("c1")).toBe(true);
    });

    it("marks an override-only row (unread_count 0) read by clearing the override; returns true", () => {
        const { client } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 0 }]);
        client.markConversationUnread("c1");
        const ok = client.markConversationRead("c1");
        expect(ok).toBe(true);
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(false);
    });

    it("on a server-unread row, flushes the read marker AND clears any override", async () => {
        jest.useFakeTimers();
        const { client, state } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 3, last_seq: 9 }]);
        const send = jest.fn().mockReturnValue(true);
        state.connection = { send };
        client.markConversationUnread("c1");
        client.markConversationRead("c1");
        await jest.runAllTimersAsync();
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(false);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ op: "read_marker", convo_id: "c1" }));
        jest.useRealTimers();
    });

    it("compound failure: setItem throw while clearing override still flushes read, sets controlError, keeps override", async () => {
        jest.useFakeTimers();
        const { client, state } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 3, last_seq: 9 }]);
        const send = jest.fn().mockReturnValue(true);
        state.connection = { send };
        client.markConversationUnread("c1");
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("full");
        });
        const ok = client.markConversationRead("c1");
        setItem.mockRestore();
        await jest.runAllTimersAsync();
        expect(ok).toBe(false);
        expect(client.getSnapshot().controlError).toBeDefined();
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(true);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ op: "read_marker", convo_id: "c1" }));
        jest.useRealTimers();
    });

    it("marks active override-only rows read (unread_count 0) that the old gate skipped", () => {
        const { client } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 0 }]);
        client.markConversationUnread("c1");
        client.markAllRead();
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(false);
    });

    it("leaves an archived conversation's override intact (mark unread → archive → mark-all)", () => {
        const { client } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 0 }]);
        client.markConversationUnread("c1");
        client.archiveConversation("c1");
        client.markAllRead();
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(true);
    });

    it("aggregates batch errors: one row's setItem throws → controlError set to the batch message", () => {
        const { client } = withConvos([
            { ...CONVERSATIONS[0], id: "c1", unread_count: 0 },
            { ...CONVERSATIONS[0], id: "c2", unread_count: 0 },
        ]);
        client.markConversationUnread("c1");
        client.markConversationUnread("c2");
        const originalSetItem = Storage.prototype.setItem;
        let throws = 1;
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (
            this: Storage,
            key,
            value,
        ) {
            if (throws-- > 0) throw new Error("full");
            return originalSetItem.call(this, key, value);
        });
        client.markAllRead();
        setItem.mockRestore();
        expect(client.getSnapshot().controlError).toBe(
            "Some conversations couldn't be updated — device storage is full or unavailable.",
        );
    });

    it("preserves a pin write error after a successful server-only mark-all", () => {
        jest.useFakeTimers();
        const { client } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 1 }]);
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("full");
        });
        client.pinConversation("c1");
        setItem.mockRestore();
        const pinError = client.getSnapshot().controlError;

        client.markAllRead();

        expect(pinError).toBe("Couldn't save — device storage is full or unavailable.");
        expect(client.getSnapshot().controlError).toBe(pinError);
        jest.useRealTimers();
    });

    it("user-initiated select clears the unread override (clearUnread defaults true)", async () => {
        const { client } = withConvos(CONVERSATIONS);
        client.markConversationUnread("c1");
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(true);
        await client.selectConversation("c1");
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(false);
    });

    it("explicit clearUnread:false keeps the override (the programmatic restore contract)", async () => {
        const { client } = withConvos(CONVERSATIONS);
        client.markConversationUnread("c1");
        await client.selectConversation("c1", { clearUnread: false });
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(true);
    });

    it("startSession restore does not clear a persisted override (drives the real bootstrap path)", async () => {
        unreadStore.write(SESSION, new Set(["c1"]));
        const client = new MatronJournalClient();
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        await internals(client).startSession(SESSION);
        expect(client.getSnapshot().unreadOverrideIds.has("c1")).toBe(true);
    });

    it("setFlag aborts on read failure without clobbering the stored set", () => {
        const { client } = withConvos(CONVERSATIONS);
        pinnedStore.write(SESSION, new Set(["a", "b"]));
        const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new Error("unavailable");
        });
        client.pinConversation("c1");
        getItem.mockRestore();
        expect(client.getSnapshot().controlError).toBeDefined();
        expect(pinnedStore.read(SESSION).ids).toEqual(new Set(["a", "b"]));
    });

    it("clears a persisted override even when the in-memory mirror is stale-empty", () => {
        const { client } = withConvos([{ ...CONVERSATIONS[0], id: "c1", unread_count: 0 }]);
        unreadStore.write(SESSION, new Set(["c1"]));
        client.markConversationRead("c1");
        expect(unreadStore.read(SESSION).ids.has("c1")).toBe(false);
    });
});

describe("session creation orchestration", () => {
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function withAgentReply(reply: unknown): MatronJournalClient {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.connection = {
            send: jest.fn().mockReturnValue(true),
            agentRequest: jest.fn().mockResolvedValue(reply),
        };
        return client;
    }

    it("returns a busy outcome instead of sharing an in-flight start request", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const reply = deferred<{ ok: true; origin: "agent"; result: { convo_id: string } }>();
        const agentRequest = jest.fn().mockReturnValue(reply.promise);
        state.state = signedInState(client);
        state.connection = { send: jest.fn().mockReturnValue(true), agentRequest };

        const first = client.startSessionRpc(9, "/srv/first", false);
        const second = client.startSessionRpc(10, "/srv/second", true);

        expect(second).not.toBe(first);
        expect(agentRequest).toHaveBeenCalledTimes(1);
        expect(agentRequest).toHaveBeenCalledWith(9, "start", { workdir: "/srv/first" });
        await expect(second).resolves.toEqual({
            kind: "error",
            message: "A session is already starting — please wait.",
        });

        reply.resolve({ ok: true, origin: "agent", result: { convo_id: "created" } });
        await expect(first).resolves.toEqual({ kind: "created", convoId: "created" });

        await client.startSessionRpc(10, "/srv/second", true);
        expect(agentRequest).toHaveBeenCalledTimes(2);
    });

    it.each([
        [
            "relay not_connected",
            { ok: false, origin: "relay", code: "not_connected" },
            { kind: "error", reach: true, message: "Still connecting — try again in a moment." },
        ],
        [
            "relay not_ready",
            { ok: false, origin: "relay", code: "not_ready" },
            { kind: "error", reach: true, message: "Still connecting — try again in a moment." },
        ],
        [
            "other relay error",
            { ok: false, origin: "relay", code: "rejected" },
            { kind: "error", reach: true, message: "Couldn't reach that box — try again." },
        ],
        [
            "bad workdir",
            { ok: false, origin: "agent", code: "bad_workdir" },
            { kind: "error", code: "bad_workdir", message: "That folder doesn’t exist on the box." },
        ],
        ["spawn failure", { ok: false, origin: "agent", code: "spawn_failed" }, { kind: "uncertain" }],
        ["unsupported mode", { ok: false, origin: "agent", code: "unsupported_mode" }, { kind: "uncertain" }],
        ["timeout", { ok: false, origin: "timeout", code: "timeout" }, { kind: "uncertain" }],
        ["teardown", { ok: false, origin: "teardown", code: "teardown" }, { kind: "uncertain" }],
        ["missing convo id", { ok: true, origin: "agent", result: {} }, { kind: "uncertain" }],
        ["empty convo id", { ok: true, origin: "agent", result: { convo_id: "" } }, { kind: "uncertain" }],
        [
            "created",
            { ok: true, origin: "agent", result: { convo_id: "new-convo" } },
            { kind: "created", convoId: "new-convo" },
        ],
    ])("maps %s to the specified StartOutcome", async (_label, reply, expected) => {
        const client = withAgentReply(reply);

        await expect(client.startSessionRpc(9, " /srv/project ", true)).resolves.toEqual(expected);
        expect(internals(client).connection?.agentRequest).toHaveBeenCalledWith(9, "start", {
            workdir: "/srv/project",
            browser: true,
        });
    });

    it("sends the model and agent picks with a start (v6 options sheet)", async () => {
        const client = withAgentReply({ ok: true, origin: "agent", result: { convo_id: "c" } });
        await client.startSessionRpc(9, "/srv", false, { model: "sonnet", agent: "claude" });
        expect(internals(client).connection?.agentRequest).toHaveBeenCalledWith(9, "start", {
            workdir: "/srv",
            model: "sonnet",
            agent: "claude",
        });
    });

    it("reads the box's session options from recent_folders", async () => {
        const client = withAgentReply({
            ok: true,
            origin: "agent",
            result: {
                folders: [{ path: "/srv/a", last_used: 2 }],
                model_options: [{ value: "opus", label: "Opus 4.5" }],
                default_model: "opus",
                agent_options: [
                    { value: "claude", label: "Claude" },
                    { value: "codex", label: "Codex" },
                ],
                default_agent: "claude",
                effort_options: [
                    { value: "default", label: "Default" },
                    { value: "high", label: "High" },
                    { value: "max" },
                ],
                default_effort: "medium",
            },
        });
        await expect(client.sessionOptions(9)).resolves.toEqual({
            folders: [{ path: "/srv/a", last_used: 2 }],
            models: [{ value: "opus", label: "Opus 4.5" }],
            defaultModel: "opus",
            agents: ["claude", "codex"],
            defaultAgent: "claude",
            defaultFolder: undefined,
            effortOptions: [
                { value: "high", label: "High" },
                { value: "max", label: "max" },
            ],
            defaultEffort: "medium",
        });
    });

    it.each([{ folders: null }, { folders: [{ path: "", last_used: null }] }])(
        "returns an empty recent-folder list for malformed result %#",
        async (result) => {
            const client = withAgentReply({ ok: true, origin: "agent", result });

            await expect(client.sessionOptions(9)).resolves.toMatchObject({ folders: [] });
        },
    );

    // A sleeping box is booted by the first ask it refuses; the probe says whether to ask again.
    it.each([
        [{ ok: true, origin: "agent", result: { folders: [] } }, "up"],
        [{ ok: false, origin: "agent", code: "internal" }, "up"],
        [{ ok: false, origin: "relay", code: "agent_unreachable" }, "booting"],
        [{ ok: false, origin: "timeout", code: "timeout" }, "booting"],
        [{ ok: false, origin: "relay", code: "not_connected" }, "failed"],
        [{ ok: false, origin: "teardown", code: "teardown" }, "failed"],
    ])("probes a box with recent_folders: %j reads as %s", async (reply, expected) => {
        const client = withAgentReply(reply);

        await expect(client.probeAgent(9)).resolves.toBe(expected);
        expect(internals(client).connection?.agentRequest).toHaveBeenCalledWith(9, "recent_folders", {});
    });

    it("drops malformed folder items while retaining valid ones", async () => {
        const client = withAgentReply({
            ok: true,
            origin: "agent",
            result: {
                folders: [
                    { path: "/valid", last_used: null },
                    { path: "/undated", last_used: "yesterday" },
                    { path: 42, last_used: 1 },
                ],
            },
        });

        await expect(client.sessionOptions(9)).resolves.toMatchObject({
            folders: [
                { path: "/valid", last_used: null },
                { path: "/undated", last_used: null },
            ],
        });
    });

    it("deduplicates options and omits the model default alias", async () => {
        const client = withAgentReply({
            ok: true,
            origin: "agent",
            result: {
                folders: [{ path: "/srv/app", last_used: 5 }],
                agent_options: [
                    { value: "claude", label: "Claude" },
                    { value: "codex" },
                    { value: "codex", label: "Codex again" },
                    { value: "" },
                    "claude",
                ],
                default_agent: "claude",
                model_options: [
                    { value: "default", label: "Default" },
                    { value: "opus", label: "Opus" },
                    { value: "sonnet", label: "" },
                ],
                default_model: "opus",
                effort_options: [
                    { value: "low", label: "Low" },
                    { value: "high", label: "High" },
                ],
                default_effort: "high",
            },
        });

        await expect(client.sessionOptions(9)).resolves.toMatchObject({
            folders: [{ path: "/srv/app", last_used: 5 }],
            agents: ["claude", "codex"],
            defaultAgent: "claude",
            models: [
                { value: "opus", label: "Opus" },
                { value: "sonnet", label: "sonnet" },
            ],
            defaultModel: "opus",
            effortOptions: [
                { value: "low", label: "Low" },
                { value: "high", label: "High" },
            ],
            defaultEffort: "high",
        });
    });

    it("accepts an older bridge's reply and distinguishes an agent refusal", async () => {
        await expect(
            withAgentReply({ ok: true, origin: "agent", result: { folders: [], default_model: "" } }).sessionOptions(9),
        ).resolves.toMatchObject({
            folders: [],
            agents: ["claude"],
            models: [],
            effortOptions: [],
            defaultModel: undefined,
        });
        await expect(
            withAgentReply({ ok: false, origin: "agent", code: "internal" }).sessionOptions(9),
        ).rejects.toMatchObject({ message: "internal", reach: false });
    });

    it("sends the sheet's agent, model and effort picks on start", async () => {
        const client = withAgentReply({ ok: true, origin: "agent", result: { convo_id: "new-convo" } });

        await client.startSessionRpc(9, "/srv/app", false, { agent: "claude", model: "opus", effort: "high" });

        expect(internals(client).connection?.agentRequest).toHaveBeenCalledWith(9, "start", {
            workdir: "/srv/app",
            agent: "claude",
            model: "opus",
            effort: "high",
        });
    });

    it.each([
        ["bad_model", "That box doesn't offer that model — pick another."],
        ["bad_effort", "That box doesn't offer that effort — pick another."],
        ["bad_agent", "That box can't start that agent — pick another."],
    ])("maps a %s refusal to a pick-another error", async (code, message) => {
        const client = withAgentReply({ ok: false, origin: "agent", code });

        await expect(client.startSessionRpc(9, "", false, { model: "opus" })).resolves.toEqual({
            kind: "error",
            message,
        });
    });

    it("maps a Codex browser-tools refusal to an error, not an uncertain start", async () => {
        const client = withAgentReply({ ok: false, origin: "agent", code: "bad_request" });

        await expect(client.startSessionRpc(9, "", true, { agent: "codex" })).resolves.toEqual({
            kind: "error",
            message: "That box can't give Codex browser tools — untick Browser tools.",
        });
        await expect(client.startSessionRpc(9, "", false, { agent: "claude" })).resolves.toEqual({
            kind: "uncertain",
        });
    });

    it("returns typed not-connected fallbacks while the connection is absent", async () => {
        const client = new MatronJournalClient();
        internals(client).state = signedInState(client);

        await expect(client.sessionOptions(9)).rejects.toMatchObject({ message: "not_connected", reach: true });
        await expect(client.startSessionRpc(9, "", false)).resolves.toEqual({
            kind: "error",
            reach: true,
            message: "Still connecting — try again in a moment.",
        });
    });

    function watchdogClient(
        database: FakeDatabase = fakeDatabase(),
        messages: () => Promise<{ events: [] }> = jest.fn().mockResolvedValue({ events: [] }),
    ): { client: MatronJournalClient; state: ClientInternals } {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.database = database;
        state.api = { messages };
        state.connection = { send: jest.fn().mockReturnValue(true), stop: jest.fn() };
        return { client, state };
    }

    it("suppresses a new-conversation 404 but fires the watchdog for the still-selected unsynced convo", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const messages = jest.fn().mockRejectedValue(new JournalApiError("missing", 404, "not_found"));
        const { client } = watchdogClient(fakeDatabase(), messages);

        await client.selectConversation("created", { fromRpcCreate: true });
        expect(client.getSnapshot().connectionError).toBeUndefined();
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);

        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);
    });

    it("does not fire after a matching journal frame syncs the created conversation", async () => {
        jest.useFakeTimers();
        const { client, state } = watchdogClient();
        await client.selectConversation("created", { fromRpcCreate: true });

        await state.handleJournal({
            seq: 11,
            convo_id: "created",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);

        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("arms before selectConversation awaits so an early journal frame cancels the watchdog", async () => {
        jest.useFakeTimers();
        const events = deferred<[]>();
        const database = fakeDatabase({ events: jest.fn().mockReturnValue(events.promise) });
        const { client, state } = watchdogClient(database);

        const selecting = client.selectConversation("created", { fromRpcCreate: true });
        const syncing = state.handleJournal({
            seq: 12,
            convo_id: "created",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });
        await Promise.resolve();
        await Promise.resolve();
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBeUndefined();

        events.resolve([]);
        await Promise.all([selecting, syncing]);
    });

    it("retains watchdog protection across navigate-away and ordinary reselect", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        await client.selectConversation("c2");
        await client.selectConversation("created");
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);

        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);
    });

    it("suppresses the watchdog notice when another conversation is selected at expiry", async () => {
        jest.useFakeTimers();
        const { client } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        await client.selectConversation("c2");
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);

        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("clears the watchdog on logout and snapshot replacement", async () => {
        jest.useFakeTimers();
        const first = watchdogClient();
        await first.client.selectConversation("created", { fromRpcCreate: true });
        await first.client.logout();
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(first.client.getSnapshot().connectionError).toBeUndefined();

        const second = watchdogClient();
        second.state.api = {
            messages: jest.fn().mockResolvedValue({ events: [] }),
            snapshot: jest.fn().mockResolvedValue({ seq: 30, conversations: CONVERSATIONS }),
        };
        await second.client.selectConversation("created", { fromRpcCreate: true });
        await second.state.replaceSnapshot();
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(second.client.getSnapshot().connectionError).toBeUndefined();
    });

    it("a second RPC create replaces the first watchdog without leaking it", async () => {
        jest.useFakeTimers();
        const { client } = watchdogClient();

        await client.selectConversation("created-1", { fromRpcCreate: true });
        await client.selectConversation("created-2", { fromRpcCreate: true });
        await client.selectConversation("created-1");
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);

        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("gives a cold spawn at least 30s before showing the not-syncing notice", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        jest.advanceTimersByTime(29_999);
        expect(client.getSnapshot().connectionError).toBeUndefined();
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);
    });

    it("clears its own notice when the created conversation starts syncing after the watchdog fired", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);

        await state.handleJournal({
            seq: 13,
            convo_id: "created",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });

        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("keeps the notice when a frame for a different conversation arrives", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);

        await state.handleJournal({
            seq: 14,
            convo_id: "c2",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });

        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);
    });

    it("never clears an unrelated connection error when the created conversation syncs", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        state.state = { ...state.state, connectionError: "Connection lost" };

        await state.handleJournal({
            seq: 15,
            convo_id: "created",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });

        expect(client.getSnapshot().connectionError).toBe("Connection lost");
    });

    it("does not overwrite an earlier connection error (e.g. a refused first-task send) when it fires", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        state.state = { ...state.state, connectionError: "Send refused" };
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe("Send refused");

        await state.handleJournal({
            seq: 16,
            convo_id: "created",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });
        expect(client.getSnapshot().connectionError).toBe("Send refused");
    });

    it("still warns after a transient error at expiry clears without the created conversation syncing", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        state.state = { ...state.state, connectionError: "Reconnecting" };
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe("Reconnecting");

        state.state = { ...state.state, connectionError: undefined };
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);
    });

    it("re-raises the notice when a reconnect clears it before the created conversation syncs", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();

        await client.selectConversation("created", { fromRpcCreate: true });
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);

        state.state = { ...state.state, connectionError: undefined };
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS);
        expect(client.getSnapshot().connectionError).toBe(RPC_CREATE_STALLED_NOTICE);

        await state.handleJournal({
            seq: 17,
            convo_id: "created",
            ts: 1,
            sender: "agent:9",
            type: "text",
            payload: {},
        });
        expect(client.getSnapshot().connectionError).toBeUndefined();
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS * 2);
        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("never flags a created conversation whose frames synced before the watchdog was armed", async () => {
        jest.useFakeTimers();
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { client, state } = watchdogClient();
        state.state = { ...state.state, conversations: [...CONVERSATIONS, { ...CONVERSATIONS[0], id: "created" }] };

        await client.selectConversation("created", { fromRpcCreate: true });
        jest.advanceTimersByTime(RPC_CREATE_WATCHDOG_MS * 3);

        expect(client.getSnapshot().connectionError).toBeUndefined();
    });

    it("ordinary reselect does not wipe another conversation's in-flight streaming state", async () => {
        const { client, state } = watchdogClient();
        const activity = { state: "thinking" as const };
        state.activities.set("c2", activity);
        state.textStreams.set("c2", { ref: "partial" });
        state.toolStreams.set("c2", { ref: { content: "partial" } });

        await client.selectConversation("c1");

        expect(state.activities.get("c2")).toBe(activity);
        expect(state.textStreams.get("c2")).toEqual({ ref: "partial" });
        expect(state.toolStreams.get("c2")).toEqual({ ref: { content: "partial" } });
    });

    it("prunes a dangling tool-call card when the conversation is no longer running", async () => {
        // The tool-call card rides a fire-and-forget tool_stream whose turn-end 'end' frame is
        // never replayed (applyToolStream), so a dropped one would strand a dangling 'running'
        // tool card in this.toolStreams. session_state is the durable, replayed signal, so a
        // conversation that is no longer running must have its tool streams reconciled off.
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase({
            conversations: jest.fn().mockResolvedValue([
                { ...CONVERSATIONS[0], session_state: "done" }, // c1 finished
                { ...CONVERSATIONS[1], session_state: "running" }, // c2 still running
            ]),
        });
        state.database = database;
        // Both left with a live tool-call card because their turn-end 'end' frames were dropped.
        const card = { messageRef: "toolref", content: "ls", offset: 2, headTruncated: false };
        state.toolStreams.set("c1", { toolref: { ...card } });
        state.toolStreams.set("c2", { toolref: { ...card } });
        // c1 is the selected conversation and its stale card is already published to the snapshot.
        state.state = { ...signedInState(client), toolStreams: { toolref: { ...card } } };

        await state.handleJournal({
            kind: "journal",
            seq: 30,
            convo_id: "c1",
            ts: Date.now(),
            sender: "system",
            type: "session_status",
            payload: { state: "done" },
        });

        expect(state.toolStreams.has("c1")).toBe(false); // finished → private map pruned
        expect(state.toolStreams.get("c2")).toEqual({ toolref: card }); // still running → kept
        // Published snapshot for the selected conversation must be republished empty so the stale
        // card cannot re-render on c1's next running turn (F1 — private/published divergence).
        expect(client.getSnapshot().toolStreams).toEqual({});
    });

    it("keeps a live 'thinking' activity that lands before the durable 'running' row (upstream db04c8c)", async () => {
        // The bridge sends activity 'thinking' immediately at turn start but queues the durable
        // session_state 'running' behind journalPublish, so 'thinking' routinely arrives while the
        // row still says 'waiting'. A refresh in that window must not delete the live activity:
        // the bridge dedups activity transitions, so nothing would re-send it.
        const client = new MatronJournalClient();
        const state = internals(client);
        state.database = fakeDatabase({
            conversations: jest.fn().mockResolvedValue([{ ...CONVERSATIONS[0], session_state: "waiting" }]),
        });
        state.activities.set("c1", { state: "thinking" });
        state.state = { ...signedInState(client), activity: { state: "thinking" }, toolStreams: {} };

        await state.handleJournal({
            kind: "journal",
            seq: 31,
            convo_id: "c2",
            ts: Date.now(),
            sender: "system",
            type: "session_status",
            payload: { state: "done" },
        });

        expect(state.activities.get("c1")).toEqual({ state: "thinking" });
        expect(client.getSnapshot().activity).toEqual({ state: "thinking" });
    });

    it("does not republish ephemeral state when nothing was pruned", async () => {
        // A running conversation keeps its activity, so refreshConversations must leave the
        // published ephemeral state alone rather than clobbering live streams on every refresh.
        const client = new MatronJournalClient();
        const state = internals(client);
        state.database = fakeDatabase({
            conversations: jest.fn().mockResolvedValue([{ ...CONVERSATIONS[0], session_state: "running" }]),
        });
        state.activities.set("c1", { state: "thinking" });
        state.state = {
            ...signedInState(client),
            activity: { state: "thinking" },
            textStreams: { ref: "partial" },
            toolStreams: {},
        };

        await state.handleJournal({
            kind: "journal",
            seq: 32,
            convo_id: "c1",
            ts: Date.now(),
            sender: "system",
            type: "session_status",
            payload: { state: "running" },
        });

        expect(state.activities.get("c1")).toEqual({ state: "thinking" });
        expect(client.getSnapshot().activity).toEqual({ state: "thinking" });
        // refreshEphemeralState would have wiped this (the private textStreams map is empty).
        expect(client.getSnapshot().textStreams).toEqual({ ref: "partial" });
    });

    it("reconciles a stale pinned summary from a duplicate convo_meta a peer tab already applied", async () => {
        // Same shared-IndexedDB race as the session_status case above, for the frame that
        // carries the pinned digest. The peer tab wrote the new summary and
        // advanced the shared cursor, so this tab gets applied=false; without refreshing off
        // the durable row its pinned bar shows the superseded digest indefinitely (P48). No
        // upload is in flight here — the refresh must not be gated on one.
        const client = new MatronJournalClient();
        const state = internals(client);
        state.database = fakeDatabase({
            applyJournal: jest.fn().mockResolvedValue(false), // peer tab won the cursor race
            conversations: jest
                .fn()
                .mockResolvedValue([
                    { ...CONVERSATIONS[0], summary: "\u2022 fresh", summary_updated_at: 1_700_000_000_000 },
                ]),
        });
        state.state = {
            ...signedInState(client),
            conversations: [{ ...CONVERSATIONS[0], summary: "\u2022 stale", summary_updated_at: 1 }],
        };

        await state.handleJournal({
            kind: "journal",
            seq: 34,
            convo_id: "c1",
            ts: Date.now(),
            sender: "agent:dev",
            type: "convo_meta",
            payload: { summary: "\u2022 fresh", summary_updated_at: 1_700_000_000_000 },
        });

        expect(client.getSnapshot().conversations[0]).toMatchObject({
            summary: "\u2022 fresh",
            summary_updated_at: 1_700_000_000_000,
        });
    });

    it("reconciles a stale tool card from a duplicate frame a peer tab already applied", async () => {
        // Tabs sharing a server/user share one IndexedDB, so a terminal session_status applied by
        // the peer tab advances the shared cursor and comes back applied=false here. The durable
        // store is still authoritative (P48): reconcile against it instead of returning, or the
        // tab that dropped the ephemeral tool_stream 'end' keeps a dangling tool card. (Activity
        // is not pruned here — the Timeline's sessionRunning gate hides it; upstream db04c8c.)
        const client = new MatronJournalClient();
        const state = internals(client);
        state.database = fakeDatabase({
            applyJournal: jest.fn().mockResolvedValue(false), // peer tab won the cursor race
            conversations: jest.fn().mockResolvedValue([{ ...CONVERSATIONS[0], session_state: "done" }]),
        });
        const card = { messageRef: "toolref", content: "ls", offset: 2, headTruncated: false };
        state.toolStreams.set("c1", { toolref: { ...card } });
        state.state = { ...signedInState(client), toolStreams: { toolref: { ...card } } };

        await state.handleJournal({
            kind: "journal",
            seq: 33,
            convo_id: "c1",
            ts: Date.now(),
            sender: "system",
            type: "session_status",
            payload: { state: "done" },
        });

        expect(state.toolStreams.has("c1")).toBe(false);
        expect(client.getSnapshot().toolStreams).toEqual({});
    });
});

describe("MatronJournalClient mediaUrl", () => {
    beforeEach(() => {
        if (!URL.createObjectURL) URL.createObjectURL = () => "blob:unset";
        if (!URL.revokeObjectURL) URL.revokeObjectURL = () => undefined;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    function mediaClient(): { client: MatronJournalClient; media: jest.Mock } {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        const media = jest.fn().mockResolvedValue(new Blob(["bytes"]));
        state.api = { media };
        return { client, media };
    }

    it("dedupes concurrent requests for the same id into one fetch and one object URL", async () => {
        const { client, media } = mediaClient();
        let serial = 0;
        jest.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${(serial += 1)}`);

        // The viewer body and its DownloadLink mount in the same commit — two calls, no await
        // between them. One fetch, one object URL; a second URL for the same bytes would be
        // overwritten in the cache and leak (nothing ever revokes it).
        const [first, second] = await Promise.all([client.mediaUrl("m1"), client.mediaUrl("m1")]);

        expect(media).toHaveBeenCalledTimes(1);
        expect(first).toBe("blob:1");
        expect(second).toBe("blob:1");

        // Settled requests leave the cache in place: a later call is a pure cache hit.
        await expect(client.mediaUrl("m1")).resolves.toBe("blob:1");
        expect(media).toHaveBeenCalledTimes(1);
    });

    it("keeps preview URLs separate from originals and dedupes preview requests", async () => {
        const { client, media } = mediaClient();
        let serial = 0;
        jest.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++serial}`);
        const full = await client.mediaUrl("m1");
        const [preview, duplicate] = await Promise.all([client.mediaPreviewUrl("m1"), client.mediaPreviewUrl("m1")]);
        expect(full).toBe("blob:1");
        expect(preview).toBe("blob:2");
        expect(duplicate).toBe(preview);
        expect(await client.mediaPreviewUrl("m1")).toBe(preview);
        expect(media.mock.calls).toEqual([["m1"], ["m1", true]]);
    });

    it("revokes cached and in-flight preview object URLs on sign out", async () => {
        const { client, media } = mediaClient();
        let serial = 0;
        jest.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++serial}`);
        const revoke = jest.spyOn(URL, "revokeObjectURL");
        await client.mediaPreviewUrl("image-a");
        let finish!: (blob: Blob) => void;
        media.mockReturnValueOnce(
            new Promise<Blob>((resolve) => {
                finish = resolve;
            }),
        );
        const pending = client.mediaPreviewUrl("image-b");
        const rejected = expect(pending).rejects.toThrow("Not signed in");
        await client.logout();
        expect(revoke).toHaveBeenCalledWith("blob:1");
        finish(new Blob(["bytes"]));
        await rejected;
        expect(revoke).toHaveBeenCalledWith("blob:2");
    });

    it("falls back to the original when the preview is missing, without marking the blob expired", async () => {
        const { client, media } = mediaClient();
        jest.spyOn(URL, "createObjectURL").mockReturnValue("blob:original");
        media.mockRejectedValueOnce(new JournalApiError("Not found", 404));

        await expect(client.mediaPreviewUrl("m1")).resolves.toBe("blob:original");
        expect(media.mock.calls).toEqual([["m1", true], ["m1"]]);
        expect(client.isMediaExpired("m1")).toBe(false);
    });

    it("marks the blob expired only when the original is gone too", async () => {
        const { client, media } = mediaClient();
        media.mockRejectedValue(new JournalApiError("Not found", 404));

        await expect(client.mediaPreviewUrl("m1")).rejects.toThrow("Not found");
        expect(client.isMediaExpired("m1")).toBe(true);
    });

    it("starts a fresh fetch once a request has gone unanswered for 20 seconds", async () => {
        jest.useFakeTimers();
        try {
            const { client, media } = mediaClient();
            jest.spyOn(URL, "createObjectURL").mockReturnValue("blob:late");
            media.mockReturnValueOnce(new Promise<Blob>(() => undefined));
            void client.mediaUrl("m1");
            void client.mediaUrl("m1");
            expect(media).toHaveBeenCalledTimes(1);
            jest.advanceTimersByTime(20_000);
            await expect(client.mediaUrl("m1")).resolves.toBe("blob:late");
            expect(media).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it("a failed fetch clears the in-flight slot so a retry can succeed", async () => {
        const { client, media } = mediaClient();
        jest.spyOn(URL, "createObjectURL").mockReturnValue("blob:ok");
        media.mockRejectedValueOnce(new JournalApiError("boom", 500));

        await expect(client.mediaUrl("m1")).rejects.toThrow("boom");
        await expect(client.mediaUrl("m1")).resolves.toBe("blob:ok");
        expect(media).toHaveBeenCalledTimes(2);
    });

    it("remembers a 404 as expired and never asks for that blob again", async () => {
        const { client, media } = mediaClient();
        media.mockRejectedValueOnce(new JournalApiError("not found", 404));

        expect(client.isMediaExpired("m1")).toBe(false);
        const first = await client.mediaUrl("m1").catch((error: unknown) => error);
        expect(isMediaExpiredError(first)).toBe(true);
        expect(client.isMediaExpired("m1")).toBe(true);

        // Blob ids are immutable: a reaped blob never comes back, so no second request.
        const second = await client.mediaUrl("m1").catch((error: unknown) => error);
        expect(isMediaExpiredError(second)).toBe(true);
        expect(media).toHaveBeenCalledTimes(1);
    });

    it("does not treat a transient failure as expired", async () => {
        const { client, media } = mediaClient();
        media.mockRejectedValueOnce(new JournalApiError("busy", 503));

        const error = await client.mediaUrl("m1").catch((caught: unknown) => caught);
        expect(isMediaExpiredError(error)).toBe(false);
        expect(client.isMediaExpired("m1")).toBe(false);
    });
});

describe("MatronJournalClient searchMessages", () => {
    function hit(convoId: string, snippet: string): SearchHit {
        return { convo_id: convoId, title: "T", seq: 1, ts: 0, sender: "agent:dev-a", snippet, live: false };
    }

    it("populates the Messages section from the server hits for a non-empty query", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        const hits = [hit("c1", "the **rollout** window")];
        state.api = { search: jest.fn().mockResolvedValue({ hits }) };

        await client.searchMessages("  rollout ");

        expect(state.api.search).toHaveBeenCalledWith("rollout", 20, expect.any(AbortSignal));
        expect(client.getSnapshot().messageSearch).toEqual({
            query: "rollout",
            hits,
            loading: false,
            failed: false,
        });
    });

    it("clears the Messages section when the query is blank", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = {
            ...signedInState(client),
            messageSearch: { query: "old", hits: [hit("c1", "x")], loading: false, failed: false },
        };
        state.api = { search: jest.fn() };

        await client.searchMessages("   ");

        expect(state.api.search).not.toHaveBeenCalled();
        expect(client.getSnapshot().messageSearch).toBeUndefined();
    });

    it("degrades to a failed empty state when the search request throws", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.api = { search: jest.fn().mockRejectedValue(new Error("bad_request")) };

        await client.searchMessages("(");

        expect(client.getSnapshot().messageSearch).toEqual({ query: "(", hits: [], loading: false, failed: true });
    });

    it("ignores a slow earlier response so the newest query's hits win", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        let resolveOld: (value: { hits: SearchHit[] }) => void = () => {};
        const oldPromise = new Promise<{ hits: SearchHit[] }>((resolve) => {
            resolveOld = resolve;
        });
        const newHits = [hit("c2", "the **new** answer")];
        state.api = {
            search: jest.fn().mockReturnValueOnce(oldPromise).mockResolvedValueOnce({ hits: newHits }),
        };

        const oldSearch = client.searchMessages("old"); // in-flight, resolves later
        await client.searchMessages("new"); // resolves first, becomes the latest
        resolveOld({ hits: [hit("c1", "the **stale** answer")] });
        await oldSearch;

        expect(client.getSnapshot().messageSearch).toEqual({
            query: "new",
            hits: newHits,
            loading: false,
            failed: false,
        });
    });

    it("does not carry a prior query's hits into a new query's loading state", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        let resolveSecond: (value: { hits: SearchHit[] }) => void = () => {};
        state.api = {
            search: jest
                .fn()
                .mockResolvedValueOnce({ hits: [hit("c1", "first")] })
                .mockReturnValueOnce(
                    new Promise<{ hits: SearchHit[] }>((resolve) => {
                        resolveSecond = resolve;
                    }),
                ),
        };

        await client.searchMessages("first"); // settles with a hit
        const second = client.searchMessages("second"); // in-flight

        // While "second" loads, the section must not show "first"'s hit under the "second" label.
        expect(client.getSnapshot().messageSearch).toEqual({ query: "second", hits: [], loading: true, failed: false });
        resolveSecond({ hits: [] });
        await second;
    });

    it("drops a malformed search response rather than crashing (defensive parse)", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.api = {
            search: jest.fn().mockResolvedValue({
                hits: [
                    hit("c1", "kept"),
                    { convo_id: "c2" }, // missing required fields → dropped
                    null,
                    "garbage",
                ],
            }) as unknown as (query: string, limit?: number) => Promise<{ hits: SearchHit[] }>,
        };

        await client.searchMessages("q");

        const result = client.getSnapshot().messageSearch;
        expect(result?.failed).toBe(false);
        expect(result?.hits).toEqual([hit("c1", "kept")]);
    });

    it("treats a non-array hits payload as no results", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.api = {
            search: jest.fn().mockResolvedValue({ hits: null } as unknown as { hits: SearchHit[] }),
        };

        await client.searchMessages("q");

        expect(client.getSnapshot().messageSearch).toEqual({ query: "q", hits: [], loading: false, failed: false });
    });

    it("aborts the previous in-flight request when a new query starts", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        const signals: (AbortSignal | undefined)[] = [];
        let resolveFirst: (value: { hits: SearchHit[] }) => void = () => {};
        state.api = {
            search: jest.fn((_query: string, _limit?: number, signal?: AbortSignal) => {
                signals.push(signal);
                if (signals.length === 1) {
                    return new Promise<{ hits: SearchHit[] }>((resolve) => {
                        resolveFirst = resolve;
                    });
                }
                return Promise.resolve({ hits: [] });
            }) as unknown as (query: string, limit?: number, signal?: AbortSignal) => Promise<{ hits: SearchHit[] }>,
        };

        const first = client.searchMessages("a"); // in-flight
        await client.searchMessages("b"); // supersedes → aborts "a"
        expect(signals[0]?.aborted).toBe(true);
        resolveFirst({ hits: [] });
        await first;
    });

    it("does not send an over-length query and clears the section", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = {
            ...signedInState(client),
            messageSearch: { query: "old", hits: [hit("c1", "x")], loading: false, failed: false },
        };
        state.api = { search: jest.fn() };

        await client.searchMessages("x".repeat(257));

        expect(state.api.search).not.toHaveBeenCalled();
        expect(client.getSnapshot().messageSearch).toBeUndefined();
    });

    it("clears a loading search on a snapshot/session reset so it can't stay stuck Searching", () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = {
            ...signedInState(client),
            messageSearch: { query: "q", hits: [], loading: true, failed: false },
        };

        (client as unknown as { resetTransientSyncState(): void }).resetTransientSyncState();

        expect(client.getSnapshot().messageSearch).toBeUndefined();
    });

    it("aborts a search that never settles once the deadline passes", async () => {
        jest.useFakeTimers();
        try {
            const client = new MatronJournalClient();
            const state = internals(client);
            state.state = signedInState(client);
            state.api = {
                search: jest.fn(
                    (_query: string, _limit?: number, signal?: AbortSignal) =>
                        new Promise<{ hits: SearchHit[] }>((_resolve, reject) => {
                            signal?.addEventListener("abort", () => reject(new Error("aborted")));
                        }),
                ) as unknown as (query: string, limit?: number, signal?: AbortSignal) => Promise<{ hits: SearchHit[] }>,
            };

            const pending = client.searchMessages("q");
            expect(client.getSnapshot().messageSearch).toMatchObject({ query: "q", loading: true });
            jest.advanceTimersByTime(15_000);
            await pending;

            expect(client.getSnapshot().messageSearch).toEqual({ query: "q", hits: [], loading: false, failed: true });
        } finally {
            jest.useRealTimers();
        }
    });
});

// Box status (protocol.md "Box status (`box_status`)"): the stored per-device capacity report
// arrives twice — as `status` on GET /devices and as a live `{kind:'box_status'}` client frame.
// The client keeps one row per device id; the live frame replaces the row wholesale.
describe("box status", () => {
    const REPORTED_AT = 1_790_543_772_640;
    const STATUS: BoxStatus = {
        reported_at: REPORTED_AT,
        activity: { live_sessions: 5, last_hour: [{ path: "/srv/app", sessions: 2 }] },
        limits: {
            as_of: REPORTED_AT,
            lines: [{ id: "session", label: "Session", percent: 13, resets_at: "2026-09-28T00:10:00.000Z" }],
        },
        disk: { free_bytes: 56_908_316_672, total_bytes: 1_979_120_929_996 },
        account: { email: "alice@example.com" },
    };
    const AGENT: DeviceDTO = { device_id: 10, kind: "agent", name: "pine", connected: true, is_self: false };

    function boxClient(devices: DeviceDTO[]): MatronJournalClient {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.api = { devices: jest.fn().mockResolvedValue({ devices }) };
        return client;
    }

    it("starts with no box statuses", () => {
        const client = new MatronJournalClient();
        expect(client.getSnapshot().boxStatuses).toEqual({});
    });

    it("lists only agent boxes with evidence of vitals or sessions", async () => {
        const client = boxClient([
            { ...AGENT, device_id: 1, kind: "integration", status: STATUS },
            { ...AGENT, device_id: 2, connected: false },
            { ...AGENT, device_id: 3, status: STATUS },
            {
                ...AGENT,
                device_id: 4,
                status: { reported_at: REPORTED_AT, vitals: { cpu_pct: 0, ram_pct: 0, sampled_at_ms: REPORTED_AT } },
            },
            { ...AGENT, device_id: 5, kind: "client", status: STATUS },
            { ...AGENT, device_id: 6, name: "box-new", connected: true },
        ]);
        expect((await client.listAgents()).map((device) => device.device_id)).toEqual([6, 3, 4]);
    });

    it("uses retained sessions as box evidence and excludes script posts and bridge controls", async () => {
        const client = boxClient([6, 7, 8, 9].map((device_id) => ({ ...AGENT, device_id, connected: false })));
        internals(client).state.conversations = [
            { ...CONVERSATIONS[0], id: "fixture-session", kind: null, agent_device_id: 6 },
            { ...CONVERSATIONS[0], id: "fixture-channel", kind: "channel", agent_device_id: 7 },
            { ...CONVERSATIONS[0], id: "unmarked-session", agent_kind: null, kind: undefined, agent_device_id: 8 },
            { ...CONVERSATIONS[0], id: "bridge-control", agent_device_id: 9 },
        ];
        expect((await client.listAgents()).map((device) => device.device_id)).toEqual([6, 8]);
    });

    it("seeds boxStatuses from the roster's status field, keyed by device id", async () => {
        const client = boxClient([
            { ...AGENT, status: STATUS },
            { device_id: 11, kind: "agent", name: "ginkgo", connected: false, is_self: false },
            { device_id: 1, kind: "client", connected: true, is_self: true },
        ]);
        const listener = jest.fn();
        client.subscribe(listener);

        await client.listAgents();

        expect(client.getSnapshot().boxStatuses).toEqual({ 10: STATUS });
        expect(listener).toHaveBeenCalled();
    });

    it("drops a retried roster that resolves after sign-out", async () => {
        let finish!: (response: { devices: DeviceDTO[] }) => void;
        const client = boxClient([]);
        internals(client).api = {
            devices: jest
                .fn()
                .mockRejectedValueOnce(new Error("Sample read failure"))
                .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve))),
        };
        await expect(client.listAgents()).rejects.toThrow("Sample read failure");
        const retry = client.listAgents();
        await client.logout();
        internals(client).state = signedInState(client);
        internals(client).api = { devices: jest.fn().mockResolvedValue({ devices: [] }) };

        finish({ devices: [{ ...AGENT, status: STATUS }] });
        await expect(retry).resolves.toEqual([]);
        expect(client.getSnapshot().boxStatuses).toEqual({});
    });

    it("applies a box_status frame as a full replacement and moves the as-of time forward", async () => {
        const client = boxClient([{ ...AGENT, status: STATUS }]);
        await client.listAgents();
        const listener = jest.fn();
        client.subscribe(listener);

        await internals(client).handleFrame({
            kind: "box_status",
            device_id: 10,
            reported_at: REPORTED_AT + 60_000,
            limits: { as_of: REPORTED_AT + 60_000, lines: [{ id: "session", label: "Session", percent: 14 }] },
        } as unknown as ServerFrame);

        expect(client.getSnapshot().boxStatuses[10]).toEqual({
            reported_at: REPORTED_AT + 60_000,
            limits: { as_of: REPORTED_AT + 60_000, lines: [{ id: "session", label: "Session", percent: 14 }] },
        });
        expect(client.getSnapshot().boxStatuses[10].disk).toBeUndefined();
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("stores a frame for a box the roster has not listed yet", async () => {
        const client = boxClient([]);

        await internals(client).handleFrame({
            kind: "box_status",
            device_id: 12,
            reported_at: REPORTED_AT,
            disk: { free_bytes: 1, total_bytes: 2 },
        } as unknown as ServerFrame);

        expect(client.getSnapshot().boxStatuses).toEqual({
            12: { reported_at: REPORTED_AT, disk: { free_bytes: 1, total_bytes: 2 } },
        });
    });

    it("ignores a malformed box_status frame without touching state", async () => {
        const client = boxClient([{ ...AGENT, status: STATUS }]);
        await client.listAgents();
        const before = client.getSnapshot();

        await internals(client).handleFrame({
            kind: "box_status",
            device_id: "10",
            reported_at: 1,
        } as unknown as ServerFrame);
        await internals(client).handleFrame({ kind: "box_status", device_id: 10 } as unknown as ServerFrame);
        await internals(client).handleFrame({ kind: "box_status", reported_at: 1 } as unknown as ServerFrame);

        expect(client.getSnapshot()).toBe(before);
        expect(client.getSnapshot().boxStatuses).toEqual({ 10: STATUS });
    });

    it("does not let an older roster status overwrite a newer live frame", async () => {
        const client = boxClient([{ ...AGENT, status: STATUS }]);
        const newer: BoxStatus = { reported_at: REPORTED_AT + 5_000, activity: { live_sessions: 1, last_hour: [] } };

        await internals(client).handleFrame({ kind: "box_status", device_id: 10, ...newer } as unknown as ServerFrame);
        await client.listAgents();

        expect(client.getSnapshot().boxStatuses[10]).toEqual(newer);
    });

    it("merges a vitals-only box_status into the stored row instead of replacing it", async () => {
        const client = boxClient([{ ...AGENT, status: STATUS }]);
        await client.listAgents();
        const vitals = { cpu_pct: 41, ram_pct: 63, sampled_at_ms: REPORTED_AT + 10_000 };

        await internals(client).handleFrame({
            kind: "box_status",
            device_id: 10,
            reported_at: REPORTED_AT + 10_000,
            vitals,
        } as unknown as ServerFrame);

        expect(client.getSnapshot().boxStatuses[10]).toEqual({
            ...STATUS,
            reported_at: REPORTED_AT + 10_000,
            vitals,
        });
    });
    it("clears box statuses on logout", async () => {
        const client = boxClient([{ ...AGENT, status: STATUS }]);
        await client.listAgents();
        expect(client.getSnapshot().boxStatuses[10]).toEqual(STATUS);

        await client.logout();

        expect(client.getSnapshot().boxStatuses).toEqual({});
    });
});

// New-chat defaults (journal GET/PUT /defaults + the live `{kind:'defaults'}` frame). The Settings
// sheet's own behaviour is covered in src/journal/__tests__/settings-sheet.test.tsx; these pin the
// ordering rules between loads, optimistic saves and frames.
describe("new-chat defaults", () => {
    type DefaultsApi = {
        defaults: jest.Mock<Promise<UserDefaults>, []>;
        putDefaults: jest.Mock<Promise<UserDefaults>, [Partial<UserDefaults>]>;
    };

    function defaultsClient(stored: UserDefaults): { client: MatronJournalClient; api: DefaultsApi } {
        const client = new MatronJournalClient();
        const api: DefaultsApi = {
            defaults: jest.fn().mockResolvedValue(stored),
            putDefaults: jest.fn((body: Partial<UserDefaults>) => Promise.resolve({ ...stored, ...body })),
        };
        const state = internals(client) as unknown as { state: ClientState; api: DefaultsApi };
        state.state = signedInState(client);
        state.api = api;
        return { client, api };
    }

    function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
        let resolve!: (value: T) => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<T>((ok, fail) => {
            resolve = ok;
            reject = fail;
        });
        return { promise, resolve, reject };
    }

    it("lets a live frame win over a GET that was already in flight", async () => {
        const { client, api } = defaultsClient({ default_model: null, default_effort: null });
        const load = deferred<UserDefaults>();
        api.defaults.mockReturnValue(load.promise);

        const loading = client.loadDefaults();
        await internals(client).handleFrame({ kind: "defaults", default_model: "opus", default_effort: "high" });
        load.resolve({ default_model: "sonnet", default_effort: null });
        await loading;

        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "opus", default_effort: "high" });
    });

    it("reverts a failed save to what a frame said meanwhile, not to the older value", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const put = deferred<UserDefaults>();
        api.putDefaults.mockReturnValue(put.promise);

        const saving = client.setDefault("default_model", "haiku");
        await internals(client).handleFrame({ kind: "defaults", default_model: "fable", default_effort: null });
        put.reject(new JournalApiError("The journal server returned HTTP 500.", 500));

        await expect(saving).resolves.toBe(false);
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("fable");
        expect(client.getSnapshot().defaults?.error).toBe(
            "Couldn't save the default model: The journal server returned HTTP 500.",
        );
    });

    it("keeps an optimistic pick on the other key when an earlier save of one key fails", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: "low" });
        await client.loadDefaults();
        const modelPut = deferred<UserDefaults>();
        api.putDefaults.mockReturnValueOnce(modelPut.promise);

        const savingModel = client.setDefault("default_model", "opus");
        const savingEffort = client.setDefault("default_effort", "max");
        modelPut.reject(new JournalApiError("The journal did not accept that model.", 400, "bad_model"));
        await Promise.all([savingModel, savingEffort]);

        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "sonnet", default_effort: "max" });
        expect(api.putDefaults.mock.calls).toEqual([[{ default_model: "opus" }], [{ default_effort: "max" }]]);
    });

    it("keeps an in-flight pick on one key when the echo of the other key's save arrives", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: "low" });
        await client.loadDefaults();
        const modelPut = deferred<UserDefaults>();
        const effortPut = deferred<UserDefaults>();
        api.putDefaults.mockReturnValueOnce(modelPut.promise).mockReturnValueOnce(effortPut.promise);

        const savingModel = client.setDefault("default_model", "opus");
        const savingEffort = client.setDefault("default_effort", "max");
        modelPut.resolve({ default_model: "opus", default_effort: "low" });
        await savingModel;
        // The journal fans out the model save before it has seen the effort PUT.
        await internals(client).handleFrame({ kind: "defaults", default_model: "opus", default_effort: "low" });
        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "opus", default_effort: "max" });

        effortPut.resolve({ default_model: "opus", default_effort: "max" });
        await savingEffort;
        await internals(client).handleFrame({ kind: "defaults", default_model: "opus", default_effort: "max" });
        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "opus", default_effort: "max" });

        // Nothing in flight any more: the next frame applies to both keys again.
        await internals(client).handleFrame({ kind: "defaults", default_model: null, default_effort: "low" });
        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: null, default_effort: "low" });
    });

    it("applies a frame to the keys with no save in flight", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: "low" });
        await client.loadDefaults();
        api.putDefaults.mockReturnValue(new Promise(() => undefined));

        void client.setDefault("default_effort", "max");
        await internals(client).handleFrame({ kind: "defaults", default_model: "haiku", default_effort: "low" });

        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "haiku", default_effort: "max" });
    });

    it("clears a save error when a live frame arrives", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        api.putDefaults.mockRejectedValue(new JournalApiError("The journal server returned HTTP 500.", 500));
        await client.setDefault("default_model", "opus");
        expect(client.getSnapshot().defaults?.error).toBe(
            "Couldn't save the default model: The journal server returned HTTP 500.",
        );

        await internals(client).handleFrame({ kind: "defaults", default_model: "fable", default_effort: null });

        expect(client.getSnapshot().defaults?.error).toBeUndefined();
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("fable");
    });

    it("drops a GET that answers after a PUT response landed (GET racing a PUT)", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const load = deferred<UserDefaults>();
        api.defaults.mockReturnValue(load.promise);

        const loading = client.loadDefaults();
        await client.setDefault("default_model", "opus");
        load.resolve({ default_model: "sonnet", default_effort: null });
        await loading;

        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "opus", default_effort: null });
    });

    it("keeps a pick on top of a stale GET that lands mid-PUT, then takes the echo and the response", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const put = deferred<UserDefaults>();
        api.putDefaults.mockReturnValue(put.promise);

        const saving = client.setDefault("default_model", "opus");
        // A reconnect GET the journal answered before it processed the PUT.
        await client.loadDefaults();
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("opus");

        await internals(client).handleFrame({ kind: "defaults", default_model: "opus", default_effort: null });
        put.resolve({ default_model: "opus", default_effort: null });
        await expect(saving).resolves.toBe(true);
        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "opus", default_effort: null });

        // Nothing left in flight: the next frame applies as is.
        await internals(client).handleFrame({ kind: "defaults", default_model: "haiku", default_effort: null });
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("haiku");
    });

    it("applies a PUT response's key even when a GET landed while it was in flight", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const put = deferred<UserDefaults>();
        api.putDefaults.mockReturnValue(put.promise);

        const saving = client.setDefault("default_model", "OPUS ");
        await client.loadDefaults();
        // The journal stores its normalised spelling; no frame arrives (e.g. it was missed).
        put.resolve({ default_model: "opus", default_effort: null });
        await saving;

        expect(client.getSnapshot().defaults?.value?.default_model).toBe("opus");
    });

    it("reverts a failed PUT to the latest GET answer, not to the value before the pick", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const put = deferred<UserDefaults>();
        api.putDefaults.mockReturnValue(put.promise);

        const saving = client.setDefault("default_model", "opus");
        api.defaults.mockResolvedValue({ default_model: "fable", default_effort: "high" });
        await client.loadDefaults();
        put.reject(new JournalApiError("The journal did not accept that model.", 400, "bad_model"));
        await saving;

        expect(client.getSnapshot().defaults?.value).toEqual({ default_model: "fable", default_effort: "high" });
    });

    it("holds a second pick of a key until the first PUT answers, so the older answer never wins", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const first = deferred<UserDefaults>();
        const second = deferred<UserDefaults>();
        api.putDefaults.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

        const savingFirst = client.setDefault("default_model", "opus");
        const savingSecond = client.setDefault("default_model", "haiku");
        // Single-flight: the second pick waits, so the earlier PUT cannot reach the journal last.
        expect(api.putDefaults.mock.calls).toEqual([[{ default_model: "opus" }]]);
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("haiku");

        first.resolve({ default_model: "opus", default_effort: null });
        await Promise.resolve();
        await Promise.resolve();
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("haiku");
        expect(api.putDefaults.mock.calls).toEqual([[{ default_model: "opus" }], [{ default_model: "haiku" }]]);

        second.resolve({ default_model: "haiku", default_effort: null });
        await expect(Promise.all([savingFirst, savingSecond])).resolves.toEqual([true, true]);
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("haiku");
    });

    it("collapses three quick picks of a key into two PUTs, the last carrying the final value", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const first = deferred<UserDefaults>();
        api.putDefaults.mockReturnValueOnce(first.promise);

        const saving = [
            client.setDefault("default_model", "opus"),
            client.setDefault("default_model", "haiku"),
            client.setDefault("default_model", "fable"),
        ];
        first.resolve({ default_model: "opus", default_effort: null });
        await Promise.all(saving);

        expect(api.putDefaults.mock.calls).toEqual([[{ default_model: "opus" }], [{ default_model: "fable" }]]);
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("fable");
    });

    it("sends a waiting newer pick after the PUT before it fails", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        const first = deferred<UserDefaults>();
        const second = deferred<UserDefaults>();
        api.putDefaults.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

        const savingFirst = client.setDefault("default_model", "opus");
        const savingSecond = client.setDefault("default_model", "haiku");
        first.reject(new JournalApiError("The journal server returned HTTP 500.", 500));
        await Promise.resolve();
        await Promise.resolve();
        // The failed pick is dropped; the newer one stays on show and goes out next.
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("haiku");
        expect(client.getSnapshot().defaults?.error).toBe(
            "Couldn't save the default model: The journal server returned HTTP 500.",
        );
        expect(api.putDefaults.mock.calls).toEqual([[{ default_model: "opus" }], [{ default_model: "haiku" }]]);

        second.resolve({ default_model: "haiku", default_effort: null });
        await expect(Promise.all([savingFirst, savingSecond])).resolves.toEqual([true, true]);
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("haiku");
        expect(client.getSnapshot().defaults?.error).toBeUndefined();
    });

    it("reverts to the journal's value when the last waiting pick also fails", async () => {
        const { client, api } = defaultsClient({ default_model: "sonnet", default_effort: null });
        await client.loadDefaults();
        api.putDefaults.mockRejectedValue(
            new JournalApiError("The journal did not accept that model.", 400, "bad_model"),
        );

        const saving = [client.setDefault("default_model", "opus"), client.setDefault("default_model", "haiku")];

        await expect(Promise.all(saving)).resolves.toEqual([false, false]);
        expect(api.putDefaults).toHaveBeenCalledTimes(2);
        expect(client.getSnapshot().defaults?.value?.default_model).toBe("sonnet");
    });

    it("ignores a malformed defaults frame", async () => {
        const { client } = defaultsClient({ default_model: "opus", default_effort: "high" });
        await client.loadDefaults();
        const before = client.getSnapshot();

        await internals(client).handleFrame({ kind: "defaults", default_model: 5 } as unknown as ServerFrame);

        expect(client.getSnapshot()).toBe(before);
    });

    it("refetches on reconnect only while a view shows the defaults", async () => {
        const { client, api } = defaultsClient({ default_model: null, default_effort: null });
        const state = internals(client);
        state.database = fakeDatabase();
        state.connection = { send: jest.fn().mockReturnValue(true) };

        const release = client.showDefaults();
        expect(api.defaults).toHaveBeenCalledTimes(1);
        await state.handleReady();
        expect(api.defaults).toHaveBeenCalledTimes(2);

        release();
        release();
        await state.handleReady();
        expect(api.defaults).toHaveBeenCalledTimes(2);
    });

    it("marks a journal without /defaults as unsupported, without an error", async () => {
        const { client, api } = defaultsClient({ default_model: null, default_effort: null });
        api.defaults.mockRejectedValue(new JournalApiError("The requested item was not found.", 404, "not_found"));

        await client.loadDefaults();

        expect(client.getSnapshot().defaults).toEqual({ loading: false, unsupported: true, error: undefined });
    });

    it("drops the defaults on logout", async () => {
        const { client } = defaultsClient({ default_model: "opus", default_effort: null });
        await client.loadDefaults();

        await client.logout();

        expect(client.getSnapshot().defaults).toBeUndefined();
    });
});

it("reads the home zone in hello and live settings, ignoring absent and unusable names", async () => {
    const client = new MatronJournalClient();
    const state = internals(client);
    state.state = signedInState(client);
    state.database = fakeDatabase();
    state.connection = { send: jest.fn().mockReturnValue(true) };
    await state.handleReady({ kind: "control", op: "hello_ok", settings: { notices: true, time_zone: null } });
    const read = () => client.getSnapshot().userSettings?.time_zone;
    expect(read()).toBeNull();
    for (const change of [{ time_zone: "Europe/Paris" }, {}, { time_zone: 42 }]) {
        await state.handleFrame({ kind: "control", op: "settings", settings: { notices: true, ...change } });
        expect(read()).toBe("Europe/Paris");
    }
});

describe("Coordinator avatar settings", () => {
    it("reads hello and live settings, keeping the picture on an absent or invalid field", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.database = fakeDatabase();
        state.connection = { send: jest.fn().mockReturnValue(true) };
        await state.handleReady({
            kind: "control",
            op: "hello_ok",
            settings: { notices: true, coordinator_avatar: "picture-1" },
        });
        expect(client.getSnapshot().userSettings).toEqual({ notices: true, coordinator_avatar: "picture-1" });

        const push = (settings: unknown): Promise<void> =>
            state.handleFrame({ kind: "control", op: "settings", settings });
        await push({ notices: false });
        await push({ notices: false, coordinator_avatar: 17 });
        await push({ notices: false, coordinator_avatar: " " });
        expect(client.getSnapshot().userSettings).toEqual({ notices: false, coordinator_avatar: "picture-1" });

        await push({ notices: false, coordinator_avatar: "picture-2" });
        expect(client.getSnapshot().userSettings?.coordinator_avatar).toBe("picture-2");
        await push({ notices: false, coordinator_avatar: null });
        expect(client.getSnapshot().userSettings?.coordinator_avatar).toBeNull();
    });
});

// Per-box defaults (GET /devices `defaults`, PUT /devices/:id/defaults, the live `box_defaults`
// frame). The Boxes group's own rendering is covered in settings-sheet.test.tsx.
describe("box defaults", () => {
    type BoxPut = Record<string, string | null>;
    type BoxState = {
        device_id: number;
        default_agent: string | null;
        default_model: string | null;
        default_effort: string | null;
    };
    type BoxApi = {
        devices: jest.Mock<Promise<{ devices: DeviceDTO[] }>, []>;
        putBoxDefaults: jest.Mock<Promise<BoxState>, [number, BoxPut]>;
    };

    const ELM: DeviceDTO = {
        device_id: 10,
        kind: "agent",
        name: "elm",
        connected: true,
        is_self: false,
        defaults: { agent: "codex", model: "gpt-5.1-codex", effort: "high" },
    };
    const MAPLE: DeviceDTO = {
        device_id: 11,
        kind: "agent",
        name: "maple",
        connected: false,
        is_self: false,
        defaults: { agent: null, model: null, effort: null },
    };
    const PHONE: DeviceDTO = { device_id: 1, kind: "client", connected: true, is_self: true };

    function boxClient(devices: DeviceDTO[]): { client: MatronJournalClient; api: BoxApi } {
        const client = new MatronJournalClient();
        const stored = new Map(
            devices.flatMap((device) => (device.defaults ? [[device.device_id, device.defaults]] : [])),
        );
        const api: BoxApi = {
            devices: jest.fn().mockResolvedValue({ devices }),
            // A tiny journal: each PUT applies to what the previous ones stored.
            putBoxDefaults: jest.fn((deviceId: number, body: BoxPut) => {
                const current = stored.get(deviceId)!;
                const next = {
                    agent: "default_agent" in body ? body.default_agent : current.agent,
                    model: "default_model" in body ? body.default_model : current.model,
                    effort: "default_effort" in body ? body.default_effort : current.effort,
                };
                stored.set(deviceId, next);
                return Promise.resolve({
                    device_id: deviceId,
                    default_agent: next.agent,
                    default_model: next.model,
                    default_effort: next.effort,
                });
            }),
        };
        const state = internals(client) as unknown as { state: ClientState; api: BoxApi };
        state.state = signedInState(client);
        state.api = api;
        return { client, api };
    }

    function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
        let resolve!: (value: T) => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<T>((ok, fail) => {
            resolve = ok;
            reject = fail;
        });
        return { promise, resolve, reject };
    }

    it("loads all named agent devices on hello, including disconnected boxes", async () => {
        const { client, api } = boxClient([MAPLE, PHONE, ELM]);
        const state = internals(client);
        state.database = fakeDatabase();
        state.connection = { send: jest.fn().mockReturnValue(true) };
        // A chat on a box the roster does not know (asleep or offline) asks for the devices.
        const signedIn = signedInState(client);
        state.state = {
            ...signedIn,
            conversations: [{ ...signedIn.conversations[0], agent_device_id: MAPLE.device_id }],
        };

        await state.handleReady({ kind: "control", op: "hello_ok" });
        expect(api.devices).toHaveBeenCalledTimes(1);
        expect(client.getSnapshot().agentDevices).toEqual([
            { device_id: MAPLE.device_id, name: MAPLE.name },
            { device_id: ELM.device_id, name: ELM.name },
        ]);

        // Once every chat's box is known, a reconnect does not fetch them again.
        await state.handleReady({ kind: "control", op: "hello_ok" });
        expect(api.devices).toHaveBeenCalledTimes(1);
    });

    it("skips fetching account devices on reconnect when chats have stored box names", async () => {
        const { client, api } = boxClient([MAPLE, PHONE, ELM]);
        const state = internals(client);
        const signedIn = signedInState(client);
        const conversations = signedIn.conversations.map((conversation) => ({
            ...conversation,
            agent_device_id: MAPLE.device_id,
            agent_device_name: "maple",
        }));
        state.state = { ...signedIn, conversations };
        state.database = fakeDatabase({ conversations: jest.fn().mockResolvedValue(conversations) });
        state.connection = { send: jest.fn().mockReturnValue(true) };

        await state.handleReady({ kind: "control", op: "hello_ok" });
        await state.handleReady({ kind: "control", op: "hello_ok" });
        expect(api.devices).not.toHaveBeenCalled();
    });

    it("lists the agent boxes that carry defaults, connected first then by name", async () => {
        const { client } = boxClient([MAPLE, PHONE, ELM]);

        await client.loadBoxDefaults();

        expect(client.getSnapshot().boxDefaults).toEqual({
            loading: false,
            unsupported: false,
            error: undefined,
            boxes: [
                { device_id: 10, name: "elm", connected: true, defaults: ELM.defaults },
                { device_id: 11, name: "maple", connected: false, defaults: MAPLE.defaults },
            ],
        });
    });

    it("marks a journal whose agent boxes carry no defaults as unsupported", async () => {
        const { client } = boxClient([{ ...ELM, defaults: undefined }, PHONE]);

        await client.loadBoxDefaults();

        expect(client.getSnapshot().boxDefaults).toMatchObject({ unsupported: true, boxes: [] });
    });

    it("shows a save at once and then the journal's answer", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        const put = deferred<BoxState>();
        api.putBoxDefaults.mockReturnValueOnce(put.promise);

        const saving = client.setBoxDefaults(10, { default_effort: "xhigh" });
        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults.effort).toBe("xhigh");
        put.resolve({ device_id: 10, default_agent: "codex", default_model: "gpt-5.1-codex", default_effort: "xhigh" });

        await expect(saving).resolves.toBe(true);
        expect(api.putBoxDefaults).toHaveBeenCalledWith(10, { default_effort: "xhigh" });
        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({
            agent: "codex",
            model: "gpt-5.1-codex",
            effort: "xhigh",
        });
    });

    it("clears the model with an agent change, as the journal does", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();

        const saving = client.setBoxDefaults(10, { default_agent: "claude" });
        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({
            agent: "claude",
            model: null,
            effort: "high",
        });
        await saving;

        expect(api.putBoxDefaults).toHaveBeenCalledWith(10, { default_agent: "claude", default_model: null });
    });

    it("reverts a failed save with an error", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        api.putBoxDefaults.mockRejectedValueOnce(
            new JournalApiError("The journal did not accept that model.", 400, "bad_model"),
        );

        await expect(client.setBoxDefaults(10, { default_model: "Bad Model" })).resolves.toBe(false);

        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults.model).toBe("gpt-5.1-codex");
        expect(client.getSnapshot().boxDefaults?.error).toBe(
            "Couldn't save elm's defaults: The journal did not accept that model.",
        );
    });

    it("drops only the box whose PUT answers 404, keeping the other editors", async () => {
        const { client, api } = boxClient([ELM, MAPLE]);
        await client.loadBoxDefaults();
        api.putBoxDefaults.mockRejectedValueOnce(new JournalApiError("The requested item was not found.", 404));

        await expect(client.setBoxDefaults(10, { default_effort: "low" })).resolves.toBe(false);

        expect(client.getSnapshot().boxDefaults).toMatchObject({ unsupported: false });
        expect(client.getSnapshot().boxDefaults?.boxes.map((box) => box.device_id)).toEqual([11]);
        expect(client.getSnapshot().boxDefaults?.error).toBe("Couldn't save elm's defaults: the box is gone.");
        await expect(client.setBoxDefaults(10, { default_effort: "low" })).resolves.toBe(false);
        expect(api.putBoxDefaults).toHaveBeenCalledTimes(1);
    });

    it("keeps a box dropped by a 404 dropped, with its error, against a GET already in flight", async () => {
        const { client, api } = boxClient([ELM, MAPLE]);
        await client.loadBoxDefaults();
        const load = deferred<{ devices: DeviceDTO[] }>();
        api.devices.mockReturnValueOnce(load.promise);
        api.putBoxDefaults.mockRejectedValueOnce(new JournalApiError("The requested item was not found.", 404));

        const loading = client.loadBoxDefaults();
        await client.setBoxDefaults(10, { default_effort: "low" });
        load.resolve({ devices: [ELM, MAPLE] });
        await loading;

        expect(client.getSnapshot().boxDefaults?.boxes.map((box) => box.device_id)).toEqual([11]);
        expect(client.getSnapshot().boxDefaults?.error).toBe("Couldn't save elm's defaults: the box is gone.");

        // A GET sent after the drop is the journal's word: if it lists the box again, it is back.
        await client.loadBoxDefaults();
        expect(client.getSnapshot().boxDefaults?.boxes.map((box) => box.device_id)).toEqual([10, 11]);
        expect(client.getSnapshot().boxDefaults?.error).toBeUndefined();
    });

    it("applies only the keys a PUT sent, so a frame that landed meanwhile keeps the others", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        const put = deferred<BoxState>();
        api.putBoxDefaults.mockReturnValueOnce(put.promise);

        const saving = client.setBoxDefaults(10, { default_effort: "low" });
        await internals(client).handleFrame({
            kind: "box_defaults",
            device_id: 10,
            default_agent: "codex",
            default_model: "gpt-5.2",
            default_effort: "high",
        } as unknown as ServerFrame);
        // The PUT's answer was computed before the frame's change: its model is stale.
        put.resolve({ device_id: 10, default_agent: "codex", default_model: "gpt-5.1-codex", default_effort: "low" });
        await saving;

        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({
            agent: "codex",
            model: "gpt-5.2",
            effort: "low",
        });
    });

    it("lets a PUT answer win over a GET that was already in flight", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        const load = deferred<{ devices: DeviceDTO[] }>();
        api.devices.mockReturnValueOnce(load.promise);

        const loading = client.loadBoxDefaults();
        await client.setBoxDefaults(10, { default_effort: "medium" });
        load.resolve({ devices: [ELM] });
        await loading;

        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults.effort).toBe("medium");
    });

    it("clears a box's save error on its next successful save", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        api.putBoxDefaults.mockRejectedValueOnce(new JournalApiError("The journal server returned HTTP 500.", 500));
        await client.setBoxDefaults(10, { default_effort: "low" });
        expect(client.getSnapshot().boxDefaults?.error).toBeDefined();

        await client.setBoxDefaults(10, { default_effort: "medium" });

        expect(client.getSnapshot().boxDefaults?.error).toBeUndefined();
    });

    it("clears a box's save error on a live frame for it, but not on one for another box", async () => {
        const { client, api } = boxClient([ELM, MAPLE]);
        await client.loadBoxDefaults();
        api.putBoxDefaults.mockRejectedValueOnce(new JournalApiError("The journal server returned HTTP 500.", 500));
        await client.setBoxDefaults(10, { default_effort: "low" });
        const frame = (deviceId: number): ServerFrame =>
            ({
                kind: "box_defaults",
                device_id: deviceId,
                default_agent: null,
                default_model: null,
                default_effort: null,
            }) as unknown as ServerFrame;

        await internals(client).handleFrame(frame(11));
        expect(client.getSnapshot().boxDefaults?.error).toBeDefined();
        await internals(client).handleFrame(frame(10));
        expect(client.getSnapshot().boxDefaults?.error).toBeUndefined();
    });

    it("keeps a failed first load visible as an error, not as unsupported", async () => {
        const { client, api } = boxClient([ELM]);
        api.devices.mockRejectedValueOnce(new JournalApiError("timeout", 0));

        await client.loadBoxDefaults();

        expect(client.getSnapshot().boxDefaults).toMatchObject({
            unsupported: false,
            boxes: [],
            error: "Couldn't load the box defaults: timeout",
        });
    });

    it("sends a pick made while a save is in flight once it lands, and ends on the latest pick", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        const first = deferred<void>();
        const journal = api.putBoxDefaults.getMockImplementation()!;
        api.putBoxDefaults.mockImplementationOnce((deviceId, body) =>
            first.promise.then(() => journal(deviceId, body)),
        );

        const one = client.setBoxDefaults(10, { default_effort: "low" });
        const two = client.setBoxDefaults(10, { default_model: "gpt-5" });
        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({
            agent: "codex",
            model: "gpt-5",
            effort: "low",
        });
        first.resolve();
        await Promise.all([one, two]);

        expect(api.putBoxDefaults.mock.calls).toEqual([
            [10, { default_effort: "low" }],
            [10, { default_model: "gpt-5" }],
        ]);
        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({
            agent: "codex",
            model: "gpt-5",
            effort: "low",
        });
    });

    it("applies a live box_defaults frame, keeping a pick still in flight on top", async () => {
        const { client, api } = boxClient([ELM, MAPLE]);
        await client.loadBoxDefaults();

        await internals(client).handleFrame({
            kind: "box_defaults",
            device_id: 11,
            default_agent: "claude",
            default_model: "opus",
            default_effort: null,
        } as unknown as ServerFrame);
        expect(client.getSnapshot().boxDefaults?.boxes[1].defaults).toEqual({
            agent: "claude",
            model: "opus",
            effort: null,
        });

        const put = deferred<BoxState>();
        api.putBoxDefaults.mockReturnValueOnce(put.promise);
        void client.setBoxDefaults(10, { default_effort: "medium" });
        await internals(client).handleFrame({
            kind: "box_defaults",
            device_id: 10,
            default_agent: "codex",
            default_model: "gpt-5.2",
            default_effort: "high",
        } as unknown as ServerFrame);
        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({
            agent: "codex",
            model: "gpt-5.2",
            effort: "medium",
        });
    });

    it("lets a frame win over a GET that was already in flight", async () => {
        const { client, api } = boxClient([ELM]);
        await client.loadBoxDefaults();
        const load = deferred<{ devices: DeviceDTO[] }>();
        api.devices.mockReturnValueOnce(load.promise);

        const loading = client.loadBoxDefaults();
        await internals(client).handleFrame({
            kind: "box_defaults",
            device_id: 10,
            default_agent: null,
            default_model: null,
            default_effort: null,
        } as unknown as ServerFrame);
        load.resolve({ devices: [ELM] });
        await loading;

        expect(client.getSnapshot().boxDefaults?.boxes[0].defaults).toEqual({ agent: null, model: null, effort: null });
    });

    it("ignores a malformed frame and one for a box it does not list", async () => {
        const { client } = boxClient([ELM]);
        await client.loadBoxDefaults();
        const before = client.getSnapshot();

        await internals(client).handleFrame({
            kind: "box_defaults",
            device_id: 10,
            default_agent: 4,
        } as unknown as ServerFrame);
        await internals(client).handleFrame({
            kind: "box_defaults",
            device_id: 99,
            default_agent: "codex",
            default_model: null,
            default_effort: null,
        } as unknown as ServerFrame);

        expect(client.getSnapshot()).toBe(before);
    });

    it("refetches on reconnect only while a view shows the box defaults", async () => {
        const { client, api } = boxClient([ELM]);
        const state = internals(client);
        state.database = fakeDatabase();
        state.connection = { send: jest.fn().mockReturnValue(true) };

        const release = client.showBoxDefaults();
        expect(api.devices).toHaveBeenCalledTimes(1);
        await state.handleReady();
        expect(api.devices).toHaveBeenCalledTimes(2);

        release();
        await state.handleReady();
        expect(api.devices).toHaveBeenCalledTimes(2);
    });

    it("drops the box defaults on logout", async () => {
        const { client } = boxClient([ELM]);
        await client.loadBoxDefaults();

        await client.logout();

        expect(client.getSnapshot().boxDefaults).toBeUndefined();
    });
});

describe("live listeners", () => {
    const journalEvent = (seq: number): JournalEvent => ({
        kind: "journal",
        seq,
        convo_id: "c1",
        ts: Date.now(),
        sender: "agent:1",
        type: "session_status",
        payload: { state: "waiting" },
    });

    it("hears each frame, and each newly applied journal event with the conversation before it", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client, "c2");
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };
        const frames: unknown[] = [];
        const events: Array<[number, string | undefined]> = [];
        const stop = client.addLiveListener({
            frame: (frame) => frames.push(frame),
            journalEvent: (event, previous) => events.push([event.seq, previous?.session_state]),
        });

        await state.handleFrame(journalEvent(11));
        database.applyJournal = jest.fn().mockResolvedValue(false);
        await state.handleJournal(journalEvent(11));
        await state.handleFrame({ kind: "notify", settings: {} } as unknown as ServerFrame);

        expect(events).toEqual([[11, CONVERSATIONS[0].session_state]]);
        expect(frames).toHaveLength(2);
        stop();
        database.applyJournal = jest.fn().mockResolvedValue(true);
        await state.handleJournal(journalEvent(12));
        expect(events).toHaveLength(1);
    });

    it("keeps syncing when a listener throws", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase();
        state.state = signedInState(client, "c2");
        state.database = database;
        state.connection = { send: jest.fn().mockReturnValue(true) };
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        client.addLiveListener({
            journalEvent: () => {
                throw new Error("boom");
            },
        });

        await state.handleJournal(journalEvent(13));

        expect(database.conversations).toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith("matron:live-listener", expect.any(Error));
        warn.mockRestore();
    });
});

describe("New marker on sessions that arrive unasked", () => {
    const BORN: Conversation = {
        id: "c3",
        title: "Three",
        session_state: "running",
        last_seq: 1,
        unread_count: 1,
        snippet: "",
        created_at: 3,
        read_up_to_seq: 0,
        agent_device_id: 4,
    };

    function liveClient(born: Conversation = BORN): { client: MatronJournalClient; state: ClientInternals } {
        const client = new MatronJournalClient();
        const state = internals(client);
        state.state = signedInState(client);
        state.database = fakeDatabase({ conversations: jest.fn().mockResolvedValue([...CONVERSATIONS, born]) });
        state.api = { messages: jest.fn().mockResolvedValue({ events: [] }) };
        state.connection = {
            send: jest.fn().mockReturnValue(true),
            agentRequest: jest.fn().mockResolvedValue({ ok: true, origin: "agent", result: { convo_id: born.id } }),
        };
        return { client, state };
    }

    function firstFrame(convoId = BORN.id, ts = Date.now()): JournalEvent {
        return { kind: "journal", seq: 30, convo_id: convoId, ts, sender: "agent:4", type: "text", payload: {} };
    }

    it("marks a conversation born live without this device asking, and opening it clears the mark", async () => {
        const { client, state } = liveClient();
        await state.handleJournal(firstFrame());
        expect(client.getSnapshot().newConversationIds).toEqual(new Set(["c3"]));
        // The selection never moves to it.
        expect(client.getSnapshot().selectedConversationId).toBe("c1");

        await client.selectConversation("c3");
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("leaves alone a conversation a reconnect replays from before this tab was live", async () => {
        const { client, state } = liveClient();
        await state.handleJournal(firstFrame(BORN.id, Date.now() - 10 * 60_000));
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("leaves alone a frame for a conversation already in the list", async () => {
        const { client, state } = liveClient();
        await state.handleJournal(firstFrame("c2"));
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it.each([
        ["an agent-chat room", { title: "↔️ [ab] box-a ↔ box-b" }],
        ["a subagent's child", { parent_convo_id: "c1" }],
        ["a Claude child whose parent link has not landed", { id: "c1:sub:agent-1" }],
        ["a Codex child whose parent link has not landed", { id: "c1:codex:agent-1" }],
    ])("never marks %s", async (_label, overrides) => {
        const born = { ...BORN, ...overrides };
        const { client, state } = liveClient(born);
        await state.handleJournal(firstFrame(born.id));
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("never marks the session this device's own New session start brought", async () => {
        const { client, state } = liveClient();
        await client.startSessionRpc(4, "~/code", false);
        await state.handleJournal(firstFrame());
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("never marks a session born on a box this device just sent /start to", async () => {
        const { client, state } = liveClient();
        state.state = {
            ...state.state,
            conversations: CONVERSATIONS.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, agent_device_id: 4 } : conversation,
            ),
        };
        await client.sendMessage("/start ~/code");
        await state.handleJournal(firstFrame());
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("waits for the titled meta before judging a session whose first frame is its status", async () => {
        // The real order for a new session: session_status (no title, no box yet), then the meta.
        const bare = { ...BORN, title: "", agent_device_id: null };
        const { client, state } = liveClient(bare);
        state.state = {
            ...state.state,
            conversations: CONVERSATIONS.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, agent_device_id: 4 } : conversation,
            ),
        };
        await client.sendMessage("/start ~/code");
        await state.handleJournal({ ...firstFrame(), type: "session_status", payload: { state: "running" } });
        expect(client.getSnapshot().newConversationIds.size).toBe(0);

        (state.database!.conversations as jest.Mock).mockResolvedValue([...CONVERSATIONS, BORN]);
        await state.handleJournal({
            ...firstFrame(),
            seq: 31,
            type: "convo_meta",
            payload: { title: BORN.title, parent_convo_id: null, agent_device_id: 4 },
        });
        // It answered the /start sent to its box: the user's own, never New.
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("never marks a New session start whose status frame beat the start's reply", async () => {
        const { client, state } = liveClient({ ...BORN, title: "", agent_device_id: null });
        // The reply lands after the session's first frame, before its titled meta.
        state.connection!.agentRequest = jest.fn().mockImplementation(async () => {
            await state.handleJournal({ ...firstFrame(), type: "session_status", payload: { state: "running" } });
            return { ok: true, origin: "agent", result: { convo_id: BORN.id } };
        });
        await client.startSessionRpc(5, "~/code", false);
        (state.database!.conversations as jest.Mock).mockResolvedValue([...CONVERSATIONS, BORN]);
        await state.handleJournal({
            ...firstFrame(),
            seq: 31,
            type: "convo_meta",
            payload: { title: BORN.title, parent_convo_id: null, agent_device_id: 4 },
        });
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("undoes the mark when a New session start's reply names a session already judged", async () => {
        const { client, state } = liveClient();
        state.connection!.agentRequest = jest.fn().mockImplementation(async () => {
            await state.handleJournal(firstFrame());
            return { ok: true, origin: "agent", result: { convo_id: BORN.id } };
        });
        // Box 5 asked, but the session says box 4: judged unasked until the reply names it.
        await client.startSessionRpc(5, "~/code", false);
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("never marks a room whose title lands after its first frame", async () => {
        const { client, state } = liveClient({ ...BORN, title: "", agent_device_id: null });
        await state.handleJournal({ ...firstFrame(), type: "session_status", payload: { state: "running" } });
        const room = { ...BORN, title: "↔️ box-a ↔ box-b" };
        (state.database!.conversations as jest.Mock).mockResolvedValue([...CONVERSATIONS, room]);
        await state.handleJournal({
            ...firstFrame(),
            seq: 31,
            type: "convo_meta",
            payload: { title: room.title, parent_convo_id: null, agent_device_id: 4 },
        });
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
    });

    it("marks an unasked session once its titled meta lands", async () => {
        const { client, state } = liveClient({ ...BORN, title: "", agent_device_id: null });
        await state.handleJournal({ ...firstFrame(), type: "session_status", payload: { state: "running" } });
        expect(client.getSnapshot().newConversationIds.size).toBe(0);
        (state.database!.conversations as jest.Mock).mockResolvedValue([...CONVERSATIONS, BORN]);
        await state.handleJournal({
            ...firstFrame(),
            seq: 31,
            type: "convo_meta",
            payload: { title: BORN.title, parent_convo_id: null, agent_device_id: 4 },
        });
        expect(client.getSnapshot().newConversationIds).toEqual(new Set(["c3"]));
    });

    it("still marks a session born on another box after a /start", async () => {
        const { client, state } = liveClient({ ...BORN, agent_device_id: 5 });
        state.state = {
            ...state.state,
            conversations: CONVERSATIONS.map((conversation) =>
                conversation.id === "c1" ? { ...conversation, agent_device_id: 4 } : conversation,
            ),
        };
        await client.sendMessage("/start ~/code");
        await state.handleJournal(firstFrame());
        expect(client.getSnapshot().newConversationIds).toEqual(new Set(["c3"]));
    });
});

describe("MatronJournalClient read state", () => {
    it("sends seen reports over the journal socket and drops them on logout", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const send = jest.fn().mockReturnValue(true);
        state.state = signedInState(client);
        state.connection = { send, stop: jest.fn() };
        const reset = jest.spyOn(client.seen, "reset");

        const hasFocus = jest.spyOn(document, "hasFocus").mockReturnValue(false);

        // An unfocused page shows nothing; focusing it reports what is open.
        client.seen.setItemOnScreen("it_1", 42);
        expect(send).not.toHaveBeenCalled();
        hasFocus.mockReturnValue(true);
        window.dispatchEvent(new Event("focus"));
        expect(send).toHaveBeenCalledWith({ op: "item_seen", item_id: "it_1", through_comment_at: 42 });

        await client.logout();
        expect(reset).toHaveBeenCalled();
        hasFocus.mockRestore();
    });

    it("shows no error banner when the journal refuses a read-state report", async () => {
        const client = new MatronJournalClient();
        const handle = (frame: unknown): Promise<void> =>
            (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame(frame);

        await handle({ kind: "control", op: "error", code: "forbidden", ref: "seen" });
        await handle({ kind: "control", op: "error", code: "forbidden", ref: "item_seen" });
        expect(client.getSnapshot().connectionError).toBeUndefined();

        await handle({ kind: "control", op: "error", code: "forbidden", ref: "read_marker" });
        expect(client.getSnapshot().connectionError).toBe("Journal operation failed: forbidden");
    });
});

describe("MatronJournalClient session guards", () => {
    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it("ignores callbacks a stopped connection delivers after the next session started", async () => {
        // A stopped connection keeps draining its queue: a snapshot_required, journal frame or
        // revoke queued on session A must not act on session B through the current database/api.
        const client = new MatronJournalClient();
        const state = internals(client);
        const databaseA = fakeDatabase();
        const databaseB = fakeDatabase();
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalDatabase, "open")
            .mockResolvedValueOnce(databaseA as unknown as JournalDatabase)
            .mockResolvedValueOnce(databaseB as unknown as JournalDatabase);
        await state.startSession(SESSION);
        const oldCallbacks = (
            state.connection as unknown as { callbacks: Record<string, (...args: unknown[]) => unknown> }
        ).callbacks;
        await state.startSession({ ...SESSION, token: "token-b", userId: 3, username: "pat" });
        const snapshot = jest.spyOn(JournalApi.prototype, "snapshot");
        (databaseB.replaceWithSnapshot as jest.Mock).mockClear();
        (databaseB.applyJournal as jest.Mock).mockClear();
        const logout = jest.spyOn(client, "logout");
        const stateBefore = client.getSnapshot();

        await oldCallbacks.onSnapshotRequired();
        await oldCallbacks.onReady({ kind: "control", op: "hello_ok" });
        await oldCallbacks.onFrame({
            kind: "journal",
            seq: 99,
            convo_id: "c1",
            ts: 1,
            sender: "user:2",
            type: "text",
            payload: { body: "stale" },
        });
        // A coalesced run queued on session A (two frames, so it takes the batch path). Session B's
        // database has no applyJournalBatch, so an unguarded call would reject.
        const staleRun = [99, 100].map((seq) => ({
            kind: "journal",
            seq,
            convo_id: "c1",
            ts: 1,
            sender: "user:2",
            type: "text",
            payload: { body: "stale" },
        }));
        await oldCallbacks.onJournalBatch(staleRun);
        oldCallbacks.onState("offline", "stale error");
        oldCallbacks.onRevoked();
        await Promise.resolve();

        expect(snapshot).not.toHaveBeenCalled();
        expect(databaseB.replaceWithSnapshot).not.toHaveBeenCalled();
        expect(databaseB.applyJournal).not.toHaveBeenCalled();
        expect(logout).not.toHaveBeenCalled();
        expect(client.getSnapshot().session).toMatchObject({ username: "pat" });
        expect(client.getSnapshot().connection).toBe(stateBefore.connection);
        expect(client.getSnapshot().connectionError).toBe(stateBefore.connectionError);
    });

    it("does not wait for the tool-log expiry pass before the first paint", async () => {
        const client = new MatronJournalClient();
        const expire = jest.fn(() => new Promise<void>(() => undefined)); // never settles
        const database = fakeDatabase({ expireToolLogs: expire });
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);

        await internals(client).startSession(SESSION);

        expect(expire).toHaveBeenCalledTimes(1);
        expect(client.getSnapshot().phase).toBe("signed-in");
        expect(client.getSnapshot().conversations.map((conversation) => conversation.id)).toEqual(["c1", "c2"]);
    });

    it("keeps going when the deferred expiry pass fails", async () => {
        const client = new MatronJournalClient();
        const database = fakeDatabase({ expireToolLogs: jest.fn().mockRejectedValue(new Error("closed")) });
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(database as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

        await internals(client).startSession(SESSION);
        await Promise.resolve();

        expect(client.getSnapshot().phase).toBe("signed-in");
        expect(warn).toHaveBeenCalledWith("matron: tool-log expiry deferred", expect.any(Error));
    });

    it("reconciles a stale tool card from a duplicate session_status a peer tab already applied", async () => {
        // Tabs sharing a server and user share one IndexedDB, so a terminal session_status applied
        // by the peer tab advances the shared cursor and comes back applied=false here. The durable
        // store is authoritative: without a refresh the tab that dropped the ephemeral tool_stream
        // 'end' frame keeps a dangling tool card.
        const client = new MatronJournalClient();
        const state = internals(client);
        state.database = fakeDatabase({
            applyJournal: jest.fn().mockResolvedValue(false), // peer tab won the cursor race
            conversations: jest.fn().mockResolvedValue([{ ...CONVERSATIONS[0], session_state: "done" }]),
        });
        const card = { messageRef: "toolref", content: "ls", offset: 2, headTruncated: false };
        state.toolStreams.set("c1", { toolref: { ...card } });
        state.state = { ...signedInState(client), toolStreams: { toolref: { ...card } } };

        await state.handleJournal({
            kind: "journal",
            seq: 33,
            convo_id: "c1",
            ts: Date.now(),
            sender: "system",
            type: "session_status",
            payload: { state: "done" },
        });

        expect(state.toolStreams.has("c1")).toBe(false);
        expect(client.getSnapshot().toolStreams).toEqual({});
        expect(client.getSnapshot().conversations[0].session_state).toBe("done");
    });

    it("reconciles a stale title from a duplicate convo_meta a peer tab already applied", async () => {
        // No upload is in flight, so the refresh must not be gated on one.
        const client = new MatronJournalClient();
        const state = internals(client);
        state.database = fakeDatabase({
            applyJournal: jest.fn().mockResolvedValue(false), // peer tab won the cursor race
            conversations: jest.fn().mockResolvedValue([{ ...CONVERSATIONS[0], title: "Renamed" }]),
        });
        state.state = { ...signedInState(client), conversations: [{ ...CONVERSATIONS[0], title: "One" }] };

        await state.handleJournal({
            kind: "journal",
            seq: 34,
            convo_id: "c1",
            ts: Date.now(),
            sender: "agent:dev",
            type: "convo_meta",
            payload: { title: "Renamed" },
        });

        expect(client.getSnapshot().conversations[0].title).toBe("Renamed");
    });

    it("does not scan the conversation list for a duplicate message frame", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase({ applyJournal: jest.fn().mockResolvedValue(false) });
        state.database = database;
        state.state = signedInState(client);

        await state.handleJournal({
            kind: "journal",
            seq: 35,
            convo_id: "c1",
            ts: Date.now(),
            sender: "agent:dev",
            type: "text",
            payload: { body: "dup" },
        });

        expect(database.conversations).not.toHaveBeenCalled();
    });

    it("refreshes the open timeline and retires the stream for a duplicate message in the selected conversation", async () => {
        const client = new MatronJournalClient();
        const state = internals(client);
        const database = fakeDatabase({ applyJournal: jest.fn().mockResolvedValue(false) });
        state.database = database;
        state.state = { ...signedInState(client), selectedConversationId: "c1" };
        state.textStreams.set("c1", { ref1: "par" });
        const refresh = jest.spyOn(state, "refreshSelectedConversation").mockResolvedValue(undefined as never);

        await state.handleJournal({
            kind: "journal",
            seq: 36,
            convo_id: "c1",
            ts: Date.now(),
            sender: "agent:dev",
            type: "text",
            payload: { body: "dup", message_ref: "ref1" },
        });

        expect(refresh).toHaveBeenCalledWith("c1");
        expect(state.textStreams.get("c1")?.ref1).toBeUndefined();
        expect(database.conversations).not.toHaveBeenCalled();
    });
});

describe("focused conversation reporting", () => {
    afterEach(() => jest.restoreAllMocks());

    it("reports no chat while the tracker covers it, and the chat again when it closes", async () => {
        localStorage.clear();
        jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
        const send = jest.fn().mockReturnValue(true);
        const client = new MatronJournalClient();
        const state = internals(client);
        try {
            await state.startSession(SESSION);
            state.connection!.send = send;
            await client.selectConversation("c1");
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: "c1" });
            client.openTrackerView({ view: "inbox" });
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: null });
            send.mockClear();
            // A blur or focus while the tracker is open changes nothing.
            window.dispatchEvent(new Event("blur"));
            window.dispatchEvent(new Event("focus"));
            expect(send).not.toHaveBeenCalled();
            client.closeTrackerView();
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: "c1" });
            client.openTrackerView({ view: "inbox" });
            await client.selectConversation("c1");
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: "c1" });
        } finally {
            await client.logout();
        }
    });

    it("follows visibility, not focus, retries failed sends, replays after reconnect and disposes on logout", async () => {
        localStorage.clear();
        const focused = jest.spyOn(document, "hasFocus").mockReturnValue(true);
        const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
        jest.spyOn(JournalDatabase, "open").mockResolvedValue(fakeDatabase() as unknown as JournalDatabase);
        jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
        jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
        const send = jest.fn().mockReturnValue(true);
        const client = new MatronJournalClient();
        const state = internals(client);
        try {
            await state.startSession(SESSION);
            state.connection!.send = send;
            await client.selectConversation("c1");
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: "c1" });
            send.mockClear();
            window.dispatchEvent(new Event("focus"));
            expect(send).not.toHaveBeenCalled();
            // Blur with the tab still visible (the address bar, another app beside it): still viewing.
            focused.mockReturnValue(false);
            window.dispatchEvent(new Event("blur"));
            expect(send).not.toHaveBeenCalled();
            // Hidden: a failed send is retried by the next change.
            visibility.mockReturnValue("hidden");
            send.mockReturnValueOnce(false);
            document.dispatchEvent(new Event("visibilitychange"));
            document.dispatchEvent(new Event("visibilitychange"));
            expect(send.mock.calls).toEqual([[{ op: "viewing", convo_id: null }], [{ op: "viewing", convo_id: null }]]);
            send.mockClear();
            await state.handleReady();
            expect(send).toHaveBeenCalledWith({ op: "viewing", convo_id: null });
            send.mockClear();
            // Shown again, still unfocused: viewing resumes without focus.
            visibility.mockReturnValue("visible");
            document.dispatchEvent(new Event("visibilitychange"));
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: "c1" });
            focused.mockReturnValue(true);
            window.dispatchEvent(new Event("focus"));
            expect(send).toHaveBeenCalledTimes(1);
            visibility.mockReturnValue("hidden");
            document.dispatchEvent(new Event("visibilitychange"));
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: null });
            visibility.mockReturnValue("visible");
            document.dispatchEvent(new Event("visibilitychange"));
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: "c1" });
            client.clearSelection();
            expect(send).toHaveBeenLastCalledWith({ op: "viewing", convo_id: null });
            await state.startSession(SESSION);
            const nextSend = jest.fn().mockReturnValue(true);
            state.connection!.send = nextSend;
            await client.selectConversation("c1");
            expect(nextSend).toHaveBeenCalledWith({ op: "viewing", convo_id: "c1" });
            nextSend.mockClear();
            visibility.mockReturnValue("hidden");
            document.dispatchEvent(new Event("visibilitychange"));
            expect(nextSend.mock.calls).toEqual([[{ op: "viewing", convo_id: null }]]);
        } finally {
            await client.logout();
        }
        send.mockClear();
        window.dispatchEvent(new Event("blur"));
        document.dispatchEvent(new Event("visibilitychange"));
        expect(send).not.toHaveBeenCalled();
    });
});
