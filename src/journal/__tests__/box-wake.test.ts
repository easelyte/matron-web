/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { WAKE_ATTEMPT_LIMIT, WAKE_RETRY_DELAY_MS, wakeUntilAnswer } from "../box-wake";
import { MatronJournalClient } from "../client";

describe("wakeUntilAnswer", () => {
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it("re-asks a booting box until it is up", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const probe = jest.spyOn(client, "probeAgent").mockResolvedValueOnce("booting").mockResolvedValueOnce("up");
        const outcome = wakeUntilAnswer(client, 7, () => false);
        await jest.advanceTimersByTimeAsync(WAKE_RETRY_DELAY_MS);
        await expect(outcome).resolves.toBe("up");
        expect(probe).toHaveBeenCalledTimes(2);
    });

    it("stops at once when the box fails or the ask throws", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(client, "probeAgent").mockRejectedValue(new Error("offline"));
        await expect(wakeUntilAnswer(client, 7, () => false)).resolves.toBe("failed");
    });

    it("says gone, and asks no more, once the sheet has closed", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const probe = jest.spyOn(client, "probeAgent").mockResolvedValue("booting");
        let closed = false;
        const outcome = wakeUntilAnswer(client, 7, () => closed);
        await jest.advanceTimersByTimeAsync(0);
        closed = true;
        await jest.advanceTimersByTimeAsync(WAKE_RETRY_DELAY_MS * 3);
        await expect(outcome).resolves.toBe("gone");
        expect(probe).toHaveBeenCalledTimes(1);
    });

    it("gives up after the attempt limit", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const probe = jest.spyOn(client, "probeAgent").mockResolvedValue("booting");
        const outcome = wakeUntilAnswer(client, 7, () => false);
        await jest.advanceTimersByTimeAsync(WAKE_RETRY_DELAY_MS * WAKE_ATTEMPT_LIMIT);
        await expect(outcome).resolves.toBe("booting");
        expect(probe.mock.calls.length).toBeLessThanOrEqual(WAKE_ATTEMPT_LIMIT);
    });
});
