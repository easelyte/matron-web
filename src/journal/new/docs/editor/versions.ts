/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { joinTitle, splitTitle, type Titled } from "../title";
import { differences, follow, linesOf, merge, type Clash, type Hunk } from "./merge";

/** What two people changed at once and the reader has not chosen between: lines, and the title. */
export interface Asked {
    lines: Clash[];
    title?: { theirs: string; who?: string };
}
export const nothing: Asked = { lines: [] };
export const isOpen = ({ lines, title }: Asked) => !!lines.length || !!title;

const even = (text: string) => text.replace(/\r\n?/g, "\n");
export const same = (a: Titled, b?: Titled) =>
    !!b && a.title === b.title && (a.markdown === b.markdown || even(a.markdown) === even(b.markdown));

/** Brings a newer version into the reader's text. Their places in `asked` are lines below the title's. */
export function mergeTitled(
    base: Titled,
    mine: Titled,
    next: Titled,
    asked: Asked = nothing,
    typed = false,
): { doc: Titled; asked: Asked } {
    const [from, own, their] = [base, mine, next].map(splitTitle);
    const { text, clashes } = merge(from.body, own.body, their.body, asked.lines, typed);
    const [was, now, other] = [base.title, mine.title, next.title];
    const changed = now !== other && (asked.title || (now !== was && other !== was));
    const title = now === was && !asked.title ? other : now;
    const line = their.line === from.line ? own.line : their.line;
    const doc = { title, markdown: joinTitle(line, text, title) };
    return {
        doc,
        asked: {
            lines: follow(text, splitTitle(doc).body, clashes),
            title: !changed ? undefined : other === was ? asked.title : { theirs: other ?? "" },
        },
    };
}

/** What is held of an open choice, in the reader's text as it was, and the choices it came from. */
interface Held {
    from: number;
    to: number;
    of: Clash[];
}
/**
 * Places after the reader typed on. A change that reaches over the edge of an open choice, as where two lines are
 * joined, makes the choice larger: all that it touched waits, and the server keeps its own lines for that too.
 */
export function moved(before: string, now: string, lines: Clash[], server: Titled): Clash[] {
    if (!lines.length || before === now) return lines;
    const [old, there] = [linesOf(before), linesOf(splitTitle(server).body)];
    const changes = differences(old, linesOf(now), true);
    // Where the page and the server differ apart from the choices: `on` and `off` on the server, `from` and `to` here.
    const known: { from: number; to: number; on: number; off: number }[] = [];
    let [line, other] = [0, 0];
    const until = (to: number, on: number) => {
        let more = 0;
        for (const hunk of differences(there.slice(other, on), old.slice(line, to), true)) {
            const from = line + hunk.from + more;
            known.push({
                from,
                to: from + hunk.lines.length,
                on: other + hunk.from,
                off: other + hunk.to,
            });
            more += hunk.lines.length - (hunk.to - hunk.from);
        }
    };
    for (const { at, size, on, held } of lines) {
        until(at, on);
        known.push({ from: at, to: at + size, on, off: on + held });
        [line, other] = [at + size, on + held];
    }
    until(old.length, there.length);

    const blank = (a: number, b: number) => !old.slice(Math.min(a, b), Math.max(a, b)).join("").trim();
    const inside = ({ from, to }: Held, hunk: Hunk) =>
        from === to
            ? (hunk.from < from && from < hunk.to) || (hunk.from === hunk.to && blank(hunk.from, from))
            : hunk.from < to && from < hunk.to;
    let all: Held[] = lines.map((clash) => ({ from: clash.at, to: clash.at + clash.size, of: [clash] }));
    for (let size = -1; size !== (size = all.reduce((sum, { from, to }) => sum + to - from + 1, 0));) {
        for (const held of all) {
            for (const hunk of [...changes.filter((one) => inside(held, one)), ...known]) {
                // The server has lines of its own for a whole change only.
                const cuts = [held.from, held.to].some((edge) => hunk.from < edge && edge < hunk.to);
                if (!cuts && !("lines" in hunk)) continue;
                held.from = Math.min(held.from, hunk.from);
                held.to = Math.max(held.to, hunk.to);
            }
        }
        all = all.reduce<Held[]>((done, held) => {
            const last = done.at(-1);
            if (!last || held.from >= last.to) return [...done, held];
            last.from = Math.min(last.from, held.from);
            last.to = Math.max(last.to, held.to);
            last.of.push(...held.of);
            return done;
        }, []);
    }

    /** The server's line for one of the page's, which is no part of a choice. */
    const twin = (edge: number, start: boolean) =>
        known.reduce(
            (at, { from, to, off }) => (to < edge || (to === edge && (start || from < to)) ? off + edge - to : at),
            edge,
        );
    return all.map((held) => {
        const { from, to, of } = held;
        const [first, last] = [of[0], of.at(-1)!];
        const net = (some: Hunk[]) => some.reduce((sum, hunk) => sum + hunk.lines.length - (hunk.to - hunk.from), 0);
        const within = changes.filter((hunk) => inside(held, hunk));
        const at = from + net(changes.filter((hunk) => hunk.to <= from && !within.includes(hunk)));
        const size = to - from + net(within);
        if (of.length === 1 && from === first.at && to === first.at + first.size) return { ...first, at, size };
        const on = from === first.at ? first.on : twin(from, true);
        const end = to === last.at + last.size ? last.on + last.held : twin(to, false);
        // The reader's own lines around the disputed ones are no part of the other version, and stay with it.
        const theirs: string[] = [];
        let done = from;
        for (const clash of of) {
            theirs.push(...old.slice(done, clash.at), ...clash.theirs);
            done = clash.at + clash.size;
        }
        theirs.push(...old.slice(done, to));
        return { ...last, id: first.id, at, size, on, held: end - on, theirs };
    });
}

