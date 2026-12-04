/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Waking an asleep box from a New session sheet: the journal boots an idle-stopped box when a
 * request targets it, so the sheet re-asks (client.probeAgent) until the box answers, gives up, or
 * the sheet goes away.
 */

import type { AgentProbe, MatronJournalClient } from "./client";

// What an offline box's row says while its Wake button is at work. Absent = not being woken.
export type RowWake = "waking" | "failed";

// The wake loop re-asks a booting box this often, and gives up after this many asks or this long.
export const WAKE_RETRY_DELAY_MS = 3_000;
export const WAKE_ATTEMPT_LIMIT = 40;
export const WAKE_DEADLINE_MS = 120_000;

/** Asks until the box is up or fails; "gone" when `gone()` turned true meanwhile (sheet closed). */
export async function wakeUntilAnswer(
    client: MatronJournalClient,
    deviceId: number,
    gone: () => boolean,
): Promise<AgentProbe | "gone"> {
    const began = Date.now();
    let outcome: AgentProbe = "booting";
    for (let attempt = 1; attempt <= WAKE_ATTEMPT_LIMIT; attempt += 1) {
        outcome = await client.probeAgent(deviceId).catch((): AgentProbe => "failed");
        if (gone()) return "gone";
        if (outcome !== "booting") break;
        if (attempt === WAKE_ATTEMPT_LIMIT || Date.now() - began >= WAKE_DEADLINE_MS) break;
        await new Promise((resolve) => window.setTimeout(resolve, WAKE_RETRY_DELAY_MS));
        if (gone()) return "gone";
    }
    return outcome;
}
