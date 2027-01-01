/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { splitListItem } from "prosemirror-schema-list";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import type { Node } from "prosemirror-model";
import { markdownParser } from "../markdown-parser";
import { open, save } from "../new/docs/editor/bridge";
import { merge } from "../new/docs/editor/merge";
import { schema } from "../new/docs/editor/schema";
import { adopt, places } from "../new/docs/editor/sync";
import { offersFor } from "../new/docs/editor/offers";
import { withTheirs } from "../new/docs/editor/versions";
import { samples } from "./doc-editor-samples";

const parse = (text: string) => markdownParser.parse(text);
const read = (text: string, first?: number) => open(text, schema, parse, first);
const stateOf = (doc: Node) => EditorState.create({ doc });

/** Types over words a person sees, changing only the letters that differ. */
function retype(state: EditorState, from: string, to: string): EditorState {
    let tr: Transaction | undefined;
    state.doc.descendants((node, pos) => {
        if (tr || !node.isTextblock) return !tr;
        const at = node.textBetween(0, node.content.size, "", "\ufffc").lastIndexOf(from);
        if (at < 0) return true;
        tr = state.tr;
        let start = pos + 1 + at;
        from.split(" ").forEach((word, i) => {
            const next = to.split(" ")[i];
            if (word !== next) tr!.insertText(next, tr!.mapping.map(start), tr!.mapping.map(start + word.length));
            start += word.length + 1;
        });
        return false;
    });
    if (!tr) throw Error(`No ${from}`);
    return state.apply(tr);
}
const find = (doc: Node, words: string): number => {
    let at: number | undefined;
    doc.descendants((node, pos) => {
        if (at === undefined && node.isText && node.text!.includes(words))
            at = pos + node.text!.indexOf(words) + words.length;
    });
    if (at === undefined) throw Error(`No ${words}`);
    return at;
};
const typeAfter = (words: string, added: string) => (state: EditorState) =>
    state.apply(state.tr.insertText(added, find(state.doc, words)));
const addAfter = (words: string, added: string) => (state: EditorState) => {
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, find(state.doc, words))));
    splitListItem(schema.nodes.list_item)(state, (tr) => (state = state.apply(tr)));
    return state.apply(state.tr.insertText(added));
};
const drop = (words: string) => (state: EditorState) => {
    const at = state.doc.resolve(find(state.doc, words));
    let depth = at.depth;
    while (at.node(depth).type.name !== "list_item") depth--;
    return state.apply(state.tr.delete(at.before(depth), at.after(depth)));
};

describe("a document's text", () => {
    it.each(samples)("%s: opening and saving changes nothing", (_, markdown) => {
        const opened = read(markdown);
        opened.doc.check();
        // Built anew, so that what is compared is what blocks say and not whether they are the same object.
        const doc = schema.nodeFromJSON(opened.doc.toJSON());
        const elsewhere = schema.node("doc", null, [schema.node("paragraph")]);
        expect(save({ ...opened, doc: elsewhere }, doc, parse).markdown).toBe(markdown);
        expect(save(opened, doc, parse).markdown).toBe(markdown);
    });

    it.each(samples.filter(([, , change]) => change))(
        "%s: a changed word changes only itself",
        (_, markdown, change) => {
            const [from, to] = change!;
            const opened = read(markdown);
            const out = save(opened, retype(stateOf(opened.doc), from, to).doc, parse);
            const at = markdown.lastIndexOf(from);
            expect(out).toMatchObject({
                exact: true,
                markdown: markdown.slice(0, at) + to + markdown.slice(at + from.length),
            });
        },
    );
});

