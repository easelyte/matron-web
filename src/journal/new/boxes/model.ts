/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen in the new look, as data: one row per agent box from GET /devices (its
 * `status` box report, merged with any newer live `box_status` frame by the caller) and its
 * defaults for new sessions. Pure: `now` is passed in, so ages are computed at render and tests
 * pin them.
 */

import { dateTimeFormat, formatShortDate } from "../../date-format";
import { formatBytes, formatRelative, limitLabel } from "../../ops/format";
import { type BoxLimitLine } from "../../ops/model";
import { formatSampleAge, isSampleStale, resetDisplay, sampleAgeMs } from "../../status";
import { isObject, type BoxDefaults, type BoxStatus, type DeviceDTO } from "../../types";

/** Bar and gauge colour: under 50 ok, 50 to 79 warn, 80 and over critical. */
export type Level = "ok" | "warn" | "critical";

export function levelOf(percent: number): Level {
    return percent < 50 ? "ok" : percent < 80 ? "warn" : "critical";
}

/** Clamped to 0..100 and rounded, so the colour always matches the number shown; null if unusable. */
export function percentOf(value: number | null | undefined): number | null {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return Math.round(Math.min(100, Math.max(0, value)));
}

/** A limit line at or over this is "Near limit". */
export const NEAR_LIMIT = 80;

/**
 * online: connected now. asleep: not connected, but a bridge that has reported (bridges idle-stop
 * and wake on demand). offline: not connected and never sent a box report.
 */
export type BoxState = "online" | "asleep" | "offline";

export interface Meter {
    key: string;
    /** Short label in its account group: "5-hour", "Week", "Fable", "Weekly". */
    label: string;
    /** Unambiguous on its own, for screen readers and the Near limit pill's title: "Claude Week". */
    name: string;
    percent: number | null;
    weekly: boolean;
    reset?: string;
    /** Overrides the group's read age when this window came from a different report. */
    stale?: string | null;
}

/** The meter that makes a box "Near limit": the fullest shown weekly line at or over NEAR_LIMIT. */
export interface NearLimit {
    /** "Week 92%": the pill's visible reason. */
    text: string;
    /** "Claude Week at 92%". */
    title: string;
}

export interface UsageGroup {
    account: "claude" | "codex";
    label: string;
    meters: Meter[];
    login?: { text: string; broken: boolean };
    noFiveHour?: boolean;
    /**
     * When the account's week resets ("Sat 4am"), shown once on the provider heading. A meter
     * keeps its own reset only when it differs from this one.
     */
    reset?: string;
    /**
     * The group's weekly lines (or its other windows if there is no week) were read longer ago
     * than USAGE_STALE_MS: "read 2h ago". Absent when fresh.
     */
    stale?: string | null;
}

export interface BoxDisk {
    usedPercent: number | null;
    free: string;
    total: string;
}

export interface BoxRow {
    id: number;
    name: string;
    state: BoxState;
    /** "Online · as of 4m ago", "Asleep · last seen 3d ago", "Offline". */
    stateText: string;
    /** Live sessions; null when the box is not online or does not say. */
    live: number | null;
    /** "3 live" or "—". */
    sessionsText: string;
    /** Default agent and model for new sessions; null when the journal does not say. */
    defaultText: string | null;
    /** Null when the box is not connected or its report has no vitals. */
    cpu: number | null;
    ram: number | null;
    /** The report carries CPU and RAM (a bridge that predates vitals does not). */
    reportsVitals: boolean;
    /**
     * CPU and RAM were sampled longer ago than HOST_VITALS_STALE_MS: shown muted, not as live.
     * `vitalsAge` is then "sampled 2h ago".
     */
    vitalsStale: boolean;
    vitalsAge: string | null;
    disk: BoxDisk | null;
    /** The disk reading is from the last report of a box that is not online: shown muted. */
    diskStale: boolean;
    /** "last reported 3d ago" (or "last reported" with no time) when `diskStale`. */
    diskAge: string | null;
    usage: UsageGroup[];
    nearLimit: NearLimit | null;
    /** The box has sent a box report at all (only a Matron bridge does). */
    reported: boolean;
    /** Not connected, and the journal says a request would start it (DeviceDTO.wakeable). */
    wakeable: boolean;
    /**
     * Set by `boxRows` on the box(es) whose account has the most weekly allowance left per day
     * until its reset; absent or null otherwise (and on a row built alone by `boxRow`).
     */
    mostSpare?: MostSpare | null;
}

