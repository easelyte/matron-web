/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
    chatQuiet,
    coordinatorQuiet,
    quietTranscript,
    authorRun,
    quietSystemEvent,
    quietNoticeFailure,
    needsUser,
    groupSystemRows,
    systemThreadRows,
} from "../new/chats/quiet-system";
import { permissionCardDetails, plainNotice, runningLabel, slowTool } from "../new/chats/event-labels";
import { QuietFold } from "../new/chats/SystemCards";
import { assembleTurns } from "../turn-assembly";
import type { Conversation, JournalEvent } from "../types";

function event(seq: number, type: string, payload: JournalEvent["payload"]): JournalEvent {
    return { seq, type, payload, convo_id: "example", sender: "agent:alice", ts: seq };
}

test("transcript keeps events for folding in rendered order", () => {
    const events = [
        event(1, "mission", { action: "updated", num: 1 }),
        event(2, "mission", { action: "updated", num: 1 }),
        event(3, "text", { body: "📬 Sending 2 queued messages:" }),
    ];
    expect(quietTranscript(events)).toEqual(events);
});

test("Quiet keeps only the latest housekeeping line until output or a state change in its session", () => {
    const status = (seq: number, state: string) => event(seq, "session_status", { state });
    const idle = event(2, "text", {
        notice: { kind: "resume", resume_event: "resuming", summary: "Preparing the conversation" },
    });
    const sending = event(3, "text", {
        notice: { kind: "queue", queue_event: "sending", summary: "Working through the outbox" },
    });
    const repeatedState = status(4, "idle");
    const otherSession = { ...status(5, "running"), convo_id: "other" };
    const quoted = { ...event(6, "text", { body: "Sending 3 queued messages" }), sender: "user:alice" };
    const transcript = [idle, sending, quoted];
    const all = [status(1, "idle"), idle, sending, repeatedState, otherSession, quoted];
    const open = (raw: JournalEvent[]) => chatQuiet(transcript, raw).events.map((row) => row.seq);
    expect(chatQuiet([idle]).events.map((row) => row.seq)).toEqual([2]);
    expect(open(all)).toEqual([3, 6]);
    for (const output of [
        status(7, "running"),
        event(7, "text", { body: "I’m back." }),
        event(7, "tool_output", { command: "ls" }),
        event(7, "prompt", { question: "Continue?" }),
    ]) {
        expect(open([...all, output])).toEqual([6]);
    }
    const awaiting = { ...sending, payload: { ...sending.payload, awaiting: "user" } };
    const active = coordinatorQuiet([idle, sending], "alice", true);
    expect(active.events.map((row) => row.seq)).toEqual([3]);
    expect(active.folded.size).toBe(0);
    const waiting = coordinatorQuiet([idle, awaiting], "alice", true, [idle, awaiting, status(7, "running")]);
    expect(waiting.events.map((row) => row.seq)).toEqual([3]);
    expect(waiting.folded.size).toBe(0);
});

test("Quiet drops background noise before building the disclosure and keeps failures and asks", () => {
    const notice = (seq: number, kind: string, summary: string, fields = {}) =>
        event(seq, "text", { body: summary, notice: { kind, summary, ...fields } });
    const noise = [
        event(1, "tool_output", { command: "git status", exit_code: 1 }),
        event(2, "mission", { action: "updated", num: 1 }),
        event(3, "routine", { action: "fired", routine_id: "r", name: "Cleanup" }),
        notice(4, "routine", "Routine session-health"),
        event(5, "tool_output", { command: "git status", exit_code: 0 }),
        event(6, "diff", { display_path: "README.md" }),
        notice(7, "slow_tool", "Bash still running"),
        notice(8, "queue", "Outbox complete", { queue_event: "delivered" }),
        notice(9, "queue", "Delivered 2 queued messages to this chat", { queue_event: "delivered" }),
        notice(12, "alert", "Build monitor raised an alert"),
        notice(13, "handoff", "Idle 51 min — asked this session to refresh…"),
        notice(14, "handoff", "Idle 51 min — compacting this session’s context (42%) before it sleeps."),
    ];
    const ask = event(15, "prompt", { question: "Send queued messages?", kind: "queued_release" });
    const missed = event(16, "routine", { action: "fired", routine_id: "r", name: "Cleanup", outcome: "missed" });
    const failure = notice(17, "queue", "Message not delivered · try again");
    const exit = notice(18, "error", "[Session ended (exit 1)]", { failed: true });
    const user = { ...event(19, "text", { body: "Session stopped." }), sender: "user:alice" };
    const saved = event(20, "routine", { action: "saved", routine_id: "r", name: "Cleanup" });
    const started = event(21, "mission", { action: "created", num: 1 });
    const queued = notice(22, "queue", "Queued — this chat is mid-turn");
    const ambiguousSession = notice(10, "session_control", "Session stopped.");
    const kept = [ask, missed, failure, exit, user, saved, started, queued, ambiguousSession];
    const rows = [...noise, ...kept];
    const visible = ({ events, folded }: ReturnType<typeof chatQuiet>) =>
        new Set([...events, ...folded.values()].flat().map((event) => event.seq));

    expect(visible(chatQuiet(rows))).toEqual(new Set(kept.map((event) => event.seq)));
    expect(visible(coordinatorQuiet(rows, "alice", true))).toEqual(new Set(kept.map((event) => event.seq)));
    expect(visible(coordinatorQuiet(rows, "alice"))).toEqual(new Set(rows.map((event) => event.seq)));
});

test("tagged queue delivery retires only its session's sending line regardless of notice copy", () => {
    const queue = (seq: number, summary: string, queue_event: string) =>
        event(seq, "text", { body: summary, notice: { kind: "queue", summary, queue_event } });
    const sending = queue(1, "Working through the outbox", "sending");
    const delivery = queue(3, "Delivered 2 queued messages to this chat", "delivered");
    const other = { ...delivery, seq: 2, convo_id: "other" };
    expect(chatQuiet([sending, other]).events.map((row) => row.seq)).toEqual([1]);
    expect(chatQuiet([sending, delivery]).events).toEqual([]);
});

test("a tagged queue is visible until sending, delivery or failure supersedes it", () => {
    const queue = (seq: number, queue_event: string | undefined, failed = false) =>
        event(seq, "text", {
            notice: {
                kind: "queue",
                summary: failed ? "Outbox delivery failed" : "Outbox",
                queue_event,
                queue_count: 2,
                failed,
            },
        });
    const queued = queue(1, "queued");
    const sending = queue(2, "sending");
    const delivered = queue(3, "delivered");
    const failed = queue(4, undefined, true);
    expect(chatQuiet([queued]).events.map((row) => row.seq)).toEqual([1]);
    expect(chatQuiet([queued, sending]).events.map((row) => row.seq)).toEqual([2]);
    expect(chatQuiet([queued, delivered]).events).toEqual([]);
    for (const plan of [
        chatQuiet([queued, sending, failed]),
        coordinatorQuiet([queued, sending, failed], "alice", true),
    ]) {
        expect(plan.events.map((row) => row.seq)).toEqual([4]);
        expect(plan.folded.get(4)).toEqual([failed]);
    }
});

test.each([undefined, 2])("a delivery leaves a newer queued notice pending (count: %s)", (count) => {
    const queue = (seq: number, queue_event: string, queue_count = count) =>
        event(seq, "text", { notice: { kind: "queue", summary: "Outbox", queue_event, queue_count } });
    const rows = [queue(1, "sending"), queue(2, "queued", 1), queue(3, "delivered")];
    expect(chatQuiet(rows).events.map((row) => row.seq)).toEqual([2]);
});

test("a partial delivery leaves the sending batch pending", () => {
    const queue = (seq: number, queue_event: string, queue_count: number) =>
        event(seq, "text", { notice: { kind: "queue", summary: "Outbox", queue_event, queue_count } });
    const sending = queue(1, "sending", 2);
    const first = queue(2, "delivered", 1);
    expect(chatQuiet([sending, first]).events.map((row) => row.seq)).toEqual([1]);
    expect(chatQuiet([sending, first, queue(3, "delivered", 1)]).events).toEqual([]);
});

test("an untagged missed routine stays outside the Quiet disclosure", () => {
    const missed = event(1, "routine", { action: "fired", routine_id: "r", name: "Cleanup", outcome: "missed" });
    for (const plan of [chatQuiet([missed]), coordinatorQuiet([missed], "alice", true)]) {
        expect(plan.events).toEqual([missed]);
        expect(plan.folded.has(missed.seq)).toBe(false);
    }
    expect(groupSystemRows([{ kind: "event", key: "missed", event: missed }], [missed], false, true)).toMatchObject([
        { kind: "event", event: missed },
    ]);
});