const nine = Array.from({ length: 8 }, (_, i) => `${i + 1}. n${i + 1}\n`).join("");
describe("the numbers of a list", () => {
    it.each<[string, string, (state: EditorState) => EditorState, string]>([
        ["added in the middle", "1. aa\n2. bb\n3. cc\n", addAfter("aa", "new"), "1. aa\n2. new\n3. bb\n4. cc\n"],
        ["added at the end", "1. aa\n2. bb\n", addAfter("bb", "new"), "1. aa\n2. bb\n3. new\n"],
        ["removed", "1. aa\n2. bb\n3. cc\n", drop("bb"), "1. aa\n2. cc\n"],
        ["the first removed", "1. aa\n2. bb\n3. cc\n", drop("aa"), "1. bb\n2. cc\n"],
        ["starts at 5", "5) aa\n6) bb\n", addAfter("aa", "new"), "5) aa\n6) new\n7) bb\n"],
        ["all ones", "1. aa\n1. bb\n1. cc\n", addAfter("aa", "new"), "1. aa\n1. new\n1. bb\n1. cc\n"],
        ["odd numbers, only a word changed", "1. aa\n2. bb\n7. cc\n", typeAfter("bb", "!"), "1. aa\n2. bb!\n7. cc\n"],
        ["odd numbers before stay", "1. aa\n4. bb\n5. cc\n", addAfter("bb", "new"), "1. aa\n4. bb\n5. new\n6. cc\n"],
        ["loose", "1. aa\n\n2. bb\n\n3. cc\n", addAfter("aa", "new"), "1. aa\n\n2. new\n\n3. bb\n\n4. cc\n"],
        [
            "9 becomes 10, with lines under it",
            nine + "9. n9\n\n   more\n\n   - sub\n10. n10\n",
            addAfter("n1", "new"),
            "1. n1\n2. new\n" +
                Array.from({ length: 7 }, (_, i) => `${i + 3}. n${i + 2}\n`).join("") +
                "10. n9\n\n    more\n\n    - sub\n11. n10\n",
        ],
        [
            "10 becomes 9",
            nine + "9. n9\n10. n10\n    - sub\n",
            drop("n2"),
            "1. n1\n" + Array.from({ length: 7 }, (_, i) => `${i + 2}. n${i + 3}\n`).join("") + "9. n10\n   - sub\n",
        ],
        [
            "another list stays",
            "1. aa\n2. bb\n\ntext\n\n3) xx\n3) yy\n9) zz\n",
            addAfter("aa", "new"),
            "1. aa\n2. new\n3. bb\n\ntext\n\n3) xx\n3) yy\n9) zz\n",
        ],
        ["in a quote", "> 1. aa\n> 2. bb\n", addAfter("aa", "new"), "> 1. aa\n> 2. new\n> 3. bb\n"],
        [
            "inside an item",
            "- x\n  1. aa\n  2. bb\n- y\n",
            addAfter("aa", "new"),
            "- x\n  1. aa\n  2. new\n  3. bb\n- y\n",
        ],
        ["Windows line ends", "1. aa\r\n2. bb\r\n", addAfter("aa", "new"), "1. aa\r\n2. new\r\n3. bb\r\n"],
    ])("%s", (_, markdown, change, wanted) => {
        const opened = read(markdown);
        expect(save(opened, change(stateOf(opened.doc)).doc, parse)).toMatchObject({ markdown: wanted, exact: true });
    });
});

const plan = `# Launch plan

We open on Monday 22 June.

## Before we open

- [x] Agree the menu
- [ ] Send the invitations
- [ ] Print the posters

## Who does what

| What | Who |
| --- | --- |
| Photos | Priya |
| Posters | Sam |

Doors open at 8.
`;
const swap = (from: string, to: string) => {
    expect(plan).toContain(from);
    return plan.replace(from, to);
};

