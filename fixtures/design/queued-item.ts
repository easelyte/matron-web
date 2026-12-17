/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../src/journal/client";
import type { Mission, TrackerComment, TrackerItem } from "../../src/journal/types";
import { queuedReplyFixture, type QueuedReplyState } from "./queued-item-data";

export function queuedItem(
    client: MatronJournalClient,
    item: TrackerItem,
    now: number,
    state: QueuedReplyState,
    box?: string,
) {
    const { card, comment, events } = queuedReplyFixture(item, now, state, box);
    const agent: TrackerComment = {
        ...comment,
        id: "example-agent-reply",
        author: "agent",
        device_id: item.origin_device_id,
        device_name: "Sonnet",
        convo_id: item.origin_convo_id,
        body: "Started. I will post here when it is ready.",
        created_at: now - 60 * 60_000,
        withdrawn_at: undefined,
    };
    const mission: Mission = {
        id: "example-release-mission",
        num: 25,
        state: "open",
        title: "Ship 0.14 to TestFlight",
        body: "",
        close_summary: null,
        closed_by: null,
        closed_over_open_items: 0,
        origin_convo_id: item.origin_convo_id,
        created_by: "agent",
        created_at: agent.created_at,
        updated_at: now,
        last_milestone_at: null,
        closed_at: null,
        open_items: 1,
        needs_you: 0,
        conversations: 1,
        milestones: 0,
        last_milestone: null,
    };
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
            kind: "task" as const,
            awaiting: "agent" as const,
            title: "Write the 0.14 release notes",
            body: "Drafted; attached to the build.",
            origin_convo_title: "Release desk",
            mission_id: mission.id,
            mission_num: mission.num,
            created_at: agent.created_at,
            working: { state: "running" as const, since: now, until: null },
            actions: [],
            attachments: [],
            comment_count: 2,
            last_comment_at: comment.created_at,
        },
        comments: [agent, comment],
        mission,
    };
}