test.each(["Message not delivered · try again", "Delivery failed\n[Reconnect](https://example.org/recover)"])(
    "a tagged actionable failure stays outside the Quiet disclosure (%s)",
    (body) => {
        const failure = event(1, "text", {
            body,
            notice: { kind: "queue", summary: body.split("\n")[0], failed: true },
        });
        for (const plan of [chatQuiet([failure]), coordinatorQuiet([failure], "alice", true)]) {
            expect(plan.events).toEqual([failure]);
            expect(plan.folded.has(failure.seq)).toBe(false);
        }
    },
);

test("a reminder notice tagged only with reminder_event failed counts as a failure", () => {
    const failed = event(1, "text", {
        body: "Reminder 7",
        notice: { kind: "reminder", summary: "Reminder 7", reminder_ids: [7], reminder_event: "failed" },
    });
    expect(quietNoticeFailure(failed)).toBe(true);
    expect(chatQuiet([failed]).events).toEqual([failed]);
});

test("legacy queue and wake-up notices keep their Coordinator fold", () => {
    const rows = [
        event(1, "text", { notice: { kind: "queue", icon: "📬", summary: "Queued messages delivered" } }),
        event(2, "text", { notice: { kind: "session", icon: "⏳", summary: "Waking this chat up" } }),
        event(3, "text", { notice: { kind: "resume", icon: "⏳", summary: "Resuming" } }),
    ];
    expect(chatQuiet(rows).events).toEqual(rows);
    expect(chatQuiet(rows).folded.size).toBe(0);
    const plan = coordinatorQuiet(rows, "alice", true);
    expect(plan.folded.get(1)).toEqual(rows);
});

test("tagged queued notices stay visible and resumed notices retire the wake-up line", () => {
    const queued = event(1, "text", { notice: { kind: "queue", queue_event: "queued", summary: "In outbox" } });
    const wake = event(2, "text", { notice: { kind: "resume", resume_event: "resuming", summary: "Waking up" } });
    const resumed = event(3, "text", { notice: { kind: "resume", resume_event: "resumed", summary: "Back" } });
    const plan = coordinatorQuiet([queued, wake, resumed], "alice", true);
    expect(plan.events.map((row) => row.seq)).toEqual([1]);
    expect(plan.folded.size).toBe(0);
});

test("a terminal resume failure clears the wake-up line without a state change", () => {
    const wake = event(1, "text", {
        notice: { kind: "resume", resume_event: "resuming", summary: "Waking this chat up" },
    });
    const failure = event(2, "text", {
        notice: {
            kind: "resume",
            resume_event: "failed",
            summary: "This chat stayed asleep",
            failed: true,
        },
    });
    const plan = chatQuiet([wake, failure]);
    expect(plan.events.map((row) => row.seq)).toEqual([2]);
    expect(plan.folded.get(failure.seq)).toEqual([failure]);
});

function bridgeNotice(seq: number, kind: string, body: string, fields: Record<string, unknown> = {}) {
    return event(seq, "text", { body, notice: { kind, summary: body.split("\n")[0], ...fields } });
}

test.each([
    ["reminder", '⏰ Reminder #3 (set by the agent): "Review missed runs, failed checks and error logs"'],
    ["reminder", 'Timer #4: sending "Delivery failed · try again"'],
    ["queue", "📬 Sending 2 queued messages:\n- failed\n- message not delivered · try again"],
    ["consent", "Review → spawn on box-a · Fix the error"],
    ["invite", 'Agent "Review" requests a chat about "Build failed"'],
    ["unseen", "2 important things unseen\nCheck the missed run"],
    ["handoff", "Idle 5 min — asked about error logs"],
    ["resume", 'Session was idle, auto-resuming for "Build failed"'],
    ["slow_tool", "Reading error logs"],
    ["routine", "Routine fired · Check missed runs"],
    ["alert", "Usage limit reset · Review failed checks"],
    ["alert", "🔔 Error Monitor: All clear"],
    ["alert", "🔔 Monitor: Disk check failed, see https://example.org/disk"],
    ["routine", "🔔 Routine error-monitor: Check logs"],
    ["control", "🛠 Coordinator: carry on: “fix what failed”"],
    ["queue", 'Sending 1 queued message: "delivery failed"'],
    ["routine", "Routine fired · Error monitor — try again"],
])("%s content cannot report a bridge failure (%s)", (kind, body) => {
    const row = bridgeNotice(1, kind, body);
    expect(quietNoticeFailure(row)).toBe(false);
    expect(coordinatorQuiet([row], undefined, true).events[0]?.payload.quietStandalone).toBeUndefined();
    expect(quietNoticeFailure(bridgeNotice(2, kind, body, { failed: true }))).toBe(true);
});

test.each([
    [
        "reminder",
        '⏰ Timer #5 fired, but this conversation’s session can’t be found or resumed — "try again" was not delivered.',
    ],
    ["queue", "Couldn't deliver 2 queued messages — the session ended"],
    ["routine", "Routine not delivered · Review · try again"],
    ["routine", "Routine missed · Review"],
    ["routine", "⚠️ Routine daily: Review logs — refused: the session would not take a turn"],
    ["alert", "⚠️ Monitor alert: Disk full — refused: the session would not take a turn"],
    ["control", "⚠️ Coordinator: carry on — refused: the session would not take a turn"],
    ["resume", "The session couldn’t resume"],
])("legacy %s failure uses only the bridge wording (%s)", (kind, body) => {
    const row = bridgeNotice(1, kind, body);
    expect(quietNoticeFailure(row)).toBe(true);
    expect(needsUser(row)).toBe(kind === "resume");
});

test.each([
    ["queue", "Delivery failed: try again"],
    ["resume", "Resume failed — https://example.org/recover"],
])("the bridge's own recovery instruction keeps a failed %s notice on its own row", (kind, body) => {
    expect(needsUser(bridgeNotice(1, kind, body, { failed: true }))).toBe(true);
});

test("a legacy failed reminder is still red once it stands alone", () => {
    const row = bridgeNotice(
        1,
        "reminder",
        "⏰ Timer #5 fired, but this conversation's session can't be found or resumed — \"Check the build\" was not delivered.",
    );
    const [shown] = chatQuiet([row]).events;
    expect(shown.payload.quietStandalone).toBe(true);
    expect(quietNoticeFailure(shown)).toBe(true);
});

test("recovery instructions inside a queued message stay in the background", () => {
    const row = bridgeNotice(1, "queue", 'Sending 1 queued message:\n"try again at https://example.com"', {
        failed: true,
    });
    expect(chatQuiet([row]).folded.get(1)).toEqual([row]);
});

test("a sending reminder stays grey with or without the event tag, even when the quote ends like a failure", () => {
    const body = 'Timer #7: sending "❌ Review what was not delivered.\nTry again"';
    for (const fields of [{}, { reminder_event: "sending" }]) {
        const row = bridgeNotice(1, "reminder", body, fields);
        expect(quietNoticeFailure(row)).toBe(false);
        const standalone = chatQuiet([row]).events[0];
        expect(standalone.payload.quietStandalone).toBe(true);
        expect(quietNoticeFailure(standalone)).toBe(false);
        expect(coordinatorQuiet([row], undefined, true).folded.get(1)).toMatchObject([
            { payload: { body: "❌ Review what was not delivered.\nTry again" } },
        ]);
        expect(coordinatorQuiet([row]).folded.get(1)).toEqual([row]);
    }
});

test("the Coordinator's sign-off to an unseen nudge folds even though the timeline dropped the nudge", () => {
    const ask = { ...event(1, "text", { body: "Is this fixed?" }), sender: "user:alice" };
    const answer = event(2, "text", { body: "Yes, it is fixed." });
    const nudge = bridgeNotice(3, "unseen", "3 important things have gone unseen");
    const reply = event(4, "text", { body: "Nothing needs you." });
    const { events, folded } = coordinatorQuiet([ask, answer, reply], "alice", true, [ask, answer, nudge, reply]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 4]);
    expect(folded.get(4)).toEqual([reply]);
    expect(folded.has(2)).toBe(false);
});

test("a started spawn notice is not a failure even when its task mentions one", () => {
    const body = '🚀 Spawn abc: "Fix the two failed units" — session started on the target box';
    expect(quietNoticeFailure(bridgeNotice(1, "spawn", body))).toBe(false);
    expect(quietNoticeFailure(bridgeNotice(2, "spawn", "🚀 Spawn abc: declined", { failed: true }))).toBe(true);
});

const quietPlans = [
    ["chat", chatQuiet],
    [
        "Coordinator",
        (rows: readonly JournalEvent[], all = rows, answers?: ReadonlyMap<string, { choice?: string }>) =>
            coordinatorQuiet(rows, "alice", true, all, answers),
    ],
] as const;

