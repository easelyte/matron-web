/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    collapseApproved,
    collapseItemReplies,
    finishedPermissions,
    finishedReminders,
    foldedAsk,
    quietCuts,
} from "../new/chats/quiet-cuts";
import { quietNoticeFailure } from "../new/chats/quiet-system";
import type { AgentChatResolution } from "../agent-chat";
import { foldItemCards } from "../tracker/cards";
import type { JournalEvent } from "../types";

import { trackerComment, trackerItem } from "./tracker-fixtures";

let seq = 0;
function ev(type: string, payload: JournalEvent["payload"] = {}): JournalEvent {
    seq += 1;
    return { seq, type, payload, convo_id: "c", sender: "agent:box-a", ts: seq };
}

test("milestones of both kinds are cut; messages stay", () => {
    const reply = ev("text", { body: "Done" });
    const rows = [ev("milestone", { kind: "progress" }), reply, ev("milestone", { kind: "user_input" })];
    expect(quietCuts(rows)).toEqual([reply]);
});

const task = (payload: JournalEvent["payload"]) => ev("item", { kind: "task", action: "created", ...payload });

test("task cards are cut unless they wait on the person", () => {
    const waiting = task({ awaiting: "user" });
    const rows = [task({}), task({ awaiting: "agent" }), task({ action: "closed", resolution: "done" }), waiting];
    expect(quietCuts(rows)).toEqual([waiting]);
});

test("a created task with unanswered item actions stays visible", () => {
    const row = task({ num: 7 });
    const item = trackerItem({ num: 7, kind: "task", awaiting: null, actions: ["Ship it"] });
    const cut = (comments: ReturnType<typeof trackerComment>[]) =>
        quietCuts([row], foldItemCards([row]), [row], new Map([[7, { item, comments }]]));

    expect(cut([])).toEqual([row]);
    expect(cut([trackerComment({ body: "Ship it" })])).toEqual([]);
});

test("other item kinds and replies survive the task cut", () => {
    const rows = [
        ev("item", { kind: "decision", action: "created" }),
        ev("item", { kind: "question", action: "closed" }),
        task({ action: "closed", comment: { body: "Thanks" } }),
        task({ action: "commented" }),
    ];
    expect(quietCuts(rows)).toEqual(rows);
});

test("tracker reply folding respects authorship and the latest item state", () => {
    const marker = (payload: JournalEvent["payload"]) =>
        task({ num: 7, item_id: "it_7", action: "commented", comment: { body: "Update" }, ...payload });
    const agent = { ...marker({ by: "agent" }), sender: "journal" };
    const user = { ...marker({ by: "user" }), sender: "journal", ts: 600_000 };
    const oldUser = { ...marker({}), sender: "user:alice" };
    const closed = { ...marker({ action: "closed", comment: { attachments: [{ name: "result.txt" }] } }), ts: 600_000 };
    const userClosed = { ...marker({ action: "closed", by: "user" }), ts: 1_200_000 };
    const contributor = { by: "agent", person: { name: "bob", via: "user" } };
    const sharedReply = marker(contributor);
    const sharedClose = marker({ ...contributor, action: "closed" });
    const reopened = { ...marker({ action: "reopened", awaiting: "user" }), ts: 1_200_000 };
    const details = new Map([[7, { item: trackerItem({ num: 7, awaiting: null }), comments: [] }]]);
    const fold = (events: JournalEvent[], all = events) =>
        collapseItemReplies(events, all, foldItemCards(all), details);

    expect(fold([agent, user, oldUser, closed, userClosed]).map((event) => event.payload.quietDone)).toEqual([
        true,
        undefined,
        undefined,
        true,
        undefined,
    ]);
    expect(fold([agent, closed, reopened])).toEqual([agent, closed, reopened]);
    expect(fold([marker({ awaiting: "user" })])[0].payload.quietDone).toBeUndefined();
    expect(fold([sharedReply, sharedClose])).toEqual([sharedReply, sharedClose]);
});

