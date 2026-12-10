/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The update prompt. A window left open (the installed app most of all) keeps running the build
 * it loaded. It reads index.html now and then and compares the main bundle it names with the one
 * this page runs; when they differ it offers a reload. It asks on resume and
 * never while hidden.
 */

import React, { useEffect, useState } from "react";

import { useChunkError, dismissErrorSplash } from "./chunk-error";
import { UpdateToast } from "./new/chats/UpdateToast";
import { getLook } from "./look";
import type { ChatsSkin } from "./chats-look";
import { reloadAppVersion } from "./app-worker";
import { appBase } from "./new/shell/routes";

/** Coalesce a burst of resume events, not separate visits to the foreground. */
export const UPDATE_CHECK_MIN_GAP_MS = 1000;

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
        let lastAt = -Infinity;
        let active: AbortController | undefined;
        let timer: number | undefined;
        let checkCount = 0;
        // A worker's script URL does not identify its build. Ask once per detected hash,
        // even if an older worker is installing/waiting; Later must not restart this check.
        const requested = new Set<string>();
        const cancel = (): void => {
            window.clearTimeout(timer);
            active?.abort();
            active = undefined;
        };
        const check = (): void => {
            if (document.hidden || active || Date.now() - lastAt < UPDATE_CHECK_MIN_GAP_MS) return;
            lastAt = Date.now();
            const controller = (active = new AbortController());
            timer = window.setTimeout(cancel, 15000);
            // A non-navigation HTML request is outside the shell worker's cache routes.
            // no-store plus a fresh URL also avoids browser/intermediary cached HTML.
            fetch(`${appBase(window.location.pathname)}index.html?build-check=${lastAt}-${++checkCount}`, {
                cache: "no-store",
                credentials: "same-origin",
                signal: controller.signal,
            })
                .then((response) => (response.ok ? response.text() : ""))
                .then((text) => {
                    const deployed = mainBundleHash(text);
                    if (active !== controller || !deployed) return;
                    if (deployed === running) {
                        setLatest(undefined);
                        return;
                    }
                    setLatest(deployed);
                    if (requested.has(deployed)) return;
                    requested.add(deployed);
                    // Prefetch the worker only. Activation and navigation are user-initiated.
                    void navigator.serviceWorker
                        ?.getRegistration()
                        .then((registration) => registration?.update())
                        .catch(() => undefined);
                })
                .catch(() => undefined)
                .finally(() => {
                    if (active === controller) {
                        window.clearTimeout(timer);
                        active = undefined;
                    }
                });
        };
        // A request started before suspension may not settle until long after resume.
        // Forget the gap on hide/pagehide, so even a short trip away gets a fresh check.
        const onHide = (): void => {
            cancel();
            lastAt = -Infinity;
        };
        const onVisibility = (): void => {
            if (document.hidden) onHide();
            else check();
        };
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", check);
        window.addEventListener("pageshow", check);
        window.addEventListener("pagehide", onHide);
        return () => {
            cancel();
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("focus", check);
            window.removeEventListener("pageshow", check);
            window.removeEventListener("pagehide", onHide);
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
