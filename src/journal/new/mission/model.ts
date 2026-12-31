/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page in the new look: pure helpers that shape a mission detail for MissionScreen.
 */

import { dateTimeFormat, formatShortDate } from "../../date-format";
import { snippetText } from "../../plain-text";
import { displayRawTitle } from "../../SessionTag";
import type { Mission, MissionConversation, MissionDetail, MissionItemRef, Milestone, TrackerItem } from "../../types";
import { dueLabel, fixedWhen, prLinks, type PrLink } from "../page/brief-model";
import { shortAge } from "../page/parts";

export { shortAge };

/** The page's two views: the brief (Overview) or the items in columns by who has them (Board). */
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

/** The Chats panel's groups: sessions on the mission now, then the ones that worked on it before. */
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

/** The "Your agent now" meta line under the lead: what it is doing, since when, and the status's age. */
export interface ClaudeNow {
    activity: MissionActivity;
    /** The running conversation the line is about; absent when it is about the whole mission. */
    convoId?: string;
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
    let convoId: string | undefined;
    if (activity === "running") {
        const convo = detail.conversations.find((entry) => convoDot(entry) === "running");
        const title = convo ? conversationTitle(convo) : "";
        convoId = convo?.id;
        doing = title ? `working in ${title}` : "working";
    } else if (activity === "waiting") {
        doing = mission.needs_you > 0 ? "waiting on you" : "waiting for a reply";
    } else doing = activity;
    const when = fixedWhen(mission.last_activity_at, now);
    const age = shortAge(mission.status?.trim() ? mission.status_updated_at : null, now);
    return {
        activity,
        convoId,
        doing,
        // The journal's last activity covers status edits too, so it is named for what it is.
        since: when ? `last active ${when}` : null,
        updated: age ? (age === "now" ? "updated just now" : `updated ${age} ago`) : null,
    };
}

/** The completed, current, waiting and future parts of an open mission's plan. */
export function trackSteps(detail: MissionDetail, now: number) {
    const { mission } = detail;
    if (!mission.plan?.length) return null;
    const current = claudeNow(detail, now);
    if (!current) return null;

    const progress = shownMilestones(detail.milestones ?? [], false).filter(({ kind }) => kind === "progress");
    const weekday = dateTimeFormat(undefined, { weekday: "short" });
    const waiting = detail.items.find(({ state, awaiting }) => state === "open" && awaiting === "user");
    const goal = snippetText((mission.body ?? "").split(/\r?\n/, 1)[0]);
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const near = (at: number, from: number): string => {
        const start = new Date(today);
        start.setDate(today.getDate() + from);
        const end = new Date(start);
        end.setDate(start.getDate() + 7);
        return at >= +start && at < +end ? weekday.format(at) : formatShortDate(at);
    };
    return {
        done: progress
            .slice(0, 3)
            .reverse()
            .map((milestone) => ({
                milestone,
                day: near(milestone.created_at, -6),
            })),
        doneCount: progress.length,
        current: current.doing[0].toUpperCase() + current.doing.slice(1),
        waiting,
        future: mission.plan.map(({ title, due }) => {
            const at = due ? Date.parse(`${due}T12:00:00`) : NaN;
            return { title, day: Number.isFinite(at) ? near(at, 0) : null };
        }),
        end: { title: goal && goal.length <= 140 ? goal : "Done", due: dueLabel(mission.due) },
    };
}

/** A conversation's name on the page: its generated topic, else its title, else its id. */
export function conversationTitle(convo: Pick<MissionConversation, "id" | "title" | "auto_title">): string {
    if (convo.auto_title?.trim()) return displayRawTitle(convo.auto_title);
    if (convo.title) return displayRawTitle(convo.title);
    return convo.id;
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
