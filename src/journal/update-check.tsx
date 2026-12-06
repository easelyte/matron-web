/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The update prompt. A window left open (the installed app most of all) keeps running the build
 * it loaded. It reads index.html now and then and compares the main bundle it names with the one
 * this page runs; when they differ it offers a reload. It asks on focus, on being shown, and
 * never while hidden.
 */

import React, { useEffect, useState } from "react";

import { useChunkError, dismissErrorSplash } from "./chunk-error";
import { UpdateToast } from "./new/chats/UpdateToast";
import { getLook } from "./look";
import type { ChatsSkin } from "./chats-look";
import { reloadAppVersion } from "./app-worker";
import { appBase } from "./new/shell/routes";

/** Focus and show events closer than this to the last check (or the page load) do not ask again. */
export const UPDATE_CHECK_MIN_GAP_MS = 5 * 60_000;

/** The content hash in a main bundle's name ("/assets/main.1a2b3c4d.js"), in a URL or a page. */
const MAIN_BUNDLE = /\/main\.([0-9a-f]{8,})\.js\b/;

export function mainBundleHash(text: string): string | undefined {
    return MAIN_BUNDLE.exec(text)?.[1];
}

/** The hash of the main bundle this page runs, from its script tag; undefined when it has none. */
export function runningBundleHash(doc: Document = document): string | undefined {
    for (const script of Array.from(doc.scripts)) {
        const hash = script.src ? mainBundleHash(script.src) : undefined;
        if (hash) return hash;
    }
    return undefined;
}

/** The newer main bundle's hash once one is deployed, else undefined. */
export function useNewVersion(): string | undefined {
    const [latest, setLatest] = useState<string>();
    useEffect(() => {
        const running = runningBundleHash();
        if (!running || typeof fetch !== "function") return undefined;
        let lastAt = Date.now();
        let inFlight = false;
        let stopped = false;
        const check = (): void => {
            if (document.hidden || inFlight || Date.now() - lastAt < UPDATE_CHECK_MIN_GAP_MS) return;
            lastAt = Date.now();
            inFlight = true;
            fetch(`${appBase(window.location.pathname)}index.html`, { cache: "no-store", credentials: "same-origin" })
                .then((response) => (response.ok ? response.text() : ""))
                .then((text) => {
                    const deployed = mainBundleHash(text);
                    if (!stopped && deployed && deployed !== running) setLatest(deployed);
                })
                .catch(() => undefined)
                .finally(() => {
                    inFlight = false;
                });
        };
        const onFocus = (): void => check();
        const onVisibility = (): void => check();
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", onFocus);
        return () => {
            stopped = true;
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("focus", onFocus);
        };
    }, []);
    return latest;
}

/** "New version available · Reload": the new Chats look's toast when its skin is given, else a thin banner. */
export function UpdatePrompt({ skin }: { skin?: ChatsSkin }): React.ReactElement | null {
    const latest = useNewVersion();
    const chunkFailed = useChunkError();
    const [dismissed, setDismissed] = useState<string>();
    if ((chunkFailed && getLook("shell") === "new") || !latest || latest === dismissed) return null;
    const reload = (): void => void reloadAppVersion();
    const dismiss = (): void => setDismissed(latest);
    if (skin) return <skin.UpdateToast onReload={reload} onDismiss={dismiss} />;
    return (
        <div className="mj_ConnectionBanner mj_UpdateBanner" role="status">
            <span className="mj_ConnectionBanner_text">New version available</span>
            <button type="button" className="mj_ConnectionBanner_action" onClick={reload}>
                Reload
            </button>
            <button type="button" className="mj_ConnectionBanner_action" onClick={dismiss}>
                Later
            </button>
        </div>
    );
}

/** A failed import can leave the skin unavailable, so this prompt is in the entry bundle. */
export function ChunkUpdatePrompt(): React.ReactElement | null {
    const failed = useChunkError();
    useEffect(() => {
        if (failed) dismissErrorSplash();
    }, [failed]);
    return failed ? <UpdateToast onReload={() => void reloadAppVersion()} /> : null;
}
