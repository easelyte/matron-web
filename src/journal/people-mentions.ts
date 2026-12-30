/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { PeopleMention } from "./types";

export function editMentions(
    before: string,
    after: string,
    mentions: PeopleMention[],
    selection?: readonly [number, number],
): PeopleMention[] {
    if (!mentions.length || before === after) return mentions;
    let start = 0;
    let end = before.length;
    let nextEnd = after.length;
    // A native beforeinput selection disambiguates edits in repeated text.
    if (selection) {
        const [left, right] = selection;
        const tail = after.length - (before.length - right);
        if (
            tail >= left &&
            before.slice(0, left) === after.slice(0, left) &&
            before.slice(right) === after.slice(tail)
        ) {
            start = left;
            end = right;
            nextEnd = tail;
        }
    }
    if (start === 0 && end === before.length && nextEnd === after.length) {
        const prefixLimit = selection ? selection[0] : Math.min(end, nextEnd);
        while (start < prefixLimit && before[start] === after[start]) start++;
        while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
            end--;
            nextEnd--;
        }
    }
    return mentions.flatMap((span) => {
        if (span.start + span.len <= start) return [span];
        if (span.start >= end) return [{ ...span, start: span.start + nextEnd - end }];
        return [];
    });
}

export function messageMentions(body: string, value: unknown): PeopleMention[] {
    if (!Array.isArray(value)) return [];
    const spans: PeopleMention[] = [];
    for (const span of value) {
        if (
            !span ||
            (span.kind !== "agent" && span.kind !== "person") ||
            typeof span.ref !== "string" ||
            !Number.isInteger(span.start) ||
            !Number.isInteger(span.len) ||
            span.start < 0 ||
            span.len < 1 ||
            span.start + span.len > body.length ||
            spans.some(({ start, len }) => start < span.start + span.len && span.start < start + len)
        )
            continue;
        spans.push(span);
        if (spans.length === 8) break;
    }
    return spans.sort((a, b) => a.start - b.start);
}

export function trimMentions(body: string, mentions: PeopleMention[]): PeopleMention[] {
    const offset = body.length - body.trimStart().length;
    return messageMentions(
        body.trim(),
        mentions.map((span) => ({ ...span, start: span.start - offset })),
    );
}

export function mentionQuery(
    body: string,
    caret: number,
    mentions: PeopleMention[],
): { start: number; text: string } | undefined {
    const match = /(?:^|\s)@([^\s@]*)$/u.exec(body.slice(0, caret));
    if (!match) return;
    const start = caret - match[1].length - 1;
    if (mentions.some((span) => span.start <= start && start < span.start + span.len)) return;
    return { start, text: match[1] };
}

// Phone keyboards type a curly apostrophe where names have a straight one.
export const sameApostrophes = (text: string): string => text.replace(/’/g, "'");

/** Every whole `@name` typed in `body`, outside links and addresses. */
function typedNames(body: string, fullName: string): RegExpExecArray[] {
    const name = fullName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]");
    const pattern = new RegExp(
        `(?<![\\p{L}\\p{M}\\p{N}_@./%+~#&?=-])@${name}(?![\\p{L}\\p{M}\\p{N}_@/]|[.+-][\\p{L}\\p{M}\\p{N}])`,
        "giu",
    );
    const links = [
        ...body.matchAll(
            /!?\[[^\]\n]*\]\([^\n)]*\)|(?:\b[a-z][a-z\d+.-]*:\/\/|\b(?:https?|ftp|mailto|tel|sms|matron|file|data):|\bwww\.)[^\s<>]+/giu,
        ),
    ];
    return [...body.matchAll(pattern)].filter(
        ({ index, 0: text }) =>
            !links.some((link) => link.index < index + text.length && index < link.index + link[0].length),
    );
}

/** Whether the text calls the other person by their full name after @. "@Priya's agent" is not Priya. */
export function namesPerson(body: string, name: string, agents: readonly string[]): boolean {
    // Runs on every keystroke; most messages have no @.
    if (!name || !body.includes("@")) return false;
    const plain = (text: string): string => sameApostrophes(text).toLowerCase();
    return typedNames(body, name).some(
        ({ index }) =>
            !agents.some(
                (agent) => agent.length > name.length && plain(body.slice(index + 1)).startsWith(plain(agent)),
            ),
    );
}

export function completePeopleMentions(
    text: string,
    mentions: PeopleMention[],
    agent: { name: string; ref: string } | undefined,
): PeopleMention[] {
    const body = text.trim();
    const explicit = trimMentions(text, mentions);
    if (!agent?.name || explicit.length === 8) return explicit;

    const inferred: PeopleMention[] = [];
    for (const match of typedNames(body, agent.name)) {
        const start = match.index;
        const len = match[0].length;
        if (explicit.some((span) => span.start < start + len && start < span.start + span.len)) continue;
        inferred.push({ kind: "agent", ref: agent.ref, start, len });
        if (explicit.length + inferred.length === 8) break;
    }
    return [...explicit, ...inferred].sort((a, b) => a.start - b.start);
}
