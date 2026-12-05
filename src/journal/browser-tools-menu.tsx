/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { browserRestartCommand, browserToolsState } from "./browser-tools";
import type { MatronJournalClient } from "./client";
import { Icon } from "./icons";
import type { ClientState, Conversation } from "./types";

/** The browser action is the same in both menus; the new look asks before sending. */
export function BrowserToolsMenuRow({
    client,
    state,
    conversation,
    act,
    onConfirm,
}: {
    client: MatronJournalClient;
    state: ClientState;
    conversation: Conversation;
    act: (run: () => void) => void;
    onConfirm?: () => void;
}): React.ReactElement | null {
    const browserState = browserToolsState(
        state.events,
        conversation.session_state === "running",
        state.sessionStatus?.extras,
    );
    if (browserState === "unknown" || browserState === "on") return null;
    return (
        <button
            className="mj_ConversationMenu_item"
            type="button"
            role="menuitem"
            aria-disabled={browserState !== "idle" || undefined}
            onClick={() => {
                if (browserState !== "idle") return;
                if (onConfirm) onConfirm();
                else
                    act(
                        () =>
                            void client.sendMessage(
                                browserRestartCommand(state.sessionStatus?.extras),
                                conversation.id,
                            ),
                    );
            }}
        >
            <Icon>
                <circle cx="12" cy="12" r="9" />
                <ellipse cx="12" cy="12" rx="4" ry="9" />
                <path d="M3 12h18" />
            </Icon>
            {browserState === "idle"
                ? onConfirm
                    ? "Enable browser tools…"
                    : "Enable browser tools"
                : browserState === "queued"
                  ? "Browser tools: restarting after this step"
                  : "Browser tools: restarting…"}
        </button>
    );
}
