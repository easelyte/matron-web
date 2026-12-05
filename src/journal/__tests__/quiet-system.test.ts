/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { quietTranscript, quietSystemEvent, quietNoticeFailure } from "../new/chats/quiet-system";
import { assembleTurns } from "../turn-assembly";
import type { JournalEvent } from "../types";

function event(seq: number, type: string, payload: JournalEvent["payload"]): JournalEvent {
    return { seq, type, payload, convo_id: "example", sender: "agent:alice", ts: seq };
}

test("only consecutive renames of the same mission collapse", () => {
    const rename = (seq: number, num: number) => event(seq, "mission", { action: "updated", num });
    const events = [rename(1, 1), rename(2, 1), rename(3, 2), event(4, "text", { body: "Example" }), rename(5, 2)];
    expect(quietTranscript(events).map((e) => e.seq)).toEqual([2, 3, 4, 5]);
});

test("hide delivered routines and queue notices, not uncertain prompts or failures", () => {
    const events = ["applied now", "applied deferred", "missed", "no_coordinator", "failed timeout"].map((outcome, i) =>
        event(i, "routine", { action: "fired", outcome }),
    );
    events.push(
        event(5, "text", { body: "📬 Sending 2 queued messages:" }),
        event(6, "prompt", { kind: "queued_release" }),
        event(7, "text", { body: "[Session ended (exit 1)]" }),
    );
    expect(quietTranscript(events).map((e) => e.seq)).toEqual([2, 3, 4, 6, 7]);
});

test("only matched notices disappear", () => {
    const card = event(1, "spawn_outcome", { request_id: "example", outcome: "started" });
    const notice = (seq: number, id: string) =>
        event(seq, "text", {
            body: `🚀 Spawn ${id}: session started`,
            notice: { kind: "spawn", summary: "Session started" },
        });
    expect(quietTranscript([card, notice(2, "example"), notice(3, "other")]).map((e) => e.seq)).toEqual([1, 3]);
});

test("invite and consent notices match the actual request or mirrored item, never another chat", () => {
    const request = event(1, "permission_request", {
        kind: "agent_chat",
        room_id: "example-room",
        from_name: "alice",
        topic: "Review",
    });
    const invite = event(2, "text", {
        body: '🤝 Agent "alice" requests a chat with this session about "Review"',
        notice: { kind: "invite", summary: "Chat request" },
    });
    const other = event(3, "text", {
        body: '🤝 Agent "bob" requests a chat with this session about "Review"',
        notice: { kind: "invite", summary: "Chat request" },
    });
    const mirror = event(4, "item", { action: "created", num: 12, consent: "spawn" });
    const consent = event(5, "text", { notice: { kind: "consent", summary: "alice → spawn on box-b · Review · #12" } });
    expect(quietTranscript([request, invite, other, mirror, consent]).map((e) => e.seq)).toEqual([1, 3, 4]);
    expect(quietTranscript([invite, { ...request, convo_id: "other" }])).toHaveLength(2);
});

test("quiet events stay outside the agent's turn card only when the new look requests it", () => {
    const events = [
        event(1, "text", { body: "Example reply" }),
        event(2, "mission", { action: "created", num: 12 }),
        event(3, "text", { body: "Example notice", notice: { kind: "reminder", summary: "Reminder fired" } }),
        event(4, "text", { body: "[Session ended (exit 1)]" }),
    ];
    expect(assembleTurns(events)[0].breaks.map((e) => e.seq)).toEqual([2]);
    expect(assembleTurns(events)[0].errors.map((e) => e.seq)).toEqual([4]);
    expect(assembleTurns(events, quietSystemEvent)[0].notices.map((e) => e.seq)).toEqual([2, 3, 4]);
});

test("an unpaired tagged failure retains its error tone", () => {
    const failed = event(1, "text", {
        body: "❌ Spawn example: failed",
        notice: { kind: "spawn", summary: "Spawn failed" },
    });
    expect(quietNoticeFailure(failed)).toBe(true);
    expect(quietTranscript([failed])).toEqual([failed]);
    expect(quietNoticeFailure(event(2, "text", { body: "Example reply: failed" }))).toBe(false);
});
