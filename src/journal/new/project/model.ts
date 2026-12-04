/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The project page in the new look: pure helpers that shape a project detail for ProjectScreen.
 */

import type { Mission, ProjectDecisionRow, ProjectDetail, ProjectFileRow } from "../../types";
import { decisionMark, fileName, type ActivityEvent } from "../../tracker/projectActivity";

/** Needs-you rows shown before "Show all". */
export const NEEDS_SHOWN = 3;

/** The dot a mission row and the pulse line use: waiting on someone, running, or idle. */
export type MissionDot = "waiting" | "running" | "idle";

export function missionDot(mission: Partial<Pick<Mission, "activity" | "needs_you" | "state">>): MissionDot {
    if (mission.state === "closed") return "idle";
    if ((mission.needs_you ?? 0) > 0 || mission.activity === "waiting") return "waiting";
    if (mission.activity === "running") return "running";
    return "idle";
}

/** "+ Mission": open missions in another project or none, newest activity first. */
export function addableMissions(missions: readonly Mission[], detail: ProjectDetail): Mission[] {
    const here = new Set(detail.missions.map((mission) => mission.id));
    return missions
        .filter(
            (mission) => mission.state === "open" && !here.has(mission.id) && mission.project_id !== detail.project.id,
        )
        .sort((a, b) => (b.last_activity_at ?? b.updated_at) - (a.last_activity_at ?? a.updated_at));
}

/** The type chip on a file tile: the extension ("PNG", "PDF", "MD"), else the media type's kind. */
export function fileBadge(file: Pick<ProjectFileRow, "name" | "content_type" | "blob_id" | "caption">): string {
    const name = fileName(file as ProjectFileRow);
    const dot = name.lastIndexOf(".");
    if (dot > 0 && dot < name.length - 1 && name.length - dot <= 6) return name.slice(dot + 1).toUpperCase();
    const type = file.content_type?.split("/")[0];
    return type ? type.toUpperCase() : "FILE";
}

/** A decision row's state in words. */
export function decisionWord(decision: Pick<ProjectDecisionRow, "kind" | "resolution">): string {
    const mark = decisionMark(decision);
    return mark === "answered" ? "Answered" : mark === "reversed" ? "Reversed" : "In force";
}

/** The Latest feed's dot: the user's own input, something for the user, or a plain update. */
export function feedDot(event: ActivityEvent): "you" | "need" | "plain" {
    if (event.kind === "milestone" && event.milestone.kind === "user_input") return "you";
    if (event.kind === "item") return "need";
    return "plain";
}
