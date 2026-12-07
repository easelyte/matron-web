/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    quietTranscript,
    authorRun,
    quietSystemEvent,
    quietNoticeFailure,
    groupSystemRows,
    systemThreadRows,
} from "../new/chats/quiet-system";
import { assembleTurns } from "../turn-assembly";
import type { JournalEvent } from "../types";

function event(seq: number, type: string, payload: JournalEvent["payload"]): JournalEvent {
    return { seq, type, payload, convo_id: "example", sender: "agent:alice", ts: seq };
}

test("only the latest rename of each mission survives across messages", () => {
    const rename = (seq: number, num: number) => event(seq, "mission", { action: "updated", num });
    const events = [rename(1, 1), rename(2, 1), rename(3, 2), event(4, "text", { body: "Example" }), rename(5, 2)];
    expect(quietTranscript(events).map((e) => e.seq)).toEqual([2, 4, 5]);
});

test("keep routine cards and uncertain prompts and failures, hide legacy queue progress", () => {
    const events = ["applied now", "applied deferred", "missed", "no_coordinator", "failed timeout"].map((outcome, i) =>
        event(i, "routine", { action: "fired", outcome }),
    );
    events.push(
        event(5, "text", { body: "📬 Sending 2 queued messages:" }),
        event(6, "prompt", { kind: "queued_release" }),
        event(7, "text", { body: "[Session ended (exit 1)]" }),
    );
    expect(quietTranscript(events).map((e) => e.seq)).toEqual([0, 1, 2, 3, 4, 6, 7]);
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

test("hide health and idle notices, merge warnings, and retain failures", () => {
    const notice = (seq: number, kind: string, summary: string) =>
        event(seq, "text", { body: summary, notice: { kind, summary } });
    const events = [
        notice(1, "routine", "Routine session-health"),
        notice(2, "handoff", "Session was idle, auto-resuming"),
        notice(3, "slow_tool", "Bash still running (5m)"),
        notice(4, "slow_tool", "Bash is STILL running (10m)"),
        notice(5, "routine", "Routine session-health failed"),
        event(6, "text", { body: "Reply" }),
        notice(7, "slow_tool", "Bash still running (5m)"),
        event(8, "text", { body: "Session was idle, auto-resuming" }),
    ];
    const result = quietTranscript(events);
    expect(result.map((e) => e.seq)).toEqual([4, 5, 6, 7]);
    expect(result[0].payload.notice).toMatchObject({ summary: "Bash running · 10m" });
    expect(result[3].payload.notice).toMatchObject({ summary: "Bash running · 5m" });
});
test("consecutive quiet rows fold, but cards, unseen, links, errors, closed missions and messages interrupt", () => {
    const notice = (seq: number, kind: string, summary: string) =>
        event(seq, "text", { body: summary, notice: { kind, summary } });
    const events = [
        notice(1, "other", "One"),
        notice(2, "future", "Two"),
        notice(3, "unseen", "3 important things unseen"),
        notice(4, "other", "Three"),
        event(5, "permission_request", {}),
        notice(6, "other", "Four"),
        notice(7, "alert", "Failed"),
        notice(8, "other", "Five"),
        event(9, "mission", { action: "closed" }),
        notice(10, "other", "Six"),
        notice(11, "other", "https://example.com"),
        notice(12, "other", "Seven"),
        event(13, "text", { body: "Reply" }),
        notice(14, "other", "Eight"),
        event(15, "future_kind", {}),
    ];
    const rows = events.map((e) => ({ key: String(e.seq), kind: "event", event: e }));
    expect(
        groupSystemRows(rows, events).map((row) =>
            row.kind === "systemGroup" && "events" in row ? row.events.map((e) => e.seq) : row.key,
        ),
    ).toEqual([[1, 2], "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", [14, 15]]);
    expect(
        systemThreadRows(assembleTurns(events, quietSystemEvent), false).map((row) => "event" in row && row.event.seq),
    ).toEqual(events.map((e) => e.seq));
});

test("routine fire markers hide successful health checks and retain a matched routine task", () => {
    const fire = (seq: number, name: string, outcome: string) =>
        event(seq, "routine", { action: "fired", routine_id: name, name, outcome });
    const task = event(2, "text", {
        body: "Summarize the release",
        notice: { kind: "routine", summary: "Routine briefing: Daily briefing" },
    });
    const rows = quietTranscript([
        fire(1, "session-health", "applied now"),
        task,
        fire(3, "briefing", "applied now"),
        fire(4, "session-health", "failed timeout"),
    ]);
    expect(rows.map((row) => row.seq)).toEqual([3, 4]);
    expect(rows[0].payload.task).toBe("Summarize the release");
    expect(quietNoticeFailure(rows[1])).toBe(true);
});

test("malformed requests are quiet but valid consent requests never fold", () => {
    expect(quietSystemEvent(event(1, "permission_request", { kind: "agent_spawn", task: "Example" }))).toBe(true);
    expect(quietSystemEvent(event(2, "permission_request", { kind: "agent_chat" }))).toBe(true);
    expect(
        quietSystemEvent(
            event(3, "permission_request", { kind: "agent_spawn", request_id: "example", task: "Example" }),
        ),
    ).toBe(false);
});

test("author runs skip cards and steps but break on another message author, own text and day dividers", () => {
    const run = authorRun();
    const text = (seq: number, sender = "agent:alice") => ({ ...event(seq, "text", { body: "Example" }), sender });
    expect(run(text(1))).toBe(false);
    for (const card of [
        event(2, "item", { action: "commented" }),
        { ...event(3, "item", { action: "commented" }), sender: "user:alice" },
        event(4, "prompt", { kind: "queued_release" }),
        event(5, "tool_output", { command: "Review" }),
        event(6, "text", { notice: { kind: "room_message", summary: "Example" } }),
    ])
        expect(run({ ...card, sender: card.sender === "user:alice" ? card.sender : "agent:bob" })).toBe(true);
    expect(run(text(7))).toBe(true);
    expect(run(text(8, "agent:bob"))).toBe(false);
    expect(run(text(9))).toBe(false);
    expect(run(text(10, "user:alice"))).toBe(false);
    expect(run(text(11))).toBe(false);
    expect(run(text(12))).toBe(true);
    run();
    expect(run(text(13))).toBe(false);

    // Cards that have their own compact heading cannot introduce an author header.
    expect(run(text(14, "user:alice"))).toBe(false);
    expect(run(event(15, "permission_request", { kind: "agent_spawn", request_id: "example", task: "Review" }))).toBe(
        false,
    );
    expect(run(text(16))).toBe(false);

    // A work row with a real author header introduces the next message run.
    expect(run(text(17, "user:alice"))).toBe(false);
    expect(run(event(18, "tool_output", { command: "Review" }))).toBe(false);
    expect(run(text(19))).toBe(true);
});
