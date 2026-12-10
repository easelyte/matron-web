/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The update prompt. A window left open (the installed app most of all) keeps running the build
 * it loaded. It reads index.html now and then and compares the main bundle it names with the one
 * this page runs; when they differ it reloads an idle installed app or offers a reload. It asks on resume and
 * never while hidden.
 */

import React, { useEffect, useState } from "react";

import { useChunkError, dismissErrorSplash } from "./chunk-error";
import { UpdateToast } from "./new/chats/UpdateToast";
import { getLook } from "./look";
import type { ChatsSkin } from "./chats-look";
import { reloadAppVersion, requestWorkerUpdate, runsInstalled } from "./app-worker";
import { appBase } from "./new/shell/routes";

/** Coalesce a burst of focus events, not separate visits to the foreground. */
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

/** A draft, focused editor (including an empty field/IME), or open sheet owns the page. */
export function idleForUpdate(): boolean {
    return (
        !document.hidden &&
        !document.activeElement?.matches("input, textarea, [contenteditable]") &&
        !document.querySelector('[role="dialog"], [aria-modal="true"]') &&
        !Array.from(document.querySelectorAll("textarea")).some((field) => field.value !== "")
    );
}

/** The newer main bundle's hash once one is deployed, else undefined. */
export function useNewVersion(dismissed?: string): string | undefined {
    const [latest, setLatest] = useState<string>();
    useEffect(() => {
        const running = runningBundleHash();
        if (!running || typeof fetch !== "function") return undefined;
        let lastAt = -Infinity;
        let active: AbortController | undefined;
        let checkCount = 0;
        let stopped = false;
        const check = (resume = false): void => {
            if (document.hidden || active || (!resume && Date.now() - lastAt < UPDATE_CHECK_MIN_GAP_MS)) return;
            lastAt = Date.now();
            const controller = (active = new AbortController());
            // A non-navigation HTML request is outside the shell worker's cache routes.
            // no-store plus a fresh URL also avoids browser/intermediary cached HTML.
            fetch(`${appBase(window.location.pathname)}index.html?build-check=${lastAt}-${++checkCount}`, {
                cache: "no-store",
                credentials: "same-origin",
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
            })
                .then((response) => (response.ok ? response.text() : ""))
                .then((text) => {
                    const deployed = mainBundleHash(text);
                    if (active !== controller || !deployed) return;
                    if (deployed === running) {
                        setLatest(undefined);
                        return;
                    }
                    if (deployed === dismissed) {
                        requestWorkerUpdate();
                        return;
                    }
                    const prompt = (): void => {
                        if (!stopped) setLatest(deployed);
                    };
                    // Download the worker even when the user must decide when to activate it.
                    // reloadAppVersion handles update/activation itself on the idle path.
                    if (runsInstalled(window) && idleForUpdate()) {
                        setLatest(undefined);
                        void reloadAppVersion(window, idleForUpdate, prompt);
                    } else {
                        prompt();
                        requestWorkerUpdate();
                    }
                })
                .catch(() => undefined)
                .finally(() => {
                    if (active === controller) active = undefined;
                });
        };
        const onFocus = (): void => check();
        // A request started before suspension may not settle until long after resume.
        const cancel = (): void => {
            active?.abort();
            active = undefined;
            lastAt = -Infinity;
        };
        const onVisibility = (): void => {
            if (document.hidden) cancel();
            else check(true);
        };
        const onPageShow = (event: PageTransitionEvent): void => check(event.persisted);
        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("focus", onFocus);
        window.addEventListener("pageshow", onPageShow);
        window.addEventListener("pagehide", cancel);
        return () => {
            stopped = true;
            cancel();
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("focus", onFocus);
            window.removeEventListener("pageshow", onPageShow);
            window.removeEventListener("pagehide", cancel);
        };
    }, [dismissed]);
    return latest;
}

/** "New version available · Reload": the new Chats look's toast when its skin is given, else a thin banner. */
export function UpdatePrompt({ skin }: { skin?: ChatsSkin }): React.ReactElement | null {
    const [dismissed, setDismissed] = useState<string>();
    const latest = useNewVersion(dismissed);
    const chunkFailed = useChunkError();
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