/** What may be saved: the reader's text, with the server's own lines, exactly as they are, wherever a choice is open. */
export function sendable(mine: Titled, server: Titled, asked: Asked): { doc: Titled; lines: Clash[] } {
    const { markdown } = mine;
    if (!isOpen(asked)) return { doc: { title: mine.title, markdown }, lines: [] };
    const { line, body } = splitTitle(mine);
    const [own, there] = [body, splitTitle(server).body].map(linesOf);
    const out: string[] = [];
    const places: { at: number; size: number }[] = [];
    let done = 0;
    for (const { at, size, on, held } of asked.lines) {
        out.push(...own.slice(done, at));
        places.push({ at: out.length, size: held });
        out.push(...there.slice(on, on + held));
        done = at + size;
    }
    const text = [...out, ...own.slice(done)].join("\n");
    const title = asked.title ? server.title : mine.title;
    const doc = { title, markdown: joinTitle(line, text, title) };
    const held = follow(text, splitTitle(doc).body, places);
    return { doc, lines: asked.lines.map((clash, i) => ({ ...clash, on: held[i].at, held: held[i].size })) };
}

/** The reader's text after a choice for the other version. */
export function withTheirs(mine: Titled, asked: Asked, id: number | "title"): { doc: Titled; asked: Asked } {
    const { line, body } = splitTitle(mine);
    if (id === "title") {
        const title = asked.title!.theirs;
        const doc = { title, markdown: joinTitle(line, body, title) };
        return { doc, asked: { lines: follow(body, splitTitle(doc).body, asked.lines) } };
    }
    const index = asked.lines.findIndex((clash) => clash.id === id);
    const clash = asked.lines[index];
    const lines = linesOf(body);
    lines.splice(clash.at, clash.size, ...clash.theirs);
    const more = clash.theirs.length - clash.size;
    const text = lines.join("\n");
    const doc = { title: mine.title, markdown: joinTitle(line, text, mine.title) };
    const rest = asked.lines
        .map((other, i) => (i > index ? { ...other, at: other.at + more } : other))
        .filter((other) => other !== clash);
    return { doc, asked: { ...asked, lines: follow(text, splitTitle(doc).body, rest) } };
}
