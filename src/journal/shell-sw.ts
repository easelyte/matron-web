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
    addAll(requests: string[]): Promise<void>;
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
    fetch(request: unknown): Promise<ResponseLike>;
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
        event.waitUntil(
            scope.caches
                .open(cacheName)
                .then((cache) => cache.addAll(shell.map((path) => new URL(path, scope.registration.scope).href))),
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
                scope.fetch(event.request).catch(async (error: unknown) => {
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
                    if (response.ok && response.type === "basic") await cache.put(event.request, response.clone());
                    return response;
                })(),
            );
        }
    });
}
