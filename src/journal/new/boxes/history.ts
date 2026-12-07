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
 *
 * Journals that date each week (`week_start`) get a real week axis: a week is placed by its
 * date, and a finished week with no reading shows as a gap. Older journals' weeks are paired by
 * position. A meter only counts as waste where the journal says so (`counts_as_waste`: the
 * all-models week, not a per-model one spent from it).
 */

export interface UsageWindow {
    /** When the week reset (epoch ms). */
    resetsAt: number;
    /** Percent of the allowance left unused at the reset. */
    unused: number;
    /** When the week began (epoch ms): the reset a week before. Absent from older journals. */
    weekStart?: number;
    /** How long before the reset the last reading was taken, in seconds. Absent from older journals. */
    lastReadingGapS?: number;
}

/** A finished week in range with no reading at all (listed by newer journals so it shows as a gap). */
export interface UnknownWindow {
    resetsAt: number;
    weekStart: number;
}

export interface UsageMeterHistory {
    id: string;
    label: string;
    /** The account's headline meter (Claude's all-models week, Codex's weekly). */
    primary: boolean;
    /** The week in progress, so far. */
    current: { resetsAt: number; unused: number; weekStart?: number } | null;
    /** Finished weeks, newest first. */
    windows: UsageWindow[];
    /** Finished weeks with no reading, newest first; never in `averageUnused`. */
    unknownWindows: UnknownWindow[];
    /** Mean unused share over `windows`; null when there are none. */
    averageUnused: number | null;
    /**
     * Whether what this meter leaves unused is waste: true for the all-models week, false for a
     * per-model week (spent from the same allowance). Null from a journal that does not say.
     */
    countsAsWaste: boolean | null;
}

