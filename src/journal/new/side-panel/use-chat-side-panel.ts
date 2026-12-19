/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The side panel rule (side-panel.ts) for the app: Tasks and the subagent pane, per chat. */

import { useEffect, useRef } from "react";

import type { ChatSidePane } from "../../subtask";
import type { PaneClient, Seen } from "./chat-memory";

let apply: typeof import("./chat-memory").applyChatSidePanel | undefined;

/**
 * What is open beside `convoId` is remembered, and a chat arriving opens what it had
 * (chat-memory.ts). The memory loads on the first chat; after that each step applies at once.
 */
export function useChatSidePanelMemory(
    client: PaneClient,
    convoId: string | undefined,
    pane: ChatSidePane | undefined,
): void {
    const last = useRef<Seen>({});
    const side = pane?.kind === "tasks" ? "tasks" : pane?.kind === "subchat" ? `subagent:${pane.childId}` : undefined;
    useEffect(() => {
        const previous = last.current;
        last.current = { convoId, side, started: true };
        if (!convoId) return;
        if (apply) return apply(client, convoId, side, previous);
        void import("./chat-memory").then((module) => {
            apply = module.applyChatSidePanel;
            // Still this chat and this panel: a later step has its own turn.
            if (last.current.convoId === convoId && last.current.side === side) apply(client, convoId, side, previous);
        });
    }, [client, convoId, side]);
}
