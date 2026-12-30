/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { dateTimeFormat, formatClockTime, formatShortDate } from "../../date-format";
import { exceedsMarkdownRenderLimit, markdownBlocks } from "../../markdown";
import type { Mission, MissionHealth } from "../../types";

/**
 * The status split for the brief: when it opens with a paragraph, that paragraph is the lead
 * (where the mission stands) and the rest goes under it. The split falls between the parser's
 * own blocks, so it never cuts a fence or a list. A status that opens with anything else, or that
 * defines references (links, footnotes) one half could need from the other, is not split: it all
 * goes under, with no lead. Null when there is no status.
 */
export function splitStatus(status: string | null | undefined): { lead: string | null; rest: string | null } | null {
    const text = (status ?? "").replace(/\r\n?/g, "\n").trimEnd();
    if (!text.trim()) return null;
    if (exceedsMarkdownRenderLimit(text)) return { lead: null, rest: text };
    const blocks = markdownBlocks(text);
    if (blocks.length === 0) return null;
    const [first, second] = blocks;
    // Definitions can sit anywhere (even inside a quote), so any sign of one keeps it whole.
    const defines = /^\s*(?:>\s*)*\[[^\]]+\]:/m.test(text);
    if (first.type !== "paragraph" || defines) return { lead: null, rest: text };
    return {
        lead: text.slice(first.start, first.end),
        rest: second ? text.slice(second.start, blocks[blocks.length - 1].end) : null,
    };
}

const DAY = 24 * 60 * 60_000;

function startOfDay(at: number): number {
    const day = new Date(at);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
}

/**
 * A fixed point in time for a meta line, never a running age: the clock time today, "Yesterday",
 * the weekday within the week, else the date. Empty when unknown.
 */
export function fixedWhen(at: number | null | undefined, now: number): string {
    if (at == null || !Number.isFinite(at) || at <= 0) return "";
    const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
    if (days <= 0) return formatClockTime(at);
    if (days === 1) return "Yesterday";
    if (days < 7) return dateTimeFormat(undefined, { weekday: "short" }).format(new Date(at));
    return formatShortDate(at);
}

export const HEALTH_LABELS: Record<MissionHealth, string> = {
    on: "On track",
    risk: "At risk",
    off: "Off track",
};

/** The mission's health when the journal sends a known value, else null (nothing is drawn). */
export function missionHealth(mission: Pick<Mission, "health">): MissionHealth | null {
    const health = mission.health;
    return health === "on" || health === "risk" || health === "off" ? health : null;
}

/** "Due 22 Dec" from the mission's `due` date (YYYY-MM-DD, or any date the browser reads), else null. */
export function dueLabel(due: string | null | undefined): string | null {
    if (typeof due !== "string" || !due.trim()) return null;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(due.trim()) ? `${due.trim()}T12:00:00` : due.trim();
    const at = Date.parse(day);
    return Number.isFinite(at) ? `Due ${formatShortDate(at)}` : null;
}

/** A pull request a timeline row points at: its address, repository and number. */
export interface PrLink {
    url: string;
    repo: string;
    num: number;
}

// A PR address with whatever follows it (/files, ?query, #comment), short of trailing punctuation.
const PR_URL =
    /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?![\w])(?:[/?#][^\s<>()[\]`*]*[^\s<>()[\]`*.,;:!?'"])?/g;

/** The GitHub pull requests a text links to, once each, in the order written. */
export function prLinks(...texts: readonly (string | null | undefined)[]): PrLink[] {
    const seen = new Map<string, PrLink>();
    for (const text of texts) {
        for (const match of (text ?? "").matchAll(PR_URL)) {
            const link = { url: match[0], repo: match[1], num: Number(match[2]) };
            const key = `${link.repo.toLowerCase()}#${link.num}`;
            if (!seen.has(key)) seen.set(key, link);
        }
    }
    return [...seen.values()];
}

/** A sub-line without the pull request addresses its proof line already shows. */
export function withoutPrUrls(text: string): string {
    return text
        .replace(PR_URL, "")
        .replace(/\s+([.,;:])/g, "$1")
        .replace(/\s+/g, " ")
        .replace(/^[\s.,;:]+|[\s,;:]+$/g, "")
        .trim();
}

/**
 * A timeline row's date, fixed and short enough for its column: "Today 10:18", "Yesterday", the
 * weekday within the week, else the date.
 */
export function timelineWhen(at: number, now: number): string {
    const when = fixedWhen(at, now);
    return Math.round((startOfDay(now) - startOfDay(at)) / DAY) <= 0 && when ? `Today ${when}` : when;
}
