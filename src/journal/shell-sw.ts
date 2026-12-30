/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The offline app shell. The worker keeps only the app's own static files: the page and the
 * hashed bundles of this build. Everything else (journal and API calls, config.json, other
 * origins, any POST) never reaches the cache and goes to the network untouched. The worker does
 * no work of its own: it runs only when the page fetches, so it adds no timers or wakeups.
 */

/** Cache names start with this; a new build's name differs, and the old caches are dropped on activate. */
export const SHELL_CACHE_PREFIX = "matron-shell-";

export type ShellRequestKind = "page" | "asset" | null;

/**
 * How the worker treats a request: "page" for a navigation inside the app (network first, the
 * cached page when offline), "asset" for a hashed bundle file (cache first), null for everything
 * else, which the worker leaves alone.
 */
export function shellRequestKind(
    request: { url: string; method: string; mode?: string },
    scopeUrl: string,
): ShellRequestKind {
    if (request.method !== "GET") return null;
    let url: URL;
    let scope: URL;
    try {
        url = new URL(request.url);
        scope = new URL(scopeUrl);
    } catch {
        return null;
    }
    if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return null;
    const path = url.pathname.slice(scope.pathname.length);
    if (/^(?:journal|api)(?:\/|$)/.test(path)) return null;
    if (request.mode === "navigate") return "page";
    if (url.search === "" && /^assets\/[^/]+\.[0-9a-f]{8}\.(?:js|mjs|css|woff2?|ttf|png|svg|gif|jpe?g)$/.test(path))
        return "asset";
    return null;
}

interface CacheLike {
    match(request: unknown): Promise<unknown>;
    put(request: unknown, response: unknown): Promise<void>;
}

interface ResponseLike {
    ok: boolean;
    type?: string;
    clone(): ResponseLike;
}

interface FetchEventLike {
    request: { url: string; method: string; mode?: string };
    respondWith(response: Promise<unknown>): void;
    waitUntil?(promise: Promise<unknown>): void;
}

export interface ShellWorkerScope {
    registration: { scope: string };
    caches: {
        open(name: string): Promise<CacheLike>;
        keys(): Promise<string[]>;
        delete(name: string): Promise<boolean>;
    };
    fetch(request: unknown, init?: { cache?: "reload" }): Promise<ResponseLike>;
    addEventListener(type: string, listener: (event: never) => void): void;
}

/**
 * `shell` lists the files to keep from install on, relative to the scope: "./" (the page) and the
 * entry bundles. `build` names this build; it is part of the cache name.
 */
export function installShellHandlers(scope: ShellWorkerScope, shell: readonly string[], build: string): void {
    const cacheName = SHELL_CACHE_PREFIX + build;
    const pageUrl = new URL("./", scope.registration.scope).href;

    scope.addEventListener("install", (event: { waitUntil(promise: Promise<unknown>): void }) => {
        // Fetch past the HTTP cache: a page the server lets browsers keep for long would otherwise
        // be stored as the offline shell even after a new build is deployed.
        event.waitUntil(
            (async () => {
                const cache = await scope.caches.open(cacheName);
                const fetched = await Promise.all(
                    shell.map(async (path) => {
                        const url = new URL(path, scope.registration.scope).href;
                        // Reuse the document's preload for content-hashed fonts.
                        const response = await scope.fetch(
                            url,
                            /\.[0-9a-f]{8}\.woff2$/.test(path)
                                ? undefined
                                : {
                                      cache: "reload",
                                  },
                        );
                        if (!response.ok) throw new Error(`Shell file ${url} could not be fetched`);
                        return [url, response] as const;
                    }),
                );
                for (const [url, response] of fetched) await cache.put(url, response);
            })(),
        );
    });

    scope.addEventListener("activate", (event: { waitUntil(promise: Promise<unknown>): void }) => {
        event.waitUntil(
            scope.caches
                .keys()
                .then((names) =>
                    Promise.all(
                        names
                            .filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== cacheName)
                            .map((name) => scope.caches.delete(name)),
                    ),
                ),
        );
    });

    scope.addEventListener("fetch", (event: FetchEventLike) => {
        const kind = shellRequestKind(event.request, scope.registration.scope);
        if (kind === "page") {
            event.respondWith(
                scope.fetch(event.request, { cache: "reload" }).catch(async (error: unknown) => {
                    const cache = await scope.caches.open(cacheName);
                    const page = await cache.match(pageUrl);
                    if (page) return page;
                    throw error;
                }),
            );
        } else if (kind === "asset") {
            event.respondWith(
                (async () => {
                    const cache = await scope.caches.open(cacheName);
                    const hit = await cache.match(event.request);
                    if (hit) return hit;
                    const response = await scope.fetch(event.request);
                    if (response.ok && response.type === "basic") {
                        try {
                            await cache.put(event.request, response.clone());
                        } catch {
                            /* Storage is full or refused the write: serve the file uncached. */
                        }
                    }
                    return response;
                })(),
            );
        }
    });
}

export interface ShellOffWorkerScope {
    /** The worker script's own URL; web push registers it as sw.js?push while the shell is off. */
    location: { href: string };
    registration: {
        unregister(): Promise<boolean>;
        pushManager: { getSubscription(): Promise<unknown> };
    };
    caches: { keys(): Promise<string[]>; delete(name: string): Promise<boolean> };
    skipWaiting(): Promise<void>;
    addEventListener(type: string, listener: (event: never) => void): void;
}

/** Whether web push still needs this registration: a live subscription, or push registered it. */
export async function workerServesPush(
    scriptUrl: string,
    registration: { pushManager?: { getSubscription(): Promise<unknown> } },
): Promise<boolean> {
    if (new URL(scriptUrl).searchParams.has("push")) return true;
    try {
        return Boolean(await registration.pushManager?.getSubscription());
    } catch {
        return false;
    }
}

/** Deletes the caches the shell made (named with SHELL_CACHE_PREFIX) and leaves any other cache alone. */
export async function deleteShellCaches(caches: {
    keys(): Promise<string[]>;
    delete(name: string): Promise<boolean>;
}): Promise<void> {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX)).map((name) => caches.delete(name)));
}

/**
 * The off switch (OFFLINE_SHELL_OFF=1 at build time, see webpack.config.mjs). This worker replaces
 * the shell worker as soon as it installs, deletes the shell's caches (no other cache) and has no fetch
 * handler, so nothing is served from a cache. It then unregisters itself unless web push still
 * uses the registration, in which case it stays as a push-only worker. Open pages are not
 * reloaded: without a fetch handler, their requests already go straight to the network.
 */
export function installShellOffHandlers(scope: ShellOffWorkerScope): void {
    scope.addEventListener("install", (event: { waitUntil(promise: Promise<unknown>): void }) =>
        event.waitUntil(scope.skipWaiting()),
    );
    scope.addEventListener("activate", (event: { waitUntil(promise: Promise<unknown>): void }) =>
        event.waitUntil(
            (async () => {
                await deleteShellCaches(scope.caches);
                if (!(await workerServesPush(scope.location.href, scope.registration)))
                    await scope.registration.unregister();
            })(),
        ),
    );
}
