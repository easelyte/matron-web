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

import { formatBytes, formatRelative, limitLabel } from "../../ops/format";
import { splitLimitLines, type BoxLimitLine } from "../../ops/model";
import type { BoxDefaults, BoxStatus, DeviceDTO } from "../../types";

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
    label: string;
    percent: number | null;
}

export interface UsageGroup {
    account: "claude" | "codex";
    label: string;
    meters: Meter[];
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
    /** "Online · as of 4m ago", "Asleep", "Offline". */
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
    disk: BoxDisk | null;
    usage: UsageGroup[];
    nearLimit: boolean;
    /** The box has sent a box report at all (only a Matron bridge does). */
    reported: boolean;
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

/** Weekly allowance lines only: a box view has no 5-hour or context row. */
function isWeekLine(line: BoxLimitLine): boolean {
    const id = line.id.replace(/^codex:(codex:)?/, "");
    return id.startsWith("week") || /week/i.test(line.label) || id === "secondary";
}

/** "Week" for the all-models week, the model name for a per-model week, "Weekly" for Codex. */
function weekLabel(line: BoxLimitLine): string {
    if (line.id === "week_all") return "Week";
    const label = limitLabel(line.id, line.label);
    const perModel = /^Week · (.+)$/.exec(label);
    return perModel ? perModel[1] : label;
}

function usageGroups(lines: BoxLimitLine[] | undefined): UsageGroup[] {
    const { claude, codex } = splitLimitLines(lines);
    const groups: UsageGroup[] = [];
    const meters = (list: BoxLimitLine[]): Meter[] =>
        list
            .filter(isWeekLine)
            .map((line) => ({ key: line.id, label: weekLabel(line), percent: percentOf(line.percent) }));
    const claudeMeters = meters(claude);
    const codexMeters = meters(codex);
    if (claudeMeters.length) groups.push({ account: "claude", label: "Claude", meters: claudeMeters });
    if (codexMeters.length) groups.push({ account: "codex", label: "Codex", meters: codexMeters });
    return groups;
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

export function boxRow(
    device: DeviceDTO,
    status: BoxStatus | undefined,
    defaults: BoxDefaults | undefined,
    now: number,
): BoxRow {
    const state: BoxState = device.connected ? "online" : status ? "asleep" : "offline";
    const asOf = reportedAt(status);
    const stateText =
        state === "online"
            ? asOf !== null
                ? `Online · as of ${formatRelative(asOf, now)}`
                : "Online"
            : state === "asleep"
              ? "Asleep"
              : "Offline";
    const live = state === "online" && status?.activity ? Math.max(0, Math.round(status.activity.live_sessions)) : null;
    const up = state === "online";
    const lines = status?.limits?.lines;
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
        disk: diskOf(status?.disk),
        usage: up ? usageGroups(lines) : [],
        nearLimit: up && (lines ?? []).some((line) => (percentOf(line.percent) ?? 0) >= NEAR_LIMIT),
        reported: status !== undefined,
    };
}

/** "4 live · Claude Opus" / "No live sessions · Codex": the Box cell's fold line on a narrow table. */
export function foldText(row: BoxRow): string {
    const sessions = row.live ? `${row.live} live` : row.state === "online" ? "No live sessions" : null;
    return [sessions, row.defaultText].filter(Boolean).join(" · ");
}

/** Gauge sub-line under each vital. */
export function gaugeSub(kind: "cpu" | "ram" | "disk", row: BoxRow): string {
    if (kind === "disk") return row.disk ? `${row.disk.free} free` : "no reading";
    if (row.state !== "online") return row.state === "asleep" ? "asleep" : "offline";
    if (!row.reportsVitals) return "not reported";
    return kind === "cpu" ? "busy now" : "in use";
}

export const VITAL_LABEL = { cpu: "CPU", ram: "RAM", disk: "Disk" } as const;

/** Gauge aria-label: "CPU 34%", "RAM not available". */
export function gaugeLabel(kind: "cpu" | "ram" | "disk", percent: number | null): string {
    return `${VITAL_LABEL[kind]} ${percent === null ? "not available" : `${percent}%`}`;
}

/** Rows in roster order, for every agent device the journal lists. */
export function boxRows(
    devices: DeviceDTO[],
    statusOf: (device: DeviceDTO) => BoxStatus | undefined,
    defaultsOf: (id: number) => BoxDefaults | undefined,
    now: number,
): BoxRow[] {
    return devices.map((device) => boxRow(device, statusOf(device), defaultsOf(device.device_id), now));
}
