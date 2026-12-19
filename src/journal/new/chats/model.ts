/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Pure rules for the new Chats look: which tab a chat belongs to, the box colour slot, how many
 * pins show before the fold, the state word on a row. No React, no client: the list, tests and the
 * design harness all go through these.
 */

import { paletteIndex } from "../../boxes";
import { effectiveUnread } from "../../conversation-flags";
import { isJoinedRoom, roomRunState } from "../../conversation-rooms";
import { isAgentRoomTitle } from "../../needs-you";
import type { AgentRosterEntry, ClientState, Conversation } from "../../types";

/** The list tabs, in order. Rooms is a tab of Chats, not a destination of its own. */
export const CHAT_TABS = ["all", "needs", "rooms", "archived"] as const;
export type ChatTab = (typeof CHAT_TABS)[number];

export const CHAT_TAB_LABELS: Record<ChatTab, string> = {
    all: "All",
    needs: "Needs you",
    rooms: "Rooms",
    archived: "Archived",
};

/** Whether a conversation is an agent-chat room (joined, or titled as one by the bridge). */
export function isRoomConversation(conversation: Pick<Conversation, "title" | "participant_convos">): boolean {
    return isJoinedRoom(conversation) || isAgentRoomTitle(conversation.title);
}

/**
 * Whether a top-level, non-archived conversation shows on a tab. Archived rows are chosen by the
 * caller (the Archived tab lists exactly those). All lists chats, Rooms lists rooms, and Needs you
 * lists anything, chat or room, with an item waiting on the user.
 */
export function onTab(tab: Exclude<ChatTab, "archived">, room: boolean, needsYou: number): boolean {
    switch (tab) {
        case "all":
            return !room;
        case "needs":
            return needsYou > 0;
        case "rooms":
            return room;
    }
}

