/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useSyncExternalStore } from "react";
import { dismissBootSplash } from "./boot-splash";

let failed = false;
const listeners = new Set<() => void>();

export function reportChunkError(error: unknown): void {
    if (
        !/ChunkLoadError|Loading (?:CSS )?chunk .*failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
            String(error),
        )
    )
        return;
    if (navigator.onLine === false || failed) return;
    failed = true;
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useChunkError(): boolean {
    return useSyncExternalStore(
        subscribe,
        () => failed,
        () => false,
    );
}

export function dismissErrorSplash(): void {
    dismissBootSplash();
}
