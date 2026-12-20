/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Quiet mode, rows that carry nothing the person has to act on. Only what is shown changes: a row
 * that waits on the person or reports a failure is never left out.
 */

import type { ItemCardFold } from "../../tracker/cards";
import { asString, type JournalEvent } from "../../types";

const OTHER_KINDS = ["question", "decision", "notice"];

/**
 * A task card that waits on nobody and says nothing: the agent's own bookkeeping. The card draws
 * its item's latest state (`itemCards`), so that is what is read. A closing comment is a reply
 * and stays.
 */
function quietTask(event: JournalEvent, itemCards?: ItemCardFold): boolean {
    const p = itemCards?.restated.get(event.seq) ?? event.payload;
    const action = asString(p.action);
    if (event.type !== "item" || (action !== "created" && action !== "closed")) return false;
    if (OTHER_KINDS.includes(asString(p.kind))) return false;
    if (action === "closed") return !p.comment;
    return asString(p.awaiting) !== "user";
}

/** Whether Quiet leaves this event out of the transcript. */
function quietCut(event: JournalEvent, itemCards?: ItemCardFold): boolean {
    return event.type === "milestone" || quietTask(event, itemCards);
}

/** Quiet only: the transcript without the rows Quiet cuts. */
export function quietCuts(events: readonly JournalEvent[], itemCards?: ItemCardFold): JournalEvent[] {
    const cut = (event: JournalEvent): boolean => quietCut(event, itemCards);
    return events.some(cut) ? events.filter((event) => !cut(event)) : (events as JournalEvent[]);
}
