/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Lines both people changed, until the reader chooses. The page holds the reader's; `theirs` is offered instead. */
export interface Clash {
    id: number;
    /** First line in the reader's text, and how many of its lines are theirs to choose (0 where they took them out). */
    at: number;
    size: number;
    /** The same place in the server's text. These lines go back to the server as they are. */
    on: number;
    held: number;
    theirs: string[];
    who?: string;
}
export type Hunk = { from: number; to: number; lines: string[]; clash?: Clash };

// Ids stay apart from those a draft brings back from an earlier page.
let ids = Date.now();

/** A line without the Windows end it may have: that is kept, but is no difference. */
const bare = (line: string) => (line.endsWith("\r") ? line.slice(0, -1) : line);
export const linesOf = (text: string) => (/\r(?!\n)/.test(text) ? text.replace(/\r\n?/g, "\n") : text).split("\n");
const alike = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => bare(line) === bare(b[i]));

/**
 * Where `next` differs from `base`, as base ranges and what stands there instead. `whole` leaves lines that changed
 * together in one piece.
 */
export function differences(base: string[], next: string[], whole = false): Hunk[] {
    const [old, now] = [base.map(bare), next.map(bare)];
    let start = 0;
    while (start < old.length && start < now.length && old[start] === now[start]) start++;
    let end = 0;
    while (
        end < old.length - start &&
        end < now.length - start &&
        old[old.length - 1 - end] === now[now.length - 1 - end]
    )
        end++;
    const [a, b] = [old.slice(start, old.length - end), now.slice(start, now.length - end)];
    // The longest run of lines both have, counted from the end.
    const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--)
        for (let j = b.length - 1; j >= 0; j--)
            common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    const hunks: Hunk[] = [];
    let [i, j] = [0, 0];
    while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) {
            i++;
            j++;
            continue;
        }
        const [from, at] = [i, j];
        while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
            if (j === b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) i++;
            else j++;
        }
        const [was, lines] = [a.slice(from, i), next.slice(start + at, start + j)];
        const place = start + from;
        hunks.push(...(whole ? [{ from: place, to: place + was.length, lines }] : paired(was, lines, place)));
    }
    return hunks;
}

/** How much of two lines is the same, from 0 to 1. */
function likeness(a: string, b: string): number {
    const most = Math.min(a.length, b.length);
    let head = 0;
    while (head < most && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    return (head + tail) / Math.max(a.length, b.length, 1);
}

/** Whether an added line has words that a changed one lost: then the line was split, not another one added. */
function split(old: string, now: string, added: string[]): boolean {
    let head = 0;
    while (head < Math.min(old.length, now.length) && old[head] === now[head]) head++;
    let tail = 0;
    while (tail < Math.min(old.length, now.length) - head && old.at(-1 - tail) === now.at(-1 - tail)) tail++;
    const lost = old.slice(head, old.length - tail).trim();
    return !!lost && added.some((line) => line.includes(lost));
}

/** Tells changed lines from added and removed ones, so that a line typed below a changed one stands by itself. */
function paired(old: string[], lines: string[], from: number): Hunk[] {
    const [r, n] = [old.length, lines.length];
    // Where lines went, some may have been joined.
    if (!r || r >= n || r * n > 10_000) return [{ from, to: from + r, lines }];
    const now = lines.map(bare);
    const pair = (i: number, j: number) =>
        !old[i].trim() === !now[j].trim() ? 1 + likeness(old[i], now[j]) : -Infinity;
    const best = Array.from({ length: r + 1 }, () => new Float64Array(n + 1));
    for (let i = r - 1; i >= 0; i--)
        for (let j = n - 1; j >= 0; j--)
            best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], pair(i, j) + best[i + 1][j + 1]);
    const hunks: (Hunk & { kind: boolean })[] = [];
    const changed: [string, string][] = [];
    let [i, j] = [0, 0];
    while (i < r || j < n) {
        const kind = i < r && j < n && pair(i, j) + best[i + 1][j + 1] === best[i][j];
        if (kind) changed.push([old[i], now[j]]);
        const last = hunks.at(-1);
        const hunk =
            last?.kind === kind ? last : hunks[hunks.push({ from: from + i, to: from + i, lines: [], kind }) - 1];
        const removes = kind || (i < r && (j === n || best[i + 1][j] >= best[i][j + 1]));
        if (removes) hunk.to = from + ++i;
        if (kind || !removes) hunk.lines.push(lines[j++]);
    }
    const added = hunks.flatMap(({ kind, lines }) => (kind ? [] : lines));
    if (changed.some(([was, is]) => split(was, is, added))) return [{ from, to: from + r, lines }];
    return hunks.map(({ kind: _, ...hunk }) => hunk);
}

