/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { estimate, normalizeModel } from "./prices";
import { USAGE_HISTORY_CACHE_MS } from "./history";

export type Range = { from: string; to: string };
export type Period = "Day" | "Week" | "Month" | "Custom";
export type Group = "account" | "model" | "machine";
export type TokenRow = {
    day: string;
    model: string;
    machine: string;
    account?: string | null;
    tokens: number;
    input_tokens?: number;
    output_tokens?: number;
    cache_read?: number;
    cache_create?: number;
};
export type TokenData = { legacy: boolean; rows: TokenRow[] };
const DAY = 86400000;
export function rangeFor(period: Exclude<Period, "Custom">, now: number): Range {
    const to = new Date(now).toISOString().slice(0, 10);
    const from = new Date(Date.parse(to) - (period === "Day" ? 0 : period === "Week" ? 6 : 29) * DAY)
        .toISOString()
        .slice(0, 10);
    return { from, to };
}
function validDay(day: string): boolean {
    return (
        /^\d{4}-\d{2}-\d{2}$/.test(day) &&
        Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().slice(0, 10) === day
    );
}
export function validRange({ from, to }: Range): boolean {
    return validDay(from) && validDay(to) && from <= to && Date.parse(to) - Date.parse(from) < 92 * DAY;
}
export function dateLabel(day: string): string {
    return new Date(day + "T00:00:00Z").toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
    });
}
export function parseTokens(raw: unknown): TokenData {
    if (!raw || typeof raw !== "object") throw new Error("Unreadable usage tokens");
    const body = raw as { rows?: unknown; by_day_machine_model?: unknown };
    const legacy = !Array.isArray(body.rows);
    const rows = legacy ? body.by_day_machine_model : body.rows;
    if (!Array.isArray(rows)) throw new Error("Unreadable usage tokens");
    return {
        legacy,
        rows: rows.filter(
            (r): r is TokenRow =>
                r &&
                typeof r.day === "string" &&
                validDay(r.day) &&
                typeof r.machine === "string" &&
                typeof r.model === "string" &&
                (r.account == null || typeof r.account === "string") &&
                typeof r.tokens === "number" &&
                Number.isFinite(r.tokens) &&
                r.tokens >= 0,
        ),
    };
}
export function breakdown(data: TokenData, range: Range, group: Group) {
    const groups = new Map<string, { name: string; tokens: number; cost: number | null }>();
    let partial = false;
    let total: number | null = null;
    for (const row of data.rows) {
        if (row.day < range.from || row.day > range.to) continue;
        const name = group === "model" ? normalizeModel(row.model) : row[group] || "Unknown account";
        const cost = data.legacy ? null : estimate(row);
        const entry = groups.get(name) ?? { name, tokens: 0, cost: null };
        entry.tokens += row.tokens;
        if (cost !== null) {
            entry.cost = (entry.cost ?? 0) + cost;
            total = (total ?? 0) + cost;
        } else partial = true;
        groups.set(name, entry);
    }
    const rows = [...groups.values()].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
    const sum = rows.reduce((n, r) => n + r.tokens, 0);
    return { total, partial, rows: rows.map((r) => ({ ...r, share: sum ? (100 * r.tokens) / sum : 0 })) };
}
let cacheSession: number | undefined;
const cache = new Map<string, { at: number; value: TokenData }>();
export async function readUsageTokens(
    read: (range: Range) => Promise<unknown>,
    session: () => number,
    range: Range,
): Promise<TokenData> {
    const current = session();
    if (cacheSession !== current) {
        cache.clear();
        cacheSession = current;
    }
    const key = range.from + "/" + range.to;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < USAGE_HISTORY_CACHE_MS) return cached.value;
    const value = parseTokens(await read(range));
    if (session() === current && cacheSession === current) cache.set(key, { at: Date.now(), value });
    return value;
}
