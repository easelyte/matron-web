/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "./client";

/** Resolves once the client knows the conversation (its row can lag the start reply). */
function waitForConversation(client: MatronJournalClient, convoId: string, timeoutMs = 20_000): Promise<void> {
    const known = (): boolean => client.getSnapshot().conversations.some((conversation) => conversation.id === convoId);
    if (known()) return Promise.resolve();
    return new Promise((resolve) => {
        const done = (): void => {
            unsubscribe();
            window.clearTimeout(timer);
            resolve();
        };
        const unsubscribe = client.subscribe(() => {
            if (known()) done();
        });
        const timer = window.setTimeout(done, timeoutMs);
    });
}

/**
 * After a start: open the conversation and send the first task as an ordinary message
 * (CONTRACTS 5) once the conversation exists on the journal, so the send isn't refused.
 */
export async function openStarted(client: MatronJournalClient, convoId: string, task: string): Promise<void> {
    try {
        await client.selectConversation(convoId, { fromRpcCreate: true });
        if (!task.trim()) return;
        void waitForConversation(client, convoId)
            .then(() => client.sendMessage(task, convoId))
            .catch((error) => console.warn("matron: sending the first task failed", error));
    } catch (error) {
        console.warn("matron: opening the new session failed", error);
    }
}
