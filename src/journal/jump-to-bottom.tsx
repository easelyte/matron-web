/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { stayPillAnnouncement, stayPillLabel } from "./stay-reading";

/** Scrolls a timeline to its end: smoothly, or at once for a reader who asked for less motion. */
export function scrollToEnd(node: HTMLElement): void {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    node.scrollTo({ top: node.scrollHeight, behavior: reduce ? "instant" : "smooth" });
}

export function JumpToBottom({
    children,
    onClick,
    sentReplies,
}: {
    children: React.ReactNode;
    onClick: () => void;
    /** Set after a send from a scrolled-up place: the button is a pill that says so, counting the
     *  replies since. */
    sentReplies?: number;
}): React.ReactElement {
    if (sentReplies === undefined) {
        return (
            <button
                type="button"
                className="mj_JumpToBottom"
                aria-label="Jump to bottom"
                title="Jump to latest"
                onClick={onClick}
            >
                {children}
            </button>
        );
    }
    const label = stayPillLabel(sentReplies);
    const spoken =
        sentReplies > 0
            ? `Jump to latest, ${sentReplies} new ${sentReplies === 1 ? "reply" : "replies"}`
            : "Jump to latest";
    return (
        <>
            <span className="mj_JumpToBottom_live" role="status" aria-live="polite">
                {stayPillAnnouncement(sentReplies)}
            </span>
            <button
                type="button"
                className="mj_JumpToBottom mj_JumpToBottom_pill"
                aria-label={spoken}
                title="Jump to latest"
                onClick={onClick}
            >
                {label}
            </button>
        </>
    );
}
