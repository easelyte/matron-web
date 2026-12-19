/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    type MouseEvent as ReactMouseEvent,
    type PointerEvent as ReactPointerEvent,
    type RefObject,
    useLayoutEffect,
} from "react";

export interface OpeningTap {
    x: number;
    y: number;
    at: number;
}

// Associate the opening click with its own button's press, not the click's pointerType:
// Safari may expose a touch click as a MouseEvent with no pointerType at all.
const openingPointers = new WeakMap<Element, string>();

export function trackOpeningPointer(event: ReactPointerEvent): void {
    if (event.type === "pointerdown") openingPointers.set(event.currentTarget, event.pointerType);
    else openingPointers.delete(event.currentTarget);
}

/** Only touch/pen presses can produce the delayed mouse sequence. Keyboard clicks have no tap point. */
export function openingTap(event: ReactMouseEvent): OpeningTap | null {
    const pointerType = openingPointers.get(event.currentTarget);
    openingPointers.delete(event.currentTarget);
    return event.detail > 0 && (pointerType === "touch" || pointerType === "pen")
        ? { x: event.clientX, y: event.clientY, at: performance.now() }
        : null;
}

/** A delayed compatibility mouse sequence can hit a different element after the menu swaps
 * to a sheet. Cancel it before it transfers focus or activates the underlying control.
 * A new touch/pen press (even at the same point), or a press elsewhere, is a real interaction. */
export function useOpeningTapGuard(open: boolean, tapRef?: RefObject<OpeningTap | null>): void {
    useLayoutEffect(() => {
        if (!open || !tapRef) return;
        const guard = (event: MouseEvent): void => {
            const tap = tapRef.current;
            if (
                !tap ||
                performance.now() - tap.at > 400 ||
                Math.abs(event.clientX - tap.x) > 8 ||
                Math.abs(event.clientY - tap.y) > 8 ||
                (event.type === "pointerdown" && ["touch", "pen"].includes((event as PointerEvent).pointerType)) ||
                (event.type === "click" && event.detail === 0)
            ) {
                tapRef.current = null;
                return;
            }
            event.preventDefault();
            event.stopPropagation();
        };
        const types = ["pointerdown", "mousedown", "click"] as const;
        for (const type of types) document.addEventListener(type, guard, true);
        return () => {
            for (const type of types) document.removeEventListener(type, guard, true);
        };
    }, [open, tapRef]);
}

/**
 * Closes an open popover on a pointer press outside its opener and panel, on Escape (focus
 * goes back to the opener) and on a scroll that moves its anchor. Its own module so the header
 * controls in other files can use it without importing components.tsx.
 */
export function useDismissablePopover(
    open: boolean,
    close: () => void,
    refs: {
        openerRef: RefObject<HTMLElement | null>;
        panelRef: RefObject<HTMLElement | null>;
        tapRef?: RefObject<OpeningTap | null>;
        portal?: boolean;
    },
): void {
    const { openerRef, panelRef, tapRef, portal } = refs;
    useOpeningTapGuard(open, tapRef);
    // Refit body portals synchronously after each render (e.g. when the
    // sharing roster adds rows), as well as on intrinsic size/viewport changes.
    useLayoutEffect(() => {
        const panel = panelRef.current;
        const opener = openerRef.current;
        if (open && portal && panel && opener) {
            const place = (): void => {
                // Notifications retain their bottom-docked presentation on phones.
                if (panel.classList.contains("mj_NotifyMenu") && innerWidth < 600) {
                    panel.style.left = panel.style.top = panel.style.right = panel.style.maxHeight = "";
                    return;
                }
                const anchor = opener.getBoundingClientRect();
                panel.style.maxHeight = `min(60vh, 420px, ${innerHeight - 16}px)`;
                const top = Math.max(8, Math.min(anchor.bottom + 4, innerHeight - panel.offsetHeight - 8));
                panel.style.left = Math.max(8, Math.min(anchor.right, innerWidth - 8) - panel.offsetWidth) + "px";
                panel.style.top = top + "px";
                panel.style.right = "auto";
            };
            place();
            const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : undefined;
            observer?.observe(panel);
            window.addEventListener("resize", place);
            return () => {
                observer?.disconnect();
                window.removeEventListener("resize", place);
            };
        }
    });
    // Keep the in-header popover inside the clipped chat pane.
    useLayoutEffect(() => {
        if (!open || portal) return;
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
        // The row's fit shows and hides items without resizing the header, which moves the opener:
        // a refit after the header's last resize (a window resize under the open panel) left the
        // panel where the opener had been.
        const fit = typeof MutationObserver !== "undefined" ? new MutationObserver(place) : undefined;
        fit?.observe(header, { attributes: true, attributeFilter: ["hidden"], subtree: true });
        window.addEventListener("resize", place);
        return () => {
            observer?.disconnect();
            fit?.disconnect();
            window.removeEventListener("resize", place);
        };
    }, [open, openerRef, panelRef, portal]);
    useLayoutEffect(() => {
        if (!open) return;
        // Snapshot before the caller's focus-on-open layout effect. The transcript,
        // document and other scrollers can all emit scrolls without moving this anchor.
        const anchor = openerRef.current?.getBoundingClientRect();
        const onPointerDown = (event: PointerEvent): void => {
            const target = event.target as Node;
            if (!openerRef.current?.contains(target) && !panelRef.current?.contains(target)) close();
        };
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== "Escape") return;
            close();
            openerRef.current?.focus({ preventScroll: true });
        };
        const onScroll = (event: Event): void => {
            const target = event.target as Node;
            if (panelRef.current?.contains(target)) return;
            const opener = openerRef.current;
            // A scroller that does not hold the opener cannot move it: the transcript reflows
            // and scrolls while the pane resizes, and the menu stays open through that.
            if (opener?.isConnected && !target.contains(opener)) return;
            if (anchor && opener?.isConnected) {
                const current = opener.getBoundingClientRect();
                if (
                    Math.abs(current.left - anchor.left) <= 2 &&
                    Math.abs(current.top - anchor.top) <= 2 &&
                    Math.abs(current.right - anchor.right) <= 2 &&
                    Math.abs(current.bottom - anchor.bottom) <= 2
                )
                    return;
            }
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
