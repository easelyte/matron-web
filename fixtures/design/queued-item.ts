/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../src/journal/client";
import type { TrackerItem } from "../../src/journal/types";
import { queuedReplyFixture, type QueuedReplyState } from "./queued-item-data";

export function queuedItem(
    client: MatronJournalClient,
    item: TrackerItem,
    now: number,
    state: QueuedReplyState,
    box?: string,
) {
    const { card, comment, events } = queuedReplyFixture(item, now, state, box);
    const failed = state === "edit-cancel-failed";
    client.canReplyToQueue = (id) => id === card.convo_id;
    client.readQueueEvents = async () => events;
    client.sendQueuedReply = (_card, choice) => !failed || choice !== "edit_cancel";
    const enter = { editing: "edit", "edit-cancel-failed": "edit", sending: "send", cancelling: "cancel" } as const;
    if (state in enter) {
        // Use the real click and composer change paths for transient states.
        const observer = new MutationObserver(() => {
            const button = document.querySelector<HTMLButtonElement>(
                `.mj_ItemReplyDelivery button[value="${enter[state as keyof typeof enter]}"]`,
            );
            const input = document.querySelector<HTMLTextAreaElement>(".mj_TrackerComposer_input");
            if (!button || !input) return;
            observer.disconnect();
            void document.fonts.ready.then(() =>
                requestAnimationFrame(() => {
                    if (state === "editing" || failed) {
                        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
                            input,
                            "Check the summary after the notes are ready.",
                        );
                        input.dispatchEvent(new Event("input", { bubbles: true }));
                    }
                    button.click();
                    if (failed)
                        requestAnimationFrame(() =>
                            document
                                .querySelector<HTMLButtonElement>('.mj_ItemReplyDelivery button[value="edit_cancel"]')
                                ?.click(),
                        );
                }),
            );
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }
    return {
        item: {
            ...item,
            title: "Review the release notes",
            body: "The draft is ready. Anything else to include?",
            actions: [],
            attachments: [],
            comment_count: 1,
            last_comment_at: comment.created_at,
        },
        comments: [comment],
    };
}
