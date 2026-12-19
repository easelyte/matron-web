/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page in the new look: pure helpers that shape a mission detail for MissionScreen.
 */

import { dateTimeFormat, formatClockTime, formatShortDate } from "../../date-format";
import { exceedsMarkdownRenderLimit, markdownBlocks } from "../../markdown";
import { displayRawTitle } from "../../SessionTag";
import type {
    Mission,
    MissionConversation,
    MissionDetail,
    MissionHealth,
    MissionItemRef,
    Milestone,
    TrackerComment,
    TrackerItem,
} from "../../types";
import { needsApprovalKey, newestActionSet, offeredItemActions, recommendedReason } from "../../tracker/format";
import { rowOffersItemAnswers } from "../for-you/model";
import { snippetText } from "../../plain-text";
import { shortAge } from "../page/parts";

export { shortAge };

/** The page's two views: the cards (Overview) or the items in columns by who has them (Board). */
export type MissionTab = "overview" | "board";

/** Session states that mean a session is on the mission now. */
const LIVE_STATES = new Set(["running", "waiting", "starting", "queued", "thinking", "busy"]);

/** Whether a mission conversation's session is on it now (else it worked on it earlier). */
export function isLiveConversation(convo: Pick<MissionConversation, "state">): boolean {
    return LIVE_STATES.has((convo.state ?? "").toLowerCase());
}

/** The dot a conversation row leads with: waiting on someone, running, or finished. */
export type ConvoDot = "waiting" | "running" | "idle";

export function convoDot(convo: Pick<MissionConversation, "state">): ConvoDot {
    const state = (convo.state ?? "").toLowerCase();
    if (state === "waiting") return "waiting";
    if (LIVE_STATES.has(state)) return "running";
    return "idle";
}

/** The Chats card's groups: sessions on the mission now, then the ones that worked on it before. */
export function conversationGroups<T extends Pick<MissionConversation, "state">>(
    conversations: readonly T[],
): { now: T[]; earlier: T[] } {
    const now: T[] = [];
    const earlier: T[] = [];
    for (const convo of conversations) (isLiveConversation(convo) ? now : earlier).push(convo);
    return { now, earlier };
}

/** Milestones, newest first; only the user's own inputs when asked. */
export function shownMilestones(milestones: readonly Milestone[], inputsOnly: boolean): Milestone[] {
    const list = inputsOnly ? milestones.filter((milestone) => milestone.kind === "user_input") : [...milestones];
    return list.sort((a, b) => b.created_at - a.created_at || b.num - a.num);
}

/** Milestones show this many at first; "Show more" adds as many again. */
export const MILESTONE_STEP = 5;

/** Board columns over the mission's open items: what waits on the user, and what the agents have. */
export function boardColumns<T extends Pick<MissionItemRef, "state" | "awaiting">>(
    items: readonly T[],
): { needsYou: T[]; withAgent: T[] } {
    const needsYou: T[] = [];
    const withAgent: T[] = [];
    for (const item of items) {
        if (item.state !== "open") continue;
        (item.awaiting === "user" ? needsYou : withAgent).push(item);
    }
    return { needsYou, withAgent };
}

/** The confirmation line before closing: names the open items a close would leave behind. */
export function closeQuestion(openItems: number): string {
    if (openItems <= 0) return "Close this mission?";
    return `Close with ${openItems} item${openItems === 1 ? "" : "s"} still open?`;
}

/** The mission's link, as the journal serves it. */
export function missionLink(serverUrl: string, user: string, num: number): string {
    return `${serverUrl.replace(/\/+$/, "")}/u/${encodeURIComponent(user)}/${num}`;
}

/* ---------- The brief layout (look.mission=next) ---------- */

/** The page's two layouts: today's cards, or the brief (lead, done timeline, waiting card). */
export type MissionLayout = "cards" | "brief";

