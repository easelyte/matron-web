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

test("a transcript with nothing to cut is returned as is", () => {
    const rows = [ev("text", { body: "Hi" })];
    expect(quietCuts(rows)).toBe(rows);
});