describe("two people's changes", () => {
    it("takes both where they are on different lines", () => {
        const mine = swap("Monday 22 June", "Tuesday 23 June");
        const theirs = swap("Doors open at 8.", "Doors open at 9.").replace(
            "| Posters | Sam |",
            "| Posters | Sam |\n| Music | Priya |",
        );
        expect(merge(plan, mine, theirs)).toEqual({
            text: theirs.replace("Monday 22 June", "Tuesday 23 June"),
            clashes: [],
        });
    });

    it("takes both on neighbouring lines, and the same change once", () => {
        const mine = swap("- [ ] Send the invitations", "- [x] Send the invitations").replace("8.", "9.");
        const theirs = swap("- [ ] Print the posters", "- [x] Print the posters").replace("8.", "9.");
        const { text, clashes } = merge(plan, mine, theirs);
        expect(clashes).toEqual([]);
        expect(text).toBe(plan.replace("[ ] Send", "[x] Send").replace("[ ] Print", "[x] Print").replace("8.", "9."));
    });

    it("keeps mine on the same line and says what theirs was", () => {
        const { text, clashes } = merge(plan, swap("at 8.", "at 9."), swap("at 8.", "at 10."));
        expect(text).toBe(swap("at 8.", "at 9."));
        expect(clashes).toMatchObject([
            { at: plan.split("\n").indexOf("Doors open at 8."), size: 1, theirs: ["Doors open at 10."] },
        ]);
    });

    it("keeps two new paragraphs apart and two new items together", () => {
        const both = merge("One.\n", "One.\n\nMine.\n", "One.\n\nTheirs.\n");
        expect(both).toEqual({ text: "One.\n\nMine.\n\nTheirs.\n", clashes: [] });
        expect(merge("- a\n", "- a\n- mine\n", "- a\n- theirs\n").text).toBe("- a\n- mine\n- theirs\n");
    });

    it("puts no empty line between neighbouring lines, in code or in a paragraph", () => {
        const code = "```\none\ntwo\nthree\n```\n";
        const both = merge(code, code.replace("one", "one, mine"), code.replace("two", "two, theirs"));
        expect(both).toEqual({ text: "```\none, mine\ntwo, theirs\nthree\n```\n", clashes: [] });
        const words = "One line,\nthe next line,\nand the last.\n";
        expect(merge(words, words.replace("One", "My"), words.replace("the next", "their")).text).toBe(
            "My line,\ntheir line,\nand the last.\n",
        );
        const lines = merge(code, code.replace("two\n", "two\nmine\n"), code.replace("two\n", "two\ntheirs\n"));
        expect(lines.text).toBe("```\none\ntwo\nmine\ntheirs\nthree\n```\n");
    });

    it("says so when one took out what the other changed", () => {
        const line = "Doors open at 8.\n";
        const gone = merge(plan, swap(line, ""), swap("at 8.", "at 9."));
        expect(gone.text).toBe(swap(line, ""));
        expect(gone.clashes).toMatchObject([{ size: 0, theirs: ["Doors open at 9."] }]);
        expect(merge(plan, swap("at 8.", "at 9."), swap(line, "")).clashes).toMatchObject([{ size: 1, theirs: [] }]);
    });
});

/** What the engine does when a newer version arrives while the page is open. */
function newer(state: EditorState, source: ReturnType<typeof read>, base: string, theirs: string) {
    const mine = save(source, state.doc, parse).markdown;
    const { text, clashes } = merge(base, mine, theirs);
    const next = read(text, source.next);
    const tr = adopt(state, next);
    return { state: state.apply(tr), next, text, clashes, tr };
}
const caretAt = (state: EditorState, words: string) =>
    state.apply(state.tr.setSelection(TextSelection.create(state.doc, find(state.doc, words))));