test("Quiet groups nearby item updates and keeps earlier questions, attachments, and live choices", () => {
    const item = trackerItem({ awaiting: "user" });
    const attachment = { blob_ref: "notes", name: "notes.txt", mime: "text/plain", size: 12 };
    const previous = trackerComment({ id: "earlier", author: "agent", body: "First draft." });
    const next = trackerComment({ id: "later", author: "agent", body: "Final draft." });
    const marker = (comment: typeof previous) =>
        task({ item_id: item.id, num: item.num, action: "commented", by: "agent", awaiting: "user", comment });
    const fold = (earlier: typeof previous, later = next, gap = 300_000, between?: JournalEvent) => {
        const first = marker(earlier);
        const last = { ...marker(later), ts: first.ts + gap };
        const rows = between
            ? [first, { ...between, seq: first.seq + 1, ts: first.ts + 1 }, { ...last, seq: last.seq + 1 }]
            : [first, last];
        const details = new Map([[item.num, { item, comments: [earlier, later] }]]);
        return collapseItemReplies(rows, rows, foldItemCards(rows), details).map((event) => event.payload.quietDone);
    };

    expect(fold(previous)).toEqual([true, undefined]);
    expect(fold(previous, next, 300_001)).toEqual([undefined, undefined]);
    for (const sender of ["user:alice", "agent:bob"]) {
        expect(fold(previous, next, 30_000, { ...ev("text", { body: "Checking the draft." }), sender })).toEqual([
            undefined,
            undefined,
            undefined,
        ]);
    }
    const question = { ...previous, body: "Which date should we use?" };
    expect(fold(question)).toEqual([undefined, undefined]);
    expect(fold(question, { ...next, body: `Final draft. ${question.body}` })).toEqual([true, undefined]);
    expect(fold({ ...previous, attachments: [attachment] })).toEqual([undefined, undefined]);
    expect(fold({ ...previous, attachments: [attachment] }, { ...next, attachments: [attachment] })).toEqual([
        true,
        undefined,
    ]);
    expect(fold({ ...previous, actions: ["Use the draft"] })).toEqual([undefined, undefined]);
});

test("Quiet discloses a recent close in its original state when the item reopens", () => {
    const item = trackerItem({ awaiting: "user" });
    const marker = { item_id: item.id, num: item.num, by: "agent" };
    const close = task({ ...marker, action: "closed", resolution: "done" });
    const reopen = task({ ...marker, action: "reopened", awaiting: "user" });
    const events = [close, reopen];
    const cards = foldItemCards(events);
    const details = new Map([[item.num, { item, comments: [] }]]);
    expect(cards.restated.get(close.seq)?.action).toBe("created");
    expect(collapseItemReplies(quietCuts(events, cards, events, details), events, cards, details)).toEqual([
        { ...close, payload: { ...close.payload, quietDone: true } },
        reopen,
    ]);
});

test.each(["task", "question"])("a closed %s without a comment enters the disclosure", (kind) => {
    const closed = task({ num: 7, kind, action: "closed", resolution: "done" });
    const waiting = task({ num: 8, kind, action: "closed", awaiting: "user" });
    const details = new Map([[7, { item: trackerItem({ num: 7, state: "closed", awaiting: null }), comments: [] }]]);
    const rows = [closed, waiting];
    const cards = foldItemCards(rows);
    const cut = quietCuts(rows, cards, rows, details);
    expect(collapseItemReplies(cut, rows, cards, details).map((row) => row.payload.quietDone)).toEqual([
        true,
        undefined,
    ]);
});

test("a task is judged by its item's latest state", () => {
    const reopened = task({});
    const waiting = task({ action: "closed", awaiting: "user" });
    const restated = new Map([
        [reopened.seq, { ...reopened.payload, awaiting: "user" }],
        [waiting.seq, { ...waiting.payload, action: "closed", awaiting: undefined }],
    ]);
    expect(quietCuts([reopened, waiting], { hidden: new Set(), restated })).toEqual([reopened]);
});

