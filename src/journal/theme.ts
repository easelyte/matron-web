/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export const THEME_STORAGE_KEY = "matron-theme";
export const THEME_VALUES = ["light", "dark"] as const;

export type ThemePref = (typeof THEME_VALUES)[number] | null;
export type ResolvedTheme = Exclude<ThemePref, null>;

const colorScheme =
    typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : { matches: false, addEventListener: (): void => undefined };
let warnedStorageUnavailable = false;

function warnStorageUnavailable(): void {
    if (warnedStorageUnavailable) return;
    warnedStorageUnavailable = true;
    console.warn("[theme] localStorage unavailable; preference will not persist");
}

export function getThemePref(): ThemePref {
    try {
        const value = window.localStorage.getItem(THEME_STORAGE_KEY);
        return value === "light" || value === "dark" ? value : null;
    } catch {
        warnStorageUnavailable();
        return null;
    }
}

let currentPref = getThemePref();
const subscribers = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
}

export function getSnapshot(): ThemePref {
    return currentPref;
}

function notifySubscribers(): void {
    for (const listener of subscribers) listener();
}

/**
 * Native window/tab chrome is painted by the browser, which needs a concrete colour rather than a
 * CSS custom property: the phone page surface or the desktop rail. Until look.ts has marked the
 * shell look, the pre-paint script's colour stands; if the stylesheet has not arrived yet the token
 * reads empty, so try again once the page has loaded.
 */
function applyChromeColor(resolved: "light" | "dark"): void {
    const shellLook = document.documentElement.dataset.shellLook;
    if (shellLook === undefined) return;
    const newShell = shellLook === "new";
    document
        .querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-status-bar-style"]')
        ?.setAttribute("content", newShell && resolved === "dark" ? "black-translucent" : "default");
    const phoneChrome = window.matchMedia?.("(max-width: 599px)").matches;
    const tokens = getComputedStyle(document.documentElement);
    const chromeColor = newShell
        ? (phoneChrome
              ? tokens.getPropertyValue("--matron-surface-page")
              : tokens.getPropertyValue("--matron-surface-sunken")
          ).trim()
        : resolved === "dark"
          ? "#262421"
          : "#ffffff";
    if (chromeColor) {
        document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", chromeColor);
    } else if (document.readyState !== "complete") {
        window.addEventListener("load", () => applyChromeColor(resolved), { once: true });
    }
}

export function applyTheme(explicit?: ThemePref): ResolvedTheme {
    const preference = explicit !== undefined ? explicit : currentPref;
    const resolved = preference ?? (colorScheme.matches ? "dark" : "light");

    document.documentElement.dataset.theme = resolved;
    // Native window/tab chrome is painted by the browser, which needs a concrete
    // colour rather than a CSS custom property. Match the phone page or desktop rail.
    applyChromeColor(resolved);
    if (preference === null) {
        delete document.documentElement.dataset.themeUser;
    } else {
        document.documentElement.dataset.themeUser = preference;
    }

    return resolved;
}

export function setTheme(preference: ThemePref): ThemePref {
    currentPref = preference;
    try {
        if (preference === null) {
            window.localStorage.removeItem(THEME_STORAGE_KEY);
        } else {
            window.localStorage.setItem(THEME_STORAGE_KEY, preference);
        }
    } catch {
        warnStorageUnavailable();
    }

    applyTheme(preference);
    notifySubscribers();
    return preference;
}

applyTheme();
document.addEventListener("matron-shell-look", () => applyTheme());
colorScheme.addEventListener("change", () => {
    applyTheme();
    notifySubscribers();
});
window.addEventListener("storage", (event) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    currentPref = event.newValue === "light" || event.newValue === "dark" ? event.newValue : null;
    applyTheme();
    notifySubscribers();
});
