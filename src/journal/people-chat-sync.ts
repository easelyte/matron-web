/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalApi } from "./api";
import type { JournalDatabase } from "./database";
import type { PendingMessage } from "./types";

export async function syncPeopleChats(
    db: JournalDatabase,
    api: JournalApi,
    deviceId: number,
    takesTo: boolean | undefined,
    signal: AbortSignal,
    isPeopleConvo: (id: string) => boolean,
    refresh: (backfilled: boolean) => Promise<void>,
    ready: () => void,
    send: (row: PendingMessage) => void,
): Promise<void> {
    // Limit a welcome to two attempts. A later welcome starts its own attempt.
    for (let attempt = 0; attempt < 2; attempt++) {
        if (signal.aborted) return;
        try {
            const backfill = await db.peopleChatBackfillDue();
            if (backfill) {
                signal.throwIfAborted();
                const snapshot = await api.snapshot(AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
                signal.throwIfAborted();
                await db.backfillPeopleChats(snapshot);
            }
            signal.throwIfAborted();
            await refresh(backfill);
            signal.throwIfAborted();
            ready();
            let refused = false;
            for (const pending of await db.outbox()) {
                signal.throwIfAborted();
                if (pending.peopleDeviceId === undefined && !isPeopleConvo(pending.convoId)) continue;
                if (pending.kind === "image" || pending.kind === "file") continue;
                if (pending.to && !takesTo) {
                    // Sent anyway, an older journal would give words meant for an agent to the other person.
                    if (!pending.errorKind) {
                        await db.refusePeopleSend(pending.localId, "Not sent: this Matron needs an update.");
                        refused = true;
                    }
                    continue;
                }
                const current = await db.adoptPeopleSend(pending.localId, deviceId);
                if (current && !signal.aborted) send(current);
            }
            // Shows what was refused, so the composer takes its text back.
            if (refused && !signal.aborted) await refresh(true);
            return;
        } catch (error) {
            if (attempt === 1) throw error;
        }
    }
}
