/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { foldedAsk, quietCuts } from "../new/chats/quiet-cuts";
import type { AgentChatResolution } from "../agent-chat";
import type { JournalEvent } from "../types";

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

test("other item kinds, closing comments and notes stay", () => {
    const rows = [
        ev("item", { kind: "decision", action: "created" }),
        ev("item", { kind: "question", action: "closed" }),
        task({ action: "closed", comment: { body: "Thanks" } }),
        task({ action: "commented" }),
    ];
    expect(quietCuts(rows)).toEqual(rows);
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

    test("a started spawn folds and opens its room; declined and failed ones keep the card", () => {
        const outcome = (value: string) => new Map([["r1", { outcome: value, room_id: "!child" }]]);
        const started = foldedAsk(spawn, { ...none, spawnOutcomes: outcome("started") });
        expect(started).toEqual({ text: "Assistant · Dog · Started", roomId: "!child" });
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
        expect(foldedAsk(spawn, { ...base, childStatus: "running" })?.stopConvoId).toBe("child-1");
        expect(foldedAsk(spawn, { ...base, childStatus: "done" })?.stopConvoId).toBeUndefined();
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
        expect(foldedAsk(chat, resolved({ kind: "answered", approved: false }))).toBeUndefined();
        expect(foldedAsk(chat, resolved({ kind: "expired" }))).toBeUndefined();
    });

    test("a malformed request is left to its own notice", () => {
        expect(foldedAsk(ev("permission_request", { kind: "agent_spawn" }), none)).toBeUndefined();
    });
});
