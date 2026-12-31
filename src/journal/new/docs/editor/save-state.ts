/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useSyncExternalStore } from "react";

/** What the header around an open page shows of it. Small, as every document screen loads it. */
export interface PageState {
    /** `markdown`: the page holds something that can only be saved as Markdown, by hand. */
    save?: "saving" | "saved" | "failed" | "markdown";
    error?: string;
    /** Saves what was typed, or tries again. Gives the version that has it all; nothing where that failed. */
    flush?: () => Promise<number | undefined>;
}
const none: PageState = {};
const pages = new Map<string, { state: PageState }>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};
const tell = () => listeners.forEach((listener) => listener());

/** `path` is the document's address on the server. Called without a state when the page has closed. */
export function holdPage(path: string): (next?: PageState) => void {
    const mine = { state: none };
    pages.set(path, mine);
    return (next) => {
        // A page that closes while the next one is open already has nothing more to say.
        if (pages.get(path) !== mine) return;
        if (next) mine.state = { ...mine.state, ...next };
        else pages.delete(path);
        tell();
    };
}
export const usePage = (path: string): PageState =>
    useSyncExternalStore(subscribe, () => pages.get(path)?.state ?? none);
