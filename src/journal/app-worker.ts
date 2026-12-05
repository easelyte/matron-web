/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { deleteShellCaches, workerServesPush } from "./shell-sw";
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
