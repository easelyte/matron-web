/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Lines both people changed. The merged text holds mine; `theirs` is what the other person wrote there. */
export interface Clash {
    /** First line in the merged text, and how many of its lines are mine (0 where I took them out). */
    at: number;
    size: number;
    theirs: string[];
}
type Hunk = { from: number; to: number; lines: string[] };

/** Where `next` differs from `base`, as base ranges and what stands there instead. */
function differences(base: string[], next: string[]): Hunk[] {
    let start = 0;
    while (start < base.length && start < next.length && base[start] === next[start]) start++;
    let end = 0;
    while (
        end < base.length - start &&
        end < next.length - start &&
        base[base.length - 1 - end] === next[next.length - 1 - end]
    )
        end++;
    const [a, b] = [base.slice(start, base.length - end), next.slice(start, next.length - end)];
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
        hunks.push({ from: start + from, to: start + i, lines: b.slice(at, j) });
    }
    return hunks;
}

const row = /^\s*(?:[-+*]\s|\d+[.)]\s|[|>#])/;
/** Two pieces from different people that would read as one paragraph need an empty line between them. */
export const apart = (before: string | undefined, after: string | undefined): boolean =>
    !!before?.trim() && !!after?.trim() && !(row.test(before) && row.test(after));

const touch = (a: Hunk, b: Hunk) =>
    (a.from === a.to && b.from === b.to && a.from === b.from) || (a.from < b.to && b.from < a.to);

/** Both people's changes to one text. Where they changed the same line, mine stays and theirs is reported. */
export function merge(base: string, mine: string, theirs: string): { text: string; clashes: Clash[] } {
    if (mine === base || mine === theirs) return { text: theirs, clashes: [] };
    if (theirs === base) return { text: mine, clashes: [] };
    const lines = base.split("\n");
    const own = differences(lines, mine.split("\n"));
    const other = differences(lines, theirs.split("\n"));
    const out: string[] = [];
    const clashes: Clash[] = [];
    let at = 0;
    let last: "mine" | "theirs" | undefined;
    const put = (added: string[], by: typeof last) => {
        if (!added.length) return;
        if (by && last && by !== last && apart(out.at(-1), added[0])) out.push("");
        out.push(...added);
        last = by;
    };
    const keep = (to: number) => {
        if (to > at) put(lines.slice(at, to), undefined);
        at = Math.max(at, to);
    };
    while (own.length || other.length) {
        // What touches belongs together, however far it reaches.
        const [a, b]: [Hunk[], Hunk[]] = [[], []];
        const first = !other.length || (own.length && order(own[0], other[0]) <= 0) ? own : other;
        (first === own ? a : b).push(first.shift()!);
        for (let more = true; more;) {
            more = false;
            if (own.length && b.some((x) => touch(x, own[0]))) more = !!a.push(own.shift()!);
            if (other.length && a.some((x) => touch(x, other[0]))) more = !!b.push(other.shift()!);
        }
        const [from, to] = [Math.min(...[...a, ...b].map((x) => x.from)), Math.max(...[...a, ...b].map((x) => x.to))];
        keep(from);
        at = to;
        const side = (hunks: Hunk[]) => {
            const text: string[] = [];
            let next = from;
            for (const hunk of hunks) {
                text.push(...lines.slice(next, hunk.from), ...hunk.lines);
                next = hunk.to;
            }
            return [...text, ...lines.slice(next, to)];
        };
        const [ours, others, was] = [side(a), side(b), lines.slice(from, to)];
        if (!b.length) put(ours, "mine");
        else if (!a.length) put(others, "theirs");
        else if (ours.join("\n") === others.join("\n")) put(ours, undefined);
        else if (!was.length) {
            put(ours, "mine");
            put(others, "theirs");
        } else if (ours.length === was.length && others.length === was.length) {
            ours.forEach((line, i) => {
                const mineToo = line !== was[i];
                put([mineToo ? line : others[i]], undefined);
                if (!mineToo || others[i] === was[i] || others[i] === line) return;
                const before = clashes.at(-1);
                if (before && before.at + before.size === out.length - 1 && !row.test(line)) {
                    before.size++;
                    before.theirs.push(others[i]);
                } else clashes.push({ at: out.length - 1, size: 1, theirs: [others[i]] });
            });
        } else {
            let head = 0;
            while (head < ours.length && head < others.length && ours[head] === others[head]) head++;
            let tail = 0;
            while (
                tail < ours.length - head &&
                tail < others.length - head &&
                ours[ours.length - 1 - tail] === others[others.length - 1 - tail]
            )
                tail++;
            const start = out.length;
            put(ours, undefined);
            clashes.push({
                at: start + head,
                size: ours.length - head - tail,
                theirs: others.slice(head, others.length - tail),
            });
        }
    }
    keep(lines.length);
    return { text: out.join("\n"), clashes: clashes.filter(({ size, theirs }) => size || theirs.join("").trim()) };
}
const order = (a: Hunk, b: Hunk) => a.from - b.from || a.to - b.to;
