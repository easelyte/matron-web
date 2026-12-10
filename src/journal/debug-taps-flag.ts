/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export function debugTapsEnabled(search: string, storage?: Pick<Storage, "getItem" | "setItem">): boolean {
    const requested = new URLSearchParams(search).get("debugTaps") === "1";
    try {
        storage ??= localStorage;
        if (requested) storage.setItem("matron.debugTaps", "1");
        return requested || storage.getItem("matron.debugTaps") === "1";
    } catch {
        // An explicit URL opt-in works even when storage is unavailable.
        return requested;
    }
}
