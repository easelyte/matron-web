/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen in the new look: a table of the account's agent boxes (state, sessions, default
 * for new sessions, CPU / RAM / Disk, usage windows per account) and, on a box's name, its detail
 * with three ring gauges. Presentational: rows come from model.ts, the mount (BoxesMount) feeds
 * them. Wide containers get the table; under 960px Sessions and Default fold into the Box cell;
 * under 560px (measured with a ResizeObserver, so only one layout is in the DOM) two-line rows
 * with a meter grid instead. Old readings (CPU and RAM past HOST_VITALS_STALE_MS, an asleep
 * box's disk, a provider's account meters past USAGE_STALE_MS by the account's newest provider read time)
 * show muted with their age, never in a threshold colour. An asleep box the journal marks wakeable
 * has a Wake button (one request: the journal boots a box a request is aimed at); "Most spare" marks the box
 * whose account has the most weekly allowance left per remaining day.
 */

export const WAKING = "Waking… (up to 5 min)";
export const WAKE_FAILED = "Didn't wake";

export function wakeAction(name: string, failed: boolean): string {
    return failed ? `Try again to wake ${name}` : `Wake ${name}`;
}
