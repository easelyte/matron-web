/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Number and time formatting for Boxes. Pure; `now` is always passed in so tests and the
   shared minute clock agree. */

// 1024-based steps, so IEC names.
const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

/** 1024-based, one decimal under 10 of a unit, none above: "812 MiB", "3.4 GiB", "92 GiB". */
export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return "—";
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const digits = unit === 0 || value >= 10 ? 0 : 1;
    return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

/** Duration in seconds → "45s", "12m", "3h 20m", "4d 6h". */
export function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return "—";
    const s = Math.round(seconds);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
    const d = Math.floor(h / 24);
    return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** Past or future relative time: "just now", "4m ago", "in 2h", "3d ago". */
export function formatRelative(ms: number, now: number): string {
    const delta = ms - now;
    const abs = Math.abs(delta);
    if (abs < 45_000) return "just now";
    const text = formatDuration(abs / 1000).split(" ")[0];
    return delta < 0 ? `${text} ago` : `in ${text}`;
}

/** Short names for Claude and Codex limit lines. */
export function limitLabel(id: string, label: string): string {
    if (id === "session") return "5-hour";
    if (id === "week_all") return "Week";
    const codex = /^Codex · (.+)$/.exec(label);
    if (codex) return codex[1];
    const week = /^Week \((.+)\)$/.exec(label);
    if (week) return `Week · ${week[1]}`;
    return label;
}
