/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { deleteShellCaches, SHELL_CACHE_PREFIX, workerServesPush } from "./shell-sw";
import { pushScope } from "./web-push";

interface AppWorkerEnvironment {
    serviceWorker?: { register(url: string, options: { scope: string }): Promise<unknown> };
    publicPath: string;
    production: boolean;
    /** The page runs as the installed app (see runsInstalled), not in a browser tab. */
    standalone: boolean;
    pageUrl: string;
}

/**
 * Whether the page runs as the installed app rather than in a browser tab: display-mode standalone,
 * or navigator.standalone, which is how Safari on iOS marks a home-screen app.
 */
export function runsInstalled(win: { matchMedia?(query: string): { matches: boolean }; navigator: object }): boolean {
    const iosStandalone = (win.navigator as { standalone?: unknown }).standalone === true;
    return Boolean(win.matchMedia?.("(display-mode: standalone)").matches) || iosStandalone;
}

/**
 * Registers sw.js (the offline app shell and push handlers) once the page has loaded, in the
 * installed app of a production build served from the page's own origin. A browser tab gets no
 * worker from this; turning on web push still registers it there. Browsers offer the install
 * without a worker. It is the same script and scope that web
 * push registers, so the two share one registration. Returns whether it asked to register.
 */
export function registerAppWorker(environment: AppWorkerEnvironment): boolean {
    const scope = pushScope(environment.publicPath);
    if (!environment.production || !environment.standalone || !environment.serviceWorker || scope === null)
        return false;
    const scopeUrl = new URL(scope, environment.pageUrl);
    environment.serviceWorker
        .register(new URL("sw.js", scopeUrl).href, { scope })
        .catch(() => undefined /* No worker means no offline shell; the app works as before. */);
    return true;
}

interface AppWorkerRegistration {
    /** The registration's scope as an absolute URL. */
    scope: string;
    active?: { scriptURL: string } | null;
    pushManager?: { getSubscription(): Promise<unknown> };
    unregister(): Promise<boolean>;
}

/**
 * The page's side of the off switch (OFFLINE_SHELL_OFF=1, see index.tsx): instead of registering
 * sw.js, deletes the shell caches and removes the page's registration, unless web push still uses
 * it (the new sw.js then keeps it as a push-only worker with no caches). The page deletes the caches
 * itself because unregistering does not, and once the registration is gone no worker is left to.
 * `caches` is the window's Cache Storage, undefined where the browser has none.
 */
export async function unregisterAppWorker(
    serviceWorker: { getRegistration(scope: string): Promise<AppWorkerRegistration | undefined> } | undefined,
    publicPath: string,
    caches?: { keys(): Promise<string[]>; delete(name: string): Promise<boolean> },
): Promise<void> {
    const scope = pushScope(publicPath);
    try {
        if (caches) await deleteShellCaches(caches);
    } catch {
        /* Storage refused; a later load tries again. */
    }
    try {
        const registration = scope === null ? undefined : await serviceWorker?.getRegistration(scope);
        // getRegistration matches the longest scope prefix, so it can return a registration of
        // some other app higher up the origin (say "/" when Matron runs at /app/). Only remove ours.
        if (!registration || registration.scope !== new URL(scope!, registration.scope).href) return;
        if (registration.active && (await workerServesPush(registration.active.scriptURL, registration))) return;
        await registration.unregister();
    } catch {
        /* The browser refused; the new sw.js removes itself on activate anyway. */
    }
}

/** A reload is a page-wide operation, shared by the normal and chunk-error prompts. */
const reloading = new WeakSet<Window>();

// The signed-in app supplies a synchronous draft flush, including inactive conversations.
let prepareDrafts = (_automatic: boolean): boolean => true;
export function setReloadDraftGuard(guard: (automatic: boolean) => boolean): () => void {
    prepareDrafts = guard;
    return () => {
        prepareDrafts = () => true;
    };
}

export function requestWorkerUpdate(win: Window = window): void {
    void win.navigator.serviceWorker
        ?.getRegistration()
        .then((reg) => reg?.update())
        .catch(() => undefined);
}