/** The "Most spare" pill: which weekly meter makes it, and by how much. */
export interface MostSpare {
    /** "Claude Week: 78% left, resets in 6d, about 13% a day". */
    title: string;
}

const AGENT_LABEL: Record<string, string> = { claude: "Claude", codex: "Codex" };
const MODEL_LABEL: Record<string, string> = {
    opus: "Opus",
    "opus[1m]": "Opus 1M",
    sonnet: "Sonnet",
    "sonnet[1m]": "Sonnet 1M",
    haiku: "Haiku",
    opusplan: "Opus Plan",
    fable: "Fable",
};

/** "Claude Opus", "Codex", "Opus" (no agent set), "Box default" (nothing set); null if unknown. */
export function defaultLabel(defaults: BoxDefaults | undefined): string | null {
    if (!defaults) return null;
    const agent = defaults.agent ? (AGENT_LABEL[defaults.agent] ?? defaults.agent) : null;
    const model = defaults.model ? (MODEL_LABEL[defaults.model] ?? defaults.model) : null;
    if (!agent && !model) return "Box default";
    return [agent, model].filter(Boolean).join(" ");
}

/** Weekly allowance lines. Codex labels an explicit duration independently of the slot ID. */
export function isWeekLine(line: { id?: string; label: string }): boolean {
    const rawId = line.id ?? "";
    if (rawId === "session" || !isAccountLimit(rawId)) return false;
    if (rawId.startsWith("codex:") && /· \d+-(?:hour|minute)$/.test(line.label)) return false;
    const id = rawId.replace(/^codex:(codex:)?/, "");
    return id.startsWith("week") || /week/i.test(line.label) || id === "secondary";
}

export const NO_FIVE_HOUR_LIMIT = "5-hour: No 5-hour limit on this plan";

export function isCodexFiveHour(line: { id?: string; label: string }): boolean {
    return !!line.id?.startsWith("codex:") && /· 5-hour$/.test(line.label);
}

function isAccountLimit(id: string): boolean {
    return id !== "context" && !id.startsWith("host_");
}

/** "Week" for the all-models week, the model name for a per-model week, "Weekly" for Codex. */
function weekLabel(line: BoxLimitLine): string {
    if (line.id === "week_all") return "Week";
    const label = limitLabel(line.id, line.label);
    const perModel = /^Week · (.+)$/.exec(label);
    return perModel ? perModel[1] : label;
}

/**
 * A provider's account meters older than this show muted, with their age. Bridges re-read the
 * meters about every five minutes while a session is live, but no longer re-read limits while
 * idle. Allow an hour before marking the account's newest reading stale.
 */
export const USAGE_STALE_MS = 60 * 60_000;

// The journal caps org_id at 128 characters and the Codex identity fields at 254.
function boundedString(raw: unknown, max: number): string | undefined {
    return typeof raw === "string" && raw.length > 0 && raw.length <= max ? raw : undefined;
}

export function readClaudeAccount(raw: unknown): { email: string; org_id?: string } | undefined {
    if (!isObject(raw) || typeof raw.email !== "string" || !raw.email) return undefined;
    const orgId = boundedString(raw.org_id, 128);
    return { email: raw.email, ...(orgId ? { org_id: orgId } : {}) };
}

export function readCodexAccount(raw: unknown): { id?: string; email?: string; plan?: string } | undefined {
    if (!isObject(raw)) return undefined;
    const id = boundedString(raw.id, 254);
    const email = boundedString(raw.email, 254);
    const plan = boundedString(raw.plan, 254);
    if (!id && !email) return undefined;
    return { ...(id ? { id } : {}), ...(email ? { email } : {}), ...(plan ? { plan } : {}) };
}

export function readProviderAsOf(raw: unknown): number | null {
    return isObject(raw) && validTime(raw.as_of) ? raw.as_of : null;
}

/**
 * When a provider's lines in the report were read: that provider's own `limits.<provider>.as_of`,
 * else the deprecated combined `limits.as_of` (older bridges and journals); null when neither is
 * usable.
 */
