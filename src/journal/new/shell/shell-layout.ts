/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame's layout rules that need state rather than CSS (design shell spec, SH-5 and
 * SH-15). The width steps themselves are container queries in shell.pcss:
 *
 *   900 and up   full rail with labels          list and detail side by side
 *   760 to 899   icons-only rail                list and detail side by side
 *   600 to 759   icons-only rail                list and detail stacked
 *   under 600    the phone tab bar, no rail     list and detail stacked
 */

import type { ClientState } from "../../types";

/** The rail's width in the new frame, in CSS px (SH-1). */
export const SHELL_RAIL_WIDTH = 64;

export type ShellTab = "coordinator" | "for-you" | "chats" | "more";

function coordinatorOnScreen(state: ClientState): boolean {
    return (
        !state.trackerView?.open &&
        !state.opsView?.open &&
        !!state.coordinatorConvoId &&
        state.selectedConversationId === state.coordinatorConvoId
    );
}

/** The tab a phone's tab bar marks as selected. */
export function shellTab(state: ClientState): ShellTab {
    if (coordinatorOnScreen(state)) return "coordinator";
    if (state.trackerView?.open) return state.trackerView.view === "inbox" ? "for-you" : "more";
    if (state.opsView?.open) return "more";
    return "chats";
}

/**
 * Whether the phone tab bar shows (SH-5): on the tab roots and list pages, and on the
 * Coordinator, whose message field sits above it. It hides on a chat, an item, a mission,
 * a project and a memory, where the page's own Back leads out.
 */
export function shellTabBarVisible(state: ClientState): boolean {
    if (coordinatorOnScreen(state)) return true;
    const tracker = state.trackerView;
    if (tracker?.open) {
        return (
            !tracker.selectedItemId &&
            !tracker.selectedMissionId &&
            !tracker.selectedProjectId &&
            !tracker.selectedMemoryName
        );
    }
    if (state.opsView?.open) return true;
    return !state.selectedConversationId;
}
