/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Quiet mode, rows that carry nothing the person has to act on. Only what is shown changes: a row
 * that waits on the person or reports a failure is never left out.
 */

import type { JournalEvent } from "../../types";

/** Whether Quiet leaves this event out of the transcript. */
function quietCut(event: JournalEvent): boolean {
    return event.type === "milestone";
}

/** Quiet only: the transcript without the rows Quiet cuts. */
export function quietCuts(events: readonly JournalEvent[]): JournalEvent[] {
    return events.some(quietCut) ? events.filter((event) => !quietCut(event)) : (events as JournalEvent[]);
}
