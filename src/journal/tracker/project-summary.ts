/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Mission, Project } from "../types";

/** "Quiet for over a week": the journal's own threshold, quiet from exactly seven days. */
export const QUIET_AFTER_MS = 7 * 86_400_000;

/** When anything last happened on a mission: the journal's `last_activity_at` when it sends one,
 *  else the newest of its last milestone, status and update. */
export function missionLastActivity(mission: Mission): number {
    return (
        mission.last_activity_at ??
        Math.max(mission.last_milestone_at ?? 0, mission.status_updated_at ?? 0, mission.updated_at, mission.created_at)
    );
}

/** Quiet: the journal's rollup when it sends one, else a week without activity. Anything asking
 *  the user is never quiet, so the fold can never hide a question. */
export function isQuietMission(mission: Mission, now: number): boolean {
    if (mission.needs_you > 0) return false;
    if (mission.activity) return mission.activity === "quiet";
    return now - missionLastActivity(mission) >= QUIET_AFTER_MS;
}

export function openMissionCount(project: Project): number {
    const { running, waiting, idle, quiet } = project.missions;
    return running + waiting + idle + quiet;
}
