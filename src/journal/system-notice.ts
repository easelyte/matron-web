/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isObject, type JournalEvent } from "./types";

/**
 * A bridge notice published beside a turn it injected into the session (a consent nudge, a
 * routine fire, a room message, a spawn outcome…). The bridge tags the text event with
 * `payload.notice = {kind, icon, summary}`; the timeline shows it as one short row that expands
 * to the full `body`. Agent replies never carry the tag.
 */
export interface SystemNotice {
    kind: string;
    icon: string;
    summary: string;
}

const SUMMARY_MAX = 200;
const ICON_MAX = 8;
const FALLBACK_ICON = "ℹ️";

function oneLine(value: unknown, max: number): string {
    if (typeof value !== "string") return "";
    const flat = value.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The compact-row tag on a text event, or null when it has none (or an unusable one). */
export function systemNotice(event: JournalEvent): SystemNotice | null {
    if (event.type !== "text") return null;
    const raw = event.payload.notice;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const notice = raw as Record<string, unknown>;
    const summary = oneLine(notice.summary, SUMMARY_MAX);
    if (!summary) return null;
    const icon = oneLine(notice.icon, ICON_MAX) || FALLBACK_ICON;
    const kind = oneLine(notice.kind, 32) || "notice";
    return { kind, icon, summary };
}

export function isSystemNoticeEvent(event: JournalEvent): boolean {
    return systemNotice(event) !== null;
}

export function hasFailedNotice(event: JournalEvent): boolean {
    const notice = event.payload.notice;
    return event.type === "text" && isObject(notice) && notice.failed === true;
}

/**
 * Two neighbouring timeline events share a sender section (one header, grouped bubbles) when they
 * have the same sender and neither is a notice row: a notice stands alone, so the agent reply after
 * it opens a new section with its own header.
 */
export function sameTimelineSection(a: JournalEvent, b: JournalEvent): boolean {
    return (
        a.sender === b.sender &&
        stampedSession(a) === stampedSession(b) &&
        !isSystemNoticeEvent(a) &&
        !isSystemNoticeEvent(b)
    );
}

/** The session a bridge stamped on a room message (`payload.from_session.convo_id`), if any. */
export function stampedSession(event: JournalEvent): string | undefined {
    const id = (event.payload?.from_session as { convo_id?: unknown } | undefined)?.convo_id;
    return typeof id === "string" && id ? id : undefined;
}

/** The bridge's "N important updates unread" nudge: the timeline leaves it out in every mode. */
export function isUnseenNudge(event: JournalEvent): boolean {
    return !hasFailedNotice(event) && systemNotice(event)?.kind === "unseen";
}
