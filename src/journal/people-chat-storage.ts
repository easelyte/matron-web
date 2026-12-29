/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { requestResult, snapshotAcknowledges, transactionDone } from "./database";
import type { Conversation, PendingMessage, SnapshotResponse } from "./types";

export async function backfillPeopleChats(
    database: IDBDatabase,
    snapshot: SnapshotResponse,
    metaKey: string,
): Promise<void> {
    const tx = database.transaction(["conversations", "meta", "outbox"], "readwrite");
    const rows = tx.objectStore("conversations");
    for (const summary of snapshot.conversations) {
        if (!summary.people_chat && !summary.people_chat_agent && !summary.system?.startsWith("people_chat_agent:"))
            continue;
        const acknowledged = summary.last_message?.payload?.local_id;
        if (typeof acknowledged === "string" && acknowledged) {
            const outbox = tx.objectStore("outbox");
            const pending = (await requestResult(outbox.get(acknowledged))) as PendingMessage | undefined;
            if (pending && snapshotAcknowledges(summary, pending)) outbox.delete(acknowledged);
        }
        const row = (await requestResult(rows.get(summary.id))) as Conversation | undefined;
        if (!row || (row.people_chat && row.people_chat.updated_at > (summary.people_chat?.updated_at ?? 0))) continue;
        rows.put({
            ...row,
            system: summary.system,
            chat_kind: summary.chat_kind ?? (summary.people_chat ? "people" : undefined),
            people_chat: summary.people_chat,
            people_chat_agent: summary.people_chat_agent,
            session_state: summary.people_chat ? "done" : row.session_state,
        });
    }
    tx.objectStore("meta").put(true, metaKey);
    await transactionDone(tx);
}

export async function adoptPeopleSend(
    database: IDBDatabase,
    localId: string,
    deviceId: number,
): Promise<PendingMessage | undefined> {
    const tx = database.transaction("outbox", "readwrite");
    const store = tx.objectStore("outbox");
    const pending = (await requestResult(store.get(localId))) as PendingMessage | undefined;
    let message: PendingMessage | undefined;
    if (pending && pending.kind !== "image" && pending.kind !== "file") {
        message = pending;
        if (message.peopleDeviceId === undefined) {
            message.peopleDeviceId = deviceId;
            store.put(message);
        }
    }
    await transactionDone(tx);
    return message;
}

export async function refusePeopleSend(
    database: IDBDatabase,
    localId: string,
    reason: string,
): Promise<PendingMessage | undefined> {
    const tx = database.transaction("outbox", "readwrite");
    const store = tx.objectStore("outbox");
    const message = (await requestResult(store.get(localId))) as PendingMessage | undefined;
    if (message?.peopleDeviceId === undefined) {
        await transactionDone(tx);
        return;
    }
    store.put({ ...message, errorKind: "send_failed", errorMessage: reason });
    await transactionDone(tx);
    return message;
}
