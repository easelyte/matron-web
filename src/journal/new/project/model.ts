/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The project page in the new look: pure helpers that shape a project detail for ProjectScreen.
 */

import type { Mission, ProjectDecisionRow, ProjectDetail } from "../../types";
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
