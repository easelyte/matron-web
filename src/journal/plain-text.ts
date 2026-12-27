/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Lightweight, deliberately lossy Markdown for ellipsised list previews, including
// server snippets that may already be flattened or cut mid-marker.
export function snippetText(source: string): string {
    return source
        .replace(/^(?:[ \t]*(?:#{1,6}[ \t]+|>[ \t]*|[-*+][ \t]+|\d+[.)][ \t]+))+/gm, "")
        .replace(/!?(?:\[([^\]]*)\])\((?:[^()\n]|\([^()]*\))*\)/g, "$1")
        .replace(/\(https?:\/\/[^)]+\)/g, "")
        .replace(/<\/?[a-z][^<>]*>/gi, "")
        .replace(/(^|\s)#{1,6}\s+/g, "$1")
        .replace(/[*`]|~~+/g, "")
        .replace(/(?<!\w)_+|_+(?!\w)/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

// One emoji (a flag, a keycap, or a pictograph with its joiners, skin tone and variation selector)
// and the space after it. A symbol marked for text presentation is text, and so are the copyright
// and trademark signs, which count as pictographs.
const PICTOGRAPH = String.raw`\p{Extended_Pictographic}(?!\uFE0E)(?:\uFE0F|\p{EMod})?[\u{E0020}-\u{E007F}]*`;
const LEADING_EMOJI = new RegExp(
    String.raw`^(?:(?![©®™])(?:\p{RI}{2}|[0-9#*]\uFE0F?\u20E3|${PICTOGRAPH}(?:\u200D${PICTOGRAPH})*)\s*)+`,
    "u",
);

/**
 * A message as the one-line preview of a list row. Status notes open with an emoji, which draws
 * larger than the words and starts off the title's left edge, so the row leaves it out. A message
 * of only emoji stays as it is.
 */
export function rowPreviewText(source: string): string {
    const text = snippetText(source);
    return text.replace(LEADING_EMOJI, "") || text;
}
