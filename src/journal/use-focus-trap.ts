/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState, type RefObject } from "react";

const FOCUSABLE = 'button, input, select, textarea, a[href], summary, [contenteditable="true"], [tabindex]';

function focusableControls(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) =>
            el.tabIndex >= 0 &&
            !el.matches(":disabled") &&
            !el.closest("[hidden], [inert]") &&
            el.checkVisibility?.({ visibilityProperty: true }) !== false,
    );
}

/**
 * Keeps Tab / Shift+Tab inside a modal while it is mounted, so focus cannot walk out to the app
 * behind the scrim. `rootRef` is the element that carries `aria-modal` (usually the scrim). With
 * nothing focusable inside, focus is held on the root. Only the topmost modal traps, so a dialog
 * opened over another keeps its own cycle.
 *
 * On mount, focus moves into the dialog unless something inside already has it (an `autoFocus`
 * field); on unmount, focus returns to the element that had it before the dialog opened, or to
 * the supplied fallback if the opener is hidden or gone.
 */
export function useFocusTrap(
    rootRef: RefObject<HTMLElement | null>,
    fallbackOpenerRef?: RefObject<HTMLElement | null>,
): void {
    // Read during the first render: `autoFocus` fields take focus at commit, before any effect runs.
    const [opener] = useState(() => document.activeElement as HTMLElement | null);
    useModalTabTrap(rootRef);
    useEffect(() => {
        const root = rootRef.current;
        if (root && !root.contains(document.activeElement)) {
            const first = focusableControls(root)[0];
            if (first) {
                first.focus({ preventScroll: true });
            } else {
                if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
                root.focus({ preventScroll: true });
            }
        }

        return () => {
            const target =
                opener?.isConnected && opener !== document.body && !opener.closest("[hidden]")
                    ? opener
                    : fallbackOpenerRef?.current;
            if (target?.isConnected) target.focus({ preventScroll: true });
        };
    }, [rootRef, opener, fallbackOpenerRef]);
}

/** Cycle Tab in a modal whose component manages initial focus and restoration. */
export function useModalTabTrap(rootRef: RefObject<HTMLElement | null>, enabled = true): void {
    useEffect(() => {
        if (!enabled) return;
        const onKey = (event: KeyboardEvent): void => {
            const root = rootRef.current;
            if (
                event.key !== "Tab" ||
                event.defaultPrevented ||
                !root ||
                root.closest("[inert]") ||
                root.checkVisibility?.() === false
            )
                return;
            const modals = document.querySelectorAll('[aria-modal="true"]');
            const top = [...modals]
                .reverse()
                .find((modal) => !modal.closest("[inert]") && modal.checkVisibility?.() !== false);
            // aria-modal may sit on the root or on a child of it.
            if (top && top !== root && !root.contains(top)) return;
            const focusable = focusableControls(root);
            if (focusable.length === 0) {
                event.preventDefault();
                if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
                root.focus();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement as HTMLElement | null;
            if (!active || !focusable.includes(active)) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            } else if (event.shiftKey && active === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && active === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [rootRef, enabled]);
}
