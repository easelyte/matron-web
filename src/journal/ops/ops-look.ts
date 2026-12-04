/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Ops look is a skin over the current Ops page: the same sections, data and calls, with
 * new-look styles scoped under [data-look="new"]. The styles are their own chunk, fetched only
 * when `look.ops` is `new`. Until the chunk is here the page keeps the current look, so it never
 * shows the new attribute without its styles.
 */

import { useEffect, useSyncExternalStore } from "react";

import { useLook } from "../look";

let loaded = false;
let pending: Promise<void> | undefined;
const listeners = new Set<() => void>();

/** Fetches the skin chunk. Safe to call repeatedly; a failed fetch is retried on the next call. */
export function loadOpsSkin(): Promise<void> {
    if (loaded) return Promise.resolve();
    pending ??= import(/* webpackChunkName: "ops-skin" */ "../new/ops/skin").then(
        () => {
            loaded = true;
            for (const listener of listeners) listener();
        },
        (error: unknown) => {
            pending = undefined;
            throw error;
        },
    );
    return pending;
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/**
 * Whether the Ops page shows the new look: `look.ops` is `new` and the skin has loaded. Starts the
 * fetch when the look turns on; a failed fetch is tried again when the network comes back or the
 * tab is shown again.
 */
export function useOpsLook(): boolean {
    const look = useLook("ops");
    const ready = useSyncExternalStore(
        subscribe,
        () => loaded,
        () => false,
    );
    useEffect(() => {
        if (look !== "new" || ready) return;
        const retry = (): void => {
            if (document.visibilityState === "hidden") return;
            void loadOpsSkin().catch(() => undefined);
        };
        retry();
        window.addEventListener("online", retry);
        document.addEventListener("visibilitychange", retry);
        return () => {
            window.removeEventListener("online", retry);
            document.removeEventListener("visibilitychange", retry);
        };
    }, [look, ready]);
    return look === "new" && ready;
}
