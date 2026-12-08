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

type ViewDestination = "week" | "all";
const viewKey = (destination: ViewDestination): string => `matron-projects-view.${destination}`;

/** Device-local preferences, independent for the weekly pages and All projects. */
export function readProjectsView(destination: ViewDestination): ProjectsView {
    try {
        const stored = localStorage.getItem(viewKey(destination));
        if (stored === "tiles" || stored === "list") return stored;
    } catch {
        // The view still works when storage is unavailable.
    }
    return destination === "week" ? "tiles" : "list";
}

export function saveProjectsView(destination: ViewDestination, view: ProjectsView): void {
    try {
        localStorage.setItem(viewKey(destination), view);
    } catch {
        // Keep the in-memory choice for this screen.
    }
}

export function samePage(a: ProjectsPage, b: ProjectsPage): boolean {
    return a.kind === b.kind && (a.kind !== "week" || a.week === (b as { week: string }).week);
}

const DAY = 86_400_000;

function dayMonth(ms: number, month: "short" | "long", locale?: string): { day: number; month: string } {
    const date = new Date(ms);
    return { day: date.getUTCDate(), month: new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" }).format(date) };
}

/** A week's range: "16 – 22 November", "26 October – 1 November" (long), "2 – 8 Nov" (short). */
export function weekRange(
    week: Pick<TimelineWeekSummary, "week">,
    month: "short" | "long" = "long",
    locale?: string,
): string {
    const [year, monthNumber, day] = week.week.split("-").map(Number);
    const first = dayMonth(Date.UTC(year, monthNumber - 1, day), month, locale);
    const last = dayMonth(Date.UTC(year, monthNumber - 1, day + 6), month, locale);
    return first.month === last.month
        ? `${first.day} – ${last.day} ${last.month}`
        : `${first.day} ${first.month} – ${last.day} ${last.month}`;
}

/** A week's name in the sidebar: "This week", "Last week", then its short range. */
export function weekLabel(
    week: Pick<TimelineWeekSummary, "week" | "start" | "end">,
    now: number,
    locale?: string,
): string {
    if (now >= week.start && now < week.end) return "This week";
    if (now >= week.end && now < week.end + (week.end - week.start) + 2 * 60 * 60_000) return "Last week";
    return weekRange(week, "short", locale);
}

/** The main pane's heading for a page. */
export function pageTitle(
    page: ProjectsPage,
    week?: Pick<TimelineWeekSummary, "week" | "start" | "end">,
    now = Date.now(),
) {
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
