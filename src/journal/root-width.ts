/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The page's width for the list split, read once and again on each resize. Reading clientWidth
// on every render forced a full layout of a busy page each time the shell re-rendered: seven
// times on the phone's chat list load and nine more on opening a chat.
let rootWidthValue: number | undefined;
export function rootWidth(): number {
    return (rootWidthValue ??= document.documentElement.clientWidth);
}
export function subscribeRootWidth(changed: () => void): () => void {
    const onResize = (): void => {
        rootWidthValue = document.documentElement.clientWidth;
        changed();
    };
    // A resize while nothing listened leaves the value stale: read it afresh on the next use.
    rootWidthValue = undefined;
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
}
