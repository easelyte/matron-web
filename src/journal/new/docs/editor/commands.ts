/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { MarkType, Node } from "prosemirror-model";
import { liftListItem, sinkListItem, wrapInList } from "prosemirror-schema-list";
import { Selection, TextSelection, type Command, type EditorState } from "prosemirror-state";
import { addRowAfter, deleteRow, goToNextCell } from "prosemirror-tables";
import { schema } from "./schema";

const { nodes: n, marks: m } = schema;

/** The nearest node of one kind around the caret. */
export function around({ selection: { $from } }: EditorState, name: string) {
    for (let depth = $from.depth; depth; depth--)
        if ($from.node(depth).type.name === name)
            return { node: $from.node(depth), pos: $from.before(depth), depth, index: $from.index(depth - 1) };
}
export function item(state: EditorState) {
    const found = around(state, "list_item");
    return found && { ...found, list: state.selection.$from.node(found.depth - 1).type };
}
export const inCode = (state: EditorState) => state.selection.$from.parent.type === n.code_block;

const list =
    (type: "bullet_list" | "ordered_list", checked: boolean | null): Command =>
    (state, dispatch, view) => {
        const now = item(state);
        if (now && now.list === n[type] && (now.node.attrs.checked === null) === (checked === null))
            return liftListItem(n.list_item)(state, dispatch);
        if (now) {
            const at = state.doc.resolve(now.pos);
            const tr = state.tr;
            if (at.parent.type !== n[type]) tr.setNodeMarkup(at.before(), n[type]);
            dispatch?.(tr.setNodeMarkup(now.pos, null, { ...now.node.attrs, checked }));
            return true;
        }
        if (!wrapInList(n[type])(state, dispatch)) return false;
        const made = checked !== null && view && item(view.state);
        if (made) view.dispatch(view.state.tr.setNodeMarkup(made.pos, null, { ...made.node.attrs, checked }));
        return true;
    };

/** A heading or quote starts on its own line, never inside a list item: Markdown reads those badly. */
const plain =
    (command: Command): Command =>
    (state, dispatch, view) => {
        if (!item(state)) return command(state, dispatch, view);
        if (!liftListItem(n.list_item)(state, dispatch)) return false;
        return view ? plain(command)(view.state, view.dispatch, view) : true;
    };

/** A table or a divider takes the place of an empty line, or stands under the line the caret is in. */
const insert =
    (made: () => Node, inside: boolean): Command =>
    (state, dispatch) => {
        const { $from } = state.selection;
        const line = $from.node(1);
        const tr = state.tr;
        let at = $from.after(1);
        if (line.type === n.paragraph && !line.content.size) {
            at = $from.before(1);
            tr.delete(at, $from.after(1));
        }
        const node = made();
        tr.insert(at, node);
        const after = at + node.nodeSize;
        if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, n.paragraph.create());
        tr.setSelection(Selection.near(tr.doc.resolve(inside ? at + 3 : after + 1)));
        dispatch?.(tr.scrollIntoView());
        return true;
    };
const row = (type: "table_header" | "table_cell") => n.table_row.create(null, [n[type].create(), n[type].create()]);

/** Enter in a table goes down a row, makes one at the end, and leaves the table from an empty last row. */
export const enterTable: Command = (state, dispatch, view) => {
    const now = around(state, "table_row");
    const table = around(state, "table");
    if (!now || !table) return false;
    const last = now.index === table.node.childCount - 1;
    if (last && now.index && !now.node.children.some((cell) => cell.childCount)) {
        deleteRow(state, (tr) => {
            const after = tr.mapping.map(table.pos + table.node.nodeSize);
            if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, n.paragraph.create());
            dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView());
        });
        return true;
    }
    if (last) addRowAfter(state, dispatch);
    if (!view) return true;
    const { doc, tr } = view.state;
    const next = doc.resolve(now.pos + doc.nodeAt(now.pos)!.nodeSize);
    const cells = next.nodeAfter!.children;
    const column = last ? 0 : Math.min(state.selection.$from.index(now.depth), cells.length - 1);
    const pos = cells.slice(0, column).reduce((sum, cell) => sum + cell.nodeSize, next.pos + 1);
    view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(pos + 1))).scrollIntoView());
    return true;
};
/** Tab goes to the next cell, and makes a row after the last one. */
const nextCell: Command = (state, dispatch, view) => {
    if (goToNextCell(1)(state, dispatch)) return true;
    if (!around(state, "table")) return false;
    addRowAfter(state, dispatch);
    if (view) goToNextCell(1)(view.state, view.dispatch);
    return true;
};
const chain =
    (...commands: Command[]): Command =>
    (...on) =>
        commands.some((command) => command(...on));

