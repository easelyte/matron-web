/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Projects in the new look: the pages the sidebar opens and the words their rows use.
 */

import type { TimelineWeekSummary } from "../../types";

/** What the main pane shows: one week, or one of the lists under it. */
export type ProjectsPage =
    { kind: "week"; week: string } | { kind: "all" } | { kind: "quiet" } | { kind: "long" } | { kind: "finished" };

export type ProjectsView = "tiles" | "list";

export function samePage(a: ProjectsPage, b: ProjectsPage): boolean {
    return a.kind === b.kind && (a.kind !== "week" || a.week === (b as { week: string }).week);
}

const DAY = 86_400_000;

function dayMonth(ms: number, month: "short" | "long", locale?: string): { day: number; month: string } {
    const date = new Date(ms);
    return { day: date.getDate(), month: new Intl.DateTimeFormat(locale, { month }).format(date) };
}

/** A week's range: "16 – 22 November", "26 October – 1 November" (long), "2 – 8 Nov" (short). */
export function weekRange(
    week: Pick<TimelineWeekSummary, "start" | "end">,
    month: "short" | "long" = "long",
    locale?: string,
): string {
    const first = dayMonth(week.start, month, locale);
    // `end` is the next week's start: the last day is the day before it.
    const last = dayMonth(week.end - 1, month, locale);
    return first.month === last.month
        ? `${first.day} – ${last.day} ${last.month}`
        : `${first.day} ${first.month} – ${last.day} ${last.month}`;
}

/** A week's name in the sidebar: "This week", "Last week", then its short range. */
export function weekLabel(week: Pick<TimelineWeekSummary, "start" | "end">, now: number, locale?: string): string {
    if (now >= week.start && now < week.end) return "This week";
    if (now >= week.end && now < week.end + 7 * DAY) return "Last week";
    return weekRange(week, "short", locale);
}

/** The main pane's heading for a page. */
export function pageTitle(page: ProjectsPage, week?: Pick<TimelineWeekSummary, "start" | "end">, now = Date.now()) {
    switch (page.kind) {
        case "all":
            return "All projects";
        case "quiet":
            return "Went quiet";
        case "long":
            return "Open a long time";
        case "finished":
            return "Finished";
        case "week": {
            const label = week ? weekLabel(week, now) : "Week";
            return label === "This week" || label === "Last week" ? label : "Week";
        }
    }
}

function ago(ms: number, now: number): string {
    const minutes = Math.max(0, Math.floor((now - ms) / 60_000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return "yesterday";
    return `${days} days ago`;
}

function days(ms: number, now: number): number {
    return Math.max(0, Math.floor((now - ms) / DAY));
}

export const movedAgo = (at: number | null | undefined, now: number): string | null =>
    at ? `Moved ${ago(at, now)}` : null;

export const quietFor = (at: number | null | undefined, now: number): string | null => {
    if (!at) return null;
    const n = days(at, now);
    return `Quiet for ${n} day${n === 1 ? "" : "s"}`;
};

export const openFor = (createdAt: number | null | undefined, now: number): string | null => {
    if (!createdAt) return null;
    const n = days(createdAt, now);
    return `Open ${n} day${n === 1 ? "" : "s"}`;
};

export const finishedAgo = (at: number | null | undefined, now: number): string | null =>
    at ? `Finished ${ago(at, now)}` : null;

/** A picture the card can draw: an image (a video shows its name over a plain panel). */
export function isPicture(contentType: string | null | undefined): boolean {
    return /^image\//.test(contentType ?? "");
}
