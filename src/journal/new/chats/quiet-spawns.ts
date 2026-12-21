/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Quiet mode, spawns the person did not have to answer. A spawn the Coordinator's standing
 * approval let through journals a card, a consent item that opens and closes in the same moment,
 * the bridge's "session started" notice and, when the ask came in mid-turn, the bridge's note
 * that the message went into the running turn. The card says all of it, so Quiet shows the card
 * alone. Only what is shown changes: nothing here answers, closes or approves anything.
 */

import { parseConsentDecision } from "../../coordinator-consent";
import { systemNotice } from "../../system-notice";
import { isOperatorEvent } from "../../turn-assembly";
import { asString, type JournalEvent } from "../../types";
import { quietNoticeFailure } from "./quiet-system";

/** The bridge's untagged note for a message written straight into the running turn. */
const STEER_NOTE = /^↪️?\s*Sent into the running turn\b/u;

export function steerNote(event: JournalEvent): boolean {
    return event.type === "text" && !isOperatorEvent(event) && STEER_NOTE.test(asString(event.payload.body).trim());
}

const SPAWN_NOTICE_ID = /Spawn (\S+?):/;

function spawnAskId(event: JournalEvent): string {
    return event.type === "permission_request" && asString(event.payload.kind) === "agent_spawn"
        ? asString(event.payload.request_id)
        : "";
}

/**
 * The consent items the journal decided by itself and closed, by `item_id`. An item counts only
 * when all of these hold:
 * - its ask carries a `consent_decision` with `auto: true` (the journal's own automatic path,
 *   which a person's or the Coordinator's answer can never claim);
 * - its newest marker is a `closed` one, resolution `decided`, not written by the person;
 * - the person never wrote on it (no marker of theirs: no reply, tap, hand close or reopen).
 * The item is matched to its ask by `consent_ask` when its `created` marker names it, else (a
 * spawn's) with the newest spawn card no other item has claimed: the journal files the item in
 * the same tick it journals the card. An item whose ask or decision fell outside the loaded
 * history does not count, so it keeps its card.
 */
export function autoDecidedItems(events: readonly JournalEvent[]): Set<string> {
    const unpairedSpawns: string[] = [];
    const askOf = new Map<string, string>();
    const automatic = new Set<string>();
    const touched = new Set<string>();
    for (const event of events) {
        const spawn = spawnAskId(event);
        if (spawn) {
            unpairedSpawns.push(spawn);
            continue;
        }
        if (event.type === "consent_decision") {
            const decision = parseConsentDecision(event.payload);
            if (decision && event.payload.auto === true) automatic.add(`${decision.kind}:${decision.askId}`);
            continue;
        }
        if (event.type !== "item") continue;
        const consent = asString(event.payload.consent);
        const itemId = asString(event.payload.item_id);
        if (!itemId || (consent !== "spawn" && consent !== "chat")) continue;
        const action = asString(event.payload.action);
        if (action === "created" && !askOf.has(itemId)) {
            const named = asString(event.payload.consent_ask);
            let ask = named;
            if (consent === "spawn" && !named) ask = unpairedSpawns.pop() ?? "";
            else if (consent === "spawn") {
                const index = unpairedSpawns.lastIndexOf(named);
                if (index >= 0) unpairedSpawns.splice(index, 1);
            }
            if (ask) askOf.set(itemId, `${consent}:${ask}`);
        }
        if (asString(event.payload.by) === "user") touched.add(itemId);
    }
    const out = new Set<string>();
    for (const [itemId, ask] of askOf) {
        if (automatic.has(ask) && !touched.has(itemId) && closedDecided(events, itemId)) out.add(itemId);
    }
    return out;
}

/** The item's newest open/close marker closed it as decided (a later note does not reopen it). */
function closedDecided(events: readonly JournalEvent[], itemId: string): boolean {
    for (let i = events.length - 1; i >= 0; i--) {
        const event = events[i];
        if (event.type !== "item" || asString(event.payload.item_id) !== itemId) continue;
        const action = asString(event.payload.action);
        if (action === "commented") continue;
        return action === "closed" && asString(event.payload.resolution) === "decided";
    }
    return false;
}

/**
 * Quiet only: the transcript without the rows an automatically approved spawn adds beside its
 * card. `transcript` is what the timeline would show; `all` is every loaded event, which carries
 * the decisions the transcript already folded away. Keeps every failure, every item that still
 * waits on the person, and every spawn notice whose card is not on screen.
 */
export function quietSpawnNoise(
    transcript: readonly JournalEvent[],
    all: readonly JournalEvent[],
    legacySteer = true,
): JournalEvent[] {
    const items = autoDecidedItems(all);
    const cards = new Set<string>();
    for (const event of transcript) {
        const id = spawnAskId(event);
        if (id) cards.add(`${event.convo_id}\u0000${id}`);
    }
    if (!items.size && !cards.size && !(legacySteer && transcript.some(steerNote))) return transcript as JournalEvent[];
    return transcript.filter((event) => {
        if (legacySteer && steerNote(event)) return false;
        if (event.type === "item") return !items.has(asString(event.payload.item_id));
        const notice = systemNotice(event);
        if (notice?.kind !== "spawn" || quietNoticeFailure(event)) return true;
        const id = SPAWN_NOTICE_ID.exec(asString(event.payload.body))?.[1];
        return !id || !cards.has(`${event.convo_id}\u0000${id}`);
    });
}
