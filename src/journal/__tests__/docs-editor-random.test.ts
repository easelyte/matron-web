/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    baseKeymap,
    deleteSelection,
    joinBackward,
    lift,
    setBlockType,
    splitBlock,
    toggleMark,
    wrapIn,
} from "prosemirror-commands";
import { history, undo } from "prosemirror-history";
import type { Node, ResolvedPos } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { EditorState, TextSelection, type Command } from "prosemirror-state";
import { addColumnAfter, addRowAfter, deleteRow, tableEditing } from "prosemirror-tables";
import { markdownParser } from "../markdown-parser";
import { open, save } from "../new/docs/editor/bridge";
import { listKeys, listPlugins } from "../new/docs/editor/lists";
import { schema } from "../new/docs/editor/schema";
import { samples } from "./doc-editor-samples";

const { nodes: n, marks: m } = schema;
const parse = (text: string) => markdownParser.parse(text);

function dice(seed: number) {
    return (count: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return Math.floor((seed / 2147483648) * count);
    };
}
const cellOf = ($pos: ResolvedPos) => {
    for (let depth = $pos.depth; depth; depth--)
        if ($pos.node(depth).type.name.startsWith("table_")) return $pos.before(depth);
    return -1;
};
/** Chooses some words, as a finger would: never half a table. */
function select(state: EditorState, from: number, to: number): EditorState {
    state = state.apply(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))));
    const { $from, $to } = state.selection;
    return cellOf($from) === cellOf($to) ? state : state.apply(state.tr.setSelection(TextSelection.near($from)));
}

const words = [
    "hello",
    "a * b",
    "snake_case",
    "# no",
    "- x",
    "1. y",
    "<b>",
    "50% & more",
    "[x]",
    "`tick`",
    "a|b",
    "~~",
].concat(["https://example.com/z", "\\", "안녕", "**", "end. "]);
const outsideLists =
    (command: Command): Command =>
    (state, dispatch) => {
        let listed = false;
        state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
            listed ||= node.type === n.list_item;
        });
        return !listed && command(state, dispatch);
    };
const actions = (pick: (count: number) => number): Command[] => [
    (state, dispatch) => (dispatch?.(state.tr.insertText(words[pick(words.length)])), true),
    deleteSelection,
    toggleMark(m.strong),
    toggleMark(m.em),
    toggleMark(m.code),
    toggleMark(m.strike),
    toggleMark(m.link, { href: "https://example.com/n" }),
    outsideLists(setBlockType(n.heading, { level: 2 })),
    setBlockType(n.paragraph),
    outsideLists(setBlockType(n.code_block)),
    outsideLists(wrapIn(n.blockquote)),
    splitBlock,
    joinBackward,
    lift,
    splitListItem(n.list_item),
    sinkListItem(n.list_item),
    liftListItem(n.list_item),
    wrapInList(n.bullet_list),
    wrapInList(n.ordered_list),
    (state, dispatch) => cellOf(state.selection.$from) >= 0 && addRowAfter(state, dispatch),
    (state, dispatch) => cellOf(state.selection.$from) >= 0 && addColumnAfter(state, dispatch),
    (state, dispatch) => cellOf(state.selection.$from) >= 0 && deleteRow(state, dispatch),
    (state, dispatch) => (dispatch?.(state.tr.replaceSelectionWith(n.hard_break.create())), true),
];

it("saves what the page says after any few changes, or admits it could not", () => {
    const pick = dice(1);
    const list = actions(pick);
    let [runs, exact] = [0, 0];
    for (const [, markdown] of samples)
        for (let run = 0; run < 40; run++) {
            const opened = open(markdown, schema, parse);
            let state = EditorState.create({ doc: opened.doc, plugins: [tableEditing()] });
            for (let step = 0, count = 1 + pick(3); step < count; step++) {
                const from = pick(state.doc.content.size + 1);
                state = select(state, from, Math.min(state.doc.content.size, from + pick(12)));
                list[pick(list.length)](state, (tr) => (state = state.apply(tr)));
            }
            if (state.doc.eq(opened.doc)) continue;
            runs++;
            const out = save(opened, state.doc, parse);
            if (out.exact) exact++;
            // What nobody touched stands in the file as it was.
            let at = 0;
            state.doc.forEach((node) => {
                const src = opened.doc.children.includes(node) ? opened.table.get(node.attrs.s)! : undefined;
                if (!src) return;
                const raw = markdown.slice(src.from, src.to);
                at = out.markdown.indexOf(raw, at);
                expect(at).toBeGreaterThanOrEqual(0);
                at += raw.length;
            });
        }
    expect(runs).toBeGreaterThan(1500);
    // The rest is not saved by itself (the page offers the Markdown instead).
    expect(exact / runs).toBeGreaterThan(0.98);
});

const lists = [
    "- one\n- two\n- three\n",
    "1. one\n2. two\n3. three\n",
    "- [x] one\n- [ ] two\n",
    "- one\n  - in\n    - deep\n  - more\n- two\n",
    "text\n\n1. one\n   - in\n   - on\n2. two\n\n   second\n3. three\n\nend\n",
    "* a\n* b\n\n- c\n- d\n",
    "- one\n\n  more\n\n- two\n\ntext\n\n- three\n",
    "> - one\n> - two\n\nafter\n",
    "7. a\n8. b\n9. c\n10. d\n    - e\n",
];
const letters = (doc: Node) => doc.textBetween(0, doc.content.size, "", "").replace(/\s/g, "");

it("keeps every word in lists through Enter, Backspace, Delete and Undo", () => {
    const pick = dice(9);
    let clock = Date.now() + 1e9;
    let runs = 0;
    for (const markdown of lists)
        for (let run = 0; run < 150; run++) {
            const opened = open(markdown, schema, parse);
            let state = EditorState.create({
                doc: opened.doc,
                plugins: [history(), ...listPlugins(), tableEditing()],
            });
            for (let step = 0, count = 1 + pick(5); step < count; step++) {
                const from = pick(state.doc.content.size + 1);
                state = select(state, from, pick(4) ? from : Math.min(state.doc.content.size, from + pick(14)));
                const was = state;
                const key = ["Enter", "Backspace", "Delete", "w"][pick(4)];
                // Far apart in time, so that each step is undone alone.
                const go = (tr: typeof state.tr) => (state = state.apply(tr.setTime((clock += 5000))));
                if (key === "w") go(state.tr.insertText("w"));
                else if (!listKeys[key](state, go)) baseKeymap[key](state, go);
                if (state.doc.eq(was.doc)) continue;
                state.doc.check();
                if (key !== "w" && was.selection.empty) expect(letters(state.doc)).toBe(letters(was.doc));
                let back = state;
                undo(state, (tr) => (back = state.apply(tr)));
                expect(back.doc.eq(was.doc)).toBe(true);
            }
            if (state.doc.eq(opened.doc)) continue;
            runs++;
            expect(save(opened, state.doc, parse).exact).toBe(true);
        }
    expect(runs).toBeGreaterThan(800);
});
