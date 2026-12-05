/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Called after the first real app screen commits, not while its loading view is showing. */
export function dismissBootSplash(): void {
    const splash = document.getElementById("boot-splash");
    if (!splash || splash.hasAttribute("data-leaving")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        splash.remove();
        return;
    }

    // Establish the initial opacity even if the app committed before the first paint.
    void getComputedStyle(splash).opacity;
    splash.setAttribute("data-leaving", "");
    // The fallback covers cancelled transitions and background tabs.
    const remove = (): void => {
        window.clearTimeout(timeout);
        splash.remove();
    };
    const timeout = window.setTimeout(remove, 250);
    splash.addEventListener("transitionend", (event) => {
        if (event.target === splash && event.propertyName === "opacity") remove();
    });
}
