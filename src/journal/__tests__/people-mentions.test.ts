/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    completePeopleMentions,
    editMentions,
    messageMentions,
    mentionQuery,
    namesPerson,
    trimMentions,
} from "../people-mentions";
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

test("finds a typed agent name with either apostrophe", () => {
    const agent = { ref: "pa_test", name: "sam's agent" };
    for (const typed of ["@sam's agent", "@Sam’s agent"]) {
        expect(completePeopleMentions(`${typed} hi`, [], agent)).toEqual([
            { kind: "agent", ref: "pa_test", start: 0, len: typed.length },
        ]);
    }
    expect(completePeopleMentions("@sams agent hi", [], agent)).toEqual([]);
});

test("fills complete typed agent mentions without treating addresses, longer words or links as calls", () => {
    const body =
        "  😀 @oPuS, @Opus2 name@Opus https://test.example/@Opus https://test.example/#@Opus [@Opus](https://test.example) (@Opus)";
    const spans = completePeopleMentions(body, [], { ref: "pa_test", name: "Opus" });
    expect(spans.map((span) => body.trim().slice(span.start, span.start + span.len))).toEqual(["@oPuS", "@Opus"]);
    expect(spans.map((span) => span.start)).toEqual([3, body.trim().lastIndexOf("@Opus")]);
});

test("obeys explicit spans and matches multiword names", () => {
    expect(completePeopleMentions("@Agent Smith!", [], { ref: "pa_test", name: "Agent Smith" })).toEqual([
        { kind: "agent", ref: "pa_test", start: 0, len: 12 },
    ]);
    const person = { kind: "person" as const, ref: "peer", start: 0, len: 12 };
    expect(completePeopleMentions("@Agent Smith!", [person], { ref: "pa_test", name: "Agent Smith" })).toEqual([
        person,
    ]);
});

test("recognizes a mention after punctuation and excludes an address in a mail link", () => {
    expect(completePeopleMentions("Ask:@Opus mailto:@Opus", [], { ref: "pa_test", name: "Opus" })).toEqual([
        { kind: "agent", ref: "pa_test", start: 4, len: 5 },
    ]);
});

test("a person is called by their full name after @, and their agent is not them", () => {
    const calls = (text: string) => namesPerson(text, "Priya", ["Claude", "Priya's agent"]);
    for (const text of ["@Priya", "hi @priya, look", "@Priya's right", "@Priya’s agent and @Priya"])
        expect([text, calls(text)]).toEqual([text, true]);
    for (const text of ["Priya", "@Pri", "@Priyanka", "sam@priya", "@Priya's agent", "@priya’s agent, hi", "@Claude"])
        expect([text, calls(text)]).toEqual([text, false]);
    expect(namesPerson("@Priya Shah hi", "Priya Shah", [])).toBe(true);
    expect(namesPerson("@Priya hi", "Priya Shah", [])).toBe(false);
});
