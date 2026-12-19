/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The side panel rule (side-panel.ts) in the entry bundle: when a chat arrives, and whose account
 * the memory belongs to. The memory and the restore load with the panels (FilePreviewRoot).
 *
 * A chat arriving may bring its panel back once, and only if nothing has happened since: every
 * chat change, panel opening or closing and preview action moves the generation on, so a newer
 * navigation or panel action always wins.
 */

import { useEffect, useRef } from "react";

import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";

let account: (() => Session | undefined) | undefined;
let generation = 0;
let arrival: { convoId: string; generation: number } | undefined;
let restorer: ((convoId: string) => void) | undefined;

/** The account this tab's client is signed in to: the memory is kept per account. */
export function sidePanelSession(): Session | undefined {
    return account?.();
}

export function setSidePanelClient(client: Pick<MatronJournalClient, "getSnapshot">): void {
    account = () => (typeof client.getSnapshot === "function" ? client.getSnapshot().session : undefined);
}

/** Something opened or closed beside the chat: an arrival waiting to restore no longer may. */
export function sidePanelActed(): void {
    generation += 1;
}

/** Whether `convoId` has just arrived with nothing done since. True once per arrival. */
export function takeSidePanelArrival(convoId: string): boolean {
    const fresh = arrival?.convoId === convoId && arrival.generation === generation;
    arrival = undefined;
    return fresh;
}

/** The restore (FilePreviewRoot) asks at each arrival, and once when it loads. */
export function setSidePanelRestorer(restore: ((convoId: string) => void) | undefined): void {
    restorer = restore;
    if (restore && arrival) restore(arrival.convoId);
}

/**
 * The chat on screen (`convoId`), what is beside it (`side`: "tasks", "subagent:<id>" or
 * undefined) and whether the Markdown inspector or file viewer is open (`busy`).
 */
export function useSidePanelArrival(
    client: Pick<MatronJournalClient, "getSnapshot">,
    convoId: string | undefined,
    side: string | undefined,
    busy: boolean,
): void {
    setSidePanelClient(client);
    const last = useRef<{ convoId?: string; side?: string; busy?: boolean }>({});
    useEffect(() => {
        const previous = last.current;
        last.current = { convoId, side, busy };
        if (previous.convoId === convoId && previous.side === side && previous.busy === busy) return;
        generation += 1;
        // A panel opened together with the chat (a chat row's helper count) wins over the memory.
        const opened = side !== undefined && side !== previous.side;
        arrival = convoId && convoId !== previous.convoId && !opened && !busy ? { convoId, generation } : undefined;
        if (arrival) restorer?.(arrival.convoId);
    }, [convoId, side, busy]);
}
