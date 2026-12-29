/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { editMentions, messageMentions, mentionQuery, trimMentions } from "../people-mentions";
import type { PeopleMention } from "../types";

const agent: PeopleMention = { kind: "agent", ref: "pa_test", start: 3, len: 5 };
const person: PeopleMention = { kind: "person", ref: "peer", start: 13, len: 6 };
const body = "😀 @Opus and @Priya";

test("keeps two UTF-16 spans through an edit before them and trimming", () => {
    const edited = editMentions(body, "  " + body, [agent, person]);
    expect(edited.map((span) => span.start)).toEqual([5, 15]);
    expect(trimMentions("  " + body, edited)).toEqual([agent, person]);
    expect(messageMentions(body, [agent, person]).map(({ start, len }) => body.slice(start, start + len))).toEqual([
        "@Opus",
        "@Priya",
    ]);
});

test("drops an edited mention and shifts the second", () => {
    expect(editMentions(body, "😀 @O!pus and @Priya", [agent, person])).toEqual([{ ...person, start: 14 }]);
});

test("finds the query at the caret and ignores addresses and completed mentions", () => {
    expect(mentionQuery("😀 @Op extra", 6, [])).toEqual({ start: 3, text: "Op" });
    expect(mentionQuery("sam@north", 9, [])).toBeUndefined();
    expect(mentionQuery(body, 8, [agent])).toBeUndefined();
});

test("uses the edit selection to distinguish a repeated string inserted before a mention", () => {
    expect(editMentions("@Opus", "@Opus @Opus", [{ ...agent, start: 0 }], [0, 0])).toEqual([{ ...agent, start: 6 }]);
});
