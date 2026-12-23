/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Test/fixture-only look switch. Real users always get the new look. Each screen that is being moved to the shared design renders in one
 * of two looks: `current` (the old look) or `new` (built from the design
 * tokens in src/design/matron-tokens.css). The choice is per screen, so one screen can move
 * while the rest stay as they are.
 *
 * - Stored per screen in localStorage under `matron-look.<screen>`.
 * - A `?look.<screen>=new|current` query parameter overrides it for that page load only, so
 *   screenshot runs and reviews can open either look without changing the saved choice.
 * - A screen marks its root with `data-look` (see lookAttribute); new-look styles are scoped
 *   under `[data-look="new"]`, so they can never reach the current look.
 * - A screen whose next layout is being staged (STAGED_SCREENS) also takes `next`: the new look
 *   with that layout. Only the harness can choose it; everyone else stays on `new` until the
 *   layout becomes the screen's `new`. A staged screen still renders `data-look="new"`.
 *
 * Read on demand and on `storage` events only: no timers, no polling.
 */

import { useSyncExternalStore } from "react";

export const LOOK_SCREENS = [
    "for-you",
    "shell",
    "settings",
    "memories",
    "search",
    "mission",
    "projects",
    "chats",
    "signin",
    "tasks",
] as const;
export const LOOK_VALUES = ["current", "new", "next"] as const;
/** Screens with a next layout staged behind `next`: the mission page's brief layout. */
export const STAGED_SCREENS: readonly LookScreen[] = ["mission"];
// Webpack replaces NODE_ENV from mode, and the fixture flag via DefinePlugin.
const LOOK_HARNESS = process.env.NODE_ENV === "test" || process.env.MATRON_FIXTURES === "true";
export const DEFAULT_LOOK: Look = LOOK_HARNESS ? "current" : "new";

export type LookScreen = (typeof LOOK_SCREENS)[number];
export type Look = (typeof LOOK_VALUES)[number];

export function lookStorageKey(screen: LookScreen): string {
    return `matron-look.${screen}`;
}

function parseLook(value: string | null | undefined, screen: LookScreen): Look | null {
    if (value === "next") return STAGED_SCREENS.includes(screen) ? value : null;
    return value === "current" || value === "new" ? value : null;
}

function isScreen(value: string): value is LookScreen {
    return (LOOK_SCREENS as readonly string[]).includes(value);
}

/** `?look.for-you=new` style overrides, read from the URL once per call. */
function urlOverrides(): Partial<Record<LookScreen, Look>> {
    const overrides: Partial<Record<LookScreen, Look>> = {};
    let params: URLSearchParams;
    try {
        params = new URLSearchParams(window.location.search);
    } catch {
        return overrides;
    }
    for (const [key, value] of params) {
        if (!key.startsWith("look.")) continue;
        const screen = key.slice("look.".length);
        if (!isScreen(screen)) continue;
        const look = parseLook(value, screen);
        if (look) overrides[screen] = look;
    }
    return overrides;
}

function storedLook(screen: LookScreen): Look | null {
    try {
        return parseLook(window.localStorage.getItem(lookStorageKey(screen)), screen);
    } catch {
        return null;
    }
}

/** Screens whose URL override was replaced by an explicit setLook: it stays off for this page load. */
const overridden = new Set<LookScreen>();

function resolve(): Record<LookScreen, Look> {
    const overrides = urlOverrides();
    const looks = {} as Record<LookScreen, Look>;
    for (const screen of LOOK_SCREENS) {
        const fromUrl = overridden.has(screen) ? undefined : overrides[screen];
        looks[screen] = fromUrl ?? storedLook(screen) ?? DEFAULT_LOOK;
    }
    return looks;
}

let looks: Partial<Record<LookScreen, Look>> = LOOK_HARNESS ? resolve() : {};
const subscribers = new Set<() => void>();

// Publish the resolved shell look before rendering (including sign-in). Theme reads
// this document state without pulling the look module into its dependency graph.
function publishShellLook(): void {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.shellLook = getLook("shell");
    document.dispatchEvent(new Event("matron-shell-look"));
}

publishShellLook();

function notify(): void {
    publishShellLook();
    for (const listener of subscribers) listener();
}

export function getLook(screen: LookScreen): Look {
    return LOOK_HARNESS ? (looks[screen] ?? DEFAULT_LOOK) : DEFAULT_LOOK;
}

function saveLook(screen: LookScreen, look: Look): void {
    overridden.add(screen);
    try {
        if (look === DEFAULT_LOOK) window.localStorage.removeItem(lookStorageKey(screen));
        else window.localStorage.setItem(lookStorageKey(screen), look);
    } catch {
        // Storage unavailable: the choice holds for this page load only.
    }
}

/** Saves the choice for a screen. A URL override for the same screen stops applying. */
export function setLook(screen: LookScreen, look: Look): void {
    if (!LOOK_HARNESS || (look === "next" && !STAGED_SCREENS.includes(screen))) return;
    saveLook(screen, look);
    if (looks[screen] === look) return;
    looks = { ...looks, [screen]: look };
    notify();
}

/** Sets the browser-wide appearance, replacing every screen's saved choice at once. */
export function setAllLooks(look: Exclude<Look, "next">): void {
    if (!LOOK_HARNESS) return;
    const next = { ...looks };
    let changed = false;
    for (const screen of LOOK_SCREENS) {
        saveLook(screen, look);
        if (next[screen] !== look) changed = true;
        next[screen] = look;
    }
    if (changed) {
        looks = next;
        notify();
    }
}

/**
 * Re-reads the URL and storage. Tests and the gallery call it after changing either; `fresh` also
 * forgets which URL overrides a setLook replaced, as a new page load would.
 */
export function reloadLooks({ fresh = false }: { fresh?: boolean } = {}): void {
    if (!LOOK_HARNESS) return;
    if (fresh) overridden.clear();
    looks = resolve();
    notify();
}

export function subscribeLooks(listener: () => void): () => void {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
}

/** The attribute a screen's root carries so its new-look styles apply. */
export function lookAttribute(look: Look): { "data-look": Exclude<Look, "next"> } {
    return { "data-look": look === "next" ? "new" : look };
}

export function useLook(screen: LookScreen): Look {
    return useSyncExternalStore(
        subscribeLooks,
        () => getLook(screen),
        () => DEFAULT_LOOK,
    );
}

// No window outside a browser (a server render, a node test): nothing to listen to there.
if (LOOK_HARNESS && typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
        if (event.key === null || event.key.startsWith("matron-look.")) reloadLooks();
    });
}

/** Whether Settings is in its new look: its sections swap a few class names for the new rows. */
export function useNewSettings(): boolean {
    return useLook("settings") === "new";
}