export interface UsageAccount {
    key: string;
    agent: "claude" | "codex";
    email: string | null;
    /** The login's plan, when the journal names it (Codex). */
    plan: string | null;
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
/** An epoch-ms field: a positive finite number, else null. */
const ms = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/**
 * A week's reset and start: the ISO `resets_at` (required), and from newer journals `reset_at` and
 * `week_start` in ms. A `week_start` that is not before the reset is dropped, so the week falls
 * back to being placed by position.
 */
function parseDates(w: Obj | null): { resetsAt: number; weekStart?: number } | null {
    const resetsAt = time(w?.resets_at) ?? ms(w?.reset_at);
    if (resetsAt === null) return null;
    const weekStart = ms(w?.week_start);
    return weekStart !== null && weekStart < resetsAt ? { resetsAt, weekStart } : { resetsAt };
}

function parseWindow(raw: unknown): UsageWindow | null {
    const w = obj(raw);
    const dates = parseDates(w);
    const unused = pct(w?.unused);
    if (dates === null || unused === null) return null;
    const gap = w?.last_reading_gap_s;
    return {
        ...dates,
        unused,
        ...(typeof gap === "number" && Number.isFinite(gap) && gap >= 0 ? { lastReadingGapS: gap } : {}),
    };
}

function parseUnknown(raw: unknown): UnknownWindow | null {
    const dates = parseDates(obj(raw));
    return dates?.weekStart !== undefined ? { resetsAt: dates.resetsAt, weekStart: dates.weekStart } : null;
}

function parseMeter(raw: unknown): UsageMeterHistory | null {
    const m = obj(raw);
    if (!m || typeof m.id !== "string" || !m.id) return null;
    const window = m.current === undefined ? null : parseWindow(m.current);
    const current = window
        ? {
              resetsAt: window.resetsAt,
              unused: window.unused,
              ...(window.weekStart !== undefined ? { weekStart: window.weekStart } : {}),
          }
        : null;
    const windows = (Array.isArray(m.windows) ? m.windows : [])
        .map(parseWindow)
        .filter((w): w is UsageWindow => w !== null)
        .sort((a, b) => b.resetsAt - a.resetsAt);
    const unknownWindows = (Array.isArray(m.unknown_windows) ? m.unknown_windows : [])
        .map(parseUnknown)
        .filter((w): w is UnknownWindow => w !== null)
        .sort((a, b) => b.resetsAt - a.resetsAt);
    return {
        id: m.id,
        label: typeof m.label === "string" && m.label ? m.label : m.id,
        primary: m.primary === true,
        current,
        windows,
        unknownWindows,
        averageUnused: pct(m.average_unused),
        countsAsWaste: typeof m.counts_as_waste === "boolean" ? m.counts_as_waste : null,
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
        plan: typeof a.plan === "string" && a.plan ? a.plan : null,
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
    /**
     * A finished week with no reading between weeks that have one (or one the journal lists as
     * unknown): drawn as a visible gap, not as an empty slot. Only on a dated axis.
     */
    gap?: boolean;
    /**
     * The week's last reading was taken more than UNCERTAIN_GAP_S before its reset, so the week
     * may have spent more than it shows: still counted, but marked.
     */
    uncertain?: boolean;
}

export interface HistoryRow {
    key: string;
    /** "Claude · alice@example.com", "Claude · alice@example.com · Fable", "Codex · box-a". */
    title: string;
    /** "box-a", "2 boxes on one login: box-a, box-b". */
    sub: string;
    /**
     * Mean unused share over finished weeks only (the week in progress is not counted); null when
     * there are none, or when the meter does not count as waste.
     */
    average: number | null;
    level: "high" | "low";
    /** False for a meter whose unused share is not waste (a per-model week): no average, never High. */
    waste: boolean;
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

/** The account is a login several boxes can share (not one box's own history). */
function isLogin(account: UsageAccount): boolean {
    return account.email !== null || account.key.startsWith("codex:account:");
}

/** "box-a", "2 boxes on one login: box-a, box-b"; a named plan leads: "Plus plan · box-a". */
function boxesText(account: UsageAccount): string {
    const n = account.boxes.length;
    const boxes =
        n === 0
            ? "No paired box"
            : n === 1
              ? account.boxes[0]
              : isLogin(account)
                ? `${n} boxes on one login: ${account.boxes.join(", ")}`
                : account.boxes.join(", ");
    const plan = account.plan ? `${account.plan[0].toUpperCase()}${account.plan.slice(1)} plan` : null;
    return plan ? `${plan} · ${boxes}` : boxes;
}

/** A week whose last reading came more than this before its reset (seconds) is marked uncertain. */
export const UNCERTAIN_GAP_S = 12 * 3600;

/** " · last reading 14h before reset" for an uncertain week; "" otherwise. */
function uncertainNote(week: UsageWindow | undefined): string {
    const gap = week?.lastReadingGapS;
    if (gap === undefined || gap <= UNCERTAIN_GAP_S) return "";
    const hours = gap / 3600;
    const span = hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`;
    return ` · last reading ${span} before reset`;
}

function finishedBar(i: number, start: number, week: UsageWindow | undefined, gap = false): HistoryBar {
    const label = shortDate(start);
    const note = uncertainNote(week);
    return {
        key: `w${i}`,
        title: `Week of ${label}: ${week ? `${week.unused}% unused${note}` : "no reading"}`,
        axis: i % 3 === 0 ? label : null,
        unused: week?.unused ?? null,
        current: false,
        ...(gap ? { gap: true } : {}),
        ...(note ? { uncertain: true } : {}),
    };
}

/** Every finished week carries its start date, so the row can be laid out on a real week axis. */
function isDated(meter: UsageMeterHistory): boolean {
    return meter.windows.length > 0
        ? meter.windows.every((w) => w.weekStart !== undefined)
        : meter.current?.weekStart !== undefined;
}

/**
 * Finished weeks on a week axis: slot `i` is the week that began `HISTORY_WEEKS - i` weeks before
 * the week in progress, and each week goes in the slot its `week_start` names. A slot with no reading between the oldest dated week
 * and now, or one the journal lists as unknown, is a gap; older slots are before the history began.
 */
function datedBars(meter: UsageMeterHistory, now: number): HistoryBar[] {
    // The week in progress begins at its own week_start (else a week before its reset); with no
    // week in progress, a whole number of weeks on from the newest finished week's reset, so the
    // axis ends at the week holding `now`.
    const resets = [...meter.windows, ...meter.unknownWindows].map((w) => w.resetsAt);
    const current = meter.current;
    let currentStart = current
        ? (current.weekStart ?? current.resetsAt - WEEK_MS)
        : resets.length
          ? Math.max(...resets)
          : now - WEEK_MS;
    if (!current) while (currentStart + WEEK_MS <= now) currentStart += WEEK_MS;
    // Weeks back from the week in progress. A reset that moved a few hours either way stays in its
    // week; a week that ended days before this one began still sits next to it, and the time it
    // does not cover only becomes a gap once it is most of a week.
    const slotOf = (weekStart: number): number =>
        HISTORY_WEEKS - Math.max(1, Math.floor((currentStart - weekStart) / WEEK_MS + 0.25));
    const weeks: Array<UsageWindow | undefined> = new Array(HISTORY_WEEKS).fill(undefined);
    const unknown = new Set<number>();
    let oldest = HISTORY_WEEKS;
    for (const week of meter.windows) {
        const slot = slotOf(week.weekStart!);
        if (slot < 0 || slot >= HISTORY_WEEKS) continue;
        // Two readings in one slot (a reset that moved): the later week wins.
        if (!weeks[slot] || week.resetsAt > weeks[slot]!.resetsAt) weeks[slot] = week;
        oldest = Math.min(oldest, slot);
    }
    for (const week of meter.unknownWindows) {
        const slot = slotOf(week.weekStart);
        if (slot < 0 || slot >= HISTORY_WEEKS) continue;
        unknown.add(slot);
        oldest = Math.min(oldest, slot);
    }
    return weeks.map((week, i) =>
        finishedBar(i, currentStart - (HISTORY_WEEKS - i) * WEEK_MS, week, !week && (unknown.has(i) || i > oldest)),
    );
}

function bars(meter: UsageMeterHistory, now: number): HistoryBar[] {
    const finished = isDated(meter) ? datedBars(meter, now) : positionBars(meter, now);
    return [...finished, currentBar(meter, now)];
}

function positionBars(meter: UsageMeterHistory, now: number): HistoryBar[] {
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
        out.push(finishedBar(i, reset - WEEK_MS, week));
    }
    return out;
}

function currentBar(meter: UsageMeterHistory, now: number): HistoryBar {
    const current = meter.current;
    const used = current ? 100 - current.unused : null;
    const start = current ? (current.weekStart ?? current.resetsAt - WEEK_MS) : 0;
    const length = current ? current.resetsAt - start : WEEK_MS;
    const elapsed = current ? Math.round(Math.min(100, Math.max(0, ((now - start) / length) * 100))) : null;
    return {
        key: "now",
        title: current ? `Week in progress: ${used}% used of ${elapsed}% elapsed` : "Week in progress: no reading yet",
        axis: null,
        unused: current?.unused ?? null,
        current: true,
        used,
        elapsed,
    };
}

/** One row per account and meter (headline meter first), skipping meters with no reading at all. */
export function historyRows(history: UsageHistory, now: number): HistoryRow[] {
    const rows: HistoryRow[] = [];
    for (const account of history.accounts) {
        const meters = [...account.meters].sort((a, b) => Number(b.primary) - Number(a.primary));
        for (const meter of meters) {
            if (!meter.windows.length && !meter.current) continue;
            const title = accountTitle(account);
            // A journal that does not say counts every meter, as before.
            const waste = meter.countsAsWaste !== false;
            const average = waste ? meter.averageUnused : null;
            rows.push({
                key: `${account.key}|${meter.id}`,
                title: meter.primary ? title : `${meterName(meter.label)} · ${title}`,
                sub: boxesText(account),
                average,
                level: (average ?? 0) >= HISTORY_HIGH ? "high" : "low",
                waste,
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
        .map((bar) => bar.title.replace(/^Week of /, "").replace(/: (\d+)% unused/, " $1%"));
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

/**
 * Weekly snapshots, not daily consumption. Keep the completed reset readings in the selected
 * range and the week in progress separately. Percentages are averaged over reporting accounts
 * (not summed), and secondary model meters that share the allowance are excluded.
 */
export function allowancePeriods(history: UsageHistory | undefined, range: { from: string; to: string }, now: number) {
    if (!history?.accounts.length) return [];
    const day = 86400000;
    const start = Date.parse(range.from);
    const end = Date.parse(range.to);
    const meters = history.accounts.map(
        (a) => a.meters.find((m) => m.primary) ?? a.meters.find((m) => m.countsAsWaste === true),
    );
    const bins: { label: string; used: number | null; partial: boolean }[] = [];
    function bin(label: string, values: ({ unused: number; partial: boolean } | null)[]) {
        const known = values.filter((v) => v !== null);
        return {
            label,
            used: known.length ? Math.round(known.reduce((s, v) => s + 100 - v.unused, 0) / known.length) : null,
            partial: known.length !== meters.length || known.some((v) => v.partial),
        };
    }
    for (let last = end; last >= start; last -= 7 * day) {
        const first = Math.max(start, last - 6 * day);
        const label = new Date(last).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
        const values = meters.map((m) => {
            const w = m?.windows.find((w) => w.resetsAt >= first && w.resetsAt < last + day && w.resetsAt <= now);
            return w ? { unused: w.unused, partial: (w.lastReadingGapS ?? 0) > UNCERTAIN_GAP_S } : null;
        });
        bins.unshift(bin(label, values));
    }
    if (now >= start && now < end + day) {
        const current = bin(
            "So far",
            meters.map((m) => (m?.current ? { unused: m.current.unused, partial: false } : null)),
        );
        // The Day view may not have a reset today; keep the current reading without a fake gap.
        if (start === end && bins[0]?.used === null) bins.pop();
        bins.push(current);
    }
    return bins;
}
