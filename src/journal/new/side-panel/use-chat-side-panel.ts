/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The side panel rule (side-panel.ts) in the entry bundle: per chat, whether Tasks or a subagent
 * was open beside it. Recorded as the client's state changes, in the same commit, and brought back
 * when the chat arrives on a desktop, unless anything opens or closes before that happens. File
 * and item previews keep only their width (side-panel.ts); they are never reopened.
 */

import { useEffect, useRef } from "react";

import type { MatronJournalClient } from "../../client";
import type { ChatSidePane } from "../../subtask";
import type { Session } from "../../types";
import { windowAtMost } from "../shell/shell-layout";

const STORAGE_ID = "matron-side-panel-open";
const LIMIT = 50;

let account: (() => Session | undefined) | undefined;

/** The account this tab's client is signed in to: the memory is kept per account. */
export function sidePanelSession(): Session | undefined {
    return account?.();
}

export function setSidePanelClient(client: Pick<MatronJournalClient, "getSnapshot">): void {
    account = () => (typeof client.getSnapshot === "function" ? client.getSnapshot().session : undefined);
}

/** Phones keep their sheets: nothing is brought back or remembered there. */
const onPhone = (): boolean => windowAtMost(999, false);

type Kept = [convoId: string, side: string][];

function storageKey(): string {
    const session = sidePanelSession();
    return session ? `${STORAGE_ID}:${encodeURIComponent(session.serverUrl)}:${session.userId}` : STORAGE_ID;
}

/**
 * This account's records, read from storage each time (a chat arriving, a pane opening or closing):
 * nothing is cached, so nothing is undone by a failed write or shown to another account. A side is
 * "tasks" or "subagent:<child id>"; anything else stored is dropped.
 */
function read(): Kept {
    try {
        const value: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? "[]");
        return Array.isArray(value)
            ? value.filter(
                  (entry): entry is [string, string] =>
                      Array.isArray(entry) &&
                      typeof entry[0] === "string" &&
                      entry[0] !== "" &&
                      (entry[1] === "tasks" || /^subagent:./.test(entry[1])),
              )
            : [];
    } catch {
        return [];
    }
}

/** Chats whose pane was closed in this tab: closed, whatever storage still holds (a write refused). */
const dismissed = new Set<string>();

/** What was open beside `convoId`: "tasks", "subagent:<child id>" or nothing. */
export function keptSidePanel(convoId: string): string | undefined {
    return dismissed.has(convoId) ? undefined : read().find(([id]) => id === convoId)?.[1];
}

/** Keeps `side` for `convoId` (nothing: forgets it), the least recently used chat dropped past 50. */
export function keepSidePanel(convoId: string, side: string | undefined): void {
    if (side) dismissed.delete(convoId);
    else dismissed.add(convoId);
    const chats = read().filter(([id]) => id !== convoId);
    if (side) chats.push([convoId, side]);
    try {
        localStorage.setItem(storageKey(), JSON.stringify(chats.slice(-LIMIT)));
    } catch {
        // Storage refused: this chat's panel is not remembered.
    }
}

type PaneClient = Pick<MatronJournalClient, "getSnapshot" | "toggleChatTasks" | "openSubChat" | "closeSubChat">;

/**
 * The chat on screen (`convoId`), the pane beside it, and whether the Markdown inspector or file
 * viewer is open (`busy`).
 */
export function useChatSidePanelMemory(
    client: PaneClient,
    convoId: string | undefined,
    pane: ChatSidePane | undefined,
    busy: boolean,
): void {
    setSidePanelClient(client);
    const side = pane?.kind === "tasks" ? "tasks" : pane?.kind === "subchat" ? `subagent:${pane.childId}` : undefined;
    const seen = useRef<{ convoId?: string; side?: string; started?: boolean }>({});
    // Moves on with every chat change, pane change and inspector or viewer opening.
    const generation = useRef(0);
    const busyRef = useRef(busy);
    busyRef.current = busy;
    useEffect(() => {
        if (busy) generation.current += 1;
    }, [busy]);
    useEffect(() => {
        const previous = seen.current;
        seen.current = { convoId, side, started: true };
        if (!convoId || (previous.convoId === convoId && previous.side === side)) return undefined;
        generation.current += 1;
        // A pane opened together with the chat (a chat row's helper count) is new, not a restore.
        const opened = side !== undefined && side !== previous.side;
        if (previous.convoId === convoId || opened) {
            // A pane opened on a phone is a sheet, not one to bring back; one closed anywhere is closed.
            if (!side || !onPhone()) keepSidePanel(convoId, side);
            return undefined;
        }
        // Arrived. After this commit, so a file link or viewer opened with the chat goes first, while
        // the last chat's viewer closing does not count.
        const ticket = generation.current;
        const first = !previous.started;
        const timer = setTimeout(() => {
            if (generation.current !== ticket || busyRef.current || onPhone()) return;
            const state = client.getSnapshot();
            if (state.selectedConversationId !== convoId) return;
            const kept = keptSidePanel(convoId);
            const tasksOpen = Boolean(state.chatTasks?.open);
            if (kept === "tasks") {
                if (!tasksOpen) client.toggleChatTasks(true);
                return;
            }
            // Tasks follows the chat on screen: it closes for a chat that had none, except at load.
            if (tasksOpen && (kept || !first)) client.toggleChatTasks(false);
            const childId = kept?.slice("subagent:".length);
            // Only a subagent that is still this chat's.
            const child = childId && state.conversations.find((c) => c.id === childId && c.parent_convo_id === convoId);
            if (child) client.openSubChat(child.id);
        }, 0);
        return () => clearTimeout(timer);
        // `busy` is read when the restore runs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [client, convoId, side]);
}
