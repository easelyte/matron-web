/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Fragment, Node } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { meaning, type Opened, type Src } from "./bridge";

/** Which of the page's blocks are which of the text's: pairs of indexes that say the same, in order. */
function pairs(a: readonly Node[], b: readonly Node[]): [number, number][] {
    const [x, y] = [a.map(meaning), b.map(meaning)];
    const common = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--)
        for (let j = y.length - 1; j >= 0; j--)
            common[i][j] =
                x[i] && x[i] === y[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    const out: [number, number][] = [];
    for (let i = 0, j = 0; i < x.length && j < y.length;) {
        if (x[i] && x[i] === y[j]) out.push([i++, j++]);
        else if (common[i + 1][j] >= common[i][j + 1]) i++;
        else j++;
    }
    return out;
}

/** A block that changed, rather than one that went while another came. */
function related(a: Node, b: Node): boolean {
    if (a.type !== b.type || a.isAtom) return false;
    if (a.type.name === "table") return a.firstChild!.childCount === b.firstChild!.childCount;
    if (!a.isTextblock) return true;
    const [x, y] = [a.textContent, b.textContent];
    const most = Math.min(x.length, y.length);
    let head = 0;
    while (head < most && x[head] === y[head]) head++;
    let tail = 0;
    while (tail < most - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
    return head + tail >= most / 2;
}

type Edit = { from: number; to: number; content?: Fragment | Node[]; attrs?: object };
const signs = ["level", "start", "info", "checked", "align"];

/** The smallest changes that make the page's `now` say what the text's `next` says. */
function edits(now: Node, next: Node, pos: number, out: Edit[]): void {
    const attrs = signs.filter((name) => name in now.attrs && now.attrs[name] !== next.attrs[name]);
    if (attrs.length)
        out.push({
            from: pos - 1,
            to: pos - 1,
            attrs: { ...now.attrs, ...Object.fromEntries(attrs.map((name) => [name, next.attrs[name]])) },
        });
    if (meaning(now) === meaning(next) && now.type.name !== "doc") {
        if (!now.isTextblock)
            for (const [i, j] of pairs(now.children, next.children))
                edits(now.child(i), next.child(j), start(now, i, pos), out);
        return;
    }
    if (now.isTextblock) {
        const from = now.content.findDiffStart(next.content);
        if (from === null) return;
        const end = now.content.findDiffEnd(next.content)!;
        const over = Math.max(0, from - Math.min(end.a, end.b));
        out.push({ from: pos + from, to: pos + end.a + over, content: next.content.cut(from, end.b + over) });
        return;
    }
    const same = pairs(now.children, next.children);
    let [i, j] = [0, 0];
    for (const [a, b] of [...same, [now.childCount, next.childCount]]) {
        // An empty line the person just made cannot be in the text. It stays.
        const old = now.children
            .map((_, k) => k)
            .slice(i, a)
            .filter((k) => meaning(now.child(k)));
        const fresh = next.children.slice(j, b);
        const known = (x: number | undefined, y: Node | undefined) =>
            x !== undefined && y && related(now.child(x), y) && (edits(now.child(x), y, start(now, x, pos), out), true);
        const from = old.length ? start(now, old[0], pos) - 1 : start(now, i, pos) - 1;
        let after = from;
        while (known(old[0], fresh[0])) {
            after = start(now, old[0], pos) - 1 + now.child(old[0]).nodeSize;
            old.shift();
            fresh.shift();
        }
        while (known(old.at(-1), fresh.at(-1))) {
            old.pop();
            fresh.pop();
        }
        const [first, ...rest] = old;
        for (const k of rest)
            out.push({ from: start(now, k, pos) - 1, to: start(now, k, pos) - 1 + now.child(k).nodeSize });
        if (first !== undefined)
            out.push({
                from: start(now, first, pos) - 1,
                to: start(now, first, pos) - 1 + now.child(first).nodeSize,
                content: fresh,
            });
        else if (fresh.length) out.push({ from: after, to: after, content: fresh });
        if (a < now.childCount) edits(now.child(a), next.child(b), start(now, a, pos), out);
        [i, j] = [a + 1, b + 1];
    }
}
/** Where the content of a child starts. `pos` is where its parent's content does. */
const start = (node: Node, index: number, pos: number) =>
    node.children.slice(0, index).reduce((sum, child) => sum + child.nodeSize, pos) + 1;

/** One line, code block or table of the page, and the piece of text it stands for. */
export interface Place {
    pos: number;
    end: number;
    from: number;
    to: number;
}
/**
 * Tells which block of the page is which piece of the text. With `bind`, the page's blocks take the text as their
 * source from now on. Nothing where the two do not say the same.
 */
export function places(doc: Node, next: Opened, bind = false): Place[] | undefined {
    const out: Place[] = [];
    const bound = new Set<number>();
    const walk = (now: Node, other: Node, pos: number): boolean => {
        const found = pairs(now.children, other.children);
        if ([now, other].some((node) => node.children.filter(meaning).length !== found.length)) return false;
        return found.every(([i, j]) => {
            const [kid, twin] = [now.child(i), other.child(j)];
            const at = start(now, i, pos);
            const src: Src | undefined = next.table.get(twin.attrs.s as number);
            const id = kid.attrs.s as number | null;
            if (bind && src && id !== null && !bound.has(id)) {
                bound.add(id);
                next.table.set(id, src);
                if (kid !== twin) src.shown = kid;
            }
            if (src && (kid.isTextblock || kid.isAtom || kid.type.name === "table") && !/^table_/.test(kid.type.name))
                out.push({ pos: at - 1, end: at - 1 + kid.nodeSize, from: src.from, to: src.to });
            return kid.isTextblock || kid.isAtom || walk(kid, twin, at);
        });
    };
    return walk(doc, next.doc, 0) ? out : undefined;
}

/** Changes the page into a newer text, touching only what is new, so the caret and an open line stay. */
export function adopt(state: EditorState, next: Opened): Transaction {
    const tr = state.tr;
    const list: Edit[] = [];
    edits(state.doc, next.doc, 0, list);
    // From the end, so earlier places stay right; around a place, what is inside goes first.
    for (const { from, to, content, attrs } of list.sort(
        (a, b) => b.from - a.from || +!!b.attrs - +!!a.attrs || b.to - a.to,
    )) {
        if (attrs) tr.setNodeMarkup(from, null, attrs);
        else if (content) tr.replaceWith(from, to, content);
        else tr.delete(from, to);
    }
    if (!places(tr.doc, next, true)) {
        // Never seen; the page must say what the text says all the same.
        tr.replaceWith(0, tr.doc.content.size, next.doc.content).setMeta("whole", true);
        places(tr.doc, next, true);
    }
    return tr;
}