/** Boxes offered by the list filter: those with a chat, sorted by name. */
export function filterBoxes(
    conversations: readonly Conversation[],
    agents: readonly AgentRosterEntry[],
    coordinatorId: string | null | undefined,
): { id: number; name: string }[] {
    const boxes = new Map<number, string>();
    for (const conversation of conversations) {
        const id = conversation.agent_device_id;
        if (id == null || conversation.id === coordinatorId || isRoomConversation(conversation)) continue;
        const agent = agents.find((agent) => agent.device_id === id);
        const name = agent?.name.trim() || conversation.agent_device_name?.trim();
        if (name) boxes.set(id, name);
        else if (agent && !boxes.has(id)) boxes.set(id, `Box ${id}`);
    }
    return [...boxes].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Tab counts follow the box filter, but not the search. */
export function chatTabCounts(
    conversations: readonly Conversation[],
    archivedIds: ReadonlySet<string>,
    inBox: (conversation: Conversation) => boolean,
    isTopLevelRow: (conversation: Conversation) => boolean,
    needsYouCounts: ReadonlyMap<string, number>,
): Record<ChatTab, number | null> {
    let needs = 0;
    let rooms = 0;
    let archived = 0;
    for (const conversation of conversations) {
        if (!inBox(conversation)) continue;
        if (archivedIds.has(conversation.id)) {
            archived++;
            continue;
        }
        if (!isTopLevelRow(conversation)) continue;
        if (isRoomConversation(conversation)) rooms++;
        if ((needsYouCounts.get(conversation.id) ?? 0) > 0) needs++;
    }
    return { all: null, needs, rooms, archived };
}

/**
 * The box colour slot, 1 to 7, for a box name: FNV-1a 32-bit hash of the name, then
 * (hash mod 10) mod 7, plus 1. Every app uses the same rule, so a box has one colour everywhere.
 */
export function boxSlot(name: string): number {
    // paletteIndex is the same FNV-1a hash mod 10 the current look's box colours use.
    return (paletteIndex(name) % 7) + 1;
}

/** The letter on a box avatar: the first letter or digit of the name, upper case. */
export function boxInitial(name: string | undefined): string {
    const match = name?.match(/[\p{L}\p{N}]/u);
    return match ? match[0].toLocaleUpperCase() : "?";
}

/**
 * How many pins the list shows before the "More pinned (N)" fold: all of them up to four, else
 * three, so the fold never hides a single pin.
 */
export const PINS_BEFORE_FOLD = 3;
export function pinsShown(total: number, expanded: boolean): number {
    if (expanded || total <= PINS_BEFORE_FOLD + 1) return total;
    return PINS_BEFORE_FOLD;
}

/**
 * The pins the Pinned section shows, in order: the first ones up to the fold, plus any pin past
 * the fold that must stay in view (the open chat, an unread one, one that needs the user), so the
 * fold never hides something to act on. `hidden` is what "More pinned (N)" counts.
 */
export function foldPins<T>(
    pins: readonly T[],
    expanded: boolean,
    mustShow: (pin: T) => boolean,
): { shown: T[]; hidden: number } {
    const limit = pinsShown(pins.length, expanded);
    const shown = pins.filter((pin, index) => index < limit || mustShow(pin));
    return { shown, hidden: pins.length - shown.length };
}

export type RowState = "running" | "waiting" | "done";

/** The state on a row's meta line, as the rooms surfaces read it. */
export function rowState(conversation: Pick<Conversation, "session_state">): RowState {
    return roomRunState(conversation.session_state);
}

/** A waiting chat whose agent still works after its turn ended (a background subagent or command),
 *  while the bridge's lease on that has not run out. Its row keeps the running ring, drawn quieter. */
export function workingInBackground(
    conversation: Pick<Conversation, "session_state" | "background_until">,
    now: number,
): boolean {
    return (
        rowState(conversation) === "waiting" &&
        typeof conversation.background_until === "number" &&
        conversation.background_until > now
    );
}

/** When the soonest background-work lease still in force runs out, if any: the one moment the
 *  list has to redraw for it. */
export function nextBackgroundExpiry(
    conversations: readonly Pick<Conversation, "session_state" | "background_until">[],
    now: number,
): number | undefined {
    let next: number | undefined;
    for (const conversation of conversations) {
        if (!workingInBackground(conversation, now)) continue;
        const until = conversation.background_until!;
        if (next === undefined || until < next) next = until;
    }
    return next;
}

export const ROW_STATE_LABELS: Record<RowState, string> = {
    running: "Running",
    waiting: "Waiting for you",
    done: "Done",
};

/** A usage bar's tone: under 50% ok, 50 to 80% warn, over 80% critical. */
export function meterTone(percent: number): "ok" | "warn" | "critical" {
    if (percent > 80) return "critical";
    if (percent >= 50) return "warn";
    return "ok";
}

/** Use the account's device names when the snapshot/live roster has not named a box. */
export function chatAgentRoster(
    agentDevices: ClientState["agentDevices"],
    agents: readonly AgentRosterEntry[],
): AgentRosterEntry[] {
    const roster = new Map((agentDevices ?? []).map((agent) => [agent.device_id, agent]));
    for (const agent of agents) {
        if (agent.name?.trim()) roster.set(agent.device_id, agent);
    }
    return [...roster.values()];
}

/** The active rows in the selected new-look tab and box. */
export function filterChatTab(
    active: Conversation[],
    tab: Exclude<ChatTab, "archived">,
    inBox: (conversation: Conversation) => boolean,
    needsYouCounts: ReadonlyMap<string, number>,
): Conversation[] {
    return active.filter(
        (conversation) =>
            inBox(conversation) &&
            onTab(tab, isRoomConversation(conversation), needsYouCounts.get(conversation.id) ?? 0),
    );
}

/** Fold pins except those that must stay in view (open, unread, needs you). */
export function foldChatPins<T extends { conversation?: Conversation }>(
    pins: readonly T[],
    expanded: boolean,
    state: Pick<ClientState, "selectedConversationId" | "unreadOverrideIds">,
    needsYouCounts: ReadonlyMap<string, number>,
): { shown: T[]; hidden: number; foldable: boolean } {
    const mustShow = ({ conversation }: T): boolean =>
        !!conversation &&
        (state.selectedConversationId === conversation.id ||
            effectiveUnread(conversation, state.unreadOverrideIds) ||
            (needsYouCounts.get(conversation.id) ?? 0) > 0);
    const folded = foldPins(pins, false, mustShow);
    return { ...(expanded ? foldPins(pins, true, mustShow) : folded), foldable: folded.hidden > 0 };
}

/** The row time as the new look writes it: now, 25m, 3h, 2d, 3w. */
export function relativeAge(ageMs: number): string {
    const minutes = Math.floor(Math.max(0, ageMs) / 60_000);
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

/** Compact attachment sizes shared by the chip's visible detail and accessible label. */
export function attachmentSize(bytes: number): string {
    const units = ["B", "KB", "MB", "GB"];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
        bytes /= 1024;
        unit++;
    }
    return `${bytes.toFixed(unit === 0 || bytes >= 10 ? 0 : 1)} ${units[unit]}`;
}

/** A hidden helper contributes its unread messages (or a manual/attention marker). */
export function sidebarSubagentSummary(
    children: readonly Conversation[],
    overrides: ReadonlySet<string>,
    needs: ReadonlyMap<string, number>,
): { count: number; running: number; unread: number } {
    return {
        count: children.length,
        running: children.filter((child) => child.session_state === "running").length,
        unread: children.reduce(
            (sum, child) =>
                sum +
                Math.max(
                    child.unread_count,
                    overrides.has(child.id) || child.session_state === "waiting" ? 1 : 0,
                    needs.get(child.id) ?? 0,
                ),
            0,
        ),
    };
}

/** The Needs you tab includes a parent whose hidden helper is waiting on the user. */
export function sidebarNeedsYou(
    needs: ReadonlyMap<string, number>,
    children: ReadonlyMap<string, Conversation[]>,
): ReadonlyMap<string, number> {
    const result = new Map(needs);
    for (const [parentId, helpers] of children) {
        const count = helpers.reduce(
            (sum, helper) => sum + Math.max(needs.get(helper.id) ?? 0, helper.session_state === "waiting" ? 1 : 0),
            0,
        );
        if (count) result.set(parentId, (result.get(parentId) ?? 0) + count);
    }
    return result;
}
