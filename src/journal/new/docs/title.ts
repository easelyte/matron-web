/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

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

/** A first line that is a heading: its sign, its words and its end. Only one without a sign has its underline too. */
const signed = /^(\s*#{1,2}[ \t]+(?=\S))([^\r\n]+?)((?:[ \t]+#+)?[ \t]*(?:\r?\n|$))/;
const underlined = /^(\s*)([^\r\n]+?)([ \t]*\r?\n(?:=+|-+)[ \t]*(?:\r?\n|$))/;
const heading = (text: string) => signed.exec(text) ?? (/^\s*#{1,6}(?:\s|$)/.test(text) ? null : underlined.exec(text));

/** The text's first heading, where it only repeats the document's title, and everything after it. */
export function splitTitle({ title, markdown }: Titled): { line: string; body: string } {
    const found = title === undefined ? null : heading(markdown);
    const line = found && plain(found[2]) === plain(title!) ? found[0] : "";
    return { line, body: markdown.slice(line.length) };
}

/** The text with its first heading saying the title, where it has such a heading. */
export function joinTitle(line: string, body: string, title = ""): string {
    const found = heading(line);
    if (!found) return line + body;
    const says = plain(found[2]) === plain(title) ? found[2] : title.replace(/[\\`*_[\]<>&~#|$]/g, "\\$&");
    const head = found[1] + says + found[3];
    return head + (body.trim() && !/\n$/.test(head) ? "\n\n" : "") + body;
}

/** The text with its title above it, for the reader to take elsewhere. */
export const withTitle = ({ title, markdown }: Titled) =>
    !title || title === UNTITLED || splitTitle({ title, markdown }).line ? markdown : `${title}\n\n${markdown}`;
