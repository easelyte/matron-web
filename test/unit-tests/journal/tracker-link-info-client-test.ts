/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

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
        expect(lookup).toHaveBeenLastCalledWith("alice", 12, undefined);

        await client.trackerLinkInfo("bob", 3);
        expect(lookup).toHaveBeenLastCalledWith("bob", 3, undefined);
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
        ["item", "selectedItemId", 7],
        ["mission", "selectedMissionId", 7],
        ["milestone", "selectedMissionId", 3],
        ["project", "selectedProjectId", 7],
    ])("opens an untyped link to a %s using the lookup", async (kind, field, num) => {
        const lookup = jest.fn().mockResolvedValue({ kind, id: "row", num: 7, mission: { id: "parent", num: 3 } });
        const client = makeClient(lookup);
        await client.trackerLinkInfo(null, 7);
        client.openTrackerLink("item", 7);
        await Promise.resolve();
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
            const first = client.trackerLinkInfo(null, 7, true);
            jest.advanceTimersByTime(NUMBER_LOOKUP_TIMEOUT_MS);
            expect(await first).toEqual({ status: "failed" });
            const found = { status: "found", hit: { kind: "item", id: "item_7", num: 7 } };
            expect(await client.trackerLinkInfo(null, 7, true)).toEqual(found);
            finish({ kind: "item", id: "old", num: 7 });
            expect(await client.trackerLinkInfo(null, 7, true)).toEqual(found);
            expect(lookup).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it("reuses resolved kinds after title expiry, without sharing another user's number", async () => {
        const lookup = jest
            .fn()
            .mockImplementation(async (user) => ({ kind: user === "bob" ? "mission" : "item", id: user, num: 7 }));
        const client = makeClient(lookup);
        const clock = jest.spyOn(Date, "now").mockReturnValue(0);
        try {
            await client.trackerLinkInfo("Alice", 7);
            await client.trackerLinkInfo("bob", 7);
            clock.mockReturnValue(600_000);
            expect(await client.trackerLinkInfo(null, 7, true)).toEqual({
                status: "found",
                hit: { kind: "item", id: "alice", num: 7 },
            });
            expect(await client.trackerLinkInfo("bob", 7, true)).toEqual({
                status: "found",
                hit: { kind: "mission", id: "bob", num: 7 },
            });
            expect(lookup).toHaveBeenCalledTimes(2);
        } finally {
            clock.mockRestore();
        }
    });
});
