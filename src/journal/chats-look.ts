/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Chats look (the chat list, the chat screen and rooms) is a skin over the current
 * components: the same rows, timeline and composer, with new-look styles scoped under
 * [data-look="new"] and a few markup additions switched by useChatsLook().
 *
 * The skin's code and styles are their own chunk, fetched only when the look is on. Until the
 * chunk is here the screen keeps the current look, so it never shows new markup without its
 * styles.
 */

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

import { reportChunkError } from "./chunk-error";
import { useLook } from "./look";
import type { JournalEvent } from "./types";

export type ChatsSkin = typeof import("./new/chats/skin");

let skin: ChatsSkin | undefined;
let pending: Promise<ChatsSkin> | undefined;
const listeners = new Set<() => void>();

/** Fetches the skin chunk. Safe to call repeatedly; a failed fetch is retried on the next call. */
export function loadChatsSkin(): Promise<ChatsSkin> {
    if (skin) return Promise.resolve(skin);
    pending ??= import(/* webpackChunkName: "chats-skin" */ "./new/chats/skin").then(
        (module) => {
            skin = module;
            for (const listener of listeners) listener();
            return module;
        },
        (error: unknown) => {
            pending = undefined;
            reportChunkError(error);
            throw error;
        },
    );
    return pending;
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The skin module once loaded, else undefined. */
export function useChatsSkin(): ChatsSkin | undefined {
    return useSyncExternalStore(
        subscribe,
        () => skin,
        () => undefined,
    );
}

/**
 * The loaded skin when the Chats look is `new`, else undefined. Starts the fetch when the look
 * turns on; while it is in flight the caller renders the current look.
 */
export function useChatsLook(): ChatsSkin | undefined {
    const look = useLook("chats");
    const loaded = useChatsSkin();
    useEffect(() => {
        if (look !== "new" || loaded) return;
        // A failed fetch (offline, a deploy in between) is tried again when the network comes
        // back or the tab is shown again; no timers.
        const retry = (): void => {
            if (document.visibilityState === "hidden") return;
            void loadChatsSkin().catch(() => undefined);
        };
        retry();
        window.addEventListener("online", retry);
        document.addEventListener("visibilitychange", retry);
        return () => {
            window.removeEventListener("online", retry);
            document.removeEventListener("visibilitychange", retry);
        };
    }, [look, loaded]);
    return look === "new" ? loaded : undefined;
}

/**
 * The new look's message field grows to ten 16px lines plus its 14px padding above and below
 * (the CSS also caps it at 40% of the window).
 */
export const CHATS_FIELD_MAX_PX = 10 * 16 + 2 * 14;

// The new Chats look's phone layout: at or below this width the header uses the phone's action
// priority. It is the shell's SHELL_PHONE_MAX, the width the header CSS
// (`@media (max-width: 599px)` in chat-screen.pcss) and the phone avatar rule change at too, so the
// fold, the avatar and the styles agree at every width (a test holds the two numbers together).
export const CHAT_PANE_NARROW_PX = 599;

/** The loaded skin when the Chats look is on, provided once by the app for rows deep in the tree. */
export const StructuredChatEvents = createContext(false);

export const ChatsLookContext = createContext<ChatsSkin | undefined>(undefined);

/** The open chat's events as its transcript shows them, without those it leaves out. */
export const TranscriptEvents = createContext<readonly JournalEvent[]>([]);

export const LatestAgentReply = createContext<number | undefined>(undefined);

/** Whether the new Chats look is on (and its skin loaded) for this subtree. */
export function useChatsLookOn(): boolean {
    return useContext(ChatsLookContext) !== undefined;
}

/**
 * Opens a chat or room by its conversation id: the plain entry point a URL route or a link uses.
 * The same call a row tap makes.
 */
export function openChat(client: { selectConversation(id: string): unknown }, id: string): void {
    client.selectConversation(id);
}
