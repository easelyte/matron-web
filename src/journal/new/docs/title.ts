/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { merge, type Clash } from "./editor/merge";

/** What the journal calls a document nobody has named. */
export const UNTITLED = "Untitled";
const LONGEST = 120;

export interface Titled {
    title?: string;
    markdown: string;
}

/** A line as the journal takes it for a title; an empty one leaves the document without a name. */
export const cleanTitle = (text: string): string =>
    Array.from(text.replace(/[\s\p{Cc}]+/gu, " ").trim())
        .slice(0, LONGEST)
        .join("")
        .trim() || UNTITLED;

const plain = (text: string): string =>
    text
        .replace(/\\([!-/:-@[-`{-~])/g, "$1")
        .replace(/[*_`]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();

const first =
    /^(\s*(?:#{1,2}[ \t]+(?=\S)|(?=[^\r\n]+\r?\n(?:=+|-+)[ \t]*(?:\r?\n|$))))([^\r\n]+?)((?:[ \t]+#+)?[ \t]*(?:\r?\n(?:=+|-+)[ \t]*(?:\r?\n|$)|\r?\n|$))/;

/** The text's first heading, where it only repeats the document's title, and everything after it. */
export function splitTitle({ title, markdown }: Titled): { line: string; body: string } {
    const found = title === undefined ? null : first.exec(markdown);
    const line = found && plain(found[2]) === plain(title!) ? found[0] : "";
    return { line, body: markdown.slice(line.length) };
}

interface Clashes {
    text: string;
    clashes: Clash[];
}
/** Two people's changes to one document. Where both gave it a new name, `mine` stays. */
export function mergeTitled(base: Titled, mine: Titled, next: Titled): { doc: Titled; clashes: Clash[] } {
    const [from, own, their] = [base, mine, next].map(splitTitle);
    const { text, clashes }: Clashes = merge(from.body, own.body, their.body);
    const title = mine.title === base.title ? next.title : mine.title;
    const line = their.line === from.line ? own.line : their.line;
    return { doc: { title, markdown: joinTitle(line, text, title) }, clashes };
}

/** The text with its first heading saying the title, where it has such a heading. */
export function joinTitle(line: string, body: string, title = ""): string {
    const found = first.exec(line);
    if (!found) return line + body;
    const says = plain(found[2]) === plain(title) ? found[2] : title.replace(/[\\`*_[\]<>&~#|$]/g, "\\$&");
    const heading = found[1] + says + found[3];
    return heading + (body.trim() && !/\n$/.test(heading) ? "\n\n" : "") + body;
}
