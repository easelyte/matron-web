/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up data for the project page in the design harness (fixtures/design, `?screen=project`): one
 * open project with a status, missions running, waiting and closed, items waiting on the user, a
 * Latest feed over two days, files, decisions and sessions on two boxes.
 */

import type {
    Milestone,
    Mission,
    Project,
    ProjectDetail,
    ProjectFeedPage,
    ProjectFileRow,
    TimelineProjectHistoryPage,
    TimelineProjectSummary,
} from "../../types";
import { missionFixture } from "../mission/fixtures";

const MIN = 60_000;
const HOUR = 60 * MIN;

export function projectFixture(now: number): { detail: ProjectDetail; projects: Project[]; missions: Mission[] } {
    const { project, others } = missionFixture(now);
    const mission = (num: number, title: string, over: Partial<Mission>): Mission => ({
        id: `ms_${num}`,
        num,
        state: "open",
        title,
        body: "",
        close_summary: null,
        closed_by: null,
        closed_over_open_items: 0,
        origin_convo_id: `c-${num}`,
        created_by: "agent",
        created_at: now - 5 * 24 * HOUR,
        updated_at: now - HOUR,
        last_milestone_at: now - HOUR,
        closed_at: null,
        open_items: 1,
        needs_you: 0,
        conversations: 2,
        milestones: 4,
        last_milestone: null,
        project_id: project.id,
        project_num: project.num,
        ...over,
    });
    const missions = [
        mission(188, "Fix hidden-tab battery drain", {
            needs_you: 3,
            activity: "waiting",
            status: "The poll loop backs off while the tab is hidden. One animation still fires; the heartbeat question waits on you.",
            last_activity_at: now - 12 * MIN,
        }),
        mission(191, "Restarts without dropped turns", {
            needs_you: 2,
            activity: "waiting",
            status: "The persistent queue and replay are live. The soak is 31 of 50 restarts in, with no lost turns.",
            last_activity_at: now - 18 * MIN,
        }),
        mission(190, "Compare the two test runners", {
            activity: "running",
            conversations: 1,
            status: "Both runners pass the same tests. The faster one takes about half the time.",
            last_activity_at: now - 40 * MIN,
        }),
        mission(172, "Release notes draft", {
            state: "closed",
            activity: undefined,
            status: "Shipped with the last release.",
            last_activity_at: now - 3 * 24 * HOUR,
            closed_at: now - 3 * 24 * HOUR,
        }),
    ];
    const need = (
        num: number,
        kind: "question" | "decision" | "notice",
        title: string,
        missionNum: number,
        ago: number,
    ) => ({
        id: `it_${num}`,
        num,
        kind,
        state: "open" as const,
        awaiting: "user" as const,
        title,
        origin_convo_id: `c-${missionNum}`,
        updated_at: now - ago,
        mission_id: `ms_${missionNum}`,
        mission_num: missionNum,
    });
    const milestone = (
        num: number,
        missionNum: number,
        title: string,
        ago: number,
        kind: Milestone["kind"] = "progress",
    ) => ({
        id: `ml_${num}`,
        mission_id: `ms_${missionNum}`,
        num,
        kind,
        title,
        body: "",
        convo_id: `c-${missionNum}`,
        seq: num,
        device_id: 1,
        created_by: kind === "user_input" ? ("user" as const) : ("agent" as const),
        created_at: now - ago,
        mission_num: missionNum,
    });
    const recent = [
        milestone(410, 188, "Poll backoff merged; only the animation is left", 2 * HOUR),
        milestone(409, 191, "Soak is 31 of 50 restarts in, no lost turns", 18 * HOUR),
        milestone(408, 191, "Keep the queue on disk, not in memory", 22 * HOUR, "user_input"),
    ];
    const detail: ProjectDetail = {
        project,
        missions,
        needs_you: [
            need(301, "question", "Pause the websocket heartbeat in hidden tabs too?", 188, HOUR),
            need(302, "decision", "Ship the backoff to everyone, or behind a setting first?", 188, 2 * HOUR),
            need(311, "question", "Cover box sleep in this mission, or split it out?", 191, 3 * HOUR),
            need(312, "question", "Merge the queue-persistence change?", 191, 4 * HOUR),
            need(303, "notice", "The trace on box-b shows no wakeups after the fix", 188, 5 * HOUR),
        ],
        recent_milestones: recent,
        sessions_by_box: { "box-a": 3, "box-b": 2 },
        decisions: {
            total: 2,
            rows: [
                {
                    id: "it_320",
                    num: 320,
                    kind: "decision",
                    state: "open",
                    resolution: null,
                    title: "The queue lives on disk, not in memory",
                    created_at: now - 22 * HOUR,
                    closed_at: null,
                    mission_num: 191,
                },
                {
                    id: "it_321",
                    num: 321,
                    kind: "question",
                    state: "closed",
                    resolution: "answered",
                    title: "Pause only the animation for now?",
                    created_at: now - 3 * HOUR,
                    closed_at: now - 16 * MIN,
                    mission_num: 188,
                    answer: "Yes, keep the heartbeat.",
                },
            ],
            next_before: null,
        },
        files: {
            total: 3,
            rows: [
                {
                    blob_id: "fixture-trace",
                    name: "trace-chart.png",
                    content_type: "image/png",
                    mission_num: 188,
                    source: { item_num: 303 },
                    posted_at: now - 5 * HOUR,
                },
                {
                    blob_id: "fixture-soak",
                    name: "soak-report.md",
                    content_type: "text/markdown",
                    mission_num: 191,
                    source: { convo_id: "c-191", seq: 4 },
                    posted_at: now - 24 * HOUR,
                },
                {
                    blob_id: "fixture-notes",
                    name: "release-notes.pdf",
                    content_type: "application/pdf",
                    mission_num: null,
                    source: { convo_id: "c-172", seq: 9 },
                    posted_at: now - 2 * 24 * HOUR,
                },
            ],
            next_before: null,
        },
        milestones: { total: recent.length, rows: recent, next_before: null },
    };
    const outside: Mission[] = [
        mission(201, "Dense-row mock-ups", { project_id: "pj_refresh", project_num: 41 }),
        mission(205, "Retire the old status page", { project_id: null, project_num: null }),
    ];
    return { detail, projects: others, missions: [...missions, ...outside] };
}

