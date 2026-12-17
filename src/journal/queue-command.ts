/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { QueueCard } from "./queued-release";
import type { JournalEvent } from "./types";

export const QUEUE_HISTORY_PAGE_SIZE = 80;
export type QueueChoice = "send" | "send_one" | "cancel" | "edit" | "edit_cancel" | "edit_save";

export function isQueueEvent(event: JournalEvent): boolean {
    return (
        event.payload.kind === "queued_release" &&
        event.sender.startsWith("agent:") &&
        (event.type === "prompt" || event.type === "prompt_reply")
    );
}

export function queueAllows(card: QueueCard, choice: QueueChoice): boolean {
    if (choice === "edit" || choice === "edit_cancel") return !!card.edit;
    if (choice === "edit_save") return card.edit?.mode === "replace";
    return card.actions.some(({ id }) => id === choice);
}
