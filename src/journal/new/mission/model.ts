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
} from "../../types";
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
 * (where the mission stands) and the rest goes under it; a status that opens with anything else
 * (a list, a code block) has no lead. Null when there is no status. The split falls between the
 * parser's own blocks, so it never cuts a fence or a list, and the halves render apart, so the
 * reference-link definitions go with both.
 */
export function splitStatus(status: string | null | undefined): { lead: string | null; rest: string | null } | null {
    const text = (status ?? "").replace(/\r\n?/g, "\n").trim();
    if (!text) return null;
    if (exceedsMarkdownRenderLimit(text)) return { lead: null, rest: text };
    const blocks = markdownBlocks(text);
    const content = blocks.filter((block) => block.type !== "definition");
    if (content.length === 0) return null;
    const definitions = blocks
        .filter((block) => block.type === "definition")
        .map((block) => text.slice(block.start, block.end));
    const withDefinitions = (part: string): string =>
        definitions.length ? `${part}\n\n${definitions.join("\n")}` : part;
    const [first, second] = content;
    if (first.type !== "paragraph") return { lead: null, rest: text };
    const lead = withDefinitions(text.slice(first.start, first.end));
    const last = content[content.length - 1];
    return { lead, rest: second ? withDefinitions(text.slice(second.start, last.end)) : null };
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
