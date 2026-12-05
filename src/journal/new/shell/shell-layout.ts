/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame's layout rules that need state rather than CSS (design shell spec, SH-5 and
 * SH-15). The width steps themselves are container queries in shell.pcss:
 *
 *   900 and up   full rail with labels          list and detail side by side
 *   778 to 899   icons-only rail                list and detail side by side
 *   600 to 777   icons-only rail                list and detail stacked
 *   under 600    the phone tab bar, no rail     list and detail stacked
 */

import { type RefObject, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { channelsShown, isChannel } from "../../channels";
import { getLook } from "../../look";
import type { ClientState } from "../../types";
import { SPLIT_DETAIL_MIN, SPLIT_LIST_MIN } from "./split";

/** The rail's width in the new frame, in CSS px (SH-1; the design prototype's 82). */
export const SHELL_RAIL_WIDTH = 82;

/**
 * The icons-only rail's width, under 900 (shell.pcss --mn-pending-rail-icons). The same 82 as the
 * full rail, as the prototype draws it.
 */
export const SHELL_RAIL_ICONS_WIDTH = 82;

/**
 * The widest window on which the list and the opened page stack (shell.pcss, the 777 step): the
 * narrowest where the rail, the list and the detail all fit at their minimums (split.ts), less one.
 * The file preview uses it too: under it a file opens the full viewer directly.
 */
export const SHELL_STACKED_MAX = SHELL_RAIL_ICONS_WIDTH + SPLIT_LIST_MIN + SPLIT_DETAIL_MIN - 1;
/** The widest window on which the phone tab bar replaces the rail (shell.pcss, the 599 step). */
export const SHELL_PHONE_MAX = 599;
/** The current frame's phone line (mobile.pcss and friends). */
const CURRENT_PHONE_MAX = 700;

/**
 * The media query for "the chat's side panes cover the chat": the phone line in the current
 * frame, the stacked step in the new one. Read at query time, so a look switch applies at once.
 */
export function chatOverlayQuery(): string {
    return `(max-width: ${getLook("shell") === "new" ? SHELL_STACKED_MAX : CURRENT_PHONE_MAX}px)`;
}

/** Whether the window is at most `maxWidth` wide; `fallback` where matchMedia is missing. */
export function windowAtMost(maxWidth: number, fallback: boolean): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return fallback;
    return window.matchMedia(`(max-width: ${maxWidth}px)`)?.matches ?? fallback;
}

/**
 * `windowAtMost`, kept current as the window resizes. Without matchMedia (a test DOM) it says
 * true: the stylesheet still decides what shows, and nothing is closed on a guess.
 */
export function useWindowAtMost(maxWidth: number): boolean {
    return useSyncExternalStore(
        (onChange) => {
            if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
            const query = window.matchMedia(`(max-width: ${maxWidth}px)`);
            if (typeof query?.addEventListener !== "function") return () => {};
            query.addEventListener("change", onChange);
            return () => query.removeEventListener("change", onChange);
        },
        () => windowAtMost(maxWidth, true),
        () => true,
    );
}

/** Where the frame stands on the width steps: stacked under 778, a phone under 600. */
export interface ShellSteps {
    stacked: boolean;
    phone: boolean;
}

/**
 * The frame's width steps as its stylesheet sees them: shell.pcss queries the app wrapper (the
 * `shell` container), so this measures that wrapper's content width rather than the window's.
 * Until the first measure, and where ResizeObserver is missing (a test DOM), it falls back to the
 * window's width.
 */