export function providerAsOf(status: BoxStatus | undefined, provider: "claude" | "codex"): number | null {
    const own = readProviderAsOf(status?.limits?.[provider]);
    if (own !== null) return own;
    const combined = status?.limits?.as_of;
    return validTime(combined) ? combined : null;
}

/** "read 2h ago" when the provider's lines are past USAGE_STALE_MS; null when fresh. */
function usageAge(at: number | null, now: number): string | null {
    if (at === null) return "read time unknown";
    if (now - at <= USAGE_STALE_MS) return null;
    return `read ${formatSampleAge(Math.max(0, now - at))}`;
}

function loginExpiry(account: UsageGroup["account"], logins: BoxStatus["logins"]): number | undefined {
    return account === "claude" ? logins?.claude?.expires_at : undefined;
}

function loginBroken(account: UsageGroup["account"], logins: BoxStatus["logins"], now: number): boolean {
    const login = logins?.[account];
    const expiry = loginExpiry(account, logins);
    return !!login && (login.state !== "ok" || (expiry !== undefined && expiry <= now));
}

function loginDate(at: number, now: number): string {
    return new Date(at).getFullYear() === new Date(now).getFullYear()
        ? formatShortDate(at)
        : dateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(at);
}

function loginClock(at: number): string {
    return dateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

function loginLine(account: UsageGroup["account"], logins: BoxStatus["logins"], now: number): UsageGroup["login"] {
    const login = logins?.[account];
    if (!login) return undefined;
    const label = AGENT_LABEL[account];
    const expiry = loginExpiry(account, logins);
    if (expiry !== undefined && expiry <= now) {
        return {
            text: `${label} login: expired ${loginDate(expiry, now)}, ${loginClock(expiry)}, needs a check`,
            broken: true,
        };
    }
    if (login.state === "ok") {
        if (now - login.checked_at > USAGE_STALE_MS) {
            return { text: `${label} login: last OK ${formatSampleAge(now - login.checked_at)}`, broken: false };
        }
        const soon = expiry !== undefined && expiry - now <= 7 * DAY_MS;
        return { text: `${label} login: OK${soon ? ` · expires ${loginDate(expiry, now)}` : ""}`, broken: false };
    }
    const state = login.state === "expired" ? "expired" : "not logged in";
    const since = login.since;
    const clock = since === undefined ? "" : loginClock(since);
    const date =
        since !== undefined && new Date(since).toDateString() !== new Date(now).toDateString()
            ? `${loginDate(since, now)}, `
            : "";
    return { text: `${label} login: ${state}${clock ? ` since ${date}${clock}` : ""}`, broken: true };
}

function usageGroups(readings: LimitReading[], now: number, status: BoxStatus | undefined): UsageGroup[] {
    const groups: UsageGroup[] = [];
    for (const account of ["claude", "codex"] as const) {
        const list = readings.filter((r) => r.provider === account);
        const login = loginLine(account, status?.logins, now);
        if (!list.length && !login) continue;
        const label = AGENT_LABEL[account];
        const codex = account === "codex";
        list.sort((a, b) => Number(isFiveHour(b.line, codex)) - Number(isFiveHour(a.line, codex)));
        const weekly = list.filter(({ line }) => isWeekLine(line));
        const heading = weekly.find(({ line }) => line.id === "week_all") ?? weekly[0];
        const reset = heading ? resetDisplay(heading.line.resets_at, heading.line.resets, now) : "";
        const groupReadings = weekly.length ? weekly : list;
        const stale = groupReadings.length
            ? usageAge(Math.min(...groupReadings.map((r) => r.asOf ?? 0)) || null, now)
            : null;
        const noFiveHour =
            codex &&
            list.length > 0 &&
            !status?.limits?.lines.some(isCodexFiveHour) &&
            !list.some(({ line }) => isCodexFiveHour(line));
        const meters = list.map(({ line, asOf }) => {
            const week = isWeekLine(line);
            const name = isFiveHour(line, codex) ? "5-hour" : week ? weekLabel(line) : limitLabel(line.id, line.label);
            const ownAge = week ? stale : usageAge(asOf, now);
            const ownReset = resetDisplay(line.resets_at, line.resets, now);
            return {
                key: limitReadingKey(line),
                label: name,
                name: `${label} ${name}`,
                percent: percentOf(line.percent),
                weekly: week,
                ...(ownReset && (!week || ownReset !== reset) ? { reset: ownReset } : {}),
                ...(ownAge !== stale ? { stale: ownAge } : {}),
            };
        });
        groups.push({
            account,
            label,
            ...(login ? { login } : {}),
            ...(noFiveHour ? { noFiveHour } : {}),
            ...(reset ? { reset } : {}),
            ...(stale ? { stale } : {}),
            meters,
        });
    }
    return groups;
}

/** Fresh weekly meters for Near limit and the box picker's capacity summary. */
export function freshUsageMeters(groups: UsageGroup[]): Meter[] {
    return groups.flatMap((group) => (group.stale ? [] : group.meters.filter((meter) => meter.weekly)));
}

/** Near limit from the fresh weekly meters, naming the fullest one; null when none is near. */
export function nearLimitOf(groups: UsageGroup[]): NearLimit | null {
    let top: Meter | null = null;
    for (const meter of freshUsageMeters(groups))
        if (meter.percent !== null && meter.percent >= NEAR_LIMIT && (top === null || meter.percent > top.percent!))
            top = meter;
    return top ? { text: `${top.label} ${top.percent}%`, title: `${top.name} at ${top.percent}%` } : null;
}

export function diskOf(disk: BoxStatus["disk"]): BoxDisk | null {
    if (!disk || !Number.isFinite(disk.total_bytes) || disk.total_bytes <= 0) return null;
    const free = Math.min(Math.max(disk.free_bytes, 0), disk.total_bytes);
    return {
        usedPercent: percentOf(((disk.total_bytes - free) / disk.total_bytes) * 100),
        free: formatBytes(free),
        total: formatBytes(disk.total_bytes),
    };
}

/** The newest moment the report speaks for: the full report or a later vitals-only one. */
function reportedAt(status: BoxStatus | undefined): number | null {
    if (!status) return null;
    const times = [status.reported_at, status.vitals?.sampled_at_ms].filter(
        (t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0,
    );
    return times.length ? Math.max(...times) : null;
}

function validTime(t: unknown): t is number {
    return typeof t === "number" && Number.isFinite(t) && t > 0;
}

export function boxRow(
    device: DeviceDTO,
    status: BoxStatus | undefined,
    defaults: BoxDefaults | undefined,
    now: number,
    readings = limitReadingsForBox(device.device_id, { [device.device_id]: status }, now),
): BoxRow {
    const state: BoxState = device.connected ? "online" : status ? "asleep" : "offline";
    const asOf = reportedAt(status);
    // An asleep box's age: when the journal last saw it, else its last report.
    const lastSeen = validTime(device.last_seen_at)
        ? device.last_seen_at
        : validTime(status?.reported_at)
          ? status.reported_at
          : null;
    const stateText =
        state === "online"
            ? asOf !== null
                ? `Online · as of ${formatRelative(asOf, now)}`
                : "Online"
            : state === "asleep"
              ? lastSeen !== null
                  ? `Asleep · last seen ${formatRelative(lastSeen, now)}`
                  : "Asleep"
              : "Offline";
    const live = state === "online" && status?.activity ? Math.max(0, Math.round(status.activity.live_sessions)) : null;
    const up = state === "online";
    const usage = up ? usageGroups(readings, now, status) : [];
    // CPU and RAM age by their own sample time, not the report's: an idle box re-sends an old
    // reading.
    const sampledAt = status?.vitals?.sampled_at_ms;
    const vitalsStale = up && status?.vitals !== undefined && isSampleStale(sampledAt, now);
    const disk = diskOf(status?.disk);
    const diskStale = !up && disk !== null;
    const reportTime = validTime(status?.reported_at) ? status.reported_at : null;
    return {
        id: device.device_id,
        name: device.name?.trim() || `Box ${device.device_id}`,
        state,
        stateText,
        live,
        sessionsText: live ? `${live} live` : "—",
        defaultText: defaultLabel(defaults ?? device.defaults),
        cpu: up ? percentOf(status?.vitals?.cpu_pct) : null,
        ram: up ? percentOf(status?.vitals?.ram_pct) : null,
        reportsVitals: status?.vitals !== undefined,
        vitalsStale,
        vitalsAge: vitalsStale ? `sampled ${formatSampleAge(sampleAgeMs(sampledAt, now) ?? 0)}` : null,
        disk,
        diskStale,
        diskAge: diskStale
            ? reportTime !== null
                ? `last reported ${formatRelative(reportTime, now)}`
                : "last reported"
            : null,
        usage,
        nearLimit: nearLimitOf(usage),
        reported: status !== undefined,
        wakeable: !device.connected && device.wakeable === true,
    };
}

/** "4 live · Claude Opus" / "No live sessions · Codex": the Box cell's fold line on a narrow table. */
export function foldText(row: BoxRow): string {
    const sessions = row.live ? `${row.live} live` : row.state === "online" ? "No live sessions" : null;
    return [sessions, row.defaultText].filter(Boolean).join(" · ");
}

/** Gauge sub-line under each vital. */
export function gaugeSub(kind: "cpu" | "ram" | "disk", row: BoxRow): string {
    if (kind === "disk") return row.disk ? (row.diskAge ?? `${row.disk.free} free`) : "no reading";
    if (row.state !== "online") return row.state === "asleep" ? "asleep" : "offline";
    if (!row.reportsVitals) return "not reported";
    if (row.vitalsAge) return row.vitalsAge;
    return kind === "cpu" ? "busy now" : "in use";
}

/** The reading is old: shown muted, without its threshold colour. */
export function vitalStale(kind: "cpu" | "ram" | "disk", row: BoxRow): boolean {
    return kind === "disk" ? row.diskStale : row.vitalsStale;
}

export const VITAL_LABEL = { cpu: "CPU", ram: "RAM", disk: "Disk" } as const;

/** Gauge aria-label: "CPU 34%", "RAM not available", "CPU 34%, sampled 2h ago". */
export function gaugeLabel(kind: "cpu" | "ram" | "disk", percent: number | null, age?: string | null): string {
    const value = `${VITAL_LABEL[kind]} ${percent === null ? "not available" : `${percent}%`}`;
    return percent !== null && age ? `${value}, ${age}` : value;
}

/** What a row's rendering depends on, so an unchanged row is not re-rendered on each tick. */
export function rowSignature(row: BoxRow): string {
    return JSON.stringify(row);
}

const DAY_MS = 86_400_000;

/**
 * A box's limit lines older than this are ignored by "Most spare": a weekly meter read six hours
 * ago may since have been used up on another box of the same login, and it would still rank.
 * Measured per provider (`limits.claude.as_of` / `limits.codex.as_of`, else the combined
 * `limits.as_of`, else the report's `reported_at`).
 */
export const SPARE_LIMITS_MAX_AGE_MS = 6 * 3_600_000;

/** One account's spare weekly allowance, as one box's report shows it. */
export interface AccountSpare {
    /** Boxes on one login are one account: "claude:alice@example.com"; else per box. */
    account: string;
    /** "Claude Week", "Codex Weekly". */
    name: string;
    /** Percent of the week's allowance still left. */
    left: number;
    /** Time to the reset, in days (fractional). */
    days: number;
    /** `left` spread over the days to the reset, counting a part day as one: the ranking key. */
    perDay: number;
    /** When the report read these limits (epoch ms): of two boxes on one account, the newer wins. */
    asOf?: number;
    /** The same login's 5-hour window, percent used; null or absent when the report has none. */
    fiveHour?: number | null;
    /** The login's per-model weekly meters (Claude only), percent used by line id: "week_fable". */
    modelWeeks?: Record<string, number>;
    /** This box's default model for new sessions on this agent, when the box says. */
    model?: string | null;
    /** This box's own provider login is known broken, independently of shared account meters. */
    loginBroken?: boolean;
}

/**
 * At or over this, a 5-hour window or a weekly meter is spent for "Most spare": a new session
 * there would stop within minutes. The meters are rounded, so "near 100%" counts as full.
 */
export const SPARE_BLOCKED_PERCENT = 95;

/** "6d", "5h", "under 1h". */
function untilText(ms: number): string {
    if (ms >= DAY_MS) return `${Math.round(ms / DAY_MS)}d`;
    if (ms >= 3_600_000) return `${Math.round(ms / 3_600_000)}h`;
    return "under 1h";
}

function isAllModelsWeek(line: BoxLimitLine): boolean {
    if (line.id === "week_all") return true;
    const id = line.id.replace(/^codex:(codex:)?/, "");
    return line.id.startsWith("codex:") && (id === "secondary" || /· Weekly$/.test(line.label));
}

/** When the report read one provider's limits (see providerAsOf), else the report time; null if neither. */
function limitsAsOf(status: BoxStatus | undefined, provider: "claude" | "codex"): number | null {
    const at = providerAsOf(status, provider);
    if (at !== null) return at;
    return validTime(status?.reported_at) ? status.reported_at : null;
}

/** The 5-hour window: Claude's `session` line, Codex's general bucket's "· 5-hour" line. */
function isFiveHour(line: BoxLimitLine, codex: boolean): boolean {
    if (!codex) return line.id === "session";
    return line.id.startsWith("codex:codex:") && isCodexFiveHour(line);
}

/** Claude's per-model weekly meters: `week_<model>` ids other than the all-models `week_all`. */
function isModelWeek(line: BoxLimitLine): boolean {
    return !line.id.startsWith("codex:") && line.id.startsWith("week_") && line.id !== "week_all";
}

/**
 * The per-model weekly meter a Claude model draws on: "fable" (and "fable[1m]", "claude-fable-…")
 * → `week_fable` or a relabelled `week_fable_5`; "opusplan" → the Opus week. Null when the model
 * is unknown or the report has no week for it (the all-models week then stands for it).
 */
export function modelWeekId(model: string | null | undefined, ids: Iterable<string>): string | null {
    const family = /^(?:claude-)?(fable|opus|sonnet|haiku)/.exec((model ?? "").trim().toLowerCase())?.[1];
    if (!family) return null;
    for (const id of ids) if (id === `week_${family}` || id.startsWith(`week_${family}_`)) return id;
    return null;
}

/** The box's default model for new sessions on `agent`: a box with no agent set starts Claude. */
function defaultModelFor(defaults: BoxDefaults | undefined, agent: "claude" | "codex"): string | null {
    if (!defaults?.model) return null;
    return (defaults.agent ?? "claude") === agent ? defaults.model : null;
}

/** Boxes on one login are one account; without an identity, each box is its own. */
function accountKey(deviceId: number, status: BoxStatus | undefined, provider: UsageGroup["account"]): string {
    if (provider === "codex") {
        const login = readCodexAccount(status?.codex_account);
        const email = login?.email?.trim().toLowerCase();
        return login?.id ? `codex:account:${login.id}` : email ? `codex:email:${email}` : `codex:box:${deviceId}`;
    }
    const email = readClaudeAccount(status?.account)?.email.trim().toLowerCase();
    const org = boundedString(status?.account?.org_id, 128);
    return email ? `claude:${email}` : org ? `claude:org:${org}` : `claude:box:${deviceId}`;
}

type Reports = Record<number, BoxStatus | undefined>;
type LimitReading = {
    line: BoxLimitLine;
    provider: UsageGroup["account"];
    asOf: number | null;
    reset: number;
    status: BoxStatus;
};

function limitReadingKey(line: BoxLimitLine): string {
    if (!line.id.startsWith("codex:") || isWeekLine(line)) return line.id;
    // Codex can report the same general 5-hour window in either slot.
    return isFiveHour(line, true) ? "codex:5-hour" : `${line.id} ${line.label}`;
}

/** Select each stable meter of a known account independently. Anchor the two-hour tolerance
 * to the latest future reset (not a chain of drifting readings); undated legacy lines only
 * compete if no dated window is known. */
function limitReadingsForBox(id: number, reports: Reports, now: number, weeklyOnly = false): LimitReading[] {
    const candidates = new Map<string, LimitReading[]>();
    for (const [key, status] of Object.entries(reports)) {
        if (!status) continue;
        for (const line of status.limits?.lines ?? []) {
            if (!isAccountLimit(line.id) || (weeklyOnly && !isWeekLine(line))) continue;
            const provider = line.id.startsWith("codex:") ? "codex" : "claude";
            if (accountKey(Number(key), status, provider) !== accountKey(id, reports[id], provider)) continue;
            const reset = Date.parse(line.resets_at ?? "");
            if (reset <= now) continue;
            const reading: LimitReading = { line, provider, asOf: providerAsOf(status, provider), reset, status };
            const meter = limitReadingKey(line);
            const list = candidates.get(meter) ?? [];
            list.push(reading);
            candidates.set(meter, list);
        }
    }
    return [...candidates.values()].map((list) => {
        const latest = Math.max(...list.map((r) => r.reset || 0));
        return list
            .filter((r) => !latest || r.reset >= latest - 2 * 3_600_000)
            .reduce((a, b) => ((b.asOf ?? 0) > (a.asOf ?? 0) ? b : a));
    });
}

export function weeklyForBox(id: number, reports: Reports, now: number): LimitReading[] {
    return limitReadingsForBox(id, reports, now, true);
}

/** Keep only the newest reading for each account. */
function keepNewest<T extends { account: string; asOf?: number }>(newest: Map<string, T>, reading: T): void {
    const held = newest.get(reading.account);
    if (held === undefined || (reading.asOf ?? 0) > (held.asOf ?? 0)) newest.set(reading.account, reading);
}

/**
 * Each account's all-models weekly meter (Claude Week, Codex Weekly) that has a reset time still
 * ahead: what is left and how much of it there is per remaining day. Empty without a report, or
 * when its limits are older than SPARE_LIMITS_MAX_AGE_MS.
 */
export function spareOf(
    deviceId: number,
    status: BoxStatus | undefined,
    now: number,
    defaults?: BoxDefaults,
    reports: Reports = { [deviceId]: status },
    readings = weeklyForBox(deviceId, reports, now),
): AccountSpare[] {
    const fresh = (at: number | null): at is number => at !== null && now - at <= SPARE_LIMITS_MAX_AGE_MS;
    const modelWeeks: Record<string, number> = {};
    for (const { line, status: source } of readings) {
        const percent = percentOf(line.percent);
        if (isModelWeek(line) && percent !== null && fresh(limitsAsOf(source, "claude"))) modelWeeks[line.id] = percent;
    }
    const spares: AccountSpare[] = [];
    for (const { line, provider, reset, status: source } of readings) {
        if (!isAllModelsWeek(line)) continue;
        const at = limitsAsOf(source, provider);
        if (!fresh(at) || !Number.isFinite(reset)) continue;
        const account = accountKey(deviceId, status, provider);
        const codex = provider === "codex";
        // The short window is independent of the weekly rollover. Keep its newest provider read.
        let latest = source;
        for (const [id, peer] of Object.entries(reports)) {
            if (
                peer &&
                accountKey(Number(id), peer, provider) === account &&
                (limitsAsOf(peer, provider) ?? 0) > (limitsAsOf(latest, provider) ?? 0) &&
                peer.limits?.lines.some((l) => isFiveHour(l, codex))
            )
                latest = peer;
        }
        const fiveHour = percentOf(latest.limits?.lines.find((l) => isFiveHour(l, codex))?.percent);
        const percent = percentOf(line.percent);
        if (percent === null) continue;
        const left = 100 - percent;
        const days = (reset - now) / DAY_MS;
        spares.push({
            account,
            name: codex ? "Codex Weekly" : "Claude Week",
            left,
            days,
            perDay: left / Math.max(1, days),
            asOf: at,
            fiveHour,
            ...(codex ? {} : { modelWeeks }),
            model: defaultModelFor(defaults, provider),
            loginBroken: loginBroken(provider, status?.logins, now),
        });
    }
    return spares;
}

/**
 * Why an account cannot take a new session on this box, from the account's newest reading: its
 * 5-hour window is spent, its all-models week is, or the week of the box's default model is
 * (Claude's per-model weeks; a model with no week of its own, or a Codex model, is covered by the
 * all-models week alone). Null when it can.
 */
function spareVeto(newest: AccountSpare, model: string | null | undefined): string | null {
    if (newest.fiveHour != null && newest.fiveHour >= SPARE_BLOCKED_PERCENT) return "5-hour window spent";
    if (100 - newest.left >= SPARE_BLOCKED_PERCENT) return "weekly allowance spent";
    const weeks = newest.modelWeeks ?? {};
    const id = modelWeekId(model, Object.keys(weeks));
    if (id !== null && weeks[id] >= SPARE_BLOCKED_PERCENT) return "default model's week spent";
    return null;
}

function spareTitle(spare: AccountSpare): string {
    return `${spare.name}: ${spare.left}% left, resets in ${untilText(spare.days * DAY_MS)}, about ${Math.round(spare.perDay)}% a day`;
}

/**
 * Marks "Most spare" on online boxes of the account with the most weekly allowance left per
 * remaining day. Claude accounts are ranked against Claude accounts and Codex against Codex, so
 * each agent can have its own winner (a box winning both gets one pill naming both).
 *
 * - Each online account counts once, using its active weekly window, then newest reading.
 * - An agent needs at least two accounts with a reading among the online boxes, Near limit ones
 *   included: one account is not "most".
 * - A Near limit box never gets the pill: the winner is the roomiest account that has an online
 *   box that is not Near limit, and only those boxes are marked.
 * - An account whose newest reading shows its 5-hour window or its week spent (at or over
 *   SPARE_BLOCKED_PERCENT) never wins, nor does a box whose default model's week is spent: a new
 *   session there would stop at once.
 * - A box with a known broken login cannot win for that provider, even if peers share its account.
 *
 * `spares` is keyed by box id (see `spareOf`). Returns new row objects.
 */
export function withMostSpare(rows: BoxRow[], spares: Map<number, AccountSpare[]>): BoxRow[] {
    const online = rows.filter((row) => row.state === "online");
    // Newest reading per account, and which of its boxes may wear the pill.
    const newest = new Map<string, AccountSpare>();
    const candidates = new Map<string, Map<number, AccountSpare>>();
    for (const row of online)
        for (const spare of spares.get(row.id) ?? []) {
            keepNewest(newest, spare);
            if (row.nearLimit === null && !spare.loginBroken) {
                const boxes = candidates.get(spare.account) ?? new Map<number, AccountSpare>();
                boxes.set(row.id, spare);
                candidates.set(spare.account, boxes);
            }
        }
    // The boxes that may wear each account's pill: not Near limit, and not vetoed.
    const eligible = new Map<string, Set<number>>();
    for (const [account, boxes] of candidates) {
        const ids = new Set<number>();
        for (const [id, own] of boxes) if (spareVeto(newest.get(account)!, own.model) === null) ids.add(id);
        if (ids.size) eligible.set(account, ids);
    }
    const titles = new Map<number, string[]>();
    for (const agent of ["claude", "codex"]) {
        const accounts = [...newest.values()].filter((spare) => spare.account.startsWith(`${agent}:`));
        if (accounts.length < 2) continue;
        let best: AccountSpare | null = null;
        for (const spare of accounts)
            if (eligible.has(spare.account) && (best === null || spare.perDay > best.perDay)) best = spare;
        if (best === null) continue;
        for (const id of eligible.get(best.account)!) titles.set(id, [...(titles.get(id) ?? []), spareTitle(best)]);
    }
    if (!titles.size) return rows;
    return rows.map((row) => {
        const list = titles.get(row.id);
        return list ? { ...row, mostSpare: { title: list.join("; ") } } : row;
    });
}

/** Rows in roster order, for every agent device the journal lists. */
export function boxRowsInRosterOrder(
    devices: DeviceDTO[],
    statusOf: (device: DeviceDTO) => BoxStatus | undefined,
    defaultsOf: (id: number) => BoxDefaults | undefined,
    now: number,
): BoxRow[] {
    const spares = new Map<number, AccountSpare[]>();
    const statuses: Reports = {};
    for (const device of devices) {
        const status = statusOf(device);
        statuses[device.device_id] = status;
    }
    const rows = devices.map((device) => {
        const id = device.device_id;
        const status = statuses[id];
        const defaults = defaultsOf(id) ?? device.defaults;
        const readings = device.connected ? limitReadingsForBox(id, statuses, now) : [];
        if (device.connected) {
            spares.set(
                id,
                spareOf(
                    id,
                    status,
                    now,
                    defaults,
                    statuses,
                    readings.filter(({ line }) => isWeekLine(line)),
                ),
            );
        }
        return boxRow(device, status, defaults, now, readings);
    });
    return withMostSpare(rows, spares);
}

/** Near-limit boxes first, stable within each group. */
export function boxRows(
    devices: DeviceDTO[],
    statusOf: (device: DeviceDTO) => BoxStatus | undefined,
    defaultsOf: (id: number) => BoxDefaults | undefined,
    now: number,
): BoxRow[] {
    return boxRowsInRosterOrder(devices, statusOf, defaultsOf, now).sort(
        (a, b) => Number(b.nearLimit !== null) - Number(a.nearLimit !== null),
    );
}
