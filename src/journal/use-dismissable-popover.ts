/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { type RefObject, useEffect, useLayoutEffect } from "react";

/**
 * Closes an open popover on a pointer press outside its opener and panel, on Escape (focus
 * goes back to the opener) and on a scroll outside the panel. Its own module so the header
 * controls in other files can use it without importing components.tsx.
 */
export function useDismissablePopover(
    open: boolean,
    close: () => void,
    refs: { openerRef: RefObject<HTMLElement | null>; panelRef: RefObject<HTMLElement | null> },
): void {
    const { openerRef, panelRef } = refs;
    // Keep the DOM/focus relationship and vertical anchor, but fit the menu inside
    // the clipped chat pane. Observe geometry only while a header menu is open.
    useLayoutEffect(() => {
        if (!open) return;
        const panel = panelRef.current;
        const opener = openerRef.current;
        const header = opener?.closest<HTMLElement>(".mj_ChatHeader");
        if (!panel || !opener || !header || header.closest("[data-look]")?.getAttribute("data-look") !== "new") return;
        const place = (): void => {
            panel.style.maxWidth = panel.style.translate = panel.style.maxHeight = "";
            if (getComputedStyle(panel).position !== "absolute") return; // phone sheets
            const bounds = header.getBoundingClientRect();
            const left = Math.max(0, bounds.left) + 8;
            const right = Math.min(innerWidth, bounds.right) - 8;
            panel.style.maxWidth = Math.max(0, right - left) + "px";
            const rect = panel.getBoundingClientRect();
            const x = Math.max(left, Math.min(opener.getBoundingClientRect().right, right) - rect.width);
            panel.style.translate = `${x - rect.left}px`;
            panel.style.maxHeight = `min(${panel.classList.contains("mn_UsagePopover") ? "80vh" : "60vh, 420px"}, ${Math.max(0, innerHeight - rect.top - 8)}px)`;
        };
        place();
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : undefined;
        observer?.observe(header);
        window.addEventListener("resize", place);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", place);
        };
    }, [open, openerRef, panelRef]);
    useEffect(() => {
        if (!open) return;
        const onPointerDown = (event: PointerEvent): void => {
            const target = event.target as Node;
            if (!openerRef.current?.contains(target) && !panelRef.current?.contains(target)) close();
        };
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== "Escape") return;
            close();
            openerRef.current?.focus();
        };
        const onScroll = (event: Event): void => {
            const target = event.target as Node;
            if (panelRef.current?.contains(target)) return;
            // A chat's transcript follows the live turn by scrolling itself. It cannot move
            // the header's anchor, and must not dismiss the menu or Usage sheet while the
            // operator is tapping/reading it. A user press outside still dismisses normally.
            if (
                openerRef.current?.closest(".mj_ChatHeader") &&
                target instanceof Element &&
                target.closest(".mj_ChatView_messagePanel")
            )
                return;
            close();
        };
        document.addEventListener("pointerdown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("scroll", onScroll, true);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("scroll", onScroll, true);
        };
    }, [open, close, openerRef, panelRef]);
}
