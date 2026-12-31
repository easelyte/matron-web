/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { UsageHistory, UsageMeterHistory } from "./history";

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

// Standard first-party USD / million tokens: input, output, cache read, cache write. Claude
// assumes 5-minute cache writes; models with a higher long-prompt rate use their ordinary one,
// as day totals do not say how long each prompt was.
// https://platform.claude.com/docs/en/about-claude/pricing
// https://developers.openai.com/api/docs/pricing
export const PRICES_AS_OF = "2026-12-31";
const PRICES: [RegExp, readonly [number, number, number, number]][] = [
    [/^claude-fable-5-2$/, [8, 40, 0.2, 10]],
    [/^claude-fable-5-1$/, [10, 50, 0.25, 12.5]],
    [/^claude-fable-5$/, [10, 50, 1, 12.5]],
    [/^claude-opus-5-[56]$/, [4, 20, 0.2, 5]],
    [/^claude-opus-(?:4-[5-8]|5)$/, [5, 25, 0.5, 6.25]],
    [/^claude-sonnet-5-[56]$/, [2, 10, 0.1, 2.5]],
    [/^claude-sonnet-5$/, [2, 10, 0.2, 2.5]],
    [/^claude-sonnet-4(?:-[56])?$/, [3, 15, 0.3, 3.75]],
    [/^claude-haiku-5-5$/, [0.1, 0.5, 0.01, 0.125]],
    [/^claude-haiku-4-5$/, [1, 5, 0.1, 1.25]],
    [/^gpt-6\.[23]-astra$/, [8, 40, 0.4, 10]],
    [/^gpt-6-astra$/, [10, 50, 1, 12.5]],
    [/^gpt-6\.[12]-sol$/, [2, 10, 0.1, 2.5]],
    [/^gpt-6-sol$/, [2, 10, 0.2, 2.5]],
    [/^gpt-6\.1-terra$/, [1, 5, 0.05, 1.25]],
    [/^gpt-6-luna$/, [0.1, 0.5, 0.01, 0.125]],
    [/^gpt-5\.6-sol$/, [5, 30, 0.5, 6.25]],
    [/^gpt-5\.6-terra$/, [2, 12, 0.2, 2.5]],
    [/^gpt-5\.6-luna$/, [0.2, 1.2, 0.02, 0.25]],
    // No cache write price: writes are billed as ordinary input.
    [/^gpt-5\.5$/, [5, 30, 0.5, 5]],
    [/^gpt-5\.[23](?:-codex)?$/, [1.75, 14, 0.175, 1.75]],
    [/^gpt-5(?:\.1)?(?:-codex)?$/, [1.25, 10, 0.125, 1.25]],
    [/^gpt-5-mini$/, [0.25, 2, 0.025, 0.25]],
];

/** A model id without its release date or context-size suffix. */
const modelId = (model: string): string =>
    model
        .toLowerCase()
        .replace(/\[[^\]]*\]$/, "")
        .replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");

/** The line a model is counted under. It goes by the family's name, not by the price table, so
 * a new release joins its family before it has a price. */
function modelFamily(id: string, raw: string): string {
    const name = /^(?:claude-)?(?:[\d-]+-)?(opus|sonnet|haiku|fable|mythos)\b/.exec(id)?.[1];
    if (name) return name[0].toUpperCase() + name.slice(1);
    const gpt = /^gpt-(\d+(?:\.\d+)?)(?:-(sol|terra|luna|astra)\b)?(?:-codex)?(-mini)?/.exec(id);
    if (!gpt) return raw;
    return gpt[2] ? "GPT " + gpt[2][0].toUpperCase() + gpt[2].slice(1) : "GPT-" + gpt[1] + (gpt[3] ? " mini" : "");
}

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
        const model = modelId(r.model);
        const price = PRICES.find(([match]) => match.test(model))?.[1];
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
                ? counts.reduce((sum, n, i) => sum + n * price[i], 0) / 1_000_000
                : null;
        return [
            {
                day: r.day,
                account: text(r.account)
                    ? (r.agent === "claude" ? "Claude · " : r.agent === "codex" ? "Codex · " : "") + r.account
                    : "Unknown account",
                model: modelFamily(model, r.model),
                machine: r.machine,
                tokens,
                cost,
            },
        ];
    });
}

