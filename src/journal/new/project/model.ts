/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The project page in the new look: pure helpers that shape a project detail for ProjectScreen.
 */

import type { Mission, ProjectDecisionRow, ProjectDetail } from "../../types";
import { snippetText } from "../../plain-text";
import { fixedWhen } from "../page/brief-model";
import { quietFor } from "../projects/model";
import { decisionMark } from "../../tracker/projectActivity";

/** "+ Mission": open missions in another project or none, newest activity first. */
export function addableMissions(missions: readonly Mission[], detail: ProjectDetail): Mission[] {
    const here = new Set(detail.missions.map((mission) => mission.id));
    return missions
        .filter(
            (mission) => mission.state === "open" && !here.has(mission.id) && mission.project_id !== detail.project.id,
        )
        .sort((a, b) => (b.last_activity_at ?? b.updated_at) - (a.last_activity_at ?? a.updated_at));
}

/** A decision row's state in words. */
export function decisionWord(decision: Pick<ProjectDecisionRow, "kind" | "resolution">): string {
    const mark = decisionMark(decision);
    return mark === "answered" ? "Answered" : mark === "reversed" ? "Reversed" : "In force";
}

const weekMs = 7 * 86_400_000;

function lastActivity(mission: Mission): number {
    return (
        mission.last_activity_at ??
        Math.max(mission.last_milestone_at ?? 0, mission.status_updated_at ?? 0, mission.updated_at)
    );
}

function missionActivity(mission: Mission, waiting: boolean, now: number): string {
    return mission.activity ?? (waiting ? "waiting" : now - lastActivity(mission) >= weekMs ? "quiet" : "idle");
}

function activityRank(mission: Mission, waiting: boolean, now: number): number {
    const activity = missionActivity(mission, waiting, now);
    if (activity === "running") return 0;
    if (activity === "waiting" || (activity === "quiet" && waiting)) return 1;
    return activity === "quiet" ? 3 : 2;
}

export function sortMissions(detail: ProjectDetail, now: number): Mission[] {
    const waits = new Set(detail.needs_you.map((item) => item.mission_id));
    return detail.missions
        .filter((mission) => mission.state === "open")
        .map((mission) => {
            const waiting = mission.needs_you > 0 || waits.has(mission.id);
            return { mission, waiting, rank: activityRank(mission, waiting, now), at: lastActivity(mission) };
        })
        .sort(
            (a, b) =>
                Number(b.waiting) - Number(a.waiting) ||
                a.rank - b.rank ||
                b.at - a.at ||
                b.mission.num - a.mission.num,
        )
        .map(({ mission }) => mission);
}

export function missionName(mission?: Mission): string | undefined {
    return mission?.name?.trim() || mission?.title;
}

export function missionNow(mission: Mission, detail: ProjectDetail, now: number) {
    const waiting = mission.needs_you > 0 || detail.needs_you.some((item) => item.mission_id === mission.id);
    const activity = missionActivity(mission, waiting, now);
    const when = fixedWhen(lastActivity(mission), now);
    const line = snippetText(mission.status ?? "");
    const sentence = line.match(/^.+?[.!?](?= |$)/)?.[0] ?? line;
    const label =
        activity === "running"
            ? "Working"
            : activity === "waiting"
              ? waiting
                  ? "Waiting on you"
                  : "Waiting for a reply"
              : activity === "quiet"
                ? (quietFor(lastActivity(mission), now) ?? "Quiet")
                : "Idle";
    return { activity, label, summary: sentence || (when ? `last active ${when}` : "") };
}