export function useShellSteps(wrapper: RefObject<HTMLElement | null>, active: boolean): ShellSteps {
    const windowStacked = useWindowAtMost(SHELL_STACKED_MAX);
    const windowPhone = useWindowAtMost(SHELL_PHONE_MAX);
    const [width, setWidth] = useState<number>();
    useLayoutEffect(() => {
        const node = wrapper.current;
        if (!active || !node || typeof ResizeObserver !== "function") {
            setWidth(undefined);
            return undefined;
        }
        const observer = new ResizeObserver((entries) => {
            const box = entries[entries.length - 1]?.contentRect;
            if (box) setWidth(box.width);
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, [wrapper, active]);
    return width === undefined
        ? { stacked: windowStacked, phone: windowPhone }
        : { stacked: width <= SHELL_STACKED_MAX, phone: width <= SHELL_PHONE_MAX };
}

export type ShellTab = "coordinator" | "for-you" | "chats" | "search" | "more";

function coordinatorOnScreen(state: ClientState): boolean {
    return (
        !state.trackerView?.open &&
        !state.opsView?.open &&
        !channelsShown(state) &&
        !!state.coordinatorConvoId &&
        state.selectedConversationId === state.coordinatorConvoId
    );
}

/** The tab a phone's tab bar marks as selected. */
export function shellTab(state: ClientState): ShellTab {
    if (coordinatorOnScreen(state)) return "coordinator";
    if (state.trackerView?.open) {
        if (state.trackerView.view === "inbox") return "for-you";
        return state.trackerView.view === "search" ? "search" : "more";
    }
    if (state.opsView?.open || channelsShown(state)) return "more";
    return "chats";
}

/** iOS home-screen apps expose the native standalone flag. */
export function isPhoneHomeScreen(): boolean {
    return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * Whether the phone tab bar shows (SH-5): on the tab roots and list pages (a mission and a project
 * among them), and on the Coordinator, whose message field sits above it. It hides on a chat, an
 * item, a memory and the new-memory form (an empty memory name), where the page's own Back leads
 * out. The iPhone home-screen app keeps the tabs on ordinary chats as well.
 */
export function shellTabBarVisible(state: ClientState, phoneHomeScreen = false): boolean {
    if (coordinatorOnScreen(state)) return true;
    const tracker = state.trackerView;
    if (tracker?.open) {
        return !tracker.selectedItemId && tracker.selectedMemoryName === undefined;
    }
    if (state.opsView?.open) return true;
    // Channels shows the bar on its list; an open channel is a pushed page, like a chat.
    if (channelsShown(state)) return !channelOnScreen(state);
    return phoneHomeScreen || !state.selectedConversationId;
}

/**
 * Whether the Chats list column shows beside the page (SH-15, the destination table): only on
 * Chats, a pinned chat among them. The Coordinator takes the full width, as every other
 * destination does, which brings its own list or none; the rail stays.
 */
export function shellChatListShown(state: ClientState): boolean {
    return !state.trackerView?.open && !state.opsView?.open && !channelsShown(state) && !coordinatorOnScreen(state);
}

/** Whether Channels has a channel open beside its list: the selected conversation is one. */
export function channelOnScreen(
    state: Pick<ClientState, "channelsView" | "selectedConversationId" | "conversations" | "coordinatorConvoId">,
): boolean {
    if (!channelsShown(state) || !state.selectedConversationId) return false;
    const selected = state.conversations.find((conversation) => conversation.id === state.selectedConversationId);
    return selected ? isChannel(selected, state.coordinatorConvoId) : false;
}

/** A page's heading: an h1, or the chat header's title (the Coordinator's) marked as one. */
const PAGE_HEADING = 'h1, [role="heading"][aria-level="1"]';

/** Where focus lands on the page that takes the Chats list's room: its heading, else the page. */
function focusNewPage(): boolean {
    const page = document.querySelector<HTMLElement>(".mj_ChatView_wrapper");
    if (!page) return false;
    const target = page.querySelector<HTMLElement>(PAGE_HEADING) ?? page;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus();
    return document.activeElement === target;
}

/**
 * When the destination hides the Chats list (`shown` turns false) while focus is inside it, focus
 * moves to the new page's heading (SH-12) instead of falling to the body with the hidden list. A
 * page still loading gets a few frames to bring its heading; focus left elsewhere is left alone.
 */
export function useFocusPageWhenChatListHides(list: RefObject<HTMLElement | null>, shown: boolean): void {
    const wasShown = useRef(shown);
    useLayoutEffect(() => {
        const hid = wasShown.current && !shown;
        wasShown.current = shown;
        const node = list.current;
        if (!hid || !node || !node.contains(document.activeElement)) return;
        let frame: number | undefined;
        let tries = 10;
        const attempt = (): void => {
            frame = undefined;
            const active = document.activeElement;
            const stillLost = !active || active === document.body || node.contains(active);
            if (!stillLost) return;
            const heading = document.querySelector(".mj_ChatView_wrapper")?.querySelector(PAGE_HEADING);
            if ((heading || tries <= 0) && focusNewPage()) return;
            if (tries-- > 0) frame = requestAnimationFrame(attempt);
        };
        attempt();
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
        };
    }, [list, shown]);
}

/** More's sheet belongs to the phone tab bar, which registers how to open it while it is shown. */
let openMoreSheet: (() => void) | null = null;

export function registerMoreSheet(open: (() => void) | null): void {
    openMoreSheet = open;
}

/** Opens More's sheet, as Projects' phone Back does (the design's Back goes to More). False when no
 *  tab bar is shown to open it. */
export function openShellMore(): boolean {
    if (!openMoreSheet) return false;
    openMoreSheet();
    return true;
}
