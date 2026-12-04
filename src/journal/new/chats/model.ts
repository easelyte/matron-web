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

import { isJoinedRoom, roomRunState } from "../../conversation-rooms";
import { isAgentRoomTitle } from "../../needs-you";
import type { Conversation } from "../../types";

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
 * caller (the Archived tab lists exactly those). Rooms only show on the Rooms tab; All and Needs
 * you list chats.
 */
export function onTab(tab: Exclude<ChatTab, "archived">, room: boolean, needsYou: number): boolean {
    switch (tab) {
        case "all":
            return !room;
        case "needs":
            return !room && needsYou > 0;
        case "rooms":
            return room;
    }
}

/**
 * The box colour slot, 1 to 7, for a box name: FNV-1a 32-bit hash of the name, then
 * (hash mod 10) mod 7, plus 1. Every app uses the same rule, so a box has one colour everywhere.
 */
export function boxSlot(name: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < name.length; i++) {
        hash ^= name.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return ((hash % 10) % 7) + 1;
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

export type RowState = "running" | "waiting" | "done";

/** The state word on a row's meta line, as the rooms surfaces read it. */
export function rowState(conversation: Pick<Conversation, "session_state">): RowState {
    return roomRunState(conversation.session_state);
}

export const ROW_STATE_LABELS: Record<RowState, string> = {
    running: "Running",
    waiting: "Waiting",
    done: "Done",
};

/** A usage bar's tone: under 50% ok, 50 to 80% warn, over 80% critical. */
export function meterTone(percent: number): "ok" | "warn" | "critical" {
    if (percent > 80) return "critical";
    if (percent >= 50) return "warn";
    return "ok";
}
