/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up data for the mission page in the design harness (fixtures/design, `?screen=mission`):
 * one open mission with a status, chats on it now and earlier, milestones (one of them the user's
 * own input), items waiting on the user and with the agent, and the project it is filed in.
 */

import type { MissionDetail, Project, TrackerItem } from "../../types";

const MIN = 60_000;

export function missionFixture(now: number): { detail: MissionDetail; project: Project; others: Project[] } {
    const project: Project = {
        id: "pj_reliability",
        num: 40,
        state: "open",
        title: "App reliability",
        body: "Restarts never drop a turn, and idle tabs stop draining batteries.",
        status: "Restarts are safe and the battery fix is almost in.",
        status_by: "agent",
        status_updated_at: now - 20 * MIN,
        created_at: now - 20 * 24 * 60 * MIN,
        updated_at: now - 12 * MIN,
        missions: { running: 2, waiting: 2, idle: 1, quiet: 0, closed: 1 },
        needs_you: 5,
        open_items: 9,
        last_activity_at: now - 12 * MIN,
    };
    const others: Project[] = [
        project,
        { ...project, id: "pj_refresh", num: 41, title: "Visual refresh", needs_you: 3 },
        { ...project, id: "pj_release", num: 42, title: "Release train", needs_you: 1 },
    ];
    const milestone = (num: number, kind: "progress" | "user_input", title: string, body: string, ago: number) => ({
        id: `ml_${num}`,
        mission_id: "ms_fixture",
        num,
        kind,
        title,
        body,
        convo_id: "c-trace",
        seq: num,
        device_id: 1,
        created_by: kind === "user_input" ? ("user" as const) : ("agent" as const),
        created_at: now - ago,
    });
    const item = (
        num: number,
        kind: "question" | "task" | "decision" | "notice",
        awaiting: "user" | "agent",
        title: string,
        ago: number,
    ) => ({
        id: `it_${num}`,
        num,
        kind,
        state: "open" as const,
        awaiting,
        title,
        origin_convo_id: "c-trace",
        updated_at: now - ago,
    });
    const detail: MissionDetail = {
        mission: {
            id: "ms_fixture",
            num: 188,
            state: "open",
            title: "Fix hidden-tab battery drain",
            name: "Battery drain",
            body: "Hidden tabs keep polling and animating. Find every wakeup and stop the ones a hidden tab does not need.",
            close_summary: null,
            closed_by: null,
            closed_over_open_items: 0,
            origin_convo_id: "c-trace",
            created_by: "agent",
            created_at: now - 3 * 24 * 60 * MIN,
            updated_at: now - 12 * MIN,
            last_milestone_at: now - 16 * MIN,
            closed_at: null,
            open_items: 4,
            needs_you: 3,
            conversations: 3,
            milestones: 4,
            last_milestone: null,
            project_id: project.id,
            project_num: project.num,
            status: "The poll loop now backs off to once a minute while the tab is hidden, and that is merged. Two things are left: one animation still fires in hidden tabs, and I need your call on whether to pause the websocket heartbeat too.",
            status_by: "agent",
            status_updated_at: now - 12 * MIN,
        },
        milestones: [
            milestone(
                4,
                "user_input",
                "You: pause only the animation for now",
                "Keep the heartbeat until the reconnect is faster.",
                16 * MIN,
            ),
            milestone(3, "progress", "Poll backoff merged to main", "Hidden tabs poll once a minute.", 7 * 60 * MIN),
            milestone(2, "progress", "Trace shows 12 wakeups a minute", "One animation still fires.", 9 * 60 * MIN),
            milestone(1, "progress", "Mission started", "", 3 * 24 * 60 * MIN),
        ],
        items: [
            item(301, "question", "user", "Pause the websocket heartbeat in hidden tabs too?", 60 * MIN),
            item(302, "decision", "user", "Ship the backoff to everyone, or behind a setting first?", 2 * 60 * MIN),
            item(303, "notice", "user", "The trace on box-b shows no wakeups after the fix", 3 * 60 * MIN),
            item(304, "task", "agent", "Stop the spinner animation while the tab is hidden", 4 * 60 * MIN),
        ],
        conversations: [
            {
                id: "c-trace",
                title: "[ab] Battery drain",
                auto_title: "Hidden-tab trace",
                state: "running",
                box: "box-a",
            },
            {
                id: "c-review",
                title: "[cd] Battery drain",
                auto_title: "Review the backoff",
                state: "waiting",
                box: "box-b",
            },
            {
                id: "c-first",
                title: "[ef] Battery drain",
                auto_title: "First measurements",
                state: "done",
                box: "box-a",
            },
        ],
    };
    return { detail, project, others };
}

/**
 * The brief layout's extras on the same mission (look.mission=next): a status in two paragraphs
 * (the lead, then the rest), the activity rollup and when it last moved. Health and due are not
 * sent by the journal yet; pass them to see the head's marks.
 */
/** A decision on the mission that was closed: the brief's timeline shows it as "Decided". */
export function closedDecisionFixture(now: number): TrackerItem {
    return {
        id: "it_300",
        num: 300,
        kind: "decision",
        state: "closed",
        resolution: "decided",
        awaiting: null,
        rank: 0,
        title: "Pause timers only; keep the websocket heartbeat",
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "c-trace",
        created_by: "agent",
        created_at: now - 30 * 60 * MIN,
        updated_at: now - 26 * 60 * MIN,
        closed_at: now - 26 * 60 * MIN,
        last_user_input_at: now - 26 * 60 * MIN,
        mission_id: "ms_fixture",
        mission_num: 188,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
        actions: ["Timers only", "Timers and heartbeat"],
        chosen_action: "Timers only",
    };
}

export function briefMissionFixture(
    detail: MissionDetail,
    now: number,
    marks: { health?: string | null; due?: string | null } = {},
): MissionDetail {
    Object.assign(detail.mission, {
        status:
            "The poll backoff is merged. One animation still fires in hidden tabs.\n\n" +
            "Hidden tabs now poll once a minute, down from every five seconds. I need your call on whether to pause the websocket heartbeat too.",
        activity: "running",
        last_activity_at: now - 22 * MIN,
    });
    const merged = detail.milestones.find((milestone) => milestone.num === 3);
    if (merged) merged.body = "Hidden tabs poll once a minute. https://github.com/example/app/pull/405";
    if (marks.health) detail.mission.health = marks.health as MissionDetail["mission"]["health"];
    if (marks.due) detail.mission.due = marks.due;
    return detail;
}

/**
 * The full item behind each waiting ref of `missionFixture`, as reading it returns: the question
 * with Claude's pick and its reason, the decision with a pick and no reason, and the notice.
 */
export function waitingItemFixture(
    ref: Pick<MissionDetail["items"][number], "id" | "num" | "kind" | "title" | "awaiting" | "updated_at">,
    now: number,
): TrackerItem {
    const picks: Record<number, Pick<TrackerItem, "actions" | "recommended_action" | "recommended_reason">> = {
        301: {
            actions: ["Pause it too", "Keep it"],
            recommended_action: "Keep it",
            recommended_reason: "A reconnect still takes 4 s, so the first message after a wake would be late.",
        },
        302: { actions: ["Everyone", "Behind a setting"], recommended_action: "Behind a setting" },
    };
    return {
        ...closedDecisionFixture(now),
        id: ref.id,
        num: ref.num,
        kind: ref.kind,
        state: "open",
        resolution: null,
        awaiting: ref.awaiting,
        title: ref.title,
        updated_at: ref.updated_at,
        closed_at: null,
        chosen_action: null,
        actions: undefined,
        ...picks[ref.num],
    };
}
