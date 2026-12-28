/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { coordinatorBadgeText, type CoordinatorDecision } from "../coordinator-consent";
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

/** The journal closes the ask as the agent, in a status note outside any agent session.
 * Older journals add a full stop even when the Coordinator's reason already ends in one. */
export function withoutRepeatedApproval(comment: TrackerComment, decision: CoordinatorDecision): TrackerComment {
    if (
        comment.kind !== "status" ||
        comment.author !== "agent" ||
        comment.meta?.to?.state !== "closed" ||
        comment.convo_id ||
        comment.attribution ||
        comment.contributor
    )
        return comment;
    const badge = coordinatorBadgeText(decision);
    const prefixes = [`${badge}. `, ...(/[.!?…]$/.test(badge) ? [`${badge} `] : [])];
    const prefix = prefixes.find((text) => comment.body.startsWith(text));
    if (!prefix) return comment;
    const body = comment.body.slice(prefix.length);
    return body.trim() ? { ...comment, body } : comment;
}