export const startOfHeading: Command = (state, dispatch) => {
    const { $from, empty } = state.selection;
    return (
        empty && !$from.parentOffset && $from.parent.type === n.heading && setBlockType(n.paragraph)(state, dispatch)
    );
};
export const lineBreak: Command = (state, dispatch) => {
    if (inCode(state)) return false;
    dispatch?.(state.tr.replaceSelectionWith(n.hard_break.create()).scrollIntoView());
    return true;
};
// Tab never leaves the page by accident.
export const tab = chain(nextCell, sinkListItem(n.list_item), () => true);
export const backTab = chain(goToNextCell(-1), liftListItem(n.list_item), () => true);

const bullets = list("bullet_list", null);
const checks = list("bullet_list", false);
/** What the page's controls and menus do. */
export const commands: Record<string, Command> = {
    p: (state, dispatch, view) =>
        item(state)
            ? liftListItem(n.list_item)(state, dispatch, view)
            : chain(setBlockType(n.paragraph), lift)(state, dispatch, view),
    h2: plain(setBlockType(n.heading, { level: 2 })),
    h3: plain(setBlockType(n.heading, { level: 3 })),
    bold: toggleMark(m.strong),
    italic: toggleMark(m.em),
    code: toggleMark(m.code),
    undo,
    redo,
    ul: bullets,
    check: checks,
    /** One button: a list, then a checklist, then plain text again. */
    list: (state, dispatch, view) => {
        const now = item(state);
        if (!now) return bullets(state, dispatch, view);
        if (now.node.attrs.checked !== null) return liftListItem(n.list_item)(state, dispatch, view);
        return checks(state, dispatch, view);
    },
    blockquote: plain(wrapIn(n.blockquote)),
    table: insert(() => n.table.create(null, [row("table_header"), row("table_cell")]), true),
    hr: insert(() => n.rule.create(), false),
};

const typed = (pattern: RegExp, type: MarkType) =>
    new InputRule(pattern, (state, [, lead, text], from, to) =>
        state.tr.replaceWith(from + lead.length, to, schema.text(text, [type.create()])).removeStoredMark(type),
    );
/** Markdown typed by habit becomes what it means. */
export const typedMarkdown = () =>
    inputRules({
        rules: [
            wrappingInputRule(/^\s*>\s$/, n.blockquote),
            wrappingInputRule(/^\s*([-+*])\s$/, n.bullet_list),
            wrappingInputRule(/^(\d+)[.)]\s$/, n.ordered_list, (found) => ({ start: +found[1] })),
            textblockTypeInputRule(/^(#{1,6})\s$/, n.heading, (found) => ({ level: found[1].length })),
            textblockTypeInputRule(/^```$/, n.code_block),
            new InputRule(/^\[([ xX]?)\]\s$/, (state, found, from, to) => {
                const at = item(state);
                const checked = /x/i.test(found[1]);
                if (at) return state.tr.setNodeMarkup(at.pos, null, { ...at.node.attrs, checked }).delete(from, to);
                const tr = state.tr.delete(from, to);
                const range = tr.doc.resolve(from).blockRange();
                return range && tr.wrap(range, [{ type: n.bullet_list }, { type: n.list_item, attrs: { checked } }]);
            }),
            typed(/(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, m.strong),
            typed(/(^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, m.em),
            typed(/(^|[^`])`([^`]+)`$/, m.code),
            typed(/(^|[^~])~~([^~]+)~~$/, m.strike),
        ],
    });
