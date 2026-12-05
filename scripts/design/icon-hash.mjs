/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createHash } from "node:crypto";

/** Canonicalize numeric spelling and separators, preserving SVG command case and order. */
export function normalizePath(value) {
    return (value.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) ?? [])
        .map((token) => (/^[a-zA-Z]$/.test(token) ? token : String(Number(token))))
        .join(" ");
}

export function iconHash(drawing) {
    if (!drawing) return "missing";
    const normalized = drawing.map(([tag, attrs]) => [
        tag,
        Object.entries(attrs)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, value]) => [
                key,
                ["d", "viewBox", "points", "cx", "cy", "r", "x", "y", "width", "height", "rx", "ry"].includes(key)
                    ? normalizePath(value)
                    : value,
            ]),
    ]);
    return createHash("sha256").update(JSON.stringify(normalized)).digest("hex").slice(0, 12);
}
