/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The For you screen in the new look, as data: which rows each tab holds, what each row says and
 * which one button it carries. Pure functions over a small input shape, so the shared design
 * fixtures and live tracker items go through the same rules (screens/for-you/spec.md in the
 * design repository; rule ids FY-n are cited where they apply).
 */

import { unquotePeopleText } from "../../people-chat-quotes";
import {
    closedStatusLabel,
    CONSENT_LABEL,
    isAffirmativeAnswer,
    newestActionSet,
    recommendedAction,
    rowConsentAnswers,
} from "../../tracker/format";
import { SHARE_DOC, type TrackerComment, type TrackerItem } from "../../types";

export type ForYouKind = "question" | "task" | "decision" | "notice" | "approval";
export type ForYouTab = "needs-you" | "all-open" | "done" | "spare";

export const TABS: ReadonlyArray<{ id: ForYouTab; label: string; webOnly?: boolean }> = [
    { id: "needs-you", label: "Needs you" },
    { id: "all-open", label: "All open", webOnly: true },
    { id: "done", label: "Done" },
    { id: "spare", label: "Spare allowance" },
];

/** One item as the screen needs it. */
export interface ForYouItem {
    num: number;
    kind: ForYouKind;
    title: string;
    /** The opening message (searched, FY-3). */
    body: string;
    /** The latest message, when known; else the first line of the body (FY-8). */
    latestMessage?: string;
    /** Milliseconds; null for a queued spare task. */
    createdAt: number | null;
    /** Milliseconds: the item's last update, which orders the open tabs (newest first). */
    updatedAt?: number;
    /** A spare task's place in the backlog, which orders the Spare allowance tab. */
    rank?: number;
    commentCount: number;
    box?: string;
    mission?: { num: number; name?: string };
    /** Open items wait on the user (`needsYou`) or on someone else; closed items carry a resolution. */
    open: boolean;
    needsYou: boolean;
    awaitingAgent?: boolean;
    resolution?: string;
    spare: boolean;
    /** The item's own answer labels (`actions`), in order. */
    options?: string[];
    /** The comment that asks `options`, when the newest set is a follow-up's rather than the item's own;
     *  a tap answers that comment (`reply_to`). Absent when the item's own set is the live one. */
    replyTo?: string;
    /** Index of the recommended option; null or absent means none is recommended. */
    recommendedIndex?: number | null;
    /** Open but already answered by the user: listed under Done, with no button. */
    answered?: boolean;
    /** The row button cannot answer in one tap (the answer must be signed on a device). */
    needsDetail?: boolean;
    /**
     * An approval's own one-tap answers (Approve and Decline, or Accept and Decline), as the current
     * look offers them on its row (`rowConsentAnswers`): empty when the request does not wait on the
     * user or has an answer that cannot be given in one tap.
     */
    consentAnswers?: string[];
    peopleCard?: boolean;
    /** Shows the whole title, over as many lines as it takes: who would get a document must not be cut off. */
    wholeTitle?: boolean;
    projectShare?: boolean;
    /** A share or hand-over ask: its row offers Decline beside Accept, as its card does. */
    declinable?: boolean;
    shareCardId?: string;
    /** The chat that filed the item, when it can be opened from here: the row menu's "Go to chat". */
    ownerChat?: { id: string; title: string };
}

/** An approval's yes and no answers, from its own labels; undefined for anything else. */
export function consentChoices(item: ForYouItem): { yes?: string; no?: string } | undefined {
    if (item.kind !== "approval") return undefined;
    const answers = item.needsYou ? (item.consentAnswers ?? []) : [];
    const yes = answers.find((label) => label === SHARE_DOC || isAffirmativeAnswer(label));
    return { yes, no: answers.find((label) => label !== yes) };
}

export interface RowButton {
    label: string;
    variant: "filled" | "outline" | "recommended";
}

export interface ForYouRow {
    num: number;
    kind: ForYouKind;
    title: string;
    latestMessage: string;
    time: string;
    /** Meta line parts after the number (FY-9): status for closed and spare rows, the box, the comment count. */
    meta: string[];
    status?: string;
    box?: string;
    comments?: number;
    mission?: string;
    button: RowButton | null;
    peopleCard?: boolean;
    /** Shows the whole title, over as many lines as it takes: who would get a document must not be cut off. */
    wholeTitle?: boolean;
    projectShare?: boolean;
    secondary?: string;
    muted: boolean;
}

