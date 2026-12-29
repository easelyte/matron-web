/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The tracker with no connection: the For you list and the item threads that were opened are
// kept as last loaded, and shown (with when they were loaded) when the journal cannot be reached.
// Runs against the real store (on fake-indexeddb) with the socket replaced.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { JournalApi } from "../../../src/journal/api";
import { MatronJournalClient } from "../../../src/journal/client";
import { JournalConnection } from "../../../src/journal/connection";
import { JournalDatabase, TRACKER_CACHE_ITEMS } from "../../../src/journal/database";
import type { Session, TrackerComment, TrackerItem } from "../../../src/journal/types";
import { trackerComment, trackerItem } from "../../../src/journal/__tests__/tracker-fixtures";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

interface ClientInternals {
    startSession(session: Session): Promise<void>;
    database?: JournalDatabase;
}

function internals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const OFFLINE = new TypeError("Failed to fetch");
const clients: MatronJournalClient[] = [];
let items: jest.SpyInstance;
let item: jest.SpyInstance;

async function start(): Promise<MatronJournalClient> {
    const client = new MatronJournalClient();
    clients.push(client);
    await internals(client).startSession(SESSION);
    return client;
}

beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    localStorage.clear();
    jest.spyOn(JournalApi.prototype, "snapshot").mockResolvedValue({ seq: 5, conversations: [] });
    jest.spyOn(JournalApi.prototype, "messages").mockResolvedValue({ events: [] });
    jest.spyOn(JournalConnection.prototype, "start").mockImplementation(() => undefined);
    jest.spyOn(JournalConnection.prototype, "stop").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const open: TrackerItem[] = [trackerItem({ id: "it_1", num: 12, title: "Review the plan" })];
    const comments: TrackerComment[] = [trackerComment({ body: "Here is the plan" })];
    items = jest.spyOn(JournalApi.prototype, "items").mockResolvedValue({ items: open, next_cursor: null });
    item = jest.spyOn(JournalApi.prototype, "item").mockResolvedValue({ item: open[0], comments });
});

afterEach(() => {
    for (const client of clients.splice(0)) internals(client).database?.close();
    jest.restoreAllMocks();
});

