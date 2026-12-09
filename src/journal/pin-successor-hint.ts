/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useSyncExternalStore } from "react";

import type { Session } from "./types";

// Default for accounts without a saved preference.
export const PIN_SUCCESSOR_HINT_DEFAULT = false;

const listeners = new Set<() => void>();
const overrides = new Map<string, boolean>();

function preferenceKey(session: Session): string {
    return `matron.pinSuccessorHint:${encodeURIComponent(session.serverUrl)}:${session.userId}`;
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    const onStorage = (event: StorageEvent): void => {
        if (event.key === null) overrides.clear();
        else overrides.delete(event.key);
        listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", onStorage);
    };
}

/** A local preference, shared by Settings and the sidebar for the signed-in account. */
export function usePinSuccessorHint(session: Session | undefined): [boolean, (value: boolean) => void] {
    const key = session ? preferenceKey(session) : null;
    const snapshot = (): boolean => {
        if (!key) return PIN_SUCCESSOR_HINT_DEFAULT;
        const override = overrides.get(key);
        if (override !== undefined) return override;
        try {
            const stored = localStorage.getItem(key);
            if (stored === "true" || stored === "false") return stored === "true";
        } catch {
            // Storage may be unavailable.
        }
        return PIN_SUCCESSOR_HINT_DEFAULT;
    };
    const value = useSyncExternalStore(subscribe, snapshot, () => PIN_SUCCESSOR_HINT_DEFAULT);
    return [
        value,
        (next) => {
            if (!key) return;
            try {
                localStorage.setItem(key, String(next));
                overrides.delete(key);
            } catch {
                // Keep the preference working in this tab even without storage.
                overrides.set(key, next);
            }
            for (const listener of listeners) listener();
        },
    ];
}
