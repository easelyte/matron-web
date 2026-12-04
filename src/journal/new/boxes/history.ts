/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen's Usage history tab, as data: the journal's GET /usage/history (each account's
 * weekly meters, the share of the allowance left unused when each recent week reset, and the week
 * in progress), parsed and laid out as one row of weekly bars per account and meter. Boxes on one
 * login are one account. Pure: the parser never throws, and drops what it cannot read.
 */

export interface UsageWindow {
    /** When the week reset (epoch ms). */
    resetsAt: number;
    /** Percent of the allowance left unused at the reset. */
    unused: number;
}

export interface UsageMeterHistory {
    id: string;
    label: string;
    /** The account's headline meter (Claude's all-models week, Codex's weekly). */
    primary: boolean;
    /** The week in progress, so far. */
    current: { resetsAt: number; unused: number } | null;
    /** Finished weeks, newest first. */
    windows: UsageWindow[];
    /** Mean unused share over `windows`; null when there are none. */
    averageUnused: number | null;
}

export interface UsageAccount {
    key: string;
    agent: "claude" | "codex";
    email: string | null;
    /** Names of the paired boxes that reported into these weeks. */
    boxes: string[];
    meters: UsageMeterHistory[];
}

export interface UsageHistory {
    weeks: number;
    accounts: UsageAccount[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null);
const pct = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(100, Math.max(0, v))) : null;
const time = (v: unknown): number | null => {
    const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
    return Number.isFinite(t) ? t : null;
};

function parseWindow(raw: unknown): UsageWindow | null {
    const w = obj(raw);
    const resetsAt = time(w?.resets_at);
    const unused = pct(w?.unused);
    return resetsAt !== null && unused !== null ? { resetsAt, unused } : null;
}

function parseMeter(raw: unknown): UsageMeterHistory | null {
    const m = obj(raw);
    if (!m || typeof m.id !== "string" || !m.id) return null;
    const current = m.current === undefined ? null : parseWindow(m.current);
    const windows = (Array.isArray(m.windows) ? m.windows : [])
        .map(parseWindow)
        .filter((w): w is UsageWindow => w !== null)
        .sort((a, b) => b.resetsAt - a.resetsAt);
    return {
        id: m.id,
        label: typeof m.label === "string" && m.label ? m.label : m.id,
        primary: m.primary === true,
        current,
        windows,
        averageUnused: pct(m.average_unused),
    };
}

function parseAccount(raw: unknown): UsageAccount | null {
    const a = obj(raw);
    if (!a || typeof a.key !== "string" || (a.agent !== "claude" && a.agent !== "codex")) return null;
    const meters = (Array.isArray(a.meters) ? a.meters : [])
        .map(parseMeter)
        .filter((m): m is UsageMeterHistory => m !== null);
    return {
        key: a.key,
        agent: a.agent,
        email: typeof a.email === "string" && a.email ? a.email : null,
        boxes: (Array.isArray(a.boxes) ? a.boxes : []).filter((b): b is string => typeof b === "string" && !!b),
        meters,
    };
}

/** GET /usage/history's body; null when it is not that shape at all. */
export function parseUsageHistory(raw: unknown): UsageHistory | null {
    const body = obj(raw);
    if (!body || !Array.isArray(body.accounts)) return null;
    return {
        weeks: typeof body.weeks === "number" && body.weeks > 0 ? Math.round(body.weeks) : HISTORY_WEEKS,
        accounts: body.accounts.map(parseAccount).filter((a): a is UsageAccount => a !== null),
    };
}

/* ---------- Layout ---------- */

/** Finished weeks shown per row; the week in progress is one more bar. */
export const HISTORY_WEEKS = 12;
/** At or over this average unused share, a row reads as waste (warn colour). */
export const HISTORY_HIGH = 50;

const WEEK_MS = 7 * 86_400_000;

export interface HistoryBar {
    key: string;
    /**
     * "Week of 9/7: 22% unused", "Week of 9/7: no reading", and for the week in progress "Week in
     * progress: 61% used of 71% elapsed".
     */
    title: string;
    /** Axis label under every third finished week: "9/7"; null otherwise. */
    axis: string | null;
    /** Finished weeks: unused at the reset. The week in progress: unused so far (not comparable). */
    unused: number | null;
    current: boolean;
    /** The week in progress only: share of the allowance used so far. */
    used?: number | null;
    /** The week in progress only: share of the week gone by (the week is the 7 days before its reset). */
    elapsed?: number | null;
}

export interface HistoryRow {
    key: string;
    /** "Claude · alice@example.com", "Claude · alice@example.com · Fable", "Codex · box-a". */
    title: string;
    /** "box-a", "2 boxes on one login: box-a, box-b". */
    sub: string;
    /** Mean unused share over finished weeks only (the week in progress is not counted). */
    average: number | null;
    level: "high" | "low";
    /** Oldest first; the last one is the week in progress. */
    bars: HistoryBar[];
}

