/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Tasks and the subagent pane, per chat (side-panel.ts). Loaded on first use by
   use-chat-side-panel.ts, so the memory stays out of the entry bundle. */

import type { MatronJournalClient } from "../../client";
import { sidePanelMemory } from "./side-panel";

export type PaneClient = Pick<MatronJournalClient, "getSnapshot" | "toggleChatTasks" | "openSubChat" | "closeSubChat">;

/** What was beside the chat when the last step was applied. */
export interface Seen {
    convoId?: string;
    /** "tasks", "subagent:<child id>", or undefined. */
    side?: string;
    started?: boolean;
}

/**
 * One step: the chat on screen is `convoId` and `side` is beside it; `previous` was the step before.
 * A chat arriving opens what it had (or closes what the last chat had); otherwise what is open is
 * remembered. The file and item previews remember and restore their own (FilePreviewRoot).
 */
export function applyChatSidePanel(
    client: PaneClient,
    convoId: string,
    side: string | undefined,
    previous: Seen,
): void {
    // A panel that changed together with the chat was opened by the navigation
    // itself (a chat row's helper count): keep it and save it below.
    const opened = side !== undefined && side !== previous.side;
    if (convoId !== previous.convoId && !opened) {
        const record = sidePanelMemory.get(convoId);
        // At start, a chat with no record keeps what the app opened with.
        if (!record && !previous.started) return;
        const again = record?.open;
        const tasks = again?.panel === "tasks";
        if (tasks !== Boolean(client.getSnapshot().chatTasks?.open)) client.toggleChatTasks(tasks);
        if (again?.panel === "subagent") {
            if (side !== `subagent:${again.childId}`) client.openSubChat(again.childId);
        } else if (side?.startsWith("subagent:")) client.closeSubChat();
        return;
    }
    if (side === previous.side) return;
    if (side === "tasks") sidePanelMemory.setOpen(convoId, { panel: "tasks" });
    else if (side) sidePanelMemory.setOpen(convoId, { panel: "subagent", childId: side.slice("subagent:".length) });
    else {
        // Closed, or replaced by a preview that has written its own record.
        const open = sidePanelMemory.get(convoId)?.open;
        if (open?.panel === "tasks" || open?.panel === "subagent") sidePanelMemory.setOpen(convoId, undefined);
    }
}
