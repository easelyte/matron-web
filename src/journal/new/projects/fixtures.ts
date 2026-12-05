/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up data for Projects in the new look in the design harness (fixtures/design,
 * `?screen=projects`): three weeks, this week's page with written stories (one with a picture),
 * last week's with none written, and the "Worth a look" lists.
 */

import type {
    TimelineFinishedPage,
    TimelineListRow,
    TimelineProjectRef,
    TimelineWeek,
    TimelineWeekSummary,
} from "../../types";

const DAY = 86_400_000;

/** Monday 00:00 (local) of the week holding `at`. */
function weekStart(at: number): number {
    const date = new Date(at);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return date.getTime();
}

function shiftWeek(start: number, weeks: number): number {
    const date = new Date(start);
    date.setDate(date.getDate() + weeks * 7);
    return date.getTime();
}

function weekKey(start: number): string {
    const date = new Date(start);
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface TimelineFixture {
    weeks: TimelineWeekSummary[];
    pages: Record<string, TimelineWeek>;
    quiet: { total: number; rows: TimelineListRow[] };
    long: { total: number; rows: TimelineListRow[] };
    finished: TimelineFinishedPage;
}

export function timelineFixture(now: number): TimelineFixture {
    const ref = (id: string, num: number, title: string): TimelineProjectRef => ({ id, num, title });
    const reliability = ref("pj_reliability", 40, "App reliability");
    const refresh = ref("pj_refresh", 41, "Visual refresh");
    const release = ref("pj_release", 42, "Release train");
    const docs = ref("pj_docs", 43, "Help pages");
    const search = ref("pj_search", 44, "Faster search");
    const offline = ref("pj_offline", 45, "Offline drafts");

    const starts = [0, 1, 2].map((back) => shiftWeek(weekStart(now), -back));
    const weeks: TimelineWeekSummary[] = starts.map((start, i) => ({
        week: weekKey(start),
        start,
        end: shiftWeek(start, 1),
        sentence: [
            "Battery drain is nearly fixed and the new look reached two more screens.",
            "Release train, App reliability and Help pages moved.",
            "Search got faster and Offline drafts started.",
        ][i],
        moved: [7, 3, 2][i],
        written: i !== 1,
    }));

    const thisWeek: TimelineWeek = {
        week: weeks[0].week,
        start: weeks[0].start,
        end: weeks[0].end,
        final: false,
        lede: "Battery drain is nearly fixed and the new look reached two more screens. One question on the heartbeat waits on you.",
        stories: [
            {
                title: "Hidden tabs stop draining the battery",
                project: reliability,
                projects: [reliability],
                sentence: "The poll loop now backs off while a tab is hidden; one animation still fires.",
                next: "Settle the heartbeat interval, then soak for a day.",
                needs_you: [{ id: "it_301", num: 301, title: "Keep the 30-second heartbeat?" }],
                media: { blob_id: "fixture-trace", content_type: "image/png", name: "trace-chart.png" },
                marks: { for_you: 1, done: 2, next: true },
            },
            {
                title: "Mission and project pages in the new look",
                project: refresh,
                projects: [refresh],
                sentence: "Both pages are behind the look switch, with two columns on wide screens.",
                next: "The weekly Projects view.",
                needs_you: [],
                media: null,
                marks: { for_you: 0, done: 3, next: true },
            },
            {
                title: "Release notes drafted",
                project: release,
                projects: [release, docs],
                sentence: "The notes cover the queue changes and the new pages.",
                next: null,
                needs_you: [{ id: "it_320", num: 320, title: "Approve the release notes" }],
                media: null,
                marks: { for_you: 1, done: 1, next: false },
            },
        ],
        also: [
            { ...docs, moved: 2 },
            { ...search, moved: 1 },
            { ...offline, moved: 1 },
            { ...ref("pj_sync", 46, "Background updates and notifications"), moved: 1 },
        ],
    };

    const lastWeek: TimelineWeek = {
        week: weeks[1].week,
        start: weeks[1].start,
        end: weeks[1].end,
        final: true,
        lede: null,
        stories: [release, reliability, docs].map((project) => ({
            title: null,
            project,
            projects: [project],
            sentence: null,
            next: null,
            needs_you: [],
            media: null,
            marks: { for_you: 0, done: 1, next: false },
        })),
        also: [],
    };

    return {
        weeks,
        pages: { [thisWeek.week]: thisWeek, [lastWeek.week]: lastWeek },
        quiet: {
            total: 2,
            rows: [
                { project: search, last_moved_at: now - 12 * DAY, note: "Waiting on an index rebuild." },
                { project: offline, last_moved_at: now - 9 * DAY },
            ],
        },
        long: {
            total: 1,
            rows: [{ project: release, last_moved_at: now - DAY, created_at: now - 64 * DAY }],
        },
        finished: {
            rows: [{ project: ref("pj_onboarding", 39, "First-run tour"), finished_at: now - 3 * DAY }],
            next_before: null,
        },
    };
}
