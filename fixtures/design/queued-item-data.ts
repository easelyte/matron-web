/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent, TrackerComment, TrackerItem } from "../../src/journal/types";
import fixture from "../../test/fixtures/design/for-you/queued-reply.json";

export const queuedReplyStates = Object.keys(fixture.states) as QueuedReplyState[];
export type QueuedReplyState = keyof typeof fixture.states;

export function queuedReplyFixture(item: TrackerItem, now: number, state: QueuedReplyState, box = "alice") {
    const comment: TrackerComment = {
        id: fixture.commentId,
        item_id: item.id,
        author: "user",
        device_id: 1,
        kind: "comment",
        body: fixture.body,
        attachments: [],
        created_at: now - 60_000,
        ...(state === "cancelled" ? { withdrawn_at: now } : {}),
    };
    const card: JournalEvent = {
        convo_id: item.origin_convo_id,
        sender: `agent:${box}`,
        seq: 501,
        ts: now - 59_000,
        type: "prompt",
        payload: {
            kind: "queued_release",
            prompt_id: "example-queue",
            item: { item_id: item.id, comment_id: comment.id },
            items: [{ id: "example-entry", text: comment.body }],
            edit: { mode: "resend", hold_seconds: 600 },
            actions: [
                { id: "send", label: "Send now", intent: "primary" },
                { id: "cancel", label: "Cancel", intent: "neutral" },
            ],
        },
    };
    const events = [card];
    const action = fixture.states[state].release;
    if (action) {
        events.push({
            ...card,
            seq: card.seq + 1,
            ts: now,
            type: "prompt_reply",
            payload: {
                kind: "queued_release",
                prompt_id: card.payload.prompt_id,
                action,
                released: ["example-entry"],
            },
        });
    }
    return { comment, card, events };
}
