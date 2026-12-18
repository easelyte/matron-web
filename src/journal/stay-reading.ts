/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/**
 * Sending while scrolled up keeps the reader's place. A send from the bottom follows, as it
 * always has. "At the bottom" is whatever the timeline already counts as following the tail.
 */
export function sendDecision(followingTail: boolean): "follow" | "stay" {
    return followingTail ? "follow" : "stay";
}

/** The replies there already were when the send happened; later ones are the new ones. */
export type ReplyBaseline = ReadonlySet<string | number>;

export function replyBaseline(replyKeys: readonly (string | number)[]): ReplyBaseline {
    return new Set(replyKeys);
}

/** How many replies have landed since the baseline was taken. */
export function newReplyCount(replyKeys: readonly (string | number)[], baseline: ReplyBaseline): number {
    let count = 0;
    for (const key of replyKeys) if (!baseline.has(key)) count += 1;
    return count;
}

/** The pill's words: "Sent ✓ · 1 new reply · Jump to latest ↓". */
export function stayPillLabel(replies: number): string {
    const count = replies > 0 ? ` · ${replies} new ${replies === 1 ? "reply" : "replies"}` : "";
    return `Sent ✓${count} · Jump to latest ↓`;
}

/** What a screen reader hears when the pill appears and when the count changes. */
export function stayPillAnnouncement(replies: number): string {
    return replies > 0 ? `Sent. ${replies} new ${replies === 1 ? "reply" : "replies"}.` : "Sent.";
}

/** The pill stays only while the reader is away from the bottom. */
export function stayPillCleared(followingTail: boolean): boolean {
    return followingTail;
}