const ownCommand = (body: string) => ({ ...event(1, "text", { body }), sender: "user:alice" });
const restartProgress = event(2, "text", { body: "🔄 Restarting this chat...", from: "assistant" });
const restartResult = event(4, "text", {
    body: "Claude Code session restarted.\nSession: 12345678...\nWorkdir: /example/demo · 🛡 auto permissions",
    from: "assistant",
    notice: { kind: "restart", icon: "🔄", summary: "Claude Code session restarted." },
});

describe.each(quietPlans)("%s Quiet command replies", (_view, plan) => {
    test.each([
        ["!restart --auto", restartProgress, restartResult, "Chat restarted · auto permissions"],
        [
            "/restart --auto",
            event(2, "text", { body: "🔄 Restarting Claude Code session...", from: "assistant" }),
            restartResult,
            "Chat restarted · auto permissions",
        ],
        [
            "/compact",
            bridgeNotice(2, "compact", "Starting", { compact_event: "compacting" }),
            bridgeNotice(4, "compact", "Finished", { compact_event: "compacted" }),
            "Chat compacted",
        ],
        [
            "/resume 1",
            bridgeNotice(2, "resume", "Starting", { resume_event: "resuming" }),
            bridgeNotice(4, "resume", "Finished", { resume_event: "resumed" }),
            "Chat resumed",
        ],
    ] as const)("%s keeps progress until confirmation, then omits it entirely", (body, progress, final, summary) => {
        const command = ownCommand(body);
        expect(plan([command, progress]).events.at(-1)).toMatchObject({
            seq: progress.seq,
            payload: { quietStandalone: true },
        });
        const done = plan([command, progress, final]);
        expect(done.events.map(({ seq }) => seq)).toEqual([1, 4]);
        expect(done.folded.size).toBe(0);
        expect(done.events.at(-1)).toMatchObject({
            payload: { body: final.payload.body, quietStandalone: true, notice: { summary } },
        });
    });

    test.each([
        ["next message", { ...ownCommand("Check the draft"), seq: 3 }],
        ["agent reply", event(3, "text", { body: "The draft is ready." })],
        ["another notice", bridgeNotice(3, "room", "Message from another chat")],
        ["automatic restart", bridgeNotice(3, "restart", "Matron updated itself", { restart_event: "resumed" })],
        [
            "turn cause",
            { ...restartResult, seq: 3, payload: { ...restartResult.payload, turn_causes: [{ kind: "routine" }] } },
        ],
        [
            "message reference",
            { ...restartResult, seq: 3, payload: { ...restartResult.payload, message_ref: "reply" } },
        ],
    ])("%s ends the window even when its row is filtered out", (_boundary, boundary) => {
        const rows = [ownCommand("/restart"), restartProgress, restartResult];
        const done = plan(rows, [rows[0], restartProgress, boundary, restartResult]);
        expect(done.events.filter(({ payload }) => payload.quietStandalone).map(({ seq }) => seq)).toEqual([2]);
    });

    test("an idle wake ends a resume window", () => {
        const command = ownCommand("/resume 1");
        const wake = bridgeNotice(2, "resume", "Waking this chat up", {
            resume_event: "resuming",
            resume_cause: "message",
        });
        const result = bridgeNotice(3, "resume", "Finished", { resume_event: "resumed" });
        expect(plan([command, wake, result]).events.some(({ payload }) => payload.quietStandalone)).toBe(false);
    });

    test("an unknown command and untagged result keep their existing treatment", () => {
        const untagged = event(4, "text", { body: restartResult.payload.body });
        for (const [command, result] of [
            [ownCommand("/restart-extra"), restartResult],
            [ownCommand("/restart"), untagged],
        ]) {
            const done = plan([command, result]);
            expect(done.events.find(({ seq }) => seq === result.seq)?.payload.quietStandalone).toBeUndefined();
        }
    });

    test("failure keeps its existing treatment and leaves progress visible", () => {
        const failed = bridgeNotice(4, "restart", "Could not restart. Try again.", { failed: true });
        const done = plan([ownCommand("/restart"), restartProgress, failed]);
        expect(done.events.find(({ seq }) => seq === failed.seq)).toEqual(plan([failed]).events[0]);
        expect(done.events.map(({ seq }) => seq)).toContain(restartProgress.seq);
    });
});

test("only the signed-in user's command opens a window", () => {
    const rows = [{ ...ownCommand("!restart"), sender: "user:bob" }, restartResult];
    for (const plan of [chatQuiet(rows, rows, undefined, "alice"), coordinatorQuiet(rows, "alice", true)]) {
        expect(plan.events.find(({ seq }) => seq === restartResult.seq)?.payload.quietStandalone).toBeUndefined();
    }
});

test("Quiet off preserves the original progress and confirmation", () => {
    const rows = [ownCommand("/restart"), restartProgress, restartResult];
    const plan = coordinatorQuiet(rows, "alice", false);
    expect(plan.events).toContain(restartProgress);
    expect(plan.folded.get(restartResult.seq)).toEqual([restartProgress, restartResult]);
});

const permissionTool = "mcp__claude_ai_Work_Calendar__list_calendars";
const permissionId = "01234567-89ab-cdef-0123-456789abcdef";
const permissionOptions = ["allow", "always", "deny"].map((choice) => ({ value: `perm:${permissionId}:${choice}` }));
const permissionQuestion = `🔐 Permission: Assistant wants to run ${permissionTool}\n{"pageSize":1}`;
const permissionAsk = event(2, "prompt", { question: permissionQuestion, options: permissionOptions });

describe.each(quietPlans)("%s Quiet permissions", (_view, plan) => {
    test("keeps pending prompts and folds answered permissions with the original question", () => {
        const decision = { ...event(3, "prompt_reply", { target_seq: 2 }), sender: "user:alice" };
        const rows = [permissionAsk, decision];
        const answers = new Map([["example:2", { choice: permissionOptions[1].value }]]);
        expect(plan([permissionAsk])).toEqual({ events: [permissionAsk], folded: new Map() });
        const result = plan(rows, rows, answers);
        expect(result.events).toHaveLength(1);
        expect(result.folded.get(2)).toMatchObject([
            { seq: 2, payload: { body: permissionQuestion, notice: { summary: "Allowed Work Calendar" } } },
        ]);
        expect(coordinatorQuiet(rows, "alice", false, rows, answers).events).toContain(permissionAsk);
    });

    test.each([
        [` ✅ Always allowing ${permissionTool} for this session.`, "Allowed"],
        [`✅ Allowed once: ${permissionTool}`, "Allowed"],
        [`⛔ Denied: ${permissionTool}`, "Denied"],
        [`Allowed for this session: ${permissionTool}`, "Allowed"],
        [`Allowed once: ${permissionTool}`, "Allowed"],
        [`Denied: ${permissionTool}`, "Denied"],
    ])("folds the legacy reply %s after a permission in its conversation", (body, status) => {
        const reply = event(4, "text", { body });
        const folded = plan([permissionAsk, reply]).folded.get(4)!;
        expect(folded).toMatchObject([{ payload: { body, notice: { summary: `${status} Work Calendar` } } }]);
        expect(quietNoticeFailure(folded[0], true)).toBe(false);
        expect(needsUser(folded[0], undefined, true)).toBe(false);
    });

    test("folds tagged permission replies without a loaded prompt or bridge wording", () => {
        const reply = event(4, "text", {
            body: "The answer could not have been clearer.",
            notice: { kind: "permission", permission_event: "answered", verdict: "deny", tool: permissionTool },
        });
        const folded = plan([reply]).folded.get(4)!;
        expect(folded).toMatchObject([
            { payload: { body: reply.payload.body, notice: { summary: "Denied Work Calendar" } } },
        ]);
        expect(quietNoticeFailure(folded[0], true)).toBe(false);
        expect(needsUser(folded[0], undefined, true)).toBe(false);
    });

    test("leaves ordinary Denied text visible with no earlier permission prompt in that conversation", () => {
        const message = event(1, "text", { body: "Denied: the example was already closed." });
        const other = { ...permissionAsk, seq: 0, convo_id: "other" };
        const invalid = {
            ...permissionAsk,
            seq: 0,
            payload: { ...permissionAsk.payload, options: [...permissionOptions, { value: "cancel" }] },
        };
        for (const all of [[message], [message, permissionAsk], [other, message], [invalid, message]]) {
            expect(plan([message], all)).toEqual({ events: [message], folded: new Map() });
        }
        const user = { ...message, seq: 3, sender: "user:alice" };
        expect(plan([permissionAsk, user]).folded.size).toBe(0);
        const acknowledgement = event(3, "text", { body: `Allowed once: ${permissionTool}` });
        const later = { ...message, seq: 4 };
        expect(plan([permissionAsk, acknowledgement, later]).folded.has(4)).toBe(false);
    });
});

