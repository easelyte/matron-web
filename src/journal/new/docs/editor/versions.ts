/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { joinTitle, splitTitle, type Titled } from "../title";
import { follow, linesOf, merge, replaced, type Clash } from "./merge";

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

/** Places after the reader typed on. Lines that ran into each other are one choice from then on. */
export function moved(before: string, now: string, lines: Clash[], server: Titled): Clash[] {
    const there = lines.length ? linesOf(splitTitle(server).body) : [];
    return follow(before, now, lines).reduce<Clash[]>((all, clash) => {
        const last = all.at(-1);
        if (!last || clash.at >= last.at + last.size) return [...all, clash];
        const between = there.slice(last.on + last.held, clash.on);
        const end = Math.max(last.at + last.size, clash.at + clash.size);
        const one = {
            ...last,
            size: end - last.at,
            held: clash.on + clash.held - last.on,
            theirs: [...last.theirs, ...between, ...clash.theirs],
        };
        return [...all.slice(0, -1), one];
    }, []);
}

/** What may be saved: the reader's text, with the server's own words wherever a choice is still open. */
export function sendable(mine: Titled, server: Titled, asked: Asked): { doc: Titled; lines: Clash[] } {
    const { markdown } = mine;
    if (!isOpen(asked)) return { doc: { title: mine.title, markdown }, lines: [] };
    const { line, body } = splitTitle(mine);
    const there = linesOf(splitTitle(server).body);
    let lines = linesOf(body);
    const places: { at: number; size: number }[] = [];
    // From the end, so that earlier places stay right.
    for (const clash of [...asked.lines].reverse()) {
        const before = lines.length;
        const held = there.slice(clash.on, clash.on + clash.held);
        lines = replaced(lines, clash, held);
        const more = lines.length - before;
        const lead = !clash.size && held.length && lines[clash.at] !== held[0] ? 1 : 0;
        places.forEach((place) => (place.at += more));
        places.unshift({ at: clash.at + lead, size: held.length });
    }
    const title = asked.title ? server.title : mine.title;
    const text = lines.join("\n");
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
    const old = linesOf(body);
    const lines = replaced(old, clash, clash.theirs);
    const more = lines.length - old.length;
    const text = lines.join("\n");
    const doc = { title: mine.title, markdown: joinTitle(line, text, mine.title) };
    const rest = asked.lines
        .map((other, i) => (i > index ? { ...other, at: other.at + more } : other))
        .filter((other) => other !== clash);
    return { doc, asked: { ...asked, lines: follow(text, splitTitle(doc).body, rest) } };
}