test("a transcript with nothing to cut is returned as is", () => {
    const rows = [ev("text", { body: "Hi" })];
    expect(quietCuts(rows)).toBe(rows);
});

test.each(["cancel", "edited", "expired"])("a queue release marked %s keeps its card", (action) => {
    const card = ev("prompt", {
        kind: "queued_release",
        prompt_id: "pr_1",
        items: [{ id: "pr_1::0", text: "Check the release" }],
    });
    const release = ev("prompt_reply", {
        kind: "queued_release",
        prompt_id: "pr_1",
        action,
        released: ["pr_1::0"],
    });
    expect(quietCuts([card], undefined, [card, release])).toEqual([card]);
});

describe("foldedAsk", () => {
    const none = { spawnOutcomes: new Map(), agentChatResolutions: new Map(), coordinatorDecisions: new Map() };
    const spawn = ev("permission_request", {
        kind: "agent_spawn",
        request_id: "r1",
        task: "Draw a dog.",
        topic: "Dog",
    });
    const chat = ev("permission_request", {
        kind: "agent_chat",
        request: "invite",
        room_id: "!room",
        from_device_id: 1,
        target_device_id: 2,
        from_name: "alice",
        topic: "Release",
    });
    const key = (e: JournalEvent) => `${e.convo_id}:${e.seq}`;
    const decision = (e: JournalEvent, approved: boolean) =>
        new Map([[key(e), { kind: "spawn" as const, approved, reason: "", askId: "r1" }]]);

    test("a spawn waiting on the person keeps its card", () => {
        expect(foldedAsk(spawn, none)).toBeUndefined();
    });

    test("a spawn approved by the Coordinator folds, a declined one does not", () => {
        expect(foldedAsk(spawn, { ...none, coordinatorDecisions: decision(spawn, true) })?.text).toBe(
            "Assistant · Dog · Approved",
        );
        expect(foldedAsk(spawn, { ...none, coordinatorDecisions: decision(spawn, false) })).toBeUndefined();
    });

    test("a spawn without a topic is named by its mission, else by a short start of its task", () => {
        const long =
            "Write a one-page brief for a three-photo shoot and save it in an editable document. Give each photo a job.";
        const text = (payload: JournalEvent["payload"]) => {
            const row = ev("permission_request", { kind: "agent_spawn", request_id: "r1", topic: "", ...payload });
            return foldedAsk(row, { ...none, coordinatorDecisions: decision(row, true) })?.text;
        };
        expect(text({ task: long, mission_title: "Shoot brief" })).toBe("Assistant · Shoot brief · Approved");
        expect(text({ task: long })).toBe(
            "Assistant · Write a one-page brief for a three-photo shoot and save it in an editable… · Approved",
        );
        expect(text({ task: "Draw a dog.\nThen a cat." })).toBe("Assistant · Draw a dog. · Approved");
        expect(text({ task: "x".repeat(200) })).toBe(`Assistant · ${"x".repeat(80)}… · Approved`);
    });

    test("a started spawn folds and opens its room; declined and failed ones keep the card", () => {
        const outcome = (value: string) => new Map([["r1", { outcome: value, room_id: "!child" }]]);
        const started = foldedAsk(spawn, { ...none, spawnOutcomes: outcome("started") });
        expect(started).toMatchObject({ text: "Assistant · Dog · Started", roomId: "!child", collapse: true });
        for (const value of ["declined", "failed", "expired", "other"]) {
            expect(foldedAsk(spawn, { ...none, spawnOutcomes: outcome(value) })).toBeUndefined();
        }
        // A failure after the Coordinator approved still shows.
        const both = { ...none, coordinatorDecisions: decision(spawn, true), spawnOutcomes: outcome("failed") };
        expect(foldedAsk(spawn, both)).toBeUndefined();
    });

    test("a helper that started and then failed unfolds; a running one keeps Stop chat on the line", () => {
        const started = new Map([["r1", { outcome: "started", room_id: "!child", child_convo_id: "child-1" }]]);
        const base = { ...none, spawnOutcomes: started, coordinatorDecisions: decision(spawn, true), canStop: true };
        expect(foldedAsk(spawn, { ...base, childStatus: "failed" })).toBeUndefined();
        // Running with Stop: its own line. Ended (or never stoppable): the collapsed background line.
        expect(foldedAsk(spawn, { ...base, childStatus: "running" })).toMatchObject({
            stopConvoId: "child-1",
            collapse: false,
        });
        expect(foldedAsk(spawn, { ...base, childStatus: "done" })).toMatchObject({ collapse: true });
        expect(foldedAsk(spawn, { ...base, childStatusOf: () => "stopped" })).toMatchObject({ collapse: true });
        expect(foldedAsk(spawn, { ...base, canStop: false })?.stopConvoId).toBeUndefined();
        // Stop is the Coordinator's approved sessions only.
        expect(foldedAsk(spawn, { ...base, coordinatorDecisions: new Map() })?.stopConvoId).toBeUndefined();
    });

    test("an agent chat folds once approved only", () => {
        const resolved = (value: AgentChatResolution) => ({
            ...none,
            agentChatResolutions: new Map([[key(chat), value]]),
        });
        expect(foldedAsk(chat, none)).toBeUndefined();
        expect(foldedAsk(chat, resolved({ kind: "answered", approved: true }))?.text).toBe(
            "alice · Release · Approved",
        );
        expect(foldedAsk(chat, resolved({ kind: "answered", approved: true }))?.collapse).toBe(true);
        expect(foldedAsk(chat, resolved({ kind: "answered", approved: false }))).toBeUndefined();
        expect(foldedAsk(chat, resolved({ kind: "expired" }))).toBeUndefined();
    });

    test("a malformed request is left to its own notice", () => {
        expect(foldedAsk(ev("permission_request", { kind: "agent_spawn" }), none)).toBeUndefined();
    });
});