export async function reloadAppVersion(
    win: Window = window,
    idle?: () => boolean,
    onDeferred?: () => void,
): Promise<void> {
    if (reloading.has(win)) return;
    const permitted = (): boolean => {
        if (idle && !idle()) return false;
        if (prepareDrafts(Boolean(idle))) return true;
        if (!idle) win.alert("Reload postponed: a draft could not be saved. Send or copy it before reloading.");
        return false;
    };
    if (!permitted()) {
        onDeferred?.();
        // Still ask for the worker if the automatic reload was blocked by an unsaved draft.
        if (idle) requestWorkerUpdate(win);
        return;
    }
    reloading.add(win);
    const workers = win.navigator.serviceWorker;
    const previous = workers?.controller;
    if (!previous) {
        if (idle) requestWorkerUpdate(win);
        win.location.reload();
        return;
    }

    // Identify the running shell by its main entry, not by the waiting worker's cache name.
    const main = Array.from(win.document.scripts).find((script) => /\/main\.[0-9a-f]{8,}\.js\b/.test(script.src));
    const mainFile = main && new URL(main.src).pathname.split("/").pop();
    let finished = false;
    let timer: number | undefined;
    let installing: ServiceWorker | null = null;
    let registration: ServiceWorkerRegistration | undefined;
    const cleanup = (): void => {
        win.clearTimeout(timer);
        workers.removeEventListener("controllerchange", changed);
        installing?.removeEventListener("statechange", advance);
        registration?.removeEventListener("updatefound", advance);
    };
    const defer = (): void => {
        finished = true;
        cleanup();
        reloading.delete(win);
        onDeferred?.();
    };
    const reload = (): void => {
        if (finished) return;
        // The user may have started typing while the new worker was installing.
        if (!permitted()) {
            defer();
            return;
        }
        finished = true;
        cleanup();
        win.location.reload();
    };
    const changed = (): void => {
        if (workers.controller && workers.controller !== previous) reload();
    };
    const advance = (): void => {
        if (finished || !registration) return;
        if (
            installing?.state === "redundant" &&
            !registration.waiting &&
            !registration.installing &&
            timer === undefined
        ) {
            defer();
            return;
        }
        if (registration.waiting) {
            if (idle && !permitted()) {
                defer();
                return;
            }
            registration.waiting.postMessage({ type: "SKIP_WAITING" });
        } else if (registration.installing !== installing) {
            installing?.removeEventListener("statechange", advance);
            installing = registration.installing;
            installing?.addEventListener("statechange", advance);
        }
    };

    workers.addEventListener("controllerchange", changed);
    // WebKit standalone can lose the controllerchange event. Remove only Matron's shell caches
    // before reloading; retain the registration (and its push subscription).
    if ((win.navigator as Navigator & { standalone?: boolean }).standalone === true) {
        timer = win.setTimeout(async () => {
            if (!permitted()) {
                defer();
                return;
            }
            try {
                if (win.caches && registration && mainFile) {
                    const names = await win.caches.keys();
                    await Promise.all(
                        names
                            .filter((name) => name.startsWith(SHELL_CACHE_PREFIX))
                            .map(async (name) => {
                                const cache = await win.caches.open(name);
                                const page = await cache.match(registration!.scope);
                                if (page && (await page.text()).includes(mainFile)) await win.caches.delete(name);
                            }),
                    );
                }
            } catch {
                /* Cache storage may be unavailable. */
            }
            reload();
        }, 3000);
    }
    try {
        registration = await workers.getRegistration();
        if (finished) return;
        if (!registration) {
            reload();
            return;
        }
        registration.addEventListener("updatefound", advance);
        // The automatic path must ask for the current deployment even if another worker
        // is already waiting/installing. Manual reloads keep their existing single-click flow.
        if (idle && (registration.waiting || registration.installing)) {
            void registration.update().catch(() => undefined);
        }
        advance();
        // A waiting worker is already the update we need. Otherwise check for a deployment,
        // including one whose index changed before the browser noticed sw.js.
        if (!registration.waiting && !registration.installing) {
            await registration.update();
            if (finished) return;
            advance();
            // Another window may already have activated the update, or only HTML changed.
            if (
                !registration.waiting &&
                !registration.installing &&
                !installing &&
                registration.active === previous &&
                registration.active.state === "activated" &&
                timer === undefined
            )
                reload();
        }
    } catch {
        // A transient network error should allow the user to retry.
        if (!finished && timer === undefined) defer();
    }
}
