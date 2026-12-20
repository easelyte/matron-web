/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { quietCuts } from "../new/chats/quiet-cuts";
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