/** FY-7: "N min", "N h", "N d" since filing; "queued" for spare items. */
export function ageLabel(createdAt: number | null, now: number, spare = false): string {
    if (spare || createdAt === null) return "queued";
    const minutes = Math.max(0, Math.floor((now - createdAt) / 60_000));
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h`;
    return `${Math.floor(hours / 24)} d`;
}

function firstLine(text: string): string {
    return (
        text
            .split("\n")
            .map((line) => line.trim())
            .find(Boolean) ?? ""
    );
}

/** FY-10 and FY-11: the row's one button, or none. */
export function rowButton(item: ForYouItem): RowButton | null {
    if (!item.open || item.spare || item.answered) return null;
    const consent = consentChoices(item);
    if (consent) {
        if (consent.yes) return { label: consent.yes, variant: consent.yes === SHARE_DOC ? "recommended" : "filled" };
        // A project offer that can't be accepted now can still be declined.
        return item.projectShare && consent.no ? { label: consent.no, variant: "outline" } : null;
    }
    if (item.kind === "notice") return item.needsYou ? { label: "Seen", variant: "filled" } : null;
    const options = item.options ?? [];
    if ((item.kind === "question" || item.kind === "decision") && options.length > 0) {
        const index = item.recommendedIndex;
        if (index == null || !options[index]) return { label: options[0], variant: "outline" };
        return { label: options[index], variant: "recommended" };
    }
    return null;
}

export function toRow(item: ForYouItem, now: number): ForYouRow {
    const status = item.answered
        ? "Answered"
        : !item.open
          ? item.resolution
              ? `Closed · ${item.resolution}`
              : "Closed"
          : item.spare
            ? "Open"
            : item.awaitingAgent
              ? "With the agent"
              : undefined;
    const comments = item.commentCount > 0 ? item.commentCount : undefined;
    const meta = [status, item.box, comments === undefined ? undefined : String(comments)].filter(
        (part): part is string => part !== undefined,
    );
    const button = rowButton(item);
    const mission = item.mission ? (item.mission.name ?? `#${item.mission.num}`) : undefined;
    return {
        num: item.num,
        kind: item.kind,
        title: item.title,
        latestMessage: item.latestMessage ?? firstLine(item.body),
        time: ageLabel(item.createdAt, now, item.spare),
        meta,
        status,
        box: item.box,
        comments,
        mission,
        button,
        peopleCard: item.peopleCard,
        wholeTitle: item.wholeTitle,
        projectShare: item.projectShare,
        secondary:
            button && (item.peopleCard || item.projectShare || item.declinable || button.label === SHARE_DOC)
                ? [consentChoices(item)?.no].find((label) => label !== button.label)
                : undefined,
        muted: !item.open || item.spare || item.answered === true,
    };
}

/** FY-2: which tab an item counts in. An item can count in Needs you and All open at once. */
export function inTab(item: ForYouItem, tab: ForYouTab): boolean {
    switch (tab) {
        case "needs-you":
            return item.open && item.needsYou && !item.spare;
        case "all-open":
            return item.open && !item.spare;
        case "done":
            return !item.open;
        case "spare":
            return item.open && item.spare;
    }
}

/**
 * A tab's rows in the current look's order (ItemsInbox): Needs you and All open by last update,
 * newest first; the spare-allowance backlog by rank. Done keeps the order it is given (the client
 * holds it in the journal's `sort=acted` order). Items without the key keep their given order.
 */