/**
 * The status split for the brief: when it opens with a paragraph, that paragraph is the lead
 * (where the mission stands) and the rest goes under it. The split falls between the parser's
 * own blocks, so it never cuts a fence or a list. A status that opens with anything else, or that
 * defines references (links, footnotes) one half could need from the other, is not split: it all
 * goes under, with no lead. Null when there is no status.
 */
export function splitStatus(status: string | null | undefined): { lead: string | null; rest: string | null } | null {
    const text = (status ?? "").replace(/\r\n?/g, "\n").trimEnd();
    if (!text.trim()) return null;
    if (exceedsMarkdownRenderLimit(text)) return { lead: null, rest: text };
    const blocks = markdownBlocks(text);
    if (blocks.length === 0) return null;
    const [first, second] = blocks;
    // Definitions can sit anywhere (even inside a quote), so any sign of one keeps it whole.
    const defines = /^\s*(?:>\s*)*\[[^\]]+\]:/m.test(text);
    if (first.type !== "paragraph" || defines) return { lead: null, rest: text };
    return {
        lead: text.slice(first.start, first.end),
        rest: second ? text.slice(second.start, blocks[blocks.length - 1].end) : null,
    };
}

/** What Claude is doing on the mission, in the Apple apps' four values. */
export type MissionActivity = "running" | "waiting" | "idle" | "quiet";

const ACTIVITIES: readonly string[] = ["running", "waiting", "idle", "quiet"];

/**
 * The mission's activity: the journal's rollup when it sends one of the four, else from its
 * conversations (one running, else one waiting, else idle). Null on a closed mission.
 */
export function missionActivity(
    mission: Pick<Mission, "state" | "activity">,
    conversations: readonly Pick<MissionConversation, "state">[],
): MissionActivity | null {
    if (mission.state !== "open") return null;
    const rollup = (mission.activity ?? "").toLowerCase();
    if (ACTIVITIES.includes(rollup)) return rollup as MissionActivity;
    const dots = conversations.map(convoDot);
    if (dots.includes("running")) return "running";
    if (dots.includes("waiting")) return "waiting";
    return "idle";
}

const DAY = 24 * 60 * 60_000;

function startOfDay(at: number): number {
    const day = new Date(at);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
}

/**
 * A fixed point in time for a meta line, never a running age: the clock time today, "Yesterday",
 * the weekday within the week, else the date. Empty when unknown.
 */
export function fixedWhen(at: number | null | undefined, now: number): string {
    if (at == null || !Number.isFinite(at) || at <= 0) return "";
    const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
    if (days <= 0) return formatClockTime(at);
    if (days === 1) return "Yesterday";
    if (days < 7) return dateTimeFormat(undefined, { weekday: "short" }).format(new Date(at));
    return formatShortDate(at);
}

/** The "Claude now" meta line under the lead: what it is doing, since when, and the status's age. */
export interface ClaudeNow {
    activity: MissionActivity;
    /** "working in Hidden-tab trace", "waiting on you", "idle", "quiet". */
    doing: string;
    /** "last active 10:20": when anything last happened on the mission; null without a time. */
    since: string | null;
    /** "updated 12m ago"; null without a status time. */
    updated: string | null;
}

export function claudeNow(detail: MissionDetail, now: number): ClaudeNow | null {
    const { mission } = detail;
    const activity = missionActivity(mission, detail.conversations);
    if (!activity) return null;
    let doing: string;
    if (activity === "running") {
        const convo = detail.conversations.find((entry) => convoDot(entry) === "running");
        const title = convo ? conversationTitle(convo) : "";
        doing = title ? `working in ${title}` : "working";
    } else if (activity === "waiting") {
        doing = mission.needs_you > 0 ? "waiting on you" : "waiting for a reply";
    } else doing = activity;
    const when = fixedWhen(mission.last_activity_at, now);
    const age = shortAge(mission.status?.trim() ? mission.status_updated_at : null, now);
    return {
        activity,
        doing,
        // The journal's last activity covers status edits too, so it is named for what it is.
        since: when ? `last active ${when}` : null,
        updated: age ? (age === "now" ? "updated just now" : `updated ${age} ago`) : null,
    };
}