describe("the tracker with no connection", () => {
    it("shows the For you list as last loaded, with when, after a reload offline", async () => {
        const before = Date.now();
        const online = await start();
        await online.loadInbox();
        await settle();
        expect(online.getSnapshot().inboxLoadedAt).toBeGreaterThanOrEqual(before);
        internals(online).database?.close();
        clients.length = 0;

        items.mockRejectedValue(OFFLINE);
        const offline = await start();
        await offline.loadInbox();

        const state = offline.getSnapshot();
        expect(state.inboxItems?.map((row) => row.title)).toEqual(["Review the plan"]);
        expect(state.inboxLoadedAt).toBeGreaterThanOrEqual(before);
        expect(state.inboxLoadedAt).toBeLessThanOrEqual(Date.now());
        // Still said to have failed, so the pane marks the list as a kept copy and offers a retry.
        expect(state.inboxError).toBe("Failed to fetch");

        // Back online, the list is current again.
        items.mockResolvedValue({ items: [], next_cursor: null });
        await offline.loadInbox();
        expect(offline.getSnapshot()).toMatchObject({ inboxItems: [], inboxError: undefined });
    });

    it("still says a kept list was cut short", async () => {
        // More pages than the client will walk: the list it keeps is partial, and says so.
        let page = 0;
        items.mockImplementation(async () => ({
            items: [trackerItem({ id: `it_${++page}`, num: page })],
            next_cursor: "more",
        }));
        const online = await start();
        await online.loadInbox();
        await settle();
        expect(online.getSnapshot().inboxTruncated).toBe(true);
        internals(online).database?.close();
        clients.length = 0;

        items.mockRejectedValue(OFFLINE);
        const offline = await start();
        await offline.loadInbox();

        expect(offline.getSnapshot().inboxItems).toHaveLength(page);
        expect(offline.getSnapshot().inboxTruncated).toBe(true);
    });

    it("says the list failed to load when it was never loaded on this device", async () => {
        items.mockRejectedValue(OFFLINE);
        const client = await start();

        await client.loadInbox();

        expect(client.getSnapshot().inboxItems).toBeUndefined();
        expect(client.getSnapshot().inboxError).toBe("Failed to fetch");
    });

    it("shows an item thread as last loaded, and nothing for one never opened", async () => {
        const online = await start();
        await online.loadItem(12);
        await settle();
        internals(online).database?.close();
        clients.length = 0;

        item.mockRejectedValue(OFFLINE);
        const offline = await start();
        await offline.loadItem(12);

        const state = offline.getSnapshot();
        expect(state.trackerItem?.item.title).toBe("Review the plan");
        expect(state.trackerItem?.comments.map((comment) => comment.body)).toEqual(["Here is the plan"]);
        expect(state.trackerItemLoadedAt).toBeLessThanOrEqual(Date.now());
        expect(state.itemLoadError).toEqual({ id: "12", message: "Failed to fetch" });

        await offline.loadItem(13);
        expect(offline.getSnapshot().itemLoadError).toEqual({ id: "13", message: "Failed to fetch" });
        expect(offline.getSnapshot().trackerItem?.item.num).toBe(12);
    });

    it("keeps the thread on screen, not an older copy, when a refresh fails", async () => {
        const client = await start();
        await client.loadItem(12);
        await settle();
        const loadedAt = client.getSnapshot().trackerItemLoadedAt;
        const read = jest.spyOn(JournalDatabase.prototype, "trackerCache");

        item.mockRejectedValue(OFFLINE);
        await client.loadItem(12);

        expect(read).not.toHaveBeenCalled();
        expect(client.getSnapshot().trackerItemLoadedAt).toBe(loadedAt);
        expect(client.getSnapshot().trackerItem?.item.title).toBe("Review the plan");
    });
});

describe("the kept tracker copies", () => {
    it("takes nothing in once sign-out has begun", async () => {
        const client = await start();
        const database = internals(client).database!;
        let answer: (value: unknown) => void = () => undefined;
        item.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const loading = client.loadItem(12);
        await settle();
        let emptied: () => void = () => undefined;
        const reset = jest.spyOn(database, "reset").mockReturnValue(new Promise((resolve) => (emptied = resolve)));
        const put = jest.spyOn(database, "putTrackerCache");

        const signingOut = client.logout();
        for (let turn = 0; turn < 50 && reset.mock.calls.length === 0; turn++) await settle();
        expect(reset).toHaveBeenCalled();
        // The thread arrives while the store is being emptied.
        answer({ item: trackerItem({ id: "it_1", num: 12 }), comments: [] });
        await loading;
        expect(put).not.toHaveBeenCalled();

        emptied();
        await signingOut;
    });

    it("keeps the most recently loaded item threads and the list, and goes with a reset", async () => {
        const database = await JournalDatabase.open(SESSION.serverUrl, SESSION.userId, SESSION.username);
        await database.putTrackerCache("inbox", ["list"], 1);
        for (let num = 0; num <= TRACKER_CACHE_ITEMS; num += 1) {
            await database.putTrackerCache(`item:${num}`, { num }, 100 + num);
        }

        expect(await database.trackerCache("inbox")).toEqual({ savedAt: 1, value: ["list"] });
        expect(await database.trackerCache("item:0")).toBeUndefined();
        expect(await database.trackerCache("item:1")).toEqual({ savedAt: 101, value: { num: 1 } });
        expect(await database.trackerCache(`item:${TRACKER_CACHE_ITEMS}`)).toBeDefined();
        expect(await database.trackerCache("item:never")).toBeUndefined();

        await database.reset();
        expect(await database.trackerCache("inbox")).toBeUndefined();
        database.close();
    });
});
