/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Lists as people know them from Notes and Docs, for keys and for phone keyboards that only send an edit.
import type { Node, NodeType, ResolvedPos } from "prosemirror-model";
import { liftListItem } from "prosemirror-schema-list";
import { Plugin, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "./schema";

const n = schema.nodes;
const isList = (node?: Node | null) => node?.type === n.bullet_list || node?.type === n.ordered_list;
const words = (node?: Node | null): boolean => node?.type === n.paragraph;
/** The item whose own paragraph the caret is in, not one further out. */
const own = ($p: ResolvedPos) =>
    $p.depth > 1 && words($p.parent) && $p.node(-1).type === n.list_item ? $p.node(-1) : null;
const listed = ($p: ResolvedPos) =>
    Array.from({ length: $p.depth }, (_, d) => $p.node(d + 1).type as NodeType).includes(n.list_item);
const barred = ($p: ResolvedPos) =>
    $p.parent.type === n.code_block ||
    Array.from({ length: $p.depth }, (_, d) => $p.node(d + 1).type).includes(n.table);

/** Takes an item one level out. The numbers after it count on instead of starting again. */
const lift: Command = (state, dispatch) => {
    const { $from } = state.selection;
    const list = $from.node(-2);
    const before = $from.index(-2);
    return liftListItem(n.list_item)(
        state,
        dispatch &&
            ((tr) => {
                const at = tr.selection.$from;
                const next = at.depth && !own(at) ? tr.doc.resolve(at.after()).nodeAfter : null;
                if (next?.type === n.ordered_list && list.type === n.ordered_list)
                    tr.setNodeMarkup(at.after(), null, { ...next.attrs, start: list.attrs.start + before });
                dispatch(tr.scrollIntoView());
            }),
    );
};

/** Removes what is chosen; the words left over on both sides become one line. */
function clear(state: EditorState): Transaction {
    const { $from, $to, from, to } = state.selection;
    const tr = state.tr;
    const all = listed($from) && !$from.parentOffset && $to.parentOffset === $to.parent.content.size;
    if ($from.parent === $to.parent || all) tr.delete(from, to);
    else tr.deleteRange(from, to);
    return tr;
}
const across = (state: EditorState) => {
    const { $from, $to, empty } = state.selection;
    return (
        !empty &&
        state.selection instanceof TextSelection &&
        $from.parent !== $to.parent &&
        !barred($from) &&
        !barred($to) &&
        (listed($from) || listed($to))
    );
};
const remove: Command = (state, dispatch) => {
    if (!across(state)) return false;
    dispatch?.(clear(state).scrollIntoView());
    return true;
};

const enter: Command = (state, dispatch) => {
    const spans = across(state);
    if (!spans && !own(state.selection.$from)) return false;
    if (!spans && state.selection.$from.parent !== state.selection.$to.parent) return false;
    const tr = state.selection.empty ? state.tr : clear(state);
    const $at = tr.selection.$from;
    const item = own($at);
    if (!item) return false;
    if (state.selection.empty && !$at.parent.content.size && $at.index(-1) === 0) return lift(state, dispatch);
    const attrs = { checked: item.attrs.checked === null ? null : false, s: null };
    if (!$at.parentOffset && $at.parent.content.size && $at.index(-1) === 0)
        tr.insert($at.before(-1), n.list_item.create(attrs, n.paragraph.create()));
    else tr.split($at.pos, 2, [{ type: n.list_item, attrs }, { type: n.paragraph }]);
    const marks = state.storedMarks ?? $at.marks();
    dispatch?.(tr.ensureMarks(marks).scrollIntoView());
    return true;
};

/** Makes one line of the words that end at `from` and those that start at `to`. */
const merge = (state: EditorState, from: number, to: number, dispatch?: (tr: Transaction) => void) => {
    const tr = state.tr;
    const [$a, $b] = [state.doc.resolve(from), state.doc.resolve(to)];
    // An empty line in front of a list goes away; it does not swallow the first item.
    if (!$a.parent.content.size && !own($a))
        tr.delete($a.before(), $a.after()).setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(to)), 1));
    else {
        const text = $b.parent.content;
        let gone = $b.depth;
        // What is left without its words goes too: the line, its item, its list.
        while (gone > 1 && $b.node(gone - 1).childCount === 1 && $b.node(gone - 1) !== $a.node(gone - 1)) gone--;
        const item = own($b);
        const rest = item && gone === $b.depth && $b.index(-1) === 0 ? item.content.cut($b.parent.nodeSize) : null;
        if (rest) {
            // The item had more under its first line: that moves along, below the joined line.
            tr.delete($b.before(-1), $b.after(-1));
            const list = $b.node(-2);
            if (list.childCount === 1) tr.delete(tr.mapping.map($b.before(-2)), tr.mapping.map($b.after(-2)));
            tr.insert(from, text);
            const $end = tr.doc.resolve(from);
            tr.insert($end.after(), rest);
        } else tr.delete($b.before(gone), $b.after(gone)).insert(from, text);
        tr.setSelection(TextSelection.create(tr.doc, from));
    }
    dispatch?.(tr.scrollIntoView());
    return true;
};
const backward: Command = (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty) return remove(state, dispatch);
    if ($from.parentOffset || !words($from.parent) || barred($from)) return false;
    if (own($from) && $from.index(-1) === 0) return lift(state, dispatch);
    const before = state.doc.resolve($from.before()).nodeBefore;
    if (!own($from) && !isList(before)) return false;
    const last = Selection.findFrom(state.doc.resolve($from.before()), -1, true);
    if (last && words(last.$from.parent) && !barred(last.$from)) return merge(state, last.from, $from.pos, dispatch);
    // The list ends in code or a picture: words do not go in there. The caret does, and an empty line goes away.
    if (!last || !isList(before)) return false;
    const tr = state.tr.setSelection(last);
    if (!$from.parent.content.size) tr.delete($from.before(), $from.after());
    dispatch?.(tr.scrollIntoView());
    return true;
};
const forward: Command = (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty) return remove(state, dispatch);
    if ($from.parentOffset !== $from.parent.content.size || !words($from.parent) || barred($from)) return false;
    const next = Selection.findFrom(state.doc.resolve($from.after()), 1, true);
    if (!next || !words(next.$from.parent) || barred(next.$from) || !(listed($from) || listed(next.$from)))
        return false;
    return merge(state, $from.pos, next.from, dispatch);
};
export const listKeys: Record<string, Command> = {
    Enter: enter,
    Backspace: backward,
    "Mod-Backspace": backward,
    "Alt-Backspace": backward,
    "Shift-Backspace": backward,
    Delete: forward,
    "Mod-Delete": forward,
    "Alt-Delete": forward,
};

