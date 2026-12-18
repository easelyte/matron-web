/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { spawnOutcomeKind, type DisplayMode, type SpawnConsentRows, type TrackerComment } from "../types";

/**
 * Quiet and Standard leave out the agent's plain replies on a request the Coordinator approved by
 * itself, as long as it did not fail. Developer shows them. A reply that offers answers, and every
 * comment of the user's, stays.
 */
export function hidingAutoApprovedReplies(
    comments: TrackerComment[],
    mode: DisplayMode,
    rows: Pick<SpawnConsentRows, "outcome" | "coordinatorDecision"> | undefined,
): TrackerComment[] {
    if (mode === "developer" || !rows?.coordinatorDecision?.approved) return comments;
    if (rows.outcome && spawnOutcomeKind(rows.outcome) === "failed") return comments;
    return comments.filter(
        (comment) => !(comment.author === "agent" && comment.kind === "comment" && !comment.actions?.length),
    );
}
