/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../client";
import { mediaRenderKind } from "../../media-viewer";
import type { TurnSegment } from "../../turn-assembly";
import { asString, mediaFileName, type JournalEvent } from "../../types";
import { isVoiceNote } from "../../voice-note-fold";

// The MIME type wins over the extension: a voice note or an audio upload is often a .webm with
// an audio/* type, and must stay an audio file.
export function videoEvent(event: JournalEvent): boolean {
    if (event.type !== "file") return false;
    return mediaRenderKind(false, asString(event.payload.content_type), mediaFileName(event.payload), true) === "video";
}

// Recorded notes use the recorder's voice-note.<ext> name; explicit file intent wins.
export function audioEvent(event: JournalEvent): boolean {
    const name = mediaFileName(event.payload);
    return (
        event.type === "file" &&
        // Any voice note (by the shared definition) keeps its own player, title and words.
        (event.payload.as_file === true ||
            (!isVoiceNote(event) && !event.payload.voice_note && !/^voice-note\./i.test(name))) &&
        mediaRenderKind(false, asString(event.payload.content_type), name) === "audio"
    );
}

export function mediaMessage(event: JournalEvent): boolean {
    return event.type === "image" || videoEvent(event) || audioEvent(event);
}

export function groupableMedia(event: JournalEvent, expired: (id: string) => boolean): boolean {
    const id = asString(event.payload.blob_ref);
    return !!id && !event.payload.expired && !expired(id) && mediaMessage(event);
}

function sameRun(previous: JournalEvent, event: JournalEvent): boolean {
    return (
        audioEvent(previous) === audioEvent(event) &&
        previous.sender === event.sender &&
        previous.convo_id === event.convo_id &&
        previous.payload.from_session === event.payload.from_session &&
        Math.abs(event.ts - previous.ts) <= 120_000 &&
        !asString(previous.payload.caption)
    );
}

/** Only consecutive original events can share a card, even when the transcript hides a notice. */
export function mediaRuns(events: readonly JournalEvent[], expired: (id: string) => boolean): JournalEvent[][] {
    return groupMediaRows(
        events.map((event) => ({ kind: "event", event })),
        events,
        expired,
    ).flatMap((row) => (row.mediaEvents ? [row.mediaEvents] : []));
}

// Work-bearing turns share the original transcript. Index the immutable array once rather
// than scanning all loaded history for every rendered turn.
const positions = new WeakMap<readonly JournalEvent[], Map<number, number>>();
function eventPositions(events: readonly JournalEvent[]): Map<number, number> {
    let index = positions.get(events);
    if (!index) {
        index = new Map(events.map((event, i) => [event.seq, i]));
        positions.set(events, index);
    }
    return index;
}

/** Same grouping for rendered rows/segments, bounded by their original transcript positions. */
export function groupMediaRows<T extends { kind: string }>(
    rows: readonly T[],
    events: readonly JournalEvent[],
    expired: (id: string) => boolean,
): (T & { mediaEvents?: JournalEvent[] })[] {
    const indexes = eventPositions(events);
    const result: (T & { mediaEvents?: JournalEvent[] })[] = [];
    for (const row of rows) {
        const event = "event" in row ? (row.event as JournalEvent) : undefined;
        const previous = result.at(-1);
        const last = previous?.mediaEvents?.at(-1);
        if (!event || !groupableMedia(event, expired)) result.push(row);
        else if (last && indexes.get(event.seq) === (indexes.get(last.seq) ?? -2) + 1 && sameRun(last, event)) {
            previous!.mediaEvents!.push(event);
            if ("lastInSection" in row) Object.assign(previous!, { lastInSection: row.lastInSection });
        } else result.push({ ...row, ...("continuation" in row ? { continuation: false } : {}), mediaEvents: [event] });
    }
    return result;
}

export function mediaSegments(segments: readonly TurnSegment[], client: MatronJournalClient) {
    return groupMediaRows(segments, client.getSnapshot().events, (id) => client.isMediaExpired(id));
}