const row = /^\s*(?:[-+*]\s|\d+[.)]\s|[|>#])/;
/** Two pieces from different people that would read as one paragraph need an empty line between them. */
const apart = (before: string | undefined, after: string | undefined): boolean =>
    !!before?.trim() && !!after?.trim() && !(row.test(before) && row.test(after));

/** Whether what follows these lines stands in a code block. */
function fenced(lines: string[]): boolean {
    let fence = "";
    for (const line of lines) {
        const [, sign, rest] = /^(?:\s|>|[-+*]\s|\d+[.)]\s)*(`{3,}|~{3,})(.*)$/.exec(bare(line)) ?? [];
        if (!sign) continue;
        if (!fence) fence = sign;
        else if (sign.startsWith(fence) && !rest.trim()) fence = "";
    }
    return !!fence;
}
/** Adds lines, with an empty one before them where they would run into the paragraph above. */
function add(out: string[], lines: string[]) {
    if (lines.length && apart(out.at(-1), lines[0]) && !fenced(out)) out.push(out.at(-1)!.endsWith("\r") ? "\r" : "");
    out.push(...lines);
}

const touch = (a: Hunk, b: Hunk) =>
    (a.from === a.to && b.from === b.to && a.from === b.from) || (a.from < b.to && b.from < a.to);

/**
 * Both people's changes to one text. Where they changed the same line, mine stays and theirs is reported. `open` are
 * the lines nobody chose between yet, placed in `mine` and `base`; they stay open and move along.
 *
 * With `typed`, `theirs` is not the server's text but another one of the reader's over the same `base`: then the
 * reported lines are held as they are in `base`.
 */
export function merge(
    base: string,
    mine: string,
    theirs: string,
    open: Clash[] = [],
    typed = false,
): { text: string; clashes: Clash[] } {
    if (mine === theirs) return { text: theirs, clashes: [] };
    if (!open.length && mine === base) return { text: theirs, clashes: [] };
    const [lines, own, next] = [base, mine, theirs].map(linesOf);
    const changes: Hunk[] = [];
    let [line, ownLine] = [0, 0];
    const same = (to: number, ownTo: number) => {
        for (const hunk of differences(lines.slice(line, to), own.slice(ownLine, ownTo)))
            changes.push({ ...hunk, from: hunk.from + line, to: hunk.to + line });
    };
    for (const clash of open) {
        same(clash.on, clash.at);
        [line, ownLine] = [clash.on + clash.held, clash.at + clash.size];
        const now = own.slice(clash.at, ownLine);
        if (!alike(now, lines.slice(clash.on, line))) changes.push({ from: clash.on, to: line, lines: now, clash });
    }
    same(lines.length, own.length);
    const other = differences(lines, next);
    const out: string[] = [];
    const clashes: Clash[] = [];
    let at = 0;
    /** How much further down a line stands in `next`. */
    let shift = 0;
    const keep = (to: number) => {
        out.push(...next.slice(at + shift, to + shift));
        at = to;
    };
    const report = (clash: Omit<Clash, "id">, id = ++ids) => {
        if (clash.size || clash.theirs.join("").trim()) clashes.push({ id, ...clash });
    };
    while (changes.length || other.length) {
        // What touches belongs together, however far it reaches.
        const [a, b]: [Hunk[], Hunk[]] = [[], []];
        const first = !other.length || (changes.length && order(changes[0], other[0]) <= 0) ? changes : other;
        (first === changes ? a : b).push(first.shift()!);
        for (let more = true; more;) {
            more = false;
            if (changes.length && b.some((x) => touch(x, changes[0]))) more = !!a.push(changes.shift()!);
            if (other.length && a.some((x) => touch(x, other[0]))) more = !!b.push(other.shift()!);
        }
        const [from, to] = [Math.min(...[...a, ...b].map((x) => x.from)), Math.max(...[...a, ...b].map((x) => x.to))];
        keep(from);
        at = to;
        const there = from + shift;
        const on = typed ? from : there;
        shift += b.reduce((sum, hunk) => sum + hunk.lines.length - (hunk.to - hunk.from), 0);
        const ours: string[] = [];
        let done = from;
        for (const hunk of a) {
            ours.push(...lines.slice(done, hunk.from), ...hunk.lines);
            done = hunk.to;
        }
        ours.push(...lines.slice(done, to));
        const [others, was] = [next.slice(there, to + shift), lines.slice(from, to)];
        const start = out.length;
        const old = a.find(({ clash }) => clash)?.clash;
        if (!a.length || alike(ours, others)) out.push(...others);
        else if (!b.length) {
            out.push(...ours);
            if (old) report({ ...old, at: start, size: ours.length, on, held: to - from }, old.id);
        } else if (!was.length && !old) {
            out.push(...ours);
            // Two lines added inside one paragraph stay in it.
            if (apart(lines[from - 1], lines[from])) out.push(...others);
            else add(out, others);
        } else if (!old && ours.length === was.length && others.length === was.length) {
            ours.forEach((mineHere, i) => {
                const changed = bare(mineHere) !== bare(was[i]);
                out.push(changed ? mineHere : others[i]);
                if (!changed || bare(others[i]) === bare(was[i]) || bare(others[i]) === bare(mineHere)) return;
                const before = clashes.at(-1);
                const place = on + i;
                if (before && before.on + before.held === place && before.at >= start && !row.test(mineHere)) {
                    before.size++;
                    before.held++;
                    before.theirs.push(others[i]);
                } else report({ at: out.length - 1, size: 1, on: place, held: 1, theirs: [others[i]] });
            });
        } else {
            let head = 0;
            let tail = 0;
            const most = typed ? 0 : Math.min(ours.length, others.length);
            while (head < most && bare(ours[head]) === bare(others[head])) head++;
            while (tail < most - head && bare(ours[ours.length - 1 - tail]) === bare(others[others.length - 1 - tail]))
                tail++;
            out.push(...ours);
            const answer = others.slice(head, others.length - tail);
            report({
                at: start + head,
                size: ours.length - head - tail,
                on: on + head,
                held: typed ? to - from : answer.length,
                theirs: answer,
            });
        }
    }
    keep(lines.length);
    return { text: out.join("\n"), clashes };
}
const order = (a: Hunk, b: Hunk) => a.from - b.from || a.to - b.to;

/** Where ranges of lines are after a text changed. */
export function follow<T extends { at: number; size: number }>(before: string, now: string, ranges: T[]): T[] {
    if (!ranges.length || before === now) return ranges;
    const hunks = differences(linesOf(before), linesOf(now));
    return ranges.map((range) => {
        const [first, last] = [range.at, range.at + range.size];
        let [from, to] = [first, last];
        let shift = 0;
        for (const hunk of hunks) {
            const [length, more] = [hunk.to - hunk.from, hunk.lines.length - (hunk.to - hunk.from)];
            const added = hunk.from + shift;
            // A line changed in place keeps its number; around lines that came or went the range gives way.
            const inside = (line: number) => hunk.from < line && line < hunk.to;
            if (inside(first)) from = more ? added : first + shift;
            else if (hunk.to <= first && (length || hunk.from < first || range.size)) from = first + shift + more;
            if (inside(last)) to = more ? added + hunk.lines.length : last + shift;
            else if (hunk.to <= last && (length || hunk.from < last)) to = last + shift + more;
            shift += more;
        }
        return { ...range, at: from, size: Math.max(0, to - from) };
    });
}
