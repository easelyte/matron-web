/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Single source-of-truth glyph map for the tracker. Every tracker surface (rows, cards, detail
 * headers) draws its kind glyph from here so the visual vocabulary is defined once. Colour is
 * carried by a class, not a fill — the semantic tokens (orange "needs you", teal accent, purple
 * decision, secondary) live in tracker.pcss so both themes stay in lock-step.
 *
 * Orange is the ONE urgent colour and appears ONLY where it means "needs you": the question glyph,
 * the user_input milestone glyph, and the NeedsYou badge.
 */

import React from "react";

import { AdaptiveIcon } from "../adaptive-icon";
import { Icon } from "../icons";

import type { TrackerItemKind, TrackerMilestoneKind, TrackerMissionState } from "../types";

type GlyphProps = React.SVGProps<SVGSVGElement> & { className?: string };

function Glyph({ children, ...props }: GlyphProps & { children: React.ReactNode }): React.ReactElement {
    return <Icon {...props}>{children}</Icon>;
}

/** Question item — orange (needs-you semantic). A speech bubble carrying a question mark. */
export function QuestionGlyph(props: GlyphProps): React.ReactElement {
    return (
        <AdaptiveIcon
            drawing="kind_q"
            {...props}
            className={`mj_TrackerGlyph mj_TrackerGlyph_question ${props.className ?? ""}`.trim()}
        >
            <path d="M4 5h16v11H9l-4 3v-3H4z" />
            <path d="M9.6 9.2a2.4 2.4 0 0 1 4.4 1.3c0 1.6-2 1.7-2 3" />
            <path d="M12 15.2h.01" />
        </AdaptiveIcon>
    );
}

/** Task item — teal accent. A checkable square. */
export function TaskGlyph(props: GlyphProps): React.ReactElement {
    return (
        <AdaptiveIcon
            drawing="kind_t"
            {...props}
            className={`mj_TrackerGlyph mj_TrackerGlyph_task ${props.className ?? ""}`.trim()}
        >
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="m8.5 12 2.5 2.5 4.5-5" />
        </AdaptiveIcon>
    );
}

/** Decision item — purple. A fork / branch. */
export function DecisionGlyph(props: GlyphProps): React.ReactElement {
    return (
        <AdaptiveIcon
            drawing="kind_d"
            {...props}
            className={`mj_TrackerGlyph mj_TrackerGlyph_decision ${props.className ?? ""}`.trim()}
        >
            <circle cx="6" cy="5" r="2" />
            <circle cx="6" cy="19" r="2" />
            <circle cx="18" cy="9" r="2" />
            <path d="M6 7v10M6 12h6a4 4 0 0 0 4-4V11" />
        </AdaptiveIcon>
    );
}

/** Notice item (something to read) — secondary. An eye: read it, nothing to decide. */
export function NoticeGlyph(props: GlyphProps): React.ReactElement {
    return (
        <AdaptiveIcon
            drawing="kind_n"
            {...props}
            className={`mj_TrackerGlyph mj_TrackerGlyph_notice ${props.className ?? ""}`.trim()}
        >
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
            <circle cx="12" cy="12" r="3" />
        </AdaptiveIcon>
    );
}

/** The mission's flag, which the new look's Docs page draws too. */
export const flag = (
    <>
        <path d="M6 4v16" />
        <path d="M6 5h11l-2 3.5L17 12H6z" />
    </>
);

/** Mission — a flag; the new look draws the prototype's stacked layers. Accent when open, secondary when closed (set by class). */
export function MissionGlyph({
    state = "open",
    ...props
}: GlyphProps & { state?: TrackerMissionState }): React.ReactElement {
    return (
        <AdaptiveIcon
            drawing="projects"
            {...props}
            className={`mj_TrackerGlyph mj_TrackerGlyph_mission_${state} ${props.className ?? ""}`.trim()}
        >
            {flag}
        </AdaptiveIcon>
    );
}

/** Milestone — a milestone marker. user_input is orange (needs-you), progress is secondary. */
export function MilestoneGlyph({
    kind = "progress",
    ...props
}: GlyphProps & { kind?: TrackerMilestoneKind }): React.ReactElement {
    return (
        <Glyph
            {...props}
            className={`mj_TrackerGlyph mj_TrackerGlyph_milestone_${kind} ${props.className ?? ""}`.trim()}
        >
            <circle cx="12" cy="10" r="3" />
            <path d="M12 13v7M8 20h8" />
        </Glyph>
    );
}

/** A comment-count bubble glyph (secondary). */
export function CommentBubbleGlyph(props: GlyphProps): React.ReactElement {
    return (
        <Glyph {...props} className={`mj_TrackerGlyph mj_TrackerGlyph_bubble ${props.className ?? ""}`.trim()}>
            <path d="M4 5h16v11H9l-4 3v-3H4z" />
        </Glyph>
    );
}

/** Jump-to-conversation glyph (used on milestone rows). */
export function JumpGlyph(props: GlyphProps): React.ReactElement {
    return (
        <Glyph {...props} className={`mj_TrackerGlyph mj_TrackerGlyph_jump ${props.className ?? ""}`.trim()}>
            <path d="M7 17 17 7" />
            <path d="M9 7h8v8" />
        </Glyph>
    );
}

/** A photo placeholder for a row whose item carries an image (read-only, no blob fetch in v1). */
export function ImagePlaceholderGlyph(props: GlyphProps): React.ReactElement {
    return (
        <Glyph {...props} className={`mj_TrackerGlyph mj_TrackerGlyph_photo ${props.className ?? ""}`.trim()}>
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <circle cx="8.5" cy="10" r="1.5" />
            <path d="m4 17 5-5 4 4 3-3 4 4" />
        </Glyph>
    );
}

/**
 * Unified dispatcher — draw the glyph for exactly one of an item kind, a mission state, or a
 * milestone kind. Discrete components above stay available for call sites that already know which
 * they want; this is the single-prop convenience the rows use.
 */
export function TrackerGlyph({
    kind,
    mission,
    milestone,
    ...props
}: GlyphProps & {
    kind?: TrackerItemKind;
    mission?: TrackerMissionState;
    milestone?: TrackerMilestoneKind;
}): React.ReactElement | null {
    if (kind === "question") return <QuestionGlyph {...props} />;
    if (kind === "task") return <TaskGlyph {...props} />;
    if (kind === "decision") return <DecisionGlyph {...props} />;
    if (kind === "notice") return <NoticeGlyph {...props} />;
    if (mission) return <MissionGlyph state={mission} {...props} />;
    if (milestone) return <MilestoneGlyph kind={milestone} {...props} />;
    return null;
}

/**
 * The "needs you" count badge — orange capsule, white text, question-mark glyph. Renders nothing
 * when the count is zero or negative, so a caller can drop it in unconditionally.
 */
export function NeedsYouBadge({ count }: { count: number }): React.ReactElement | null {
    if (!(count > 0)) return null;
    const shown = count > 99 ? "99+" : String(count);
    return (
        <span
            className="mj_TrackerNeedsYouBadge"
            aria-label={`${count} ${count === 1 ? "item needs" : "items need"} you`}
        >
            <svg
                viewBox="0 0 24 24"
                width="1em"
                height="1em"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                aria-hidden="true"
            >
                <path d="M9.4 9.2a2.6 2.6 0 0 1 4.8 1.3c0 1.7-2.2 1.8-2.2 3.2" strokeLinecap="round" />
                <path d="M12 17h.01" strokeLinecap="round" />
            </svg>
            <span className="mj_TrackerNeedsYouBadge_count">{shown}</span>
        </span>
    );
}
