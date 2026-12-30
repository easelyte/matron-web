/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Words from outside without the characters that hide or turn text around. Small: loads with little else. */
export function cleanPeopleChatText(text: string): string {
    return text
        .trim()
        .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
        .replace(/(?![\n\t\u200c\u200d])[\p{Cc}\p{Cf}\u{e0000}-\u{e007f}]/gu, "")
        .replace(/(?<=^|\n)(?:[^\S\n]*\n){2,}[^\S\n]*(?=\n|$)/gu, "\n");
}
