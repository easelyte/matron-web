/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { UsageHistory } from "./history";

export const DAY = 86_400_000;
export type Range = "Day" | "Week" | "Month" | "Custom";
export type Group = "account" | "model" | "machine";
export type Dates = [string, string];
export const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const dateMs = (day: string): number => Date.parse(day + "T00:00:00Z");
export const dateLabel = (day: string): string =>
    new Date(dateMs(day)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export function rangeDates(range: Range, now: number, custom: Dates): Dates {
    return range === "Custom"
        ? custom
        : [isoDay(now - (range === "Day" ? 0 : range === "Week" ? 6 : 29) * DAY), isoDay(now)];
}

// Standard first-party USD / million tokens. Claude assumes 5-minute cache creation;
// GPT-5 has no separate write surcharge (writes billed as ordinary input).
// https://platform.claude.com/docs/en/about-claude/pricing
// https://developers.openai.com/api/docs/pricing
export const PRICES_AS_OF = "2026-12-07";
const PRICES: [RegExp, string, readonly [number, number, number, number]][] = [
    [/^claude-opus-5-5(?:-\d{8})?$/, "Opus", [4, 20, 0.2, 5]],
    [/^claude-sonnet-5-5(?:-\d{8})?$/, "Sonnet", [2, 10, 0.1, 2.5]],
    [/^claude-sonnet-5(?:-\d{8})?$/, "Sonnet", [2, 10, 0.2, 2.5]],
    [/^claude-opus-(?:4-[5-8]|5)(?:-\d{8})?$/, "Opus", [5, 25, 0.5, 6.25]],
    [/^claude-sonnet-4(?:-[56])?(?:-\d{8})?$/, "Sonnet", [3, 15, 0.3, 3.75]],
    [/^gpt-5(?:\.1)?(?:-codex)?(?:-\d{4}-\d{2}-\d{2})?$/, "GPT-5", [1.25, 10, 0.125, 1.25]],
    [/^gpt-5-mini(?:-\d{4}-\d{2}-\d{2})?$/, "GPT-5 mini", [0.25, 2, 0.025, 0.25]],
    [/^gpt-5\.5(?:-\d{4}-\d{2}-\d{2})?$/, "GPT-5.5", [2.5, 15, 0.25, 2.5]],
    [/^gpt-5\.2(?:-codex)?(?:-\d{4}-\d{2}-\d{2})?$/, "GPT-5.2", [1.75, 14, 0.175, 1.75]],
];

type TokenDay = { day: string; account: string; model: string; machine: string; tokens: number; cost: number | null };
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const text = (s: unknown): s is string => typeof s === "string" && s.length > 0;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const dayValid = (d: unknown): d is string =>
    text(d) && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(dateMs(d)) && isoDay(dateMs(d)) === d;

export function tokenDays(raw: unknown): TokenDay[] {
    // Prefer the account-attributed projection when supplied; never add overlapping marginals.
    // The original endpoint only exposes by_day_machine_model with total tokens. Those rows
    // remain useful for shares, but an input/output/cache split cannot be recovered from a total.
    const body = obj(raw);
    const rows = body.by_day_account_machine_model ?? body.by_day_machine_model;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((value): TokenDay[] => {
        const r = obj(value);
        if (!dayValid(r.day) || !text(r.model) || !text(r.machine)) return [];
        const model = r.model.toLowerCase();
        const price = PRICES.find(([match]) => match.test(model));
        const counts = [
            r.input_tokens,
            r.output_tokens,
            r.cache_read ?? r.cache_read_tokens,
            r.cache_create ?? r.cache_write_tokens,
        ];
        const typedTotal = counts.every(count) ? counts.reduce((a, b) => a + b, 0) : null;
        const tokens = count(r.tokens) ? r.tokens : typedTotal;
        if (!count(tokens)) return [];
        const cost =
            price && counts.every(count) && typedTotal === tokens
                ? counts.reduce((sum, n, i) => sum + n * price[2][i], 0) / 1_000_000
                : null;
        return [
            {
                day: r.day,
                account: text(r.account)
                    ? (r.agent === "claude" ? "Claude · " : r.agent === "codex" ? "Codex · " : "") + r.account
                    : "Unknown account",
                model: price?.[1] ?? r.model,
                machine: r.machine,
                tokens,
                cost,
            },
        ];
    });
}

export function ranked(days: TokenDay[], group: Group, [from, to]: Dates) {
    const rows = new Map<string, { name: string; tokens: number; cost: number | null }>();
    let total = 0,
        cost: number | null = null,
        unpriced = false;
    for (const day of days) {
        if (day.day < from || day.day > to || day.tokens === 0) continue;
        const name = day[group];
        const row = rows.get(name) ?? { name, tokens: 0, cost: null };
        row.tokens += day.tokens;
        total += day.tokens;
        if (day.cost === null) unpriced = true;
        else {
            row.cost = (row.cost ?? 0) + day.cost;
            cost = (cost ?? 0) + day.cost;
        }
        rows.set(name, row);
    }
    return {
        cost,
        unpriced,
        rows: [...rows.values()]
            .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
            .map((row) => ({ ...row, share: total ? (100 * row.tokens) / total : 0 })),
    };
}

/** Weekly allowance samples, not daily consumption. Place finished readings on their reset day;
 * the current reading on its sample date (today for old journals that omit as_of).
 * Missing dates remain unknown, never fabricated/interpolated.
 * Equal weight per account (absolute quotas are not available). */
export function allowance(history: UsageHistory | undefined, [from, to]: Dates, now: number) {
    const start = dateMs(from),
        end = dateMs(to);
    const count = Math.round((end - start) / DAY) + 1;
    const step = Math.max(1, Math.ceil(count / 8));
    const accounts = history?.accounts ?? [];
    return Array.from({ length: Math.ceil(count / step) }, (_, i) => {
        const first = start + i * step * DAY,
            last = Math.min(end, first + (step - 1) * DAY);
        const values: number[] = [];
        let uncertain = false;
        for (const account of accounts) {
            const meter = account.meters.find((m) => m.primary && m.countsAsWaste !== false);
            if (!meter) continue;
            const within = (ms: number) => {
                const date = dateMs(isoDay(ms));
                return date >= first && date <= last;
            };
            const samples = meter.windows.filter((w) => !w.endedEarly && within(w.resetsAt));
            const readings = samples.map((w) => 100 - w.unused);
            uncertain ||=
                samples.some((w) => (w.lastReadingGapS ?? 0) > 12 * 3600) ||
                meter.unknownWindows.some((w) => within(w.resetsAt));
            const current = meter.current;
            const sampleDate = current?.asOf ?? now;
            if (current && current.resetsAt > now && sampleDate <= now && within(sampleDate)) {
                readings.push(100 - current.unused);
                uncertain = true;
            }
            if (readings.length) values.push(readings.reduce((a, b) => a + b, 0) / readings.length);
        }
        return {
            day: isoDay(first),
            end: isoDay(last),
            used: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null,
            partial: values.length > 0 && (values.length < accounts.length || uncertain),
        };
    });
}
