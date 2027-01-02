/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useSyncExternalStore } from "react";

/** What the header around an open page shows of it. Small, as every document screen loads it. */
export interface PageState {
    /** `markdown`: the page holds something that can only be saved as Markdown, by hand. */
    save?: "saving" | "saved" | "failed" | "markdown" | "asked";
    error?: string;
    /** This device has no room for the words, so that only the open page holds what is not saved. */
    full?: boolean;
    /** Saves what was typed, or tries again. The version that has it all, 0 if unknown; nothing where that failed. */
    flush?: () => Promise<number | undefined>;
    /** Whether the page may close: its words are saved, or this device has them. */
    leave?: () => Promise<boolean>;
    /** The document is gone: nothing of it is worth keeping. */
    forget?: () => void;
    /** The whole text as it stands. */
    text?: () => string;
    /** The reader has just this in the clipboard. While it is all there is, they may leave. */
    copied?: (text: string) => void;
    /** Like `flush`, once this device has given what it keeps of an earlier page. */
    settle?: () => Promise<number | undefined>;
    /** All that no server has yet: the text as it stands, and the words of other pages on this device. */
    unsaid?: () => string[];
    /** The title as it stands. */
    name?: () => string | undefined;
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
export const usePage = (path: string): PageState => useSyncExternalStore(subscribe, () => pageAt(path));

/** The state of an open page at this moment. */
export const pageAt = (path: string): PageState => pages.get(path)?.state ?? none;

/** Goes elsewhere, unless that would lose words of an open page. Then the page stays and says so. */
export function leavePages(go: () => void): void {
    const open = [...pages.values()].flatMap(({ state: { save, leave } }) =>
        save && save !== "saved" && leave ? [leave] : [],
    );
    if (!open.length) return go();
    void Promise.all(open.map((leave) => leave())).then((free) => free.every(Boolean) && go());
}
