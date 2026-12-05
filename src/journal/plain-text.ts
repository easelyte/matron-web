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