export function ranked(days: TokenDay[], group: Group, [from, to]: Dates) {
    const rows = new Map<string, { name: string; tokens: number; cost: number | null; unpriced: boolean }>();
    let total = 0,
        cost: number | null = null,
        unpriced = false;
    for (const day of days) {
        if (day.day < from || day.day > to || day.tokens === 0) continue;
        const name = day[group];
        const row = rows.get(name) ?? { name, tokens: 0, cost: null, unpriced: false };
        row.tokens += day.tokens;
        total += day.tokens;
        if (day.cost === null) row.unpriced = unpriced = true;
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

/** The latest observation on each UTC day, or the previous known value within
 * the same window. Never extrapolate backwards or across a reset. Older
 * journals only have window summaries; use their actual last-reading date
 * when known, not the scheduled reset date. */
function allowanceDays(meter: UsageMeterHistory, start: number, count: number, now: number) {
    const windows = [...meter.windows, ...(meter.current ? [meter.current] : [])].map((window) => {
        const current = window === meter.current;
        const end = window.endedAt ?? window.resetsAt;
        const summaryAt = current
            ? (meter.current?.asOf ?? now)
            : (window.lastAt ?? end - (window.lastReadingGapS ?? 0) * 1000);
        const readings = (window.dailySamples ?? []).map((s) => ({ at: s.hour, used: s.percent }));
        readings.unshift({ at: summaryAt, used: 100 - window.unused });
        const valid = readings.filter((r) => r.at <= end && r.at <= now).sort((a, b) => b.at - a.at);
        // The journal rounds scheduled resets to an hour; the first observed
        // hour can begin just before its nominal start.
        const nominalStart = window.weekStart ?? window.resetsAt - 7 * DAY;
        return {
            start: Math.min(nominalStart, valid.at(-1)?.at ?? nominalStart),
            end,
            readings: valid,
            partial: current || (!window.lastAt && !window.dailySamples),
        };
    });
    windows.sort((a, b) => b.start - a.start || b.end - a.end);
    return Array.from({ length: count }, (_, i) => {
        const day = start + i * DAY;
        const cutoff = Math.min(now, day + DAY - 1);
        if (cutoff < day) return null;
        // At a reset the new window takes precedence on that UTC date.
        // If there is no new window yet, the ending window can still supply
        // that day's reading, but cannot contribute to later dates.
        const candidates = windows.filter((w) => w.start <= cutoff && w.end >= day);
        let window = candidates[0];
        let reading = window?.readings.find((r) => r.at <= cutoff);
        if (!reading) {
            // An inferred start can overlap an older window. Its actual
            // observation today is still evidence, but don't carry that old
            // window forward into a newer window with no reading yet.
            for (const older of candidates.slice(1)) {
                const observed = older.readings.find((r) => r.at >= day && r.at <= cutoff);
                if (observed) {
                    window = older;
                    reading = observed;
                    break;
                }
            }
        }
        if (!window || !reading || (window.end === day && reading.at < day)) return null;
        const carried = reading.at < day;
        return { used: reading.used, carried, partial: carried || window.partial };
    });
}

/** Equal weight per account (absolute quotas are not available). The headline
 * weekly meter, not the separate waste-comparison flag, defines coverage. */
export function allowance(history: UsageHistory | undefined, [from, to]: Dates, now: number) {
    const start = dateMs(from);
    const count = Math.round((dateMs(to) - start) / DAY) + 1;
    const step = Math.max(1, Math.ceil(count / 8));
    const accounts = (history?.accounts ?? []).map((account) => {
        // Prefer the all-models weekly bucket even if an older journal
        // incorrectly marked a model-specific Codex bucket as primary.
        const meter =
            account.meters.find((m) => m.countsAsWaste === true && m.primary) ??
            account.meters.find((m) => m.countsAsWaste === true) ??
            account.meters.find((m) => m.primary);
        return meter ? allowanceDays(meter, start, count, now) : [];
    });
    return Array.from({ length: Math.ceil(count / step) }, (_, i) => {
        const first = i * step;
        const last = Math.min(count, first + step);
        const values: number[] = [];
        let partial = false;
        let carried = false;
        for (const days of accounts) {
            const readings = days.slice(first, last).filter((r) => r !== null);
            partial ||= readings.length < last - first || readings.some((r) => r.partial);
            carried ||= readings.some((r) => r.carried);
            if (readings.length) values.push(readings.reduce((a, r) => a + r.used, 0) / readings.length);
        }
        return {
            day: isoDay(start + first * DAY),
            end: isoDay(start + (last - 1) * DAY),
            used: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null,
            partial: values.length > 0 && partial,
            carried,
        };
    });
}
