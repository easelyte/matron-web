/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Whether the page runs in the installed app's own window (design shell spec SH-8, SH-9, SH-13),
 * where there are no browser Back and Forward buttons, so the frame shows its own and takes the
 * full shortcut set.
 *
 * An installed app's window reports the display mode it runs in, not always "standalone": the
 * mode the manifest asks for (or the first one in display_override the browser supports), and
 * the one the user switches it to. Chrome reports "window-controls-overlay" while the title bar
 * is folded into the page, "fullscreen" while the window is full screen, and "minimal-ui" for an
 * app installed that way. Each of those is the installed window. A browser tab reports
 * "browser". iOS Safari's home-screen app sets navigator.standalone instead. The mode changes
 * while the page is up (going full screen, folding the title bar), so the hook follows it.
 */

import { useSyncExternalStore } from "react";

/** The display modes an installed app's window can report. */
export const INSTALLED_DISPLAY_MODES = ["standalone", "window-controls-overlay", "minimal-ui", "fullscreen"] as const;

const queries = INSTALLED_DISPLAY_MODES.map((mode) => `(display-mode: ${mode})`);

/** The window is the installed app (no browser Back and Forward buttons of its own). */
export function isInstalledWindow(
    win: Window | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
    if (!win) return false;
    if (typeof win.matchMedia === "function" && queries.some((query) => win.matchMedia(query)?.matches)) return true;
    return (win.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true;
}

function subscribe(onChange: () => void): () => void {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
    const lists = queries.map((query) => window.matchMedia(query)).filter(Boolean);
    for (const list of lists) {
        if (typeof list.addEventListener === "function") list.addEventListener("change", onChange);
        // Safari before 14 has only the older listener API.
        else list.addListener?.(onChange);
    }
    return () => {
        for (const list of lists) {
            if (typeof list.removeEventListener === "function") list.removeEventListener("change", onChange);
            else list.removeListener?.(onChange);
        }
    };
}

const snapshot = (): boolean => isInstalledWindow();
const serverSnapshot = (): boolean => false;

/** isInstalledWindow, kept current as the window's display mode changes. */
export function useInstalledWindow(): boolean {
    return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
