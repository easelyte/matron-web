/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The mission page in the new look: pure helpers that shape a mission detail for MissionScreen.
 */

import type { MissionConversation, MissionItemRef, Milestone } from "../../types";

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

/** A compact age for a row's right edge: "now", "16m", "7h", "3d", "5w". */
export function shortAge(at: number | null | undefined, now: number): string {
    if (at == null || !Number.isFinite(at) || at <= 0) return "";
    const minutes = Math.max(0, Math.floor((now - at) / 60_000));
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 14) return `${days}d`;
    return `${Math.floor(days / 7)}w`;
}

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
