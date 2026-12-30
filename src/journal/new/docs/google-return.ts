/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Signing in to Google leaves the page. What to open again is kept for this tab only, as ids. */

const DOC = "google-doc";
const FRESH = 15 * 60_000;

export function leaveForGoogle(url: string, doc: string, op: string, chat?: string | null) {
    let target: URL;
    try {
        target = new URL(url);
    } catch {
        return;
    }
    if (target.origin !== "https://accounts.google.com") return;
    try {
        sessionStorage.setItem(DOC, JSON.stringify({ doc, op, chat, at: Date.now() }));
    } catch {
        // Storage is off: the sign-in still works, and the document is opened by hand.
    }
    window.location.assign(url);
}

export function returnedDoc(): { doc: string; op: string; chat?: string | null } | undefined {
    try {
        const saved = JSON.parse(sessionStorage.getItem(DOC) ?? "null") as {
            doc: string;
            op: string;
            chat?: string;
            at: number;
        };
        if (saved && Date.now() - saved.at < FRESH) return saved;
    } catch {
        // Nothing usable was kept.
    }
}

export function forgetReturn() {
    try {
        sessionStorage.removeItem(DOC);
    } catch {
        // Storage is off.
    }
}
