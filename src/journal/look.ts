/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Per-screen look switch. Each screen that is being moved to the shared design renders in one
 * of two looks: `current` (the old look) or `new` (built from the design
 * tokens in src/design/matron-tokens.css). The choice is per screen, so one screen can move
 * while the rest stay as they are.
 *
 * - Stored per screen in localStorage under `matron-look.<screen>`.
 * - A `?look.<screen>=new|current` query parameter overrides it for that page load only, so
 *   screenshot runs and reviews can open either look without changing the saved choice.
 * - A screen marks its root with `data-look` (see lookAttribute); new-look styles are scoped
 *   under `[data-look="new"]`, so they can never reach the current look.
 *
 * Read on demand and on `storage` events only: no timers, no polling.
 */

import { useSyncExternalStore } from "react";

export const LOOK_SCREENS = [
    "for-you",
    "shell",
    "settings",
    "boxes",
    "memories",
    "search",
    "mission",
    "projects",
    "newsession",
    "chats",
    "files",
    "channels",
    "signin",
    "tasks",
] as const;
export const LOOK_VALUES = ["current", "new"] as const;
// Webpack replaces NODE_ENV from mode, and the fixture flag via DefinePlugin.
export const DEFAULT_LOOK: Look =
    process.env.NODE_ENV === "test" || process.env.MATRON_FIXTURES === "true" ? "current" : "new";

export type LookScreen = (typeof LOOK_SCREENS)[number];
export type Look = (typeof LOOK_VALUES)[number];

export function lookStorageKey(screen: LookScreen): string {
    return `matron-look.${screen}`;
}

function parseLook(value: string | null | undefined): Look | null {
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
        const look = parseLook(value);
        if (look && isScreen(screen)) overrides[screen] = look;
    }
    return overrides;
}

function storedLook(screen: LookScreen): Look | null {
    try {
        return parseLook(window.localStorage.getItem(lookStorageKey(screen)));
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

// Retire pre-v2 opt-outs once, before resolving saved choices or URL overrides.
function migrateDefault(): void {
    if (DEFAULT_LOOK !== "new") return;
    try {
        const storage = window.localStorage;
        const marker = "matron-look.default-v2";
        if (storage.getItem(marker) !== null) return;
        for (const screen of LOOK_SCREENS) {
            const key = lookStorageKey(screen);
            if (storage.getItem(key) === "current") storage.removeItem(key);
        }
        storage.setItem(marker, "1");
    } catch {
        // Storage unavailable: fall back to the default for this page load.
    }
}

migrateDefault();
let looks = resolve();
const subscribers = new Set<() => void>();

// Publish the resolved shell look before rendering (including sign-in). Theme reads
// this document state without pulling the look module into its dependency graph.
function publishShellLook(): void {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.shellLook = looks.shell;
    document.dispatchEvent(new Event("matron-shell-look"));
}

publishShellLook();

function notify(): void {
    publishShellLook();
    for (const listener of subscribers) listener();
}

export function getLook(screen: LookScreen): Look {
    return looks[screen];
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
    saveLook(screen, look);
    if (looks[screen] === look) return;
    looks = { ...looks, [screen]: look };
    notify();
}

/** Sets the browser-wide appearance, replacing every screen's saved choice at once. */
export function setAllLooks(look: Look): void {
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

export function useOldLook(): boolean {
    return useSyncExternalStore(
        subscribeLooks,
        () => LOOK_SCREENS.every((screen) => looks[screen] === "current"),
        () => DEFAULT_LOOK === "current",
    );
}

/**
 * Re-reads the URL and storage. Tests and the gallery call it after changing either; `fresh` also
 * forgets which URL overrides a setLook replaced, as a new page load would.
 */
export function reloadLooks({ fresh = false }: { fresh?: boolean } = {}): void {
    if (fresh) overridden.clear();
    looks = resolve();
    notify();
}

export function subscribeLooks(listener: () => void): () => void {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
}

/** The attribute a screen's root carries so its new-look styles apply. */
export function lookAttribute(look: Look): { "data-look": Look } {
    return { "data-look": look };
}

export function useLook(screen: LookScreen): Look {
    return useSyncExternalStore(
        subscribeLooks,
        () => looks[screen],
        () => DEFAULT_LOOK,
    );
}

// No window outside a browser (a server render, a node test): nothing to listen to there.
if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
        if (event.key === null || event.key.startsWith("matron-look.")) reloadLooks();
    });
}

/** Whether Settings is in its new look: its sections swap a few class names for the new rows. */
export function useNewSettings(): boolean {
    return useLook("settings") === "new";
}
