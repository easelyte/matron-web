/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The side panel rule (side-panel.ts) for a panel component: its width and its Esc. */

import type React from "react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import {
    belowSidePanelWidth,
    clampSidePanelWidth,
    NARROW_PANEL_QUERY,
    SIDE_PANEL_MAX,
    SIDE_PANEL_MIN,
    sidePanelMemory,
} from "./side-panel";
import "./side-panel.pcss";

const subscribe = (listener: () => void): (() => void) => sidePanelMemory.subscribe(listener);
const revision = (): string => sidePanelMemory.revision();

function subscribeToPanelBreakpoint(listener: () => void): () => void {
    const query = window.matchMedia?.(NARROW_PANEL_QUERY);
    if (!query?.addEventListener) return () => {};
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
}

export function useBelowSidePanelWidth(): boolean {
    return useSyncExternalStore(subscribeToPanelBreakpoint, belowSidePanelWidth);
}

/** Overlays and menus that own Esc while they are open: the panel waits for them. */
export const SIDE_PANEL_ESCAPE_OWNERS =
    ".mj_MediaViewer_scrim, .mj_MediaBrowser_scrim, .mj_EventSource_scrim, .mj_UploadConfirm_scrim, .mj_NewSessionSheet, .mn_NsScrim, .mj_SettingsScrim, .mj_EventRowMenu, .mj_ConversationMenu, .mj_HeaderMenu, [role='menu'], [role='listbox'], [role='dialog']:not([data-side-panel]), [aria-modal='true']:not([data-side-panel])";

/**
 * Whether this Esc closes the side panel. Not when something already took it (a menu, the
 * composer's recall or suggestions, a quote chip in the composer: they call preventDefault), an
 * overlay or menu is open, or the focus is in a field other than a composer (the chat's, or an
 * item's reply).
 */
export function escapeClosesSidePanel(event: KeyboardEvent): boolean {
    // keyCode 229: an input method still composing, where the browser leaves isComposing false.
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
    if (document.querySelector(SIDE_PANEL_ESCAPE_OWNERS)) return false;
    const target = event.target;
    if (target instanceof Element) {
        if (target.closest(".mj_Composer, .mj_TrackerComposer")) return true;
        if (target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return false;
    }
    return true;
}

/**
 * The width of a panel beside `convoId` (or beside a view that is not a chat): the chat's own, kept
 * between 320 and 520. `max` is the room there is now; it narrows what is shown, never what is
 * kept. The handle goes on the panel's inline-start edge.
 */
export function useSidePanelWidth(convoId: string | undefined, max = SIDE_PANEL_MAX) {
    useSyncExternalStore(subscribe, revision, revision);
    const preferred = sidePanelMemory.width(convoId);
    const width = Math.max(SIDE_PANEL_MIN, Math.min(preferred, max));
    const drag = useRef<{ x: number; width: number; rtl: boolean } | null>(null);
    const resize = (value?: number): void => {
        sidePanelMemory.setWidth(
            convoId,
            value === undefined ? undefined : Math.min(clampSidePanelWidth(value), Math.max(SIDE_PANEL_MIN, max)),
        );
    };
    const stop = (): void => {
        drag.current = null;
    };
    return {
        /** What the panel shows now. */
        width,
        /** What the chat keeps. */
        preferred,
        resize,
        /** Keys on the handle: arrows by 10 (40 with Shift), Home widest, End narrowest. */
        onKeyDown(event: React.KeyboardEvent<HTMLElement>): void {
            const step = event.shiftKey ? 40 : 10;
            const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
            if (event.key === "ArrowLeft") resize(width + (rtl ? -step : step));
            else if (event.key === "ArrowRight") resize(width + (rtl ? step : -step));
            else if (event.key === "Home") resize(SIDE_PANEL_MAX);
            else if (event.key === "End") resize(SIDE_PANEL_MIN);
            else return;
            event.preventDefault();
        },
        handle: {
            onPointerDown(event: React.PointerEvent<HTMLElement>): void {
                if (event.button !== 0) return;
                event.preventDefault();
                drag.current = {
                    x: event.clientX,
                    width,
                    rtl: getComputedStyle(event.currentTarget).direction === "rtl",
                };
                event.currentTarget.setPointerCapture?.(event.pointerId);
            },
            onPointerMove(event: React.PointerEvent<HTMLElement>): void {
                const start = drag.current;
                if (start) resize(start.width + (event.clientX - start.x) * (start.rtl ? 1 : -1));
            },
            onPointerUp: stop,
            onPointerCancel: stop,
            onLostPointerCapture: stop,
            onDoubleClick: () => resize(),
        },
    };
}

/** Esc closes the panel (escapeClosesSidePanel decides), while `enabled`. */
export function useSidePanelEscape(
    onClose: () => void,
    enabled = true,
    /** The panel: while it is inert (covered by a preview), the preview takes Esc. */
    panel?: React.RefObject<HTMLElement | null>,
): void {
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        if (!enabled) return undefined;
        const onKey = (event: KeyboardEvent): void => {
            if (panel?.current?.closest("[inert]") || !escapeClosesSidePanel(event)) return;
            event.preventDefault();
            close.current();
        };
        // Bubbling, after the focused control's own Esc (a menu, the composer) has had its turn.
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [enabled, panel]);
}
