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
    state?: string | null,
    brief = false,
): {
    summary: TimelineProjectSummary;
    history: TimelineProjectHistoryPage;
    earlier: TimelineProjectHistoryPage;
    moreFiles: ProjectFeedPage<ProjectFileRow>;
} {
    const next = "A rehearsal on Monday, then the switch-over and launch on Wednesday 11 November.";
    const project = detail.project;
    project.title = "Docs site launch";
    project.status =
        "Search is live on staging, pages load in under a second, and the getting-started guide is drafted.";
    const tasks = [
        "Approve the getting-started copy",
        "Pick the default theme",
        "Approve the launch checklist",
        "Confirm the search results order",
        "Choose the screenshot for the launch post",
        "Review the keyboard shortcuts",
        "Check the installation example",
        "Approve the release notes",
        "Pick a title for the walkthrough",
        "Confirm the sidebar order",
        "Review the search help text",
        "Confirm the rehearsal time",
    ];
    const waits = tasks.map((title, offset) => ({
        ...detail.needs_you[0],
        id: `wait-${offset}`,
        num: 330 + offset,
        title,
    }));
    detail.needs_you = empty.has("needs") ? [] : many ? waits : waits.slice(0, 1);

    const missionRows = [
        ["Getting-started guide", "Drafted. The copy waits on your approval."],
        ["Launch day", ""],
        ["Search on the docs site", "Live on staging. The index rebuilds on every publish."],
        ["Faster pages", "Pages load in 0.8 s, down from 2.1 s."],
        ["Docs colour palette", "The palette was chosen and applied."],
        ["Themes walkthrough", "The walkthrough was filmed and added to the guide."],
        ["Move the old pages across", ""],
    ];
    const missions: Mission[] = missionRows.map(([name, status], index) => ({
        ...detail.missions[0],
        id: `docs-${index}`,
        num: 38000 + index,
        name,
        title: name,
        state: index < 3 ? "open" : "closed",
        status: index < 3 ? status : "",
        close_summary: index < 3 ? null : status,
        needs_you: index === 0 ? 1 : 0,
        activity: "idle",
        last_activity_at: now - index * HOUR,
    }));
    detail.missions = empty.has("missions") ? [] : doneOnly ? missions.slice(3, 4) : missions;

    for (const wait of detail.needs_you) {
        wait.mission_id = missions[0].id;
        wait.mission_num = missions[0].num;
    }
    if (empty.has("status") || state === "no-status") project.status = null;
    if (empty.has("history")) {
        detail.milestones = { rows: [], total: 0, next_before: null };
        detail.recent_milestones = [];
    }
    if (state === "closed") {
        project.state = "closed";
        project.close_summary = "The guide and search shipped together.";
    }
    if (state === "no-missions") {
        detail.missions = [];
        detail.needs_you = [];
        detail.recent_milestones = [];
        detail.milestones = undefined;
        detail.decisions = undefined;
        detail.sessions_by_box = {};
    }
    if (state === "long-title") {
        project.title = "Gettingstarted".repeat(15).slice(0, 200);
        const long = "gettingstarted".repeat(15);
        project.status = `Read [${long}](https://example.com) and run \`${long}\`.`;
    }
    if (state === "user-edited") project.status_by = "user";
    if (brief) {
        project.status += "\n\nThe launch checklist is ready for its final review.";
        detail.needs_you = waits
            .slice(0, 2)
            .map((wait) => ({ ...wait, mission_id: missions[0].id, mission_num: missions[0].num }));
        missions[0].activity = "waiting";
        missions[1].activity = "quiet";
        missions[1].last_activity_at = now - 9 * 24 * HOUR;
        missions[2].activity = "running";
        detail.recent_milestones[0].body = "Proof: https://github.com/alice/example/pull/12";
    }

    const day = 24 * HOUR;
    const weekMs = 7 * day;
    const date = new Date(now);
    const monday = Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate() - ((date.getUTCDay() + 6) % 7),
    );
    const week = (
        offset: number,
        milestones: [string, number][] = [],
        card: TimelineProjectHistoryPage["weeks"][number]["card"] = null,
        more_milestones = 0,
    ) => {
        const start = monday - offset * weekMs;
        return {
            week: new Date(start).toISOString().slice(0, 10),
            start,
            end: start + weekMs,
            card,
            more_milestones,
            milestones: milestones.map(([title, weekday], index) => ({
                ...detail.recent_milestones[0],
                id: `milestone-${offset}-${index}`,
                seq: 410 + 3 * offset + index,
                title,
                created_at: start + weekday * day + 12 * HOUR,
            })),
        };
    };
    const media = { blob_id: "fixture-docs-cover", content_type: "image/svg+xml", name: "Project cover" };
    const latest = week(
        0,
        [
            ["Search page live on staging", 2],
            ["Pages load in 0.8 s, down from 2.1 s", 1],
            ["Launch checklist written", 0],
        ],
        { sentence: "Search is live on staging, and pages now load in under a second.", media },
        4,
    );
    const last = week(
        1,
        [
            ["Getting-started guide drafted", 4],
            ["Themes walkthrough recorded", 3],
        ],
        {
            sentence: "The getting-started guide was drafted and the themes page filmed.",
            media: null,
        },
    );
    const earlier = [
        week(2),
        week(3, [["Docs colour palette chosen", 2]]),
        week(4, [["Previous docs pages migrated", 4]]),
        week(5, [["Search index built on box-a", 3]]),
    ];
    const history = empty.has("history")
        ? { weeks: [], next_before: null }
        : { weeks: [latest, last], next_before: last.week };

    const fileRows = [
        ["docs-search.png", "fixture-docs-tile", "image/svg+xml", 1],
        ["load-times.png", "fixture-docs-chart", "image/svg+xml", 2],
        ["launch-checklist.pdf", "fixture-docs-checklist", "application/pdf", 3],
        ["docs-guide.png", "fixture-docs-tile", "image/svg+xml", 5],
        ["screen-recording.mp4", "fixture-clip-1", "video/mp4", 6],
        ["palette.png", "fixture-docs-palette", "image/svg+xml", 7],
        ["docs-outline.md", "fixture-item-notes", "text/markdown", 7],
    ] as const;
    const files: ProjectFileRow[] = fileRows.map(([name, blob_id, content_type, days], index) => ({
        name,
        blob_id,
        content_type,
        mission_num: index === 5 ? 38005 : null,
        source: index === 6 ? { item_num: 301 } : { convo_id: "c-191", seq: 4 + index },
        posted_at: now - days * day,
    }));
    detail.files =
        empty.has("files") || state === "no-missions"
            ? { total: 0, rows: [], next_before: null }
            : { total: files.length, rows: files.slice(0, 3), next_before: "older-files" };

    const open = detail.missions.filter((mission) => mission.state === "open").length;
    return {
        summary: {
            project: { id: project.id, num: project.num, title: project.title, state: project.state, live: open > 0 },
            media: empty.has("cover") ? null : media,
            sentence: empty.has("status") ? null : project.status,
            sentence_source: empty.has("status") ? null : "status",
            next: empty.has("next") ? null : next,
            needs_you: detail.needs_you.slice(0, 10),
            needs_you_total: detail.needs_you.length,
            counts: {
                weeks: empty.has("history") ? 0 : history.weeks.length + earlier.length,
                missions_open: open,
                missions_done: detail.missions.length - open,
                files: detail.files.total,
            },
        },
        history,
        earlier: { weeks: earlier, next_before: null },
        moreFiles: { total: files.length, rows: files.slice(3), next_before: null },
    };
}
