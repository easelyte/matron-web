/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { trackerItem } from "../../../src/journal/__tests__/tracker-fixtures";
import { JournalApiError } from "../../../src/journal/api";
import { MatronJournalClient, NUMBER_LOOKUP_TIMEOUT_MS } from "../../../src/journal/client";
import type { ClientState } from "../../../src/journal/types";

interface Internals {
    state: ClientState;
    api?: { lookup: jest.Mock };
}

function makeClient(lookup: jest.Mock): MatronJournalClient {
    const client = new MatronJournalClient();
    const inner = client as unknown as Internals;
    inner.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: { serverUrl: "https://journal.example", token: "t", deviceId: 1, userId: 1, username: "alice" },
    };
    inner.api = { lookup };
    return client;
}

describe("MatronJournalClient.trackerLinkInfo", () => {
    it("looks a link up under the user it names, or the signed-in user for an own-number link", async () => {
        const lookup = jest.fn().mockResolvedValue({ kind: "item", id: "it_1", num: 12, title: "Ship it" });
        const client = makeClient(lookup);

        expect(await client.trackerLinkInfo(null, 12)).toEqual({
            status: "found",
            hit: { kind: "item", id: "it_1", num: 12, title: "Ship it" },
        });
        expect(lookup).toHaveBeenLastCalledWith("alice", 12, expect.any(AbortSignal));

        await client.trackerLinkInfo("bob", 3);
        expect(lookup).toHaveBeenLastCalledWith("bob", 3, expect.any(AbortSignal));
    });

    it("asks the journal once for many links to the same number", async () => {
        const lookup = jest.fn().mockResolvedValue({ kind: "mission", id: "ms_1", num: 7, title: "Rota" });
        const client = makeClient(lookup);

        await Promise.all([client.trackerLinkInfo(null, 7), client.trackerLinkInfo("alice", 7)]);
        await client.trackerLinkInfo(null, 7);

        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it("keeps only found answers: a missing number or a failure is asked about again", async () => {
        const lookup = jest
            .fn()
            .mockRejectedValueOnce(new JournalApiError("not_found", 404, "not_found"))
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue({ kind: "item", id: "it_2", num: 2, title: "Two" });
        const client = makeClient(lookup);

        expect(await client.trackerLinkInfo(null, 2)).toEqual({ status: "none" });
        expect(await client.trackerLinkInfo(null, 2)).toEqual({ status: "failed" });
        const found = { status: "found", hit: { kind: "item", id: "it_2", num: 2, title: "Two" } };
        expect(await client.trackerLinkInfo(null, 2)).toEqual(found);
        expect(await client.trackerLinkInfo(null, 2)).toEqual(found);
        expect(lookup).toHaveBeenCalledTimes(3);
    });

    it("refuses a number that is not a tracker number without asking", async () => {
        const lookup = jest.fn();
        const client = makeClient(lookup);
        expect(await client.trackerLinkInfo(null, 0)).toEqual({ status: "failed" });
        expect(lookup).not.toHaveBeenCalled();
    });
    it.each([
        ["mission", "selectedMissionId", 7],
        ["milestone", "selectedMissionId", 3],
        ["project", "selectedProjectId", 7],
    ])("opens an untyped link to a %s after an item 404", async (kind, field, num) => {
        const lookup = jest.fn().mockResolvedValue({ kind, id: "row", num: 7, mission: { id: "parent", num: 3 } });
        const client = makeClient(lookup);
        jest.spyOn(client, "readItem").mockRejectedValue(new JournalApiError("not_found", 404, "not_found"));
        await client.openLinkedNumber(7);
        expect(client.getSnapshot().trackerView).toEqual(expect.objectContaining({ [field]: num }));
        expect(lookup).toHaveBeenCalledTimes(1);
    });

    it("does not retain a timed-out lookup: later navigation can resolve a real item", async () => {
        jest.useFakeTimers();
        try {
            let finish!: (hit: unknown) => void;
            const lookup = jest
                .fn()
                .mockReturnValueOnce(
                    new Promise((resolve) => {
                        finish = resolve;
                    }),
                )
                .mockResolvedValue({ kind: "item", id: "item_7", num: 7 });
            const client = makeClient(lookup);
            const first = client.trackerLinkInfo(null, 7);
            jest.advanceTimersByTime(NUMBER_LOOKUP_TIMEOUT_MS);
            expect(await first).toEqual({ status: "failed" });
            const found = { status: "found", hit: { kind: "item", id: "item_7", num: 7 } };
            expect(await client.trackerLinkInfo(null, 7)).toEqual(found);
            finish({ kind: "item", id: "old", num: 7 });
            expect(await client.trackerLinkInfo(null, 7)).toEqual(found);
            expect(lookup).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it("keeps case-distinct owners separate and refreshes expired titles", async () => {
        const lookup = jest
            .fn()
            .mockImplementation(async (user) => ({ kind: user === "Alice" ? "mission" : "item", id: user, num: 7 }));
        const client = makeClient(lookup);
        const clock = jest.spyOn(Date, "now").mockReturnValue(0);
        try {
            expect(await client.trackerLinkInfo(null, 7)).toMatchObject({ hit: { kind: "item", id: "alice" } });
            expect(await client.trackerLinkInfo("Alice", 7)).toMatchObject({ hit: { kind: "mission", id: "Alice" } });
            clock.mockReturnValue(600_000);
            await client.trackerLinkInfo(null, 7);
            expect(lookup).toHaveBeenCalledTimes(3);
        } finally {
            clock.mockRestore();
        }
    });

    it("never gates ordinary item reads on a cold or in-flight title lookup", async () => {
        const lookup = jest.fn().mockReturnValue(new Promise(() => undefined));
        const client = makeClient(lookup);
        const read = jest.spyOn(client, "readItem").mockResolvedValue({ item: trackerItem({ num: 7 }), comments: [] });
        await client.openLinkedNumber(7);
        expect(read).toHaveBeenCalledTimes(1);
        expect(lookup).not.toHaveBeenCalled();
        jest.useFakeTimers();
        try {
            const title = client.trackerLinkInfo(null, 7);
            await client.openLinkedNumber(7);
            expect(read).toHaveBeenCalledTimes(2);
            expect(lookup).toHaveBeenCalledTimes(1);
            expect(client.getSnapshot().trackerView?.selectedItemId).toBe(7);
            jest.advanceTimersByTime(NUMBER_LOOKUP_TIMEOUT_MS);
            await title;
        } finally {
            jest.useRealTimers();
        }
    });

    it.each(["refresh first", "link first"])("keeps the newer same-item refresh when %s completes", async (order) => {
        const client = makeClient(jest.fn());
        const record = (title: string) => ({ item: trackerItem({ num: 12, title }), comments: [] });
        let finishLink!: (detail: ReturnType<typeof record>) => void;
        let finishRefresh!: (detail: ReturnType<typeof record>) => void;
        const item = jest
            .fn()
            .mockResolvedValueOnce(record("Initial"))
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    finishLink = resolve;
                }),
            )
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    finishRefresh = resolve;
                }),
            );
        (client as unknown as { api: { item: jest.Mock } }).api = { item };
        client.openTrackerItem(12);
        await client.loadItem(12);
        const link = client.openLinkedNumber(12);
        const refresh = client.loadItem(12);
        if (order === "refresh first") {
            finishRefresh(record("New marker revision"));
            await refresh;
        }
        finishLink(record("Old response"));
        expect(await link).toBe("opened");
        expect(client.getSnapshot().trackerItem?.item.title).toBe(
            order === "refresh first" ? "New marker revision" : "Initial",
        );
        if (order === "link first") {
            expect(client.getSnapshot().trackerLoading).toBe(true);
            finishRefresh(record("New marker revision"));
            await refresh;
        }
        expect(client.getSnapshot().trackerItem?.item.title).toBe("New marker revision");
        expect(item).toHaveBeenCalledTimes(3);
    });

    it("keeps 5xx and timeouts retryable after the item 404", async () => {
        jest.useFakeTimers();
        try {
            const lookup = jest
                .fn()
                .mockRejectedValueOnce(new JournalApiError("Unavailable", 503))
                .mockReturnValueOnce(new Promise(() => undefined));
            const client = makeClient(lookup);
            jest.spyOn(client, "readItem").mockRejectedValue(new JournalApiError("not_found", 404, "not_found"));
            expect(await client.openLinkedNumber(7)).toBe("server");
            expect(client.getSnapshot().controlError).toContain("Try again.");
            const pending = client.openLinkedNumber(7);
            await jest.advanceTimersByTimeAsync(NUMBER_LOOKUP_TIMEOUT_MS);
            expect(await pending).toBe("failed");
            expect(client.getSnapshot().controlError).toContain("Check your connection");
        } finally {
            jest.useRealTimers();
        }
    });

    it("uses fresh redirect targets even with a warm cached title", async () => {
        const lookup = jest
            .fn()
            .mockResolvedValueOnce({ kind: "project", id: "old", num: 7 })
            .mockResolvedValueOnce({ kind: "project", id: "old", num: 7 })
            .mockResolvedValueOnce({ kind: "project", id: "survivor", num: 20 });
        const client = makeClient(lookup);
        jest.spyOn(client, "readItem").mockRejectedValue(new JournalApiError("not_found", 404, "not_found"));
        await client.trackerLinkInfo(null, 7);
        await client.openLinkedNumber(7);
        expect(client.getSnapshot().trackerView?.selectedProjectId).toBe(7);
        await client.openLinkedNumber(7);
        expect(client.getSnapshot().trackerView?.selectedProjectId).toBe(20);
        expect(lookup).toHaveBeenCalledTimes(3);
    });

    it.each(["row", "tab", "dismiss", "second link"])("drops a slow earlier link after a later %s", async (later) => {
        let finish!: (hit: unknown) => void;
        let started!: () => void;
        const requested = new Promise<void>((resolve) => {
            started = resolve;
        });
        const lookup = jest.fn().mockImplementation(() => {
            started();
            return new Promise((resolve) => {
                finish = resolve;
            });
        });
        const client = makeClient(lookup);
        jest.spyOn(client, "readItem")
            .mockRejectedValueOnce(new JournalApiError("not_found", 404, "not_found"))
            .mockResolvedValue({ item: trackerItem({ num: 99 }), comments: [] });
        const slow = client.openLinkedNumber(7);
        await requested;
        if (later === "row") client.openTrackerMission(99);
        else if (later === "tab") client.openTrackerView({ view: "memories" });
        else if (later === "dismiss") client.closeTrackerView();
        else await client.openLinkedNumber(99);
        const selected = client.getSnapshot().trackerView;
        finish({ kind: "mission", id: "old", num: 7 });
        expect(await slow).toBeUndefined();
        expect(client.getSnapshot().trackerView).toBe(selected);
    });
});