/** A conversation's name on the page: its generated topic, else its title, else its id. */
export function conversationTitle(convo: Pick<MissionConversation, "id" | "title" | "auto_title">): string {
    if (convo.auto_title?.trim()) return displayRawTitle(convo.auto_title);
    if (convo.title) return displayRawTitle(convo.title);
    return convo.id;
}

export const HEALTH_LABELS: Record<MissionHealth, string> = {
    on: "On track",
    risk: "At risk",
    off: "Off track",
};

/** The mission's health when the journal sends a known value, else null (nothing is drawn). */
export function missionHealth(mission: Pick<Mission, "health">): MissionHealth | null {
    const health = mission.health;
    return health === "on" || health === "risk" || health === "off" ? health : null;
}

/** "Due 22 Dec" from the mission's `due` date (YYYY-MM-DD, or any date the browser reads), else null. */
export function dueLabel(due: string | null | undefined): string | null {
    if (typeof due !== "string" || !due.trim()) return null;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(due.trim()) ? `${due.trim()}T12:00:00` : due.trim();
    const at = Date.parse(day);
    return Number.isFinite(at) ? `Due ${formatShortDate(at)}` : null;
}

/** A pull request a timeline row points at: its address, repository and number. */
export interface PrLink {
    url: string;
    repo: string;
    num: number;
}