test("permission titles use structured tools, legacy text or the plain details line", () => {
    expect(permissionCardDetails(permissionAsk)?.title).toBe("Allow Work Calendar (list calendars)?");
    const plain = event(2, "prompt", {
        options: permissionOptions,
        question: `Your assistant wants to use Work Calendar.\n\nDetails:\n${permissionTool}\n{}`,
    });
    expect(permissionCardDetails(plain)?.title).toBe("Allow Work Calendar (list calendars)?");
    expect(
        permissionCardDetails({ ...plain, payload: { ...plain.payload, permission: { tool: "Read" } } })?.title,
    ).toBe("Allow Read?");
    const command = "pwd\nls";
    const bash = event(2, "prompt", {
        options: permissionOptions,
        question: `🔐 Permission: Assistant wants to run Bash\n${command}`,
    });
    expect(permissionCardDetails(bash)).toMatchObject({ title: "Allow a command?", command });
    expect(
        permissionCardDetails({
            ...bash,
            payload: {
                ...bash.payload,
                question: `Your assistant wants to run a command.\n\nDetails:\nBash\n${command}`,
            },
        }),
    ).toMatchObject({ title: "Allow a command?", command });
    const input = '{"file_path":"/tmp/a.txt","content":"hi"}';
    const write = { ...bash.payload, question: "", permission: { tool: "Write", input } };
    expect(permissionCardDetails({ ...bash, payload: write })).toEqual({
        title: "Allow Write?",
        command: "",
        target: "/tmp/a.txt",
        details: input,
        showRaw: false,
    });
    const connector = { ...plain.payload, permission: { tool: permissionTool, input: "{}" } };
    expect(permissionCardDetails({ ...plain, payload: connector })?.command).toBe("");
    expect(permissionCardDetails({ ...plain, payload: { ...plain.payload, options: [] } })).toBeUndefined();
});

test.each(['{"file_path":"docs/release-notes.md"}', { file_path: "docs/release-notes.md" }])(
    "keeps the structured file target when the question has prose (%j)",
    (input) => {
        const ask = event(2, "prompt", {
            options: permissionOptions,
            question: "Permission: Assistant wants to run Read\nPlease approve this read.",
            permission: { tool: "Read", input },
        });
        expect(permissionCardDetails(ask)?.details).toContain(
            typeof input === "string" ? input : JSON.stringify(input),
        );
    },
);

test.each([true, false])("shows the full [ ] command (structured input: %s)", (structured) => {
    const ask = event(2, "prompt", {
        options: permissionOptions,
        question: "Permission: Assistant wants to run Bash\n[ ]",
        permission: structured ? { tool: "Bash", input: "[ ]" } : undefined,
    });
    expect(permissionCardDetails(ask)?.command).toBe("[ ]");
});

test.each([
    ["Read", { file_path: "docs/releases/2026/release-notes.md", limit: 10 }, "docs/releases/2026/release-notes.md"],
    ["Read", { file_path: "docs/" + "unbroken".repeat(30) + ".md" }, "docs/" + "unbroken".repeat(30) + ".md"],
    ["Write", { file_path: "docs/notes.md", content: "release notes" }, "docs/notes.md"],
    ["Edit", { path: "docs/notes.md", old_string: "draft", new_string: "final" }, "docs/notes.md"],
    ["NotebookEdit", { notebook_path: "notes.ipynb", cell_id: "one" }, "notes.ipynb"],
    ["Grep", { path: "docs", pattern: "release.*" }, "release.* in docs"],
    ["Grep", { glob: "*.md", pattern: "release.*" }, "release.* (glob *.md)"],
    ["Grep", { path: "docs", glob: "*.md", pattern: "release.*" }, "release.* in docs (glob *.md)"],
    ["Glob", { path: "docs", pattern: "**/*.md" }, "**/*.md in docs"],
    ["Glob", { pattern: "**/*.md" }, "**/*.md"],
] as const)("shows the full faithful target for %s with %j", (tool, input, target) => {
    const ask = event(2, "prompt", { options: permissionOptions, permission: { tool, input } });
    expect(permissionCardDetails(ask)).toMatchObject({ target, details: JSON.stringify(input) });
});

test("shows a faithful legacy target", () => {
    const question = 'Permission: Assistant wants to run Read\n{"file_path":"docs/notes.md"}';
    expect(permissionCardDetails(event(2, "prompt", { options: permissionOptions, question }))).toMatchObject({
        target: "docs/notes.md",
        details: question,
    });
});

test.each([
    ["pattern", "\u00a0", "\\u00a0"],
    ["path", "\u2009", "\\u2009"],
    ["glob", "\u3000", "\\u3000"],
])("shows the raw input when a search's %s contains the unusual space %j", (field, space, escaped) => {
    const ask = event(2, "prompt", {
        options: permissionOptions,
        permission: { tool: "Grep", input: { pattern: "foo", [field]: `foo${space}in${space}src` } },
    });
    expect(permissionCardDetails(ask)).toMatchObject({
        target: "",
        details: expect.stringContaining(`foo${escaped}in${escaped}src`),
        showRaw: true,
    });
});

test("still names a file whose path contains an unusual space", () => {
    const ask = event(2, "prompt", {
        options: permissionOptions,
        permission: { tool: "Read", input: { file_path: "my\u00a0notes.md" } },
    });
    expect(permissionCardDetails(ask)).toMatchObject({ target: "my\u00a0notes.md", showRaw: false });
});

test.each([
    ["no\rtes.md", "no\\rtes.md"],
    ["no\ntes.md", "no\\ntes.md"],
    ["no\u0085tes.md", "no\\u0085tes.md"],
    ["no\u202etes.md", "no\\u202etes.md"],
    ["no\u200btes.md", "no\\u200btes.md"],
    ["no\ufe0ftes.md", "no\\ufe0ftes.md"],
    [" notes.md", " notes.md"],
    ["notes.md ", "notes.md "],
])("shows the full raw input when a path contains %j", (path, escaped) => {
    const ask = event(2, "prompt", {
        options: permissionOptions,
        permission: { tool: "Read", input: { file_path: path, limit: 10 } },
    });
    expect(permissionCardDetails(ask)).toMatchObject({
        target: "",
        details: `{"file_path":"${escaped}","limit":10}`,
        showRaw: true,
    });
});

test.each([
    ["Grep", '{"pattern":"release.*","path":"docs","type":"md"}'],
    ["Grep", '{"pattern":"release.*","path":"docs","-i":true}'],
    ["Grep", '{"pattern":"release.*","path":" docs"}'],
    ["Grep", '{"pattern":"release.*","glob":"*.md "}'],
    ["Glob", '{"pattern":"**/*.md","exclude":["drafts"]}'],
    ["Grep", '{"pattern":"foo in","path":"src"}'],
    ["Grep", '{"pattern":"foo (glob","glob":"*.ts"}'],
    ["Grep", '{"pattern":"foo","path":"src (glob","glob":"*.ts"}'],
    ["Read", '{"file_path":" ","path":"docs/notes.md"}'],
    ["Read", '{"file_path":"docs/notes.md","file_path":"docs/draft.md"}'],
    ["Edit", '{"old_string":"draft","new_string":"final"}'],
    ["Read", "invalid JSON"],
])("shows the complete raw input for %s with %j", (tool, input) => {
    const ask = event(2, "prompt", { options: permissionOptions, permission: { tool, input } });
    expect(permissionCardDetails(ask)).toMatchObject({ target: "", details: input, showRaw: true });
});

test("never shows two different searches as the same target", () => {
    const words = ["foo", "in", "(glob", "x)", "src"];
    const values = [...words, ...words.flatMap((first) => words.map((second) => `${first} ${second}`))];
    const seen = new Map<string, string>();
    for (const pattern of values)
        for (const path of [undefined, ...values])
            for (const glob of [undefined, ...values]) {
                const input = JSON.stringify({ pattern, path, glob });
                const ask = event(2, "prompt", { options: permissionOptions, permission: { tool: "Grep", input } });
                const target = permissionCardDetails(ask)?.target;
                if (!target) continue;
                if (seen.has(target)) throw new Error(`${seen.get(target)} and ${input} both show "${target}"`);
                seen.set(target, input);
            }
    expect(seen.size).toBeGreaterThan(1000);
});

test.each(["Delete", "CustomRead", permissionTool])("keeps details folded for %s", (tool) => {
    const input = '{"path":"docs","pattern":"release.*"}';
    const ask = event(2, "prompt", { options: permissionOptions, permission: { tool, input } });
    expect(permissionCardDetails(ask)).toMatchObject({ target: "", details: input });
    expect(permissionCardDetails(ask)?.showRaw).not.toBe(true);
});