export function inTabOrder(items: ForYouItem[], tab: ForYouTab): ForYouItem[] {
    if (tab === "done") return items;
    if (tab === "spare") return [...items].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    return [...items].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export function tabCounts(items: ForYouItem[]): Record<ForYouTab, number> {
    const counts: Record<ForYouTab, number> = { "needs-you": 0, "all-open": 0, done: 0, spare: 0 };
    for (const item of items) for (const tab of TABS) if (inTab(item, tab.id)) counts[tab.id] += 1;
    return counts;
}

/** FY-3: the title or opening message contains the text, ignoring case. */
export function matchesQuery(item: ForYouItem, query: string): boolean {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return item.title.toLowerCase().includes(needle) || item.body.toLowerCase().includes(needle);
}

/* ---------- From live tracker items ---------- */

/** The label that puts a task in the spare-allowance backlog (journal `BACKLOG_LABEL`). */
const SPARE_LABEL = "spare-allowance";
const DISPATCHED_LABEL = "dispatched";

/**
 * The answers the row offers: only the newest set on the item, the same one the item detail keeps
 * live (`newestActionSet`), and none once that set is answered. `thread` is the item's comments;
 * `null` while they are still loading (nothing is offered rather than an older set that a newer
 * question may contradict); undefined reads the item's own set alone.
 */
function liveAnswers(
    item: TrackerItem,
    thread: readonly TrackerComment[] | null | undefined,
): { options?: string[]; replyTo?: string; multiSelect: boolean; recommended?: string | null } {
    const own = {
        options: item.multi_select || item.retired ? undefined : item.actions,
        multiSelect: item.multi_select === true,
        recommended: recommendedAction(item, item.actions ?? []),
    };
    // Unread thread: a later follow-up may have replaced the item's own set, so its recommendation is
    // not resurfaced; the row draws that set as it did before recommendations.
    if (thread === undefined) return { ...own, recommended: undefined };
    if (thread === null) return { multiSelect: false };
    const newest = newestActionSet(item, item.actions ?? [], thread);
    if (!newest) return own;
    if (newest.answered) return { multiSelect: newest.multiSelect };
    return {
        options: newest.multiSelect ? undefined : newest.actions,
        replyTo: newest.commentId ?? undefined,
        multiSelect: newest.multiSelect,
        recommended: newest.recommended,
    };
}

/**
 * Whether the item's row can show an answer button (`rowButton`): an open question or decision
 * that waits on the user. Only then does the newest set of answers matter, so only then is the
 * item's thread worth loading. An approval answers from its own consent labels, a notice from Seen.
 */
export function rowOffersItemAnswers(
    item: Pick<TrackerItem, "kind" | "state" | "awaiting" | "labels" | "consent">,
): boolean {
    if (item.state !== "open" || item.awaiting !== "user") return false;
    if (item.kind !== "question" && item.kind !== "decision") return false;
    return !item.consent && !item.labels.includes(CONSENT_LABEL);
}

export function fromTrackerItem(
    item: TrackerItem,
    names: { box?: (deviceId: number) => string | undefined; mission?: (num: number) => string | undefined } = {},
    thread?: readonly TrackerComment[] | null,
): ForYouItem {
    const answers = liveAnswers(item, thread);
    const approval = item.kind === "question" && (Boolean(item.consent) || item.labels.includes(CONSENT_LABEL));
    const open = item.state === "open";
    const spare = item.kind === "task" && item.labels.includes(SPARE_LABEL) && !item.labels.includes(DISPATCHED_LABEL);
    const closedStatus = open ? undefined : closedStatusLabel(item);
    return {
        num: item.num,
        kind: approval ? "approval" : item.kind,
        title: item.title,
        body:
            item.consent === "people_chat_card" || item.consent === "people_chat"
                ? unquotePeopleText(item.body)
                : item.body,
        createdAt: spare ? null : item.created_at,
        updatedAt: item.updated_at,
        rank: item.rank,
        commentCount: item.comment_count,
        box: item.origin_device_id === undefined ? undefined : names.box?.(item.origin_device_id),
        mission:
            item.mission_num == null ? undefined : { num: item.mission_num, name: names.mission?.(item.mission_num) },
        open,
        needsYou: open && item.awaiting === "user",
        awaitingAgent: open && item.awaiting === "agent",
        resolution: closedStatus === "Closed" ? undefined : closedStatus,
        spare,
        options: answers.options,
        replyTo: answers.replyTo,
        recommendedIndex: answers.recommended ? answers.options?.indexOf(answers.recommended) : undefined,
        needsDetail: item.step_up === true || answers.multiSelect,
        consentAnswers: approval ? rowConsentAnswers(item) : undefined,
        ...(item.consent === "people_chat_card" && { peopleCard: true }),
        ...((item.consent === "share" || item.consent === "handover") && { declinable: true }),
    };
}