test("permission folding uses replies from the same conversation and leaves other request cards alone", () => {
    const pending = ev("permission_request", { description: "Read release notes" });
    const otherCards = ["agent_chat", "agent_spawn", "mission_handover"].map((kind) =>
        ev("permission_request", { kind }),
    );
    const answered = new Map([
        [`other:${pending.seq}`, { choice: "Allow" }],
        ...otherCards.map((card): [string, { choice: string }] => [
            `${card.convo_id}:${card.seq}`,
            { choice: "Allow" },
        ]),
    ]);
    const cards = [pending, ...otherCards];
    expect(finishedPermissions(cards, answered)).toEqual(cards);
});

describe("finishedReminders", () => {
    const question = '⏰ The agent set itself reminder #5 — in 10 min (at 3pm): "Check the release".';
    const card = (extra: Partial<JournalEvent["payload"]> = {}) =>
        ev("prompt", { prompt_id: "timer_5_1700", question, options: [], ...extra });
    const note = (extra: Record<string, unknown> = {}, body = "Reminder status updated") =>
        ev("text", { body, notice: { kind: "reminder", summary: body, ...extra } });
    const run = (events: JournalEvent[], answered = new Map<string, unknown>()) =>
        finishedReminders(events, events, answered);

    test("a pending reminder keeps its card", () => {
        const reminder = card();
        expect(run([reminder])[0]).toBe(reminder);
    });

    test("a moved card is not read as a failure when its text mentions one", () => {
        const text = '⏰ The agent set itself reminder #5 — in 1h (at 3pm): "Check why CI failed".';
        const [line] = run([card({ question: text }), note({ reminder_ids: [5], reminder_event: "cancelled" })]);
        expect(line.payload.quietDone).toBe(true);
        expect(quietNoticeFailure(line)).toBe(false);
    });

    test("message text and legacy reminder notices never retire a pending reminder", () => {
        const reminder = card();
        for (const body of [
            "Cancelled timer #5",
            '⏰ Reminder #5 (set by the agent): "Check the release"',
            '⏰ Timer #5: sending "Check the release"',
            "Timer #5 fired, but could not resume",
        ]) {
            expect(run([reminder, ev("text", { body }), note({}, body)])[0]).toBe(reminder);
        }
    });

    test.each([{ reminder_event: "cancelled", reminder_ids: [6, 5], reminder_repeats: true }])(
        "a terminal reminder notice becomes a plain notice line (%j)",
        (fields) => {
            const reminder = card();
            const [line] = run([reminder, note(fields)]);
            expect(line.type).toBe("text");
            expect(line.seq).toBe(reminder.seq);
            expect(line.payload.quietDone).toBe(true);
            expect(line.payload.notice).toMatchObject({ kind: "reminder", summary: "Reminder: Check the release" });
        },
    );

    test.each([
        [undefined, false],
        [false, false],
        [false, true],
    ] as const)(
        "a terminal failure stays on the reminder card (repeats: %s, answered: %s)",
        (reminder_repeats, wasAnswered) => {
            const reminder = card();
            const failed = note(
                { reminder_event: "failed", reminder_ids: ["5"], reminder_repeats, failed: true },
                "Timer #5 could not resume this conversation",
            );
            const answered = new Map(wasAnswered ? [[`c:${reminder.seq}`, { choice: "timer:send:5" }]] : []);
            expect(run([reminder, failed], answered)[0]).toMatchObject({
                type: "prompt",
                seq: reminder.seq,
                payload: { quietReminderFailure: failed.payload.body },
            });
        },
    );

    test.each([
        { reminder_event: "sending", reminder_ids: [5], reminder_repeats: false },
        { reminder_event: "failed", reminder_ids: [5], reminder_repeats: true },
        { reminder_event: "failed", reminder_ids: [5], reminder_repeats: null },
        { reminder_event: "cancelled", reminder_ids: [6, 50] },
        { reminder_event: "cancelled", reminder_ids: "5" },
        { reminder_event: "cancelled" },
        { reminder_ids: [5] },
        { kind: "other", reminder_event: "cancelled", reminder_ids: [5] },
    ])("a non-matching or non-terminal notice keeps the card live (%j)", (fields) => {
        const reminder = card();
        expect(run([reminder, note(fields)])[0]).toBe(reminder);
    });

    test("retirement requires a later notice from the same conversation", () => {
        const fields = { reminder_event: "cancelled", reminder_ids: [5] };
        const earlier = note(fields);
        const reminder = card();
        const other = { ...note(fields), convo_id: "other" };
        expect(run([earlier, reminder, other])[1]).toBe(reminder);
    });

    test.each(["send", "cancel"])("a user's %s reply still finishes the reminder", (action) => {
        const reminder = card();
        const answered = new Map([[`${reminder.convo_id}:${reminder.seq}`, { choice: `timer:${action}:5` }]]);
        expect(run([reminder], answered)[0].payload.quietDone).toBe(true);
    });
});