test.each(["", "  ", "{}"])("omits a disclosure with empty input %j", (input) => {
    const ask = event(2, "prompt", {
        options: permissionOptions,
        question: `Permission: Assistant wants to run Read\n${input}`,
        permission: { tool: "Read", input },
    });
    expect(permissionCardDetails(ask)).toEqual({
        title: "Allow Read?",
        command: "",
        target: "",
        details: "",
        showRaw: false,
    });
});

describe.each(quietPlans)("%s Quiet bridge notices", (_view, plan) => {
    test.each(["room", "invite"])("hides %s wakes unless they await the user or fail", (resume_cause) => {
        for (const resume_event of ["resuming", "resumed"]) {
            const wake = bridgeNotice(1, "resume", "Waking up", { resume_cause, resume_event });
            expect(plan([wake])).toEqual({ events: [], folded: new Map() });
            const awaiting = { ...wake, payload: { ...wake.payload, awaiting: "user" } };
            expect(plan([awaiting])).toMatchObject({
                events: [{ payload: { awaiting: "user", quietHousekeeping: true } }],
                folded: new Map(),
            });
        }
        for (const fields of [{ resume_event: "resuming", failed: true }, { resume_event: "failed" }]) {
            const failure = bridgeNotice(2, "resume", "Start a new session", { resume_cause, ...fields });
            expect(plan([failure])).toEqual({ events: [failure], folded: new Map() });
            expect(quietNoticeFailure(failure)).toBe(true);
        }
    });

    test.each(["message", undefined])("shows a %s wake only while pending", (resume_cause) => {
        const wake = bridgeNotice(1, "resume", "Waking up", { resume_cause, resume_event: "resuming" });
        const resumed = bridgeNotice(2, "resume", "Back", { resume_cause, resume_event: "resumed" });
        expect(plan([wake])).toMatchObject({ events: [{ seq: 1, payload: { quietHousekeeping: true } }] });
        expect(plan([wake, resumed])).toEqual({ events: [], folded: new Map() });
    });

    test("shows compaction while pending and folds both compaction notices when complete", () => {
        const start = bridgeNotice(2, "compact", "Shortening the conversation", { compact_event: "compacting" });
        const complete = bridgeNotice(4, "compact", "Compacted the conversation", { compact_event: "compacted" });
        const idle = event(1, "session_status", { state: "idle" });
        const sameState = event(3, "session_status", { state: "idle" });
        const other = { ...complete, convo_id: "other" };
        expect(plan([start], [idle, start, sameState, other])).toMatchObject({
            events: [{ seq: start.seq, payload: { quietHousekeeping: true } }],
            folded: new Map(),
        });
        const finished = plan([start, complete]);
        expect(finished.events).toEqual([start]);
        expect(finished.folded.get(start.seq)).toEqual([start, complete]);
        for (const output of [
            event(4, "session_status", { state: "running" }),
            event(4, "text", { body: "Ready to continue." }),
            event(4, "tool_output", { command: "ls" }),
        ]) {
            expect(plan([start], [idle, start, output]).folded.get(start.seq)).toEqual([start]);
        }
    });

    test("a failed compact notice ends the running compaction line while the session stays idle", () => {
        const idle = event(1, "session_status", { state: "idle" });
        const start = bridgeNotice(2, "compact", "Shortening the conversation", { compact_event: "compacting" });
        const failed = bridgeNotice(3, "compact", "Self-compact refused", { failed: true });
        const result = plan([start, failed], [idle, start, failed]);
        expect(result.events.some((e) => e.seq === start.seq && e.payload.quietHousekeeping === true)).toBe(false);
    });

    test("keeps a tagged notice with recovery instructions on its own row", () => {
        const restart = bridgeNotice(1, "restart", "Picking up the conversation · try again", {
            restart_event: "resumed",
        });
        // The Coordinator folds background notices by its own rule; only the chat view keeps it.
        if (plan === chatQuiet) expect(plan([restart]).folded.get(restart.seq)).toBeUndefined();
    });

    test("folds the bridge restart notice", () => {
        const restart = bridgeNotice(1, "restart", "Picking up the conversation", { restart_event: "resumed" });
        expect(plan([restart]).folded.get(restart.seq)).toEqual([restart]);
    });

    test("folds recovered errors even when the original error asks for action", () => {
        const recovered = bridgeNotice(1, "error", "Could not continue · try again\nFull error details", {
            failed: true,
            recovered: true,
        });
        recovered.payload.awaiting = "user";
        const failure = bridgeNotice(2, "error", "Could not continue · try again", { failed: true });
        expect(plan([recovered, failure])).toEqual({
            events: [recovered, failure],
            folded: new Map([[recovered.seq, [recovered]]]),
        });
        expect(quietNoticeFailure(recovered, true)).toBe(false);
        expect(needsUser(recovered, true, true)).toBe(false);
        expect(quietNoticeFailure(failure)).toBe(true);
        expect(needsUser(failure)).toBe(true);
    });
});

test("a recovered error has no group failure count and expands to its original body", () => {
    const body = "Backend failed\nThe original multiline error";
    const recovered = bridgeNotice(1, "error", body, { failed: true, recovered: true });
    const restart = bridgeNotice(2, "restart", "Picking up the conversation", { restart_event: "resumed" });
    const rows = [recovered, restart].map((event) => ({ key: String(event.seq), kind: "event", event }));
    expect(groupSystemRows(rows, [recovered, restart], false, true)).toMatchObject([
        { kind: "systemGroup", failed: 0 },
    ]);

    const events = chatQuiet([recovered, restart]).folded.get(recovered.seq)!;
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
        flushSync(() => root.render(createElement(QuietFold, { events })));
        const fold = container.querySelector<HTMLDetailsElement>(".mj_QuietFold")!;
        expect(fold.querySelector("summary")?.textContent).toContain("2 background events");
        expect(fold.querySelector("summary")?.textContent).not.toMatch(/fail|error/i);
        expect(fold.querySelector(".mj_QuietLine_failed")).toBeNull();
        fold.open = true;
        flushSync(() => fold.querySelector<HTMLButtonElement>(".mj_QuietFoldEntry")!.click());
        expect(fold.querySelector(".mj_QuietFoldEntry_text")?.textContent).toBe(body);
    } finally {
        flushSync(() => root.unmount());
    }
});

test("standard rows and Coordinator Everything retain the existing treatment of the notices", () => {
    const notices = [
        bridgeNotice(1, "resume", "Waking up", { resume_event: "resuming", resume_cause: "room" }),
        bridgeNotice(2, "resume", "Back", { resume_event: "resumed", resume_cause: "invite" }),
        bridgeNotice(3, "compact", "Shortening the conversation", { compact_event: "compacting" }),
        bridgeNotice(4, "compact", "Compacted the conversation", { compact_event: "compacted" }),
        bridgeNotice(5, "restart", "Picking up the conversation", { restart_event: "resumed" }),
        bridgeNotice(6, "error", "Could not continue · try again", { failed: true, recovered: true }),
    ];
    const legacy = notices.map((event) => {
        const { kind, summary, failed, resume_event } = event.payload.notice as Record<string, unknown>;
        return { ...event, payload: { ...event.payload, notice: { kind, summary, failed, resume_event } } };
    });
    const standardRows = (events: JournalEvent[]) => {
        const transcript = quietTranscript(events);
        const rows = transcript.map((event) => ({ key: String(event.seq), kind: "event", event }));
        return groupSystemRows(rows, transcript).map((row) =>
            "events" in row ? [row.kind, row.failed, row.events.map((event) => event.seq)] : [row.kind, row.event.seq],
        );
    };
    expect(standardRows(notices)).toEqual(standardRows(legacy));
    const everything = coordinatorQuiet(notices, "alice", false);
    expect(everything.events).toEqual([notices[0], notices[5]]);
    expect(everything.folded.get(1)).toEqual(notices.slice(0, 5));
    expect(everything.folded.has(6)).toBe(false);
});

test("preserves older resume, restart and error notices and folds compact notices without a subtype", () => {
    const resume = bridgeNotice(1, "resume", "Waking up");
    const compact = bridgeNotice(2, "compact", "Compacted the conversation");
    const restart = bridgeNotice(3, "restart", "Restart scheduled");
    const error = bridgeNotice(4, "error", "Backend failed");
    const rows = [resume, compact, restart, error];
    const chat = chatQuiet(rows);
    expect(chat.events).toEqual([
        resume,
        compact,
        restart,
        { ...error, payload: { ...error.payload, quietStandalone: true } },
    ]);
    expect([...chat.folded]).toEqual([[compact.seq, [compact]]]);
    expect(quietNoticeFailure(error)).toBe(true);
    expect(coordinatorQuiet(rows, "alice", true).folded.get(resume.seq)).toEqual([resume, compact, restart]);
});

