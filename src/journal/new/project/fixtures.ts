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

import type { Milestone, Mission, Project, ProjectDetail } from "../../types";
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
