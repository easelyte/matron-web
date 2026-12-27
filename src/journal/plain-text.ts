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

// One emoji with its joiners, skin tone and variation selector, or a flag, and the space after it.
// The copyright and trademark signs count as pictographs but are text.
const LEADING_EMOJI =
    /^(?:(?![©®™])(?:\p{RI}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{EMod})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{EMod})?)*)[\s\uFE0E\uFE0F]*)+/u;

/**
 * A message as the one-line preview of a list row. Status notes open with an emoji, which draws
 * larger than the words and starts off the title's left edge, so the row leaves it out. A message
 * of only emoji stays as it is.
 */
export function rowPreviewText(source: string): string {
    const text = snippetText(source);
    return text.replace(LEADING_EMOJI, "") || text;
}