const roomCause = [{ kind: "room_message", ref: "room:release-review@15" }];
const question = { ...event(1, "text", { body: "Can you send me the release checklist link?" }), sender: "user:alice" };
const acknowledgement = event(2, "text", { body: "I’m asking them now.", turn_causes: [{ kind: "user_message" }] });
const roomReport = event(3, "text", {
    body: "Alex: The checklist is ready.",
    notice: { kind: "room_message", summary: "Alex: The checklist is ready." },
});
const signOff = event(5, "text", { body: "Thanks. Nothing else needs you.", turn_causes: roomCause });

test.each([
    ["Markdown link", "text", { body: "Here’s the [release checklist](https://example.com/checklist)." }],
    ["file", "file", { name: "checklist.pdf" }],
    ["picture", "image", { name: "checklist.png" }],
    ["question", "text", { body: "Which version do you need?" }],
    ["long answer", "text", { body: "The release review is complete. ".repeat(30).trim() }],
    ["two paragraphs", "text", { body: "The review is complete.\n\nAlex updated the checklist." }],
    ["short answer", "text", { body: "Yes, Alex merged it." }],
    ["sign-off with a fact", "text", { body: "Got it, the build failed." }],
] as const)(
    "Coordinator Quiet splits the background runs around a %s from a room-triggered turn",
    (_, type, payload) => {
        const reply = event(4, type, { ...payload, turn_causes: roomCause });
        const transcript = [question, acknowledgement, roomReport, reply, signOff];
        const plan = coordinatorQuiet(transcript, "alice", true);
        expect(plan.events).toEqual(transcript);
        expect([...plan.folded]).toEqual([
            [3, [roomReport]],
            [5, [signOff]],
        ]);
        expect(coordinatorQuiet(transcript, "alice", false).folded.get(4)).toEqual([roomReport, reply, signOff]);
    },
);

test.each([
    "Nothing needs you.",
    "Nothing else needs you",
    "Nothing needs Alex",
    "Nothing to do",
    "Nothing more to reply.",
    "Nothing to reply.",
    "No reply needed",
    "No action needed!",
    "Noted.",
    "Got it",
    "Understood",
    "Thanks!",
    "Still waiting",
    "No change",
    "Got it, thanks.",
    "No change…",
])("Coordinator Quiet folds the stock closing %s after a room message", (body) => {
    const reply = event(4, "text", { body, turn_causes: roomCause });
    expect(coordinatorQuiet([roomReport, reply], "alice", true).folded.get(4)).toEqual([roomReport, reply]);
});

test.each(
    [
        [{ kind: "reminder" }],
        [{ kind: "spawn_outcome" }],
        [{ kind: "future_kind" }],
        [{ kind: "routine" }, { kind: "room_message" }],
        [{ kind: "alert" }, null],
        [null, { kind: 42 }],
        [],
        undefined,
    ].map((causes) => ({ causes })),
)("Coordinator Quiet keeps a fact after a room message with $causes", ({ causes: turn_causes }) => {
    const reply = event(4, "text", { body: "Yes, Alex merged it.", turn_causes });
    expect(coordinatorQuiet([roomReport, reply], "alice", true).folded.has(4)).toBe(false);
});

test.each([
    ["Routine finished.", ["routine"], true],
    ["Alert checked.", ["alert"], true],
    ["Alert checked.", ["routine", "alert"], true],
    ["Run [details](/results).", ["routine"], false],
    ["Run [details](/results/(latest)).", ["routine"], false],
    ["Run [details][result].\n\n[result]: /results", ["routine"], false],
    ["Run details: https://example.com/results?ref=123", ["routine"], false],
    ["Can you check this? The run finished.", ["alert"], false],
    ["Run \`query?\` when needed.", ["routine"], true],
    ["Run \`https://example.com/results?ref=123\` when needed.", ["alert"], true],
    ["Example:\n\n~~~sh\nready?\n~~~", ["routine"], true],
    ["See “https://example.com/results”.", ["routine"], false],
    ["Open www.example.com/runbook", ["routine"], false],
    ["Contact <mailto:release@example.com>.", ["routine"], false],
    ["Open [guide [v2]](/runbook).", ["routine"], false],
    ['Alex wrote "The build failed.\n\nCan you restart it?', ["routine"], false],
    ["Code: \`deploy\n\nOpen https://example.com/runbook", ["alert"], false],
    ["デプロイを承認しますか？", ["routine"], false],
    ["Can you approve this?🙏", ["alert"], false],
    ["Alex wrote “All done?”", ["alert"], true],
    ["I don’t know. Are we done?", ["alert"], false],
    ["> Are we done?\n\nRoutine completed.", ["routine"], true],
    ["The identifier is ready?check.", ["alert"], true],
] as const)("Coordinator Quiet classifies %j with causes %j", (body, kinds, folds) => {
    const reply = event(4, "text", { body, turn_causes: kinds.map((kind) => ({ kind })) });
    expect(coordinatorQuiet([roomReport, reply], "alice", true).folded.has(4)).toBe(folds);
});

test("an untagged message after a tagged answer to the user continues that answer", () => {
    const rows = [
        event(1, "text", { notice: { kind: "routine", summary: "Routine fired" } }),
        event(2, "text", { body: "Alex merged it.", turn_causes: [{ kind: "user_message" }] }),
        event(3, "text", { body: "The deployment is on Friday." }),
    ];
    expect(coordinatorQuiet(rows, "alice", true).folded.has(3)).toBe(false);
});

