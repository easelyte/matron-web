/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Display helpers for file previews.

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

/** Human-readable byte size. 0 → "0 B"; keeps one decimal above KiB (e.g. "1.4 MiB"). */
export function humanizeSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
    return `${rounded} ${UNITS[unit]}`;
}

/**
 * Relative mtime for browsing ("just now", "5m ago", "3d ago"), falling back to an absolute
 * short date beyond a week. `mtimeMs` is epoch milliseconds; `now` is injectable for tests.
 */
export function humanizeMtime(mtimeMs: number, now: number = Date.now()): string {
    if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return "";
    const deltaSec = Math.max(0, Math.round((now - mtimeMs) / 1000));
    if (deltaSec < 45) return "just now";
    const min = Math.round(deltaSec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.round(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.round(hr / 24);
    if (day < 7) return `${day}d ago`;
    return new Date(mtimeMs).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** Lowercase extension without the dot (e.g. "ts"), or "" when there is none. */
export function extensionOf(name: string): string {
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || dot === name.length - 1) return "";
    return name.slice(dot + 1).toLowerCase();
}