export function projectSummaryFixture(
    now: number,
    detail: ProjectDetail,
    empty = new Set<string>(),
    many = false,
    doneOnly = false,
): {
    summary: TimelineProjectSummary;
    history: TimelineProjectHistoryPage;
    earlier: TimelineProjectHistoryPage;
    moreFiles: ProjectFeedPage<ProjectFileRow>;
} {
    const next = "A rehearsal on Monday, then the switch-over and launch on Wednesday.";
    const project = detail.project;
    project.title = "Docs site launch";
    project.status =
        "Search is live on staging, pages load in under a second, and the getting-started guide is drafted.";
    const wait = { ...detail.needs_you[0], title: "Approve the getting-started copy" };
    const tasks = [
        "Check the redirect list",
        "Review the launch checklist",
        "Choose the search placeholder",
        "Confirm the rehearsal time",
        "Approve the changelog",
        "Review the onboarding examples",
        "Check the mobile navigation",
        "Pick the release date",
        "Review the accessibility notes",
        "Approve the help links",
        "Review the fallback page",
    ];
    const waits = [
        wait,
        ...tasks.map((title, offset) => ({ ...wait, id: `wait-${offset}`, num: 330 + offset, title })),
    ];
    detail.needs_you = empty.has("needs") ? [] : many ? [...waits, waits[10]] : [wait];

    if (empty.has("missions")) detail.missions = [];
    else {
        const closed = detail.missions.find((mission) => mission.state === "closed")!;
        closed.close_summary = "Shipped with the last release.";
        if (doneOnly) detail.missions = [closed];
    }

    const weekMs = 7 * 24 * HOUR;
    const date = new Date(now);
    const monday = Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate() - ((date.getUTCDay() + 6) % 7),
    );
    const week = (start: number) => ({
        week: new Date(start).toISOString().slice(0, 10),
        start,
        end: start + weekMs,
        card: null,
        milestones: [],
        more_milestones: 0,
    });
    const media = { blob_id: "fixture-trace", content_type: "image/png", name: "Search preview" };
    const clip = { blob_id: "fixture-clip-1", content_type: "video/mp4", name: "Rehearsal.mp4" };
    const latest = {
        ...week(monday),
        card: { sentence: project.status, media },
        milestones: [
            {
                ...detail.recent_milestones[0],
                title: "Search is live on staging",
                created_at: monday + 25 * HOUR,
            },
        ],
        more_milestones: 4,
    };
    const last = { ...week(monday - weekMs), card: { sentence: "The first rehearsal ran on staging.", media: clip } };
    let monthCrossing = monday - 2 * weekMs;
    while (new Date(monthCrossing).getUTCMonth() === new Date(monthCrossing + 6 * 24 * HOUR).getUTCMonth()) {
        monthCrossing -= weekMs;
    }
    const older = [week(monthCrossing), week(monthCrossing - weekMs)];
    const history = empty.has("history")
        ? { weeks: [], next_before: null }
        : { weeks: [latest, last], next_before: last.week };

    const extraFiles: ProjectFileRow[] = [
        { ...clip, source: { convo_id: "c-191", seq: 5 } },
        {
            blob_id: "fixture-item-notes",
            name: "Review notes.md",
            content_type: "text/markdown",
            source: { item_num: 301 },
        },
    ];
    const firstFiles = detail.files?.rows ?? [];
    const fileCursor = "older-files";
    const total = firstFiles.length + extraFiles.length;
    detail.files = empty.has("files")
        ? { total: 0, rows: [], next_before: null }
        : { total, rows: firstFiles, next_before: fileCursor };

    const open = detail.missions.filter((mission) => mission.state === "open").length;
    const bare = ["next", "needs", "history", "missions", "files"].every((key) => empty.has(key));
    return {
        summary: {
            project: { id: project.id, num: project.num, title: project.title, state: project.state, live: open > 0 },
            media: bare ? null : media,
            sentence: bare ? null : project.status,
            sentence_source: bare ? null : "status",
            next: empty.has("next") ? null : next,
            needs_you: detail.needs_you.slice(0, 10),
            needs_you_total: empty.has("needs") ? 0 : many ? waits.length : 1,
            counts: {
                weeks: empty.has("history") ? 0 : history.weeks.length + older.length,
                missions_open: open,
                missions_done: detail.missions.length - open,
                files: detail.files.total,
            },
        },
        history,
        earlier: { weeks: older, next_before: null },
        moreFiles: { total, rows: extraFiles, next_before: null },
    };
}