describe("collapseApproved", () => {
    const none = { spawnOutcomes: new Map(), agentChatResolutions: new Map(), coordinatorDecisions: new Map() };
    const spawn = ev("permission_request", {
        kind: "agent_spawn",
        request_id: "r1",
        task: "Draw a dog.",
        topic: "Dog",
    });
    const key = `${spawn.convo_id}:${spawn.seq}`;
    const started = new Map([["r1", { outcome: "started", child_convo_id: "child-1" }]]);
    const coordinator = new Map([[key, { kind: "spawn" as const, approved: true, reason: "", askId: "r1" }]]);

    test("a finished approved spawn becomes a notice for the collapsed line; a running one stays", () => {
        const answers = { ...none, spawnOutcomes: started, coordinatorDecisions: coordinator };
        const [done] = collapseApproved([spawn], { ...answers, childStatusOf: () => "done" });
        expect(done.type).toBe("text");
        expect(done.payload.notice).toMatchObject({ kind: "spawn", summary: "Started a helper session: Dog" });
        expect(done.payload.body).toBe("Started a helper session: Dog\n\nDraw a dog.");
        expect(collapseApproved([spawn], { ...answers, childStatusOf: () => "running" })[0]).toBe(spawn);
        // Failed, waiting or declined keep their cards.
        expect(collapseApproved([spawn], { ...answers, childStatusOf: () => "failed" })[0]).toBe(spawn);
        expect(collapseApproved([spawn], none)[0]).toBe(spawn);
    });

    test("a spawn the person approved by tap has no Stop, so it collapses once it started", () => {
        const [line] = collapseApproved([spawn], { ...none, spawnOutcomes: started });
        expect(line.type).toBe("text");
    });
});