describe("a newer version in an open page", () => {
    it("comes in around the caret and leaves the other blocks alone", () => {
        const source = read(plan);
        let state = caretAt(stateOf(source.doc), "Monday");
        state = state.apply(state.tr.insertText(" morning"));
        const heading = state.doc.child(2);
        const theirs = swap("Doors open at 8.", "Doors open at 9.").replace(
            "- [ ] Print",
            "- [ ] Fold the napkins\n- [x] Print",
        );
        const out = newer(state, source, plan, theirs);
        const { $from } = out.state.selection;
        expect($from.parent.textBetween(0, $from.parentOffset)).toBe("We open on Monday morning");
        expect(out.state.doc.child(2)).toBe(heading);
        expect(save(out.next, out.state.doc, parse)).toMatchObject({ markdown: out.text, exact: true });
        expect(out.text).toBe(theirs.replace("Monday", "Monday morning"));
        // What is typed afterwards still changes only its own words.
        const typed = typeAfter("Fold the napkins", ", all of them")(out.state);
        expect(save(out.next, typed.doc, parse).markdown).toBe(
            out.text.replace("Fold the napkins", "Fold the napkins, all of them"),
        );
    });

    it("keeps an empty line that was only just made", () => {
        const source = read("One.\n\nTwo.\n");
        let state = caretAt(stateOf(source.doc), "One.");
        state = state.apply(state.tr.split(state.selection.from));
        const out = newer(state, source, "One.\n\nTwo.\n", "One.\n\nTwo, changed.\n\nThree.\n");
        expect(out.state.doc.children.map((node) => node.textContent)).toEqual(["One.", "", "Two, changed.", "Three."]);
        expect(out.state.selection.$from.parent.textContent).toBe("");
    });

    it("finds a line both changed, and puts the other's words in when asked", () => {
        const source = read(plan);
        const state = typeAfter("Send the invitations", " by post")(stateOf(source.doc));
        const theirs = swap("Send the invitations", "Send the invitations on Friday");
        const out = newer(state, source, plan, theirs);
        const [offer] = offersFor(out.state.doc, out.next, out.clashes);
        expect(out.state.doc.textBetween(offer.from, offer.to)).toBe("Send the invitations by post");
        const mine = { markdown: save(out.next, out.state.doc, parse).markdown };
        expect(withTheirs(mine, { lines: out.clashes }, offer.id).doc.markdown).toBe(theirs);
    });

    // Every pair of small changes a few lines apart: nothing is lost and the page says what the text says.
    it("agrees with the text whatever two people change", () => {
        let seed = 7;
        const pick = (count: number) => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return Math.floor((seed / 2147483648) * count);
        };
        const scribble = (text: string, word: string) => {
            const lines = text.split("\n");
            for (let i = 0; i <= pick(3); i++) {
                const at = pick(lines.length);
                if (lines[at] === undefined) break;
                const kind = pick(4);
                if (kind === 0 && lines[at].trim() && !/^[|#]/.test(lines[at])) lines.splice(at, 1);
                else if (kind === 1) lines.splice(at, 0, "", `${word} new ${i}`, "");
                else if (/[a-z]$/.test(lines[at])) lines[at] += ` ${word}`;
                else if (/^- /.test(lines[at])) lines.splice(at, 0, `- [ ] ${word} item`);
            }
            return lines.join("\n");
        };
        for (const [, sample] of samples.filter(([, text]) => !text.includes("\r")).concat([["plan", plan, null]]))
            for (let run = 0; run < 12; run++) {
                const mine = scribble(sample, "mine");
                const theirs = scribble(sample, "theirs");
                const source = read(sample);
                const local = read(mine, source.next);
                const state = stateOf(source.doc);
                const open = state.apply(adopt(state, local));
                const out = newer(open, local, sample, theirs);
                out.state.doc.check();
                expect(places(out.state.doc, out.next)).toBeDefined();
                expect(out.tr.getMeta("whole")).toBeUndefined();
                expect(save(out.next, out.state.doc, parse).markdown).toBe(out.text);
                // Nobody's new words go missing: they are in the page or in the offer under it.
                const kept = out.text + out.clashes.map((clash) => clash.theirs.join("\n")).join("\n");
                if (mine.includes("mine new 0")) expect(out.text).toContain("mine new 0");
                if (theirs.includes("theirs new 0")) expect(kept).toContain("theirs new 0");
            }
    });
});