/** "9/7": month and day, local time. */
export function shortDate(ms: number): string {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** "Week (Fable)" → "Fable", "Codex · Weekly" → "Weekly". */
function meterName(label: string): string {
    return /^Week \((.+)\)$/.exec(label)?.[1] ?? label.replace(/^Codex · /, "");
}

function accountTitle(account: UsageAccount): string {
    const agent = account.agent === "codex" ? "Codex" : "Claude";
    const who = account.email ?? (account.boxes.length === 1 ? account.boxes[0] : null);
    return who ? `${agent} · ${who}` : agent;
}

function boxesText(account: UsageAccount): string {
    const n = account.boxes.length;
    if (n === 0) return "No paired box";
    if (n === 1) return account.boxes[0];
    return account.email ? `${n} boxes on one login: ${account.boxes.join(", ")}` : account.boxes.join(", ");
}

function bars(meter: UsageMeterHistory, now: number): HistoryBar[] {
    // Finished weeks are paired by order: the newest finished window is the bar just before the week
    // in progress, the one before it the bar before that, and so on, so a reset time that moved
    // (a new plan, a shifted reset) does not blank a week. Only a history shorter than
    // HISTORY_WEEKS leaves gaps, at the old end.
    const anchor = meter.current?.resetsAt ?? (meter.windows.length ? meter.windows[0].resetsAt + WEEK_MS : now);
    // A gap is dated by counting back whole weeks from the oldest window there is.
    const oldest = meter.windows.length ? meter.windows[meter.windows.length - 1] : undefined;
    const out: HistoryBar[] = [];
    for (let i = 0; i < HISTORY_WEEKS; i++) {
        const back = HISTORY_WEEKS - 1 - i;
        const week = back < meter.windows.length ? meter.windows[back] : undefined;
        const reset =
            week?.resetsAt ??
            (oldest ? oldest.resetsAt - (back - (meter.windows.length - 1)) * WEEK_MS : anchor - (back + 1) * WEEK_MS);
        const start = shortDate(reset - WEEK_MS);
        out.push({
            key: `w${i}`,
            title: `Week of ${start}: ${week ? `${week.unused}% unused` : "no reading"}`,
            axis: i % 3 === 0 ? start : null,
            unused: week?.unused ?? null,
            current: false,
        });
    }
    const current = meter.current;
    const used = current ? 100 - current.unused : null;
    const elapsed = current
        ? Math.round(Math.min(100, Math.max(0, ((now - (current.resetsAt - WEEK_MS)) / WEEK_MS) * 100)))
        : null;
    out.push({
        key: "now",
        title: current ? `Week in progress: ${used}% used of ${elapsed}% elapsed` : "Week in progress: no reading yet",
        axis: null,
        unused: current?.unused ?? null,
        current: true,
        used,
        elapsed,
    });
    return out;
}

/** One row per account and meter (headline meter first), skipping meters with no reading at all. */
export function historyRows(history: UsageHistory, now: number): HistoryRow[] {
    const rows: HistoryRow[] = [];
    for (const account of history.accounts) {
        const meters = [...account.meters].sort((a, b) => Number(b.primary) - Number(a.primary));
        for (const meter of meters) {
            if (!meter.windows.length && !meter.current) continue;
            const title = accountTitle(account);
            rows.push({
                key: `${account.key}|${meter.id}`,
                title: meter.primary ? title : `${meterName(meter.label)} · ${title}`,
                sub: boxesText(account),
                average: meter.averageUnused,
                level: (meter.averageUnused ?? 0) >= HISTORY_HIGH ? "high" : "low",
                bars: bars(meter, now),
            });
        }
    }
    return rows;
}

/** The chart in words, for a screen reader: "Unused per week, oldest first: 9/7 22%, …". */
export function barsLabel(row: HistoryRow): string {
    const weeks = row.bars
        .filter((bar) => !bar.current)
        .map((bar) => bar.title.replace(/^Week of /, "").replace(/: (\d+)% unused$/, " $1%"));
    const current = row.bars.find((bar) => bar.current)!;
    return `Unused per week, oldest first: ${weeks.join(", ")}. ${current.title}.`;
}

/** How long a usage history answer is reused: it changes once a week per meter, plus the week in progress. */
export const USAGE_HISTORY_CACHE_MS = 10 * 60_000;

let historyCache: { session: number; at: number; value: unknown } | undefined;

/**
 * Read GET /usage/history through a short cache, so reopening the tab doesn't ask again. An answer
 * belongs to the session it was read under (`session()`, which moves on at sign-out); a failure is
 * not kept, and `fresh` bypasses and refreshes the cache.
 */
export async function readUsageHistory(
    read: () => Promise<unknown>,
    session: () => number,
    fresh = false,
): Promise<unknown> {
    const current = session();
    const cached = historyCache;
    if (!fresh && cached?.session === current && Date.now() - cached.at < USAGE_HISTORY_CACHE_MS) return cached.value;
    const value = await read();
    if (session() === current) historyCache = { session: current, at: Date.now(), value };
    return value;
}

/** Forget the cached answer (tests). */
export function resetUsageHistoryCache(): void {
    historyCache = undefined;
}