describe("collapsed asks", () => {
    const none = { spawnOutcomes: new Map(), agentChatResolutions: new Map(), coordinatorDecisions: new Map() };
    const spawn = ev("permission_request", {
        kind: "agent_spawn",
        request_id: "r1",
        task: "Draw a dog.",
        topic: "Dog",
    });
    const chat = ev("permission_request", {
        kind: "agent_chat",
        request: "invite",
        room_id: "!room",
        from_device_id: 1,
        target_device_id: 2,
        from_name: "alice",
        topic: "Release",
    });
    const key = (e: JournalEvent) => `${e.convo_id}:${e.seq}`;

    describe.each([
        ["declined", { kind: "answered", approved: false }],
        ["expired", { kind: "expired" }],
    ] as const)("durable %s outcomes", (outcome, resolution) => {
        const answers = {
            ...none,
            spawnOutcomes: new Map([["r1", { outcome }]]),
            agentChatResolutions: new Map([[key(chat), resolution]]),
        };
        const status = outcome === "declined" ? "Declined" : "Expired";
        test.each([
            ["helper request: Dog", spawn],
            ["chat request: Release", chat],
        ] as const)("fold the original %s with its status", (title, request) => {
            const [line] = collapseApproved([request], answers);
            expect(line.payload).toMatchObject({ quietDone: true, notice: { summary: `${status} ${title}` } });
            expect(collapseApproved([request], answers, false)).toEqual([request]);
        });
    });

    test("a collapsed spawn keeps an Open link to its room", () => {
        const outcomes = new Map([["r1", { outcome: "started", room_id: "!child" }]]);
        const [line] = collapseApproved([spawn], { ...none, spawnOutcomes: outcomes });
        expect(line.payload.quietOpen).toBe("!child");
    });

    test("the child's status is looked up by child id, else by room, as the full card does", () => {
        const byRoom = new Map([["r1", { outcome: "started", room_id: "!child" }]]);
        const asked: string[] = [];
        const answers = {
            ...none,
            spawnOutcomes: byRoom,
            childStatusOf: (id: string) => {
                asked.push(id);
                return "failed";
            },
        };
        expect(collapseApproved([spawn], answers)[0]).toBe(spawn);
        expect(asked).toEqual(["!child"]);
    });

    test("an agent chat is settled in the card's order: a Coordinator decision first, then the resolution", () => {
        const approved = { kind: "answered", approved: true } as const;
        const declinedByCoordinator = new Map([
            [key(chat), { kind: "chat" as const, approved: false, reason: "", askId: "x" }],
        ]);
        const resolutions = new Map<string, AgentChatResolution>([[key(chat), approved]]);
        // A decline by the Coordinator stays a decline, whatever a later close says.
        expect(
            foldedAsk(chat, {
                ...none,
                coordinatorDecisions: declinedByCoordinator,
                agentChatResolutions: resolutions,
            }),
        ).toBeUndefined();
        expect(foldedAsk(chat, { ...none, agentChatResolutions: resolutions })?.collapse).toBe(true);
    });
});