test("a long unfinished message is classified quickly", () => {
    const started = performance.now();
    for (const part of ["\`\`\`a\n", "“", '"', "[", "\`", "~", "> "]) {
        const reply = event(4, "text", {
            body: part.repeat(200_000 / part.length) + " ok?",
            turn_causes: [{ kind: "routine" }],
        });
        coordinatorQuiet([reply], "alice", true);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
});

test.each([{ kind: "user_message" }, { kind: "room_message" }, { kind: "routine" }])(
    "an empty reply folds after %j, but not a picture, a file or a briefing",
    (cause) => {
        const turn_causes = [cause];
        const rows = [
            event(1, "text", { body: "", turn_causes }),
            event(2, "text", { body: " \n\t", turn_causes }),
            event(3, "image", { turn_causes }),
            event(4, "file", { turn_causes }),
            event(5, "text", { body: "", turn_causes, briefing_id: "daily" }),
        ];
        expect([...coordinatorQuiet(rows, "alice", true).folded.keys()]).toEqual([1, 2]);
        const off = [event(1, "text", { body: "", turn_causes: [{ kind: "user_message" }] })];
        expect(coordinatorQuiet(off, "alice", false).folded.size).toBe(0);
    },
);

test("routine and alert attachments and published briefings stay visible in Coordinator Quiet", () => {
    const routine = [{ kind: "routine" }];
    const rows = [
        event(1, "image", { turn_causes: routine }),
        event(2, "file", { turn_causes: [{ kind: "alert" }] }),
        event(3, "text", { body: "No changes today.", turn_causes: routine, briefing_id: "daily" }),
    ];
    expect(coordinatorQuiet(rows, "alice", true).folded.size).toBe(0);
});

test("a hidden routine notice still identifies a legacy Coordinator reply as background", () => {
    const user = { ...event(1, "text", { body: "Check the release" }), sender: "user:alice" };
    const routine = event(2, "text", { notice: { kind: "routine", summary: "Routine fired" } });
    const reply = event(3, "text", { body: "Routine reply" });
    const plan = coordinatorQuiet([user, routine, reply], "alice", true);

    expect(plan.events).toEqual([user, reply]);
    expect([...plan.folded]).toEqual([[reply.seq, [reply]]]);
});

test("Coordinator Quiet uses causes before the legacy input heuristic", () => {
    const text = (seq: number, turn_causes?: unknown) => event(seq, "text", { body: "Reply", turn_causes });
    const own = (seq: number) => ({ ...text(seq), sender: "user:alice" });
    const notice = (seq: number, kind: string) => event(seq, "text", { notice: { kind, summary: kind } });
    const transcript = [
        text(1),
        own(2),
        notice(3, "queue"),
        text(4),
        text(5, [{ kind: "routine" }]),
        notice(6, "room_message"),
        text(7),
        text(8, [{ kind: "room_message" }]),
        text(9, [{ kind: "alert" }]),
        text(10, [{ kind: "future" }]),
        own(11),
        notice(12, "alert"),
        text(13, [null, { kind: 42 }]),
        text(14, [{ kind: "routine" }, { kind: "user_message", ref: "example:2" }]),
        text(15, [{ kind: "item_tap" }]),
        text(16, [{ kind: "item_reply" }]),
        event(17, "file", { turn_causes: [{ kind: "user_message", ref: "example:11" }] }),
        own(18),
        text(19, [{ kind: "" }]),
        { ...text(20), sender: "user:bob" },
        text(21),
    ];
    const plan = coordinatorQuiet(transcript, "alice");
    expect(plan.events.map((row) => row.seq)).toEqual([1, 2, 3, 4, 5, 11, 12, 14, 15, 16, 17, 18, 19, 20]);
    expect([...plan.folded.keys()]).toEqual([3, 5, 6, 7, 8, 9, 10, 12, 13, 20, 21]);
    expect(plan.folded.get(9)?.map((row) => row.seq)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(plan.folded.get(12)?.map((row) => row.seq)).toEqual([12, 13]);
});

test("Coordinator Quiet shows what the agent writes after its own helper reports back", () => {
    const main = "example";
    const chat = (id: string, created_at: number, participant_convos?: string[]) =>
        ({ id, created_at, participant_convos }) as Conversation;
    const conversations = [
        chat(main, 1),
        chat("old-chat", 2),
        chat("helper-room", 10, [main, "helper"]),
        chat("helper", 10),
        chat("peer-room", 10, [main, "old-chat"]),
        chat("other-room", 10, ["old-chat", "other-helper", main]),
        chat("other-helper", 11),
        chat("unknown-room", 10, [main, "not-loaded"]),
    ];
    const reply = (seq: number, ...refs: string[]) =>
        event(seq, "text", { body: "Reply", turn_causes: refs.map((ref) => ({ kind: "room_message", ref })) });
    const report = event(1, "text", {
        body: "Report",
        notice: { kind: "room", summary: "Helper: done" },
        silent: true,
    });
    const transcript = [
        report,
        reply(2, "room:helper-room@5"),
        reply(3, "room:helper-room#message-key"),
        reply(4, "room:helper-room"),
        reply(5, "room:peer-room@5", "room:helper-room@6-8"),
        reply(6, "room:peer-room@5"),
        reply(7, "room:other-room@5"),
        reply(8, "room:unknown-room@5"),
        event(9, "text", { body: "Reply", turn_causes: [{ kind: "routine", ref: "room:helper-room" }] }),
        event(10, "text", { body: "Reply", turn_causes: [{ kind: "room_message" }] }),
    ];
    const plan = coordinatorQuiet(transcript, "alice", false, transcript, undefined, conversations);
    expect([...plan.folded.keys()]).toEqual([1, 6, 7, 8, 9, 10]);
    expect([...coordinatorQuiet(transcript, "alice").folded.keys()]).toEqual(transcript.map((row) => row.seq));
});

test("Coordinator Quiet keeps action cards and actionable failures between folds", () => {
    const events = [
        event(1, "tool_output", { command: "git status" }),
        event(2, "prompt", { prompt: "Continue?" }),
        event(3, "permission_request", { kind: "agent_spawn", request_id: "example", task: "Review" }),
        event(4, "permission_request", {
            kind: "agent_chat",
            room_id: "room",
            request: "invite",
            from_device_id: 1,
            target_device_id: 2,
            from_name: "bob",
            topic: "Review",
        }),
        event(5, "item", { action: "created", num: 12 }),
        event(6, "text", { body: "⚠️ Could not deliver your message" }),
        event(7, "text", { body: "[Session ended (exit 1)]" }),
        event(8, "spawn_outcome", { status: "failed" }),
        event(9, "text", { body: "Quiet reply", turn_causes: [{ kind: "room_message" }] }),
    ];
    const plan = coordinatorQuiet(events, "alice");
    expect(plan.events.map((row) => row.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([...plan.folded.keys()]).toEqual([1, 7, 8, 9]);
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

test.each(["room", "room_message"])("a %s notice that mentions a failure is not a failure line", (kind) => {
    const summary = "Example agent: the build failed and the fix cannot wait";
    const room = event(1, "text", { body: "[room example] " + summary, notice: { kind, summary } });
    expect(quietNoticeFailure(room)).toBe(false);
    expect(plainNotice(summary, kind)).toBe("Got a message from Example agent");
});

test("consecutive quiet rows fold; cards and messages interrupt", () => {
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
    ).toEqual([[1, 2, 3, 4], "5", [6, 7, 8, 9, 10, 11, 12], "13", [14, 15]]);
    expect(
        systemThreadRows(assembleTurns(events, quietSystemEvent), false).map((row) => "event" in row && row.event.seq),
    ).toEqual(events.map((e) => e.seq));
});

test("routine fire markers and distinct injected task text remain available as updates", () => {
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
    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3, 4]);
    expect(rows[1].payload.body).toBe("Summarize the release");
    expect(quietNoticeFailure(rows[3])).toBe(true);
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

test("a version change starts a new author run, and a card without a model does not", () => {
    const run = authorRun();
    const text = (seq: number, model: string) => event(seq, "text", { body: "Example", model });
    expect(run(event(1, "tool_output", { command: "Review" }))).toBe(false);
    expect(run(text(2, "claude-opus-5-5"))).toBe(true);
    expect(run(event(3, "tool_output", { command: "Review" }))).toBe(true);
    expect(run(text(4, "claude-opus-5-5"))).toBe(true);
    expect(run(text(5, "claude-opus-5-6"))).toBe(false);
});

test("fold rendered adjacency, repeated events, latest rename, latest tool and failures", () => {
    const notice = (seq: number, kind: string, summary: string) => event(seq, "text", { notice: { kind, summary } });
    const events = [
        notice(1, "routine", "Routine session-health"),
        event(2, "tool_output", { command: "check" }),
        notice(3, "routine", "Routine session-health"),
        event(4, "mission", { action: "updated", num: 12, title: "Draft" }),
        event(5, "mission", { action: "updated", num: 12, title: "Review" }),
        notice(6, "slow_tool", "Bash still running (45s)"),
        notice(7, "slow_tool", "Bash is STILL running (2m)"),
        notice(8, "error", "Bash failed"),
        notice(9, "error", "Could not deliver your message"),
    ];
    const rows = events.filter((e) => e.seq !== 2).map((e) => ({ key: String(e.seq), kind: "event", event: e }));
    const result = groupSystemRows(rows, events);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
        kind: "systemGroup",
        failed: 1,
        ts: 8,
        events: [{ seq: 3, payload: { quietRepeat: 2 } }, { seq: 5 }, { seq: 7 }, { seq: 8 }],
    });
    expect(result[1]).toMatchObject({ kind: "event", event: { seq: 9 } });
    const liveRows = rows.slice(0, -2);
    expect(groupSystemRows(liveRows, events.slice(0, -2), true)[0]).toMatchObject({
        live: { seq: 7 },
    });
    expect(groupSystemRows([rows[0]], events)[0]).toEqual(expect.objectContaining({ kind: "event" }));
});

test("steps-only turns join adjacent rendered events", () => {
    const steps = [1, 2, 3, 4].map((seq) => ({
        ...event(seq, "tool_output", { command: "check", exit_code: 0 }),
        ts: (seq - 1) * 40_000,
    }));
    const turn = assembleTurns(steps)[0];
    const first = event(5, "memory", { action: "saved", name: "Checklist" });
    const last = event(6, "memory", { action: "saved", name: "Other" });
    const rows = [
        { key: "first", kind: "event", event: first },
        { key: "turn", kind: "turn", turn },
        { key: "last", kind: "event", event: last },
    ];
    expect(groupSystemRows(rows, [...steps, first, last])).toMatchObject([
        {
            kind: "systemGroup",
            events: [{ seq: 5 }, { payload: { notice: { summary: "Ran 4 steps · 2 min" } } }, { seq: 6 }],
        },
    ]);
});

test.each([
    [
        "stopped",
        [
            { command: "a", exit_code: 0 },
            { command: "b", exit_code: null },
        ],
        "Stopped · Ran 2 steps · 1 s",
    ],
    ["failed", [{ command: "a", exit_code: 1 }], "Failed · Ran 1 step · 0 s"],
    [
        "got past",
        [
            { command: "a", exit_code: 1 },
            { command: "b", exit_code: 0 },
        ],
        "Ran 2 steps · 1 step failed · 1 s",
    ],
    [
        "refused, then failed",
        [
            { command: "a", exit_code: 1, denied: true },
            { command: "b", exit_code: 1 },
        ],
        "Last step failed · Ran 2 steps · 1 earlier step refused · 1 s",
    ],
    ["said the word permission", [{ command: "a", exit_code: 0, denied: true }], "Ran 1 step · 0 s"],
])("a line of steps alone says how they ended: %s", (_how, runs, summary) => {
    const steps = runs.map((run, index) => ({ ...event(index + 1, "tool_output", run), ts: index * 1000 }));
    const rows = [{ key: "turn", kind: "turn", turn: assembleTurns(steps)[0] }];
    const [row] = groupSystemRows(rows, steps);
    const line = "events" in row ? row.events[0] : (row as unknown as { event: JournalEvent }).event;
    expect(line.payload.body).toBe(summary);
});

test("what ran when the operator stopped the agent is told as stopped, a later failure is not", () => {
    const user = (seq: number, body: string) => ({ ...event(seq, "text", { body }), sender: "user:alice" });
    const failed = (seq: number) => event(seq, "tool_output", { command: "check", exit_code: 1 });
    const turns = assembleTurns([user(1, "go"), user(2, "!esc"), failed(3), user(4, "again"), failed(5)]);
    expect(turns.flatMap(({ items }) => items)).toMatchObject([{ status: "stopped" }, { status: "failed" }]);
});

test.each([
    ["Could not deliver your message", true],
    ["Could not deliver your answer", true],
    ["The session couldn’t resume", true],
    ["That conversation can no longer be found or resumed", true],
    ["Could not carry on", false],
    ["Session ended (exit 1)", false],
    ["Spawn failed — timeout", false],
    ["Not delivered — this chat is muted.", false],
    [
        "Couldn’t deliver 1 queued message to this chat — it’s still in the room, and the agent can re-read it with agent_chat_read.",
        false,
    ],
])("only actionable failures stand alone: %s", (summary, expected) => {
    const e = event(1, "text", { notice: { kind: "error", summary } });
    expect(quietNoticeFailure(e)).toBe(true);
    expect(needsUser(e)).toBe(expected);
});

test("failed count counts occurrences, not just distinct expanded lines", () => {
    const events = [1, 2].map((seq) => event(seq, "text", { notice: { kind: "error", summary: "Bash failed" } }));
    expect(
        groupSystemRows(
            events.map((e) => ({ key: String(e.seq), kind: "event", event: e })),
            events,
        ),
    ).toMatchObject([{ kind: "systemGroup", failed: 2, events: [{ seq: 2, payload: { quietRepeat: 2 } }] }]);
});

test.each([true, false])("slow call reminders fold by call identity (ids: %s)", (ids) => {
    const slow = (seq: number, ts: number, elapsed: string, id: string) => ({
        ...event(seq, "text", {
            notice: {
                kind: "slow_tool",
                summary: `Read ${seq < 3 ? "running" : "STILL running"} (${elapsed})`,
                ...(seq < 3 ? { file: id + ".js" } : {}),
                ...(ids ? { tool_use_id: id } : {}),
            },
        }),
        ts,
    });
    const events = [
        slow(1, 60_000, "45s", "a"),
        slow(2, ids ? 65_000 : 240_000, "45s", "b"),
        slow(3, 140_000, "2m", "a"),
        slow(4, ids ? 150_000 : 320_000, "2m", "b"),
    ];
    const rows = events.map((event) => ({ key: String(event.seq), kind: "event", event }));
    expect(groupSystemRows(rows, events)).toMatchObject([
        {
            kind: "systemGroup",
            events: [
                { seq: 3, payload: { notice: { file: "a.js" } } },
                { seq: 4, payload: { notice: { file: "b.js" } } },
            ],
        },
    ]);
});

test("a lone failed update retains its failure count", () => {
    const e = event(1, "text", { notice: { kind: "error", summary: "Bash failed" } });
    expect(groupSystemRows([{ key: "1", kind: "event", event: e }], [e])).toMatchObject([
        { kind: "systemGroup", failed: 1 },
    ]);
});

test("reply cards interrupt a run even when styled like a quiet event", () => {
    const events = [
        event(1, "memory", { action: "saved" }),
        event(2, "item", { action: "commented", num: 12 }),
        event(3, "memory", { action: "saved" }),
    ];
    expect(
        groupSystemRows(
            events.map((event) => ({ key: String(event.seq), kind: "event", event })),
            events,
        ),
    ).toMatchObject(events.map((event) => ({ kind: "event", event })));
});

test("live summary is removed on tool completion or when the session stops", () => {
    const events = [
        event(1, "text", { notice: { kind: "slow_tool", summary: "Bash running (45s)" } }),
        event(2, "text", { notice: { kind: "routine", summary: "Routine session-health" } }),
    ];
    const rows = events.map((event) => ({ key: String(event.seq), kind: "event", event }));
    expect(groupSystemRows(rows, events, true)[0]).toMatchObject({ live: { seq: 1 } });
    expect(groupSystemRows(rows, events, false)[0]).toMatchObject({ live: undefined });
    expect(groupSystemRows(rows, [...events, event(3, "tool_output", {})], true)[0]).toMatchObject({ live: undefined });
});

test("a reminder without a description retains the original call description", () => {
    const events = [
        event(1, "text", {
            notice: {
                kind: "slow_tool",
                summary: "Bash running · 45s",
                tool_use_id: "call-a",
                description: "Running the tests",
            },
        }),
        event(2, "text", { notice: { kind: "slow_tool", summary: "Bash STILL running (2m)", tool_use_id: "call-a" } }),
    ];
    expect(
        groupSystemRows(
            events.map((event) => ({ key: String(event.seq), kind: "event", event })),
            events,
            true,
        ),
    ).toMatchObject([
        {
            kind: "systemGroup",
            events: [{ seq: 2, payload: { notice: { description: "Running the tests" } } }],
            live: { seq: 2, payload: { notice: { description: "Running the tests" } } },
        },
    ]);
});

describe.each([true, false])("slow file reminders (ids: %s)", (ids) => {
    test.each([
        ["/example/src/index.js", undefined, undefined, undefined, "Reading index.js"],
        [undefined, "example\\index.js", undefined, undefined, "Reading index.js"],
        [undefined, undefined, undefined, undefined, "Reading a file"],
        ["index.js", "   ", undefined, undefined, "Reading index.js"],
        ["index.js", "release.md", undefined, undefined, "Reading release.md"],
        ["/example/src/index.js", undefined, "Reviewing the release", undefined, "Reviewing the release"],
        ["index.js", undefined, undefined, "Reviewing the release", "Reviewing the release"],
        [undefined, "index.js", "Reviewing the release", undefined, "Reviewing the release"],
    ])("fold file %p then %p, description %p then %p", (firstFile, lastFile, firstDesc, lastDesc, label) => {
        const slow = (seq: number, ts: number, elapsed: string, file?: string, description?: string) => ({
            ...event(seq, "text", {
                notice: {
                    kind: "slow_tool",
                    summary: `Read still running (${elapsed})`,
                    ...(ids ? { tool_use_id: "read-a" } : {}),
                    file,
                    description,
                },
            }),
            ts,
        });
        const events = [slow(1, 45_000, "45s", firstFile, firstDesc), slow(2, 120_000, "2m", lastFile, lastDesc)];
        const rows = events.map((event) => ({ key: String(event.seq), kind: "event", event }));
        const result = groupSystemRows(rows, events, true);
        expect(result).toMatchObject([{ kind: "systemGroup", events: [{ seq: 2 }], live: { seq: 2 } }]);
        const group = result[0];
        if (group.kind !== "systemGroup" || !("events" in group)) throw new Error("Expected a system group");
        expect(runningLabel(group.events[0])).toBe(label + " · 2 min");
        expect(runningLabel(group.live!)).toBe(label + " · 2 min");
        // A description can mask the file label, but must not discard its metadata.
        if (firstDesc || lastDesc) expect(slowTool(group.events[0])?.file).toBe("index.js");
    });
});

test("fallback matches within 90 seconds but leaves later same-tool calls distinct", () => {
    const events = [0, 90_000, 180_001].map((start, i) => ({
        ...event(i + 1, "text", { notice: { kind: "slow_tool", summary: "Bash running (45s)" } }),
        ts: start + 45_000,
    }));
    expect(
        groupSystemRows(
            events.map((event) => ({ key: String(event.seq), kind: "event", event })),
            events,
        ),
    ).toMatchObject([{ kind: "systemGroup", events: [{ seq: 2 }, { seq: 3 }] }]);
});

test("the coordinator switch notice and a writer-conflict error are quiet system lines", () => {
    const coord = event(1, "text", {
        body: "🧭 This chat is now the Coordinator — restarting the session to apply it (history preserved).",
    });
    const writer = event(2, "text", { body: "⚠️ thread 0199-abcd already has an active writer" });
    expect(quietSystemEvent(coord)).toBe(true);
    expect(quietNoticeFailure(coord)).toBe(false);
    expect(quietSystemEvent(writer)).toBe(true);
    expect(quietNoticeFailure(writer)).toBe(true);
});

test("a card moved into the collapsed line does not change who the turn is taken to belong to", () => {
    const question = { ...event(1, "text", { body: "Question" }), sender: "user:alice" };
    const moved = event(2, "text", {
        body: "Dog · Approved",
        quietDone: true,
        notice: { kind: "spawn", summary: "Dog · Approved" },
    });
    const answer = event(3, "text", { body: "Answer" });
    expect(coordinatorQuiet([question, moved, answer], "alice").events.map((row) => row.seq)).toContain(3);
});