const boundaries = (doc: Node) => {
    const out: number[] = [];
    doc.descendants((node, pos) => {
        if (node.isTextblock) return false;
        let last: Node | undefined;
        node.forEach((kid, offset) => {
            if (isList(kid) && last?.type === kid.type) out.push(pos + 1 + offset);
            last = kid;
        });
        return true;
    });
    let last: Node | undefined;
    doc.forEach((kid, offset) => {
        if (isList(kid) && last?.type === kid.type) out.push(offset);
        last = kid;
    });
    return out;
};
/** Two lists that come to stand against each other are one list, as the file would read them. */
const oneList = new Plugin({
    appendTransaction(trs, old, now) {
        if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta("history$"))) return null;
        const met = boundaries(now.doc);
        if (!met.length) return null;
        const known = new Set(boundaries(old.doc).map((pos) => trs.reduce((at, tr) => tr.mapping.map(at), pos)));
        const tr = now.tr;
        for (const pos of met.filter((x) => !known.has(x)).sort((a, b) => b - a)) tr.join(pos);
        return tr.docChanged ? tr : null;
    },
});

type Inner = { domObserver: { flush(): void }; input: { lastIOSEnter: number } };
const press = (view: EditorView, key: string, code: number, shiftKey = false) =>
    !!view.someProp("handleKeyDown", (f) =>
        f(view, new KeyboardEvent("keydown", { key, keyCode: code, shiftKey } as KeyboardEventInit)),
    );
const iPhone =
    typeof navigator !== "undefined" &&
    /Apple Computer/.test(navigator.vendor) &&
    (/Mobile\/\w+/.test(navigator.userAgent) || navigator.maxTouchPoints > 2);
/**
 * Phone keyboards ask for an edit instead of pressing a key. Lines are ours to split and join, letters are theirs.
 * On an iPhone, Enter must not be stopped at the key, and after the first letter of a new line Safari sends the key
 * but never the edit. The editor itself waits 200 ms for it, and a letter typed sooner lands on the old line.
 */
function phoneEdits() {
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let ran = 0;
    const enter = (view: EditorView, shift = false) => {
        clearTimeout(waiting);
        waiting = undefined;
        const inner = view as unknown as Inner;
        // Else the editor takes a letter still on its way for its own Enter.
        inner.input.lastIOSEnter = 0;
        inner.domObserver.flush();
        return press(view, "Enter", 13, shift);
    };
    const overdue = (view: EditorView) => {
        if (waiting === undefined) return;
        enter(view);
        ran = Date.now();
    };
    return new Plugin({
        view: () => ({ destroy: () => clearTimeout(waiting) }),
        props: {
            handleDOMEvents: {
                keydown(view, e) {
                    if (!iPhone || view.composing) return false;
                    overdue(view);
                    ran = e.key === "Enter" ? 0 : ran;
                    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey)
                        waiting = setTimeout(() => overdue(view), 40);
                    return false;
                },
                beforeinput(view, e) {
                    if (!e.cancelable || e.isComposing || view.composing) return false;
                    const enters = e.inputType === "insertParagraph" || e.inputType === "insertLineBreak";
                    const back = /^delete.*Backward$/.test(e.inputType);
                    const ahead = /^delete.*Forward$/.test(e.inputType);
                    let done = false;
                    if (enters) {
                        // It came after all, but this Enter was done already.
                        done = Date.now() - ran < 300 || enter(view, e.inputType === "insertLineBreak");
                        ran = 0;
                    } else {
                        overdue(view);
                        if (!back && !ahead && !(e.inputType === "insertText" && e.data)) return false;
                        (view as unknown as Inner).domObserver.flush();
                        const { $from, empty } = view.state.selection;
                        if (back && (!empty || !$from.parentOffset)) done = press(view, "Backspace", 8);
                        else if (ahead && (!empty || $from.parentOffset === $from.parent.content.size))
                            done = press(view, "Delete", 46);
                        else if (!back && !ahead && across(view.state)) {
                            const tr = clear(view.state);
                            view.dispatch(tr.insertText(e.data!, tr.selection.from).scrollIntoView());
                            done = true;
                        }
                    }
                    if (done) e.preventDefault();
                    return done;
                },
            },
        },
    });
}
/** Made anew for each editor: they remember what the keyboard just did. */
export const listPlugins = () => [oneList, phoneEdits()];
