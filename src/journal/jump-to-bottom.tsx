/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { stayPillAnnouncement, stayPillLabel, stayPillName } from "./stay-reading";

/** Fork-only: scrolls a timeline to its end, smoothly, or at once for a reader who asked for less motion. */
export function scrollToEnd(node: HTMLElement): void {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    node.scrollTo({ top: node.scrollHeight, behavior: reduce ? "instant" : "smooth" });
}

/**
 * The timeline's jump-to-bottom button. After a send from a scrolled-up place (`sentReplies`
 * set) it is a pill that says so, counting the replies since.
 *
 * Fork-only: `children` replaces the default arrow glyph (the new look's icon); `liveLine` renders
 * the polite "Sent." line with the pill (the item thread; the chat timeline says it itself).
 */
export function JumpToBottom({
    children,
    onClick,
    sentReplies,
    liveLine,
}: {
    children?: React.ReactNode;
    onClick: () => void;
    sentReplies?: number;
    liveLine?: boolean;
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
                {children ?? "↓"}
            </button>
        );
    }
    const pill = (
        <button
            type="button"
            className="mj_JumpToBottom mj_JumpToBottom_pill"
            aria-label={stayPillName(sentReplies)}
            title="Jump to latest"
            onClick={onClick}
        >
            {stayPillLabel(sentReplies)}
        </button>
    );
    if (!liveLine) return pill;
    return (
        <>
            <span className="mj_JumpToBottom_live" role="status" aria-live="polite">
                {stayPillAnnouncement(sentReplies)}
            </span>
            {pill}
        </>
    );
}