// A PR address with whatever follows it (/files, ?query, #comment), short of trailing punctuation.
const PR_URL =
    /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?![\w])(?:[/?#][^\s<>()[\]`*]*[^\s<>()[\]`*.,;:!?'"])?/g;

/** The GitHub pull requests a text links to, once each, in the order written. */
export function prLinks(...texts: readonly (string | null | undefined)[]): PrLink[] {
    const seen = new Map<string, PrLink>();
    for (const text of texts) {
        for (const match of (text ?? "").matchAll(PR_URL)) {
            const link = { url: match[0], repo: match[1], num: Number(match[2]) };
            const key = `${link.repo.toLowerCase()}#${link.num}`;
            if (!seen.has(key)) seen.set(key, link);
        }
    }
    return [...seen.values()];
}

/** A sub-line without the pull request addresses its proof line already shows. */
export function withoutPrUrls(text: string): string {
    return text
        .replace(PR_URL, "")
        .replace(/\s+([.,;:])/g, "$1")
        .replace(/\s+/g, " ")
        .replace(/^[\s.,;:]+|[\s,;:]+$/g, "")
        .trim();
}

/** One row of the Done so far timeline: a milestone, or a decision that was closed. */
export type DoneRow =
    | { kind: "milestone"; at: number; milestone: Milestone; prs: PrLink[] }
    | { kind: "decision"; at: number; item: TrackerItem; prs: PrLink[] };

/**
 * The timeline, newest first: the shown milestones (all, or only the user's inputs) and, unless
 * filtered to inputs, the mission's closed decisions that were not cancelled. A decision sorts
 * by when it closed.
 */
export function doneRows(
    milestones: readonly Milestone[],
    closed: readonly TrackerItem[],
    inputsOnly: boolean,
): DoneRow[] {
    const rows: DoneRow[] = shownMilestones(milestones, inputsOnly).map((milestone) => ({
        kind: "milestone",
        at: milestone.created_at,
        milestone,
        prs: prLinks(milestone.title, milestone.body),
    }));
    if (!inputsOnly) {
        for (const item of decidedItems(closed)) {
            rows.push({
                kind: "decision",
                at: item.closed_at ?? item.updated_at,
                item,
                prs: prLinks(item.body, ...item.links.map((link) => link.url)),
            });
        }
    }
    return rows.sort((a, b) => b.at - a.at);
}

/** The decisions among the mission's closed items that were not cancelled, newest close first. */
export function decidedItems(closed: readonly TrackerItem[]): TrackerItem[] {
    return closed
        .filter((item) => item.kind === "decision" && item.state === "closed" && item.resolution !== "cancelled")
        .sort((a, b) => (b.closed_at ?? b.updated_at) - (a.closed_at ?? a.updated_at));
}

/**
 * A decision row's line: "Decided: …" (or "Reversed: …"), and "You chose …" when the user tapped
 * one of its answers. Nothing else on an item says who decided, so there is no line otherwise.
 */
export function decisionWords(
    item: Pick<TrackerItem, "title" | "resolution" | "chosen_action" | "chosen_actions" | "multi_select">,
): {
    title: string;
    by: string | null;
} {
    const verb = item.resolution === "reversed" ? "Reversed" : "Decided";
    const ticked = item.multi_select ? (item.chosen_actions ?? []).map((label) => label.trim()).filter(Boolean) : [];
    const chosen = ticked.length ? ticked.join(", ") : item.chosen_action?.trim();
    return { title: `${verb}: ${item.title}`, by: chosen ? `You chose ${chosen}` : null };
}

/**
 * A timeline row's date, fixed and short enough for its column: "Today 10:18", "Yesterday", the
 * weekday within the week, else the date.
 */
export function timelineWhen(at: number, now: number): string {
    const when = fixedWhen(at, now);
    return Math.round((startOfDay(now) - startOfDay(at)) / DAY) <= 0 && when ? `Today ${when}` : when;
}

/* ---------- Waiting on you ---------- */

/** One open item that waits on the user, as the Waiting card asks it. */
export interface WaitingAsk {
    num: number;
    /** The question the answers answer: the item's title, or the follow-up comment that asks them. */
    title: string;
    /** The item's title above a follow-up's question, so the answers are read against the right one. */
    from?: string;
    /** The one-tap answers of the item's live set, in order; empty when it is answered in the item. */
    options: string[];
    /** The follow-up comment that asks `options`; absent when they are the item's own. */
    replyTo?: string;
    /** A notice: its one tap is Seen, which closes it. */
    notice: boolean;
    /** The answer Claude recommends (one of `options`) and why, each only when given. */
    recommended: string | null;
    reason: string | null;
}

/**
 * What the Waiting card offers for an item: the same live set of answers For you offers (the
 * newest set, the item's own or a follow-up's), with Claude's pick and its reason. No buttons while
 * the item's thread is unread (`thread` null: a newer question may have replaced the item's own
 * set), once the set is answered, for a ticked set, an approval, or an answer that must be signed
 * on a device: those are answered in the item.
 */
export function waitingAsk(
    ref: Pick<MissionItemRef, "num" | "title">,
    item: TrackerItem | null,
    thread: readonly TrackerComment[] | null,
): WaitingAsk {
    const ask: WaitingAsk = {
        num: ref.num,
        title: item?.title || ref.title,
        options: [],
        notice: false,
        recommended: null,
        reason: null,
    };
    if (!item || thread === null || item.state !== "open" || item.awaiting !== "user") return ask;
    if (item.kind === "notice") return { ...ask, notice: true, options: ["Seen"] };
    if (!rowOffersItemAnswers(item)) return ask;
    const set = newestActionSet(item, offeredItemActions(item), thread);
    if (!set || set.answered || set.multiSelect || set.actions.length === 0) return ask;
    const comment = set.commentId ? (thread.find((entry) => entry.id === set.commentId) ?? null) : null;
    if (set.commentId && !comment) return ask;
    if (set.actions.some((label) => needsApprovalKey(item, label, comment))) return ask;
    const recommended = set.recommended;
    const question = comment ? snippetText(comment.body) : "";
    return {
        ...ask,
        ...(comment ? { title: question || ask.title, from: ask.title } : {}),
        options: set.actions,
        replyTo: set.commentId ?? undefined,
        recommended,
        reason: recommended ? recommendedReason(comment ?? item, set.actions) : null,
    };
}
