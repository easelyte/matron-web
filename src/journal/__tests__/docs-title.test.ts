/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { cleanTitle, joinTitle, splitTitle, type Titled } from "../new/docs/title";
import { mergeTitled } from "../new/docs/editor/versions";

it.each([
    ["Plan", "# Plan\n\nCake", "# Plan\n"],
    ["Plan", "## **plan** ##\r\nCake", "## **plan** ##\r\n"],
    ["Plan", "\nPlan\n====\nCake", "\nPlan\n====\n"],
    ["Plan", "# Plan", "# Plan"],
    // The line under it is a divider.
    ["Plan", "# Plan\n---\n\nCake", "# Plan\n"],
    ["A *b* [c]", "# A \\*b\\* \\[c\\]\n", "# A \\*b\\* \\[c\\]\n"],
    ["Plan", "# Plans\n", ""],
    ["Plan", "Plan\n\nCake", ""],
    ["Plan", "### Plan\n", ""],
    ["Plan", "Cake\n\n# Plan\n", ""],
    ["Plan", "", ""],
    [undefined, "# Plan\n", ""],
])("finds the heading that says the title %s: %j", (title, markdown, line) => {
    expect(splitTitle({ title, markdown })).toEqual({ line, body: markdown.slice(line.length) });
    expect(joinTitle(line, markdown.slice(line.length), title)).toBe(markdown);
});

it.each(["Party", "Cake & *tea* #1", "a_b_c <x> [y](z) `w` \\ |", "1. one", "- - -"])(
    "writes a new title so that it reads back as itself: %s",
    (title) => {
        const { line, body } = splitTitle({ title: "Plan", markdown: "# Plan\n\nCake\n" });
        const markdown = joinTitle(line, body, title);
        expect(splitTitle({ title, markdown }).body).toBe("\nCake\n");
    },
);

it("keeps the first words apart from a heading that ends the text", () => {
    expect(joinTitle("# Plan", "Cake", "Plan")).toBe("# Plan\n\nCake");
});

it("takes what the journal takes for a title", () => {
    expect(cleanTitle("  The\n big\tday ")).toBe("The big day");
    expect(cleanTitle(" ")).toBe("Untitled");
    expect(Array.from(cleanTitle("🎂".repeat(130)))).toHaveLength(120);
});

describe("two people", () => {
    const doc = (title: string, heading: string, rest = "Cake\n"): Titled => ({
        title,
        markdown: (heading && `# ${heading}\n\n`) + rest,
    });
    it.each([
        ["only they rename", doc("A", "A", "Tea\n"), doc("B", "B"), doc("B", "B", "Tea\n")],
        ["only I rename", doc("B", "B"), doc("A", "A", "Tea\n"), doc("B", "B", "Tea\n")],
        ["they change the heading alone", doc("A", "A", "Tea\n"), doc("A", "B"), doc("A", "B", "Tea\n")],
        ["they take the heading out", doc("A", "A", "Tea\n"), doc("A", ""), doc("A", "", "Tea\n")],
    ])("%s", (_, mine, next, both) => {
        expect(mergeTitled(doc("A", "A"), mine, next)).toEqual({ doc: both, asked: { lines: [] } });
    });
    it("both rename: the reader's stays, and they are asked", () => {
        const { doc: both, asked } = mergeTitled(doc("A", "A"), doc("B", "B"), doc("C", "C", "Tea\n"));
        expect(both).toEqual(doc("B", "B", "Tea\n"));
        expect(asked).toEqual({ lines: [], title: { theirs: "C" } });
    });
});
