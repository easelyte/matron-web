/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
/** Same-journal contacts arrive as bare user names. Keep remote addresses intact. */
export function displayAddress(name: string, serverUrl?: string): string {
    if (!name || name.includes("@") || !serverUrl) return name;
    try {
        return name + "@" + new URL(serverUrl).host;
    } catch {
        return name;
    }
}
