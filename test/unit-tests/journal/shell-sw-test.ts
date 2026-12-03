/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import manifest from "../../../res/manifest.json";
import { registerAppWorker } from "../../../src/journal/app-worker";
import {
    SHELL_CACHE_PREFIX,
    installShellHandlers,
    shellRequestKind,
    type ShellWorkerScope,
} from "../../../src/journal/shell-sw";

const scopeUrl = "https://example.com/app/";
const get = (url: string, mode = "cors") => ({ url, method: "GET", mode });

describe("shellRequestKind", () => {
    it("serves app navigations as the page and hashed bundles as assets", () => {
        expect(shellRequestKind(get(scopeUrl, "navigate"), scopeUrl)).toBe("page");
        expect(shellRequestKind(get(scopeUrl + "u/someone/12", "navigate"), scopeUrl)).toBe("page");
        expect(shellRequestKind(get(scopeUrl + "assets/main.0123abcd.js"), scopeUrl)).toBe("asset");
        expect(shellRequestKind(get(scopeUrl + "assets/inter-latin-400-normal.eca1e215.woff2"), scopeUrl)).toBe(
            "asset",
        );
    });

    it("never handles journal, API, config or foreign requests", () => {
        for (const url of [
            scopeUrl + "journal/convos",
            scopeUrl + "journal",
            scopeUrl + "api/items",
            scopeUrl + "config.json",
            scopeUrl + "version",
            scopeUrl + "sw.js",
            scopeUrl + "assets/main.js",
            scopeUrl + "assets/main.0123abcd.js?x=1",
            "https://example.com/other/assets/main.0123abcd.js",
            "https://journal.example.org/assets/main.0123abcd.js",
        ])
            expect(shellRequestKind(get(url), scopeUrl)).toBeNull();
        expect(shellRequestKind(get(scopeUrl + "journal/u/x", "navigate"), scopeUrl)).toBeNull();
        expect(shellRequestKind({ url: scopeUrl + "assets/main.0123abcd.js", method: "POST" }, scopeUrl)).toBeNull();
        expect(shellRequestKind(get("not a url"), scopeUrl)).toBeNull();
    });
});

function fakeWorker(network: (url: string) => Promise<{ ok: boolean; type: string; body: string }>) {
    const stores = new Map<string, Map<string, unknown>>();
    const listeners = new Map<string, (event: never) => void>();
    const keyOf = (request: unknown) => (typeof request === "string" ? request : (request as { url: string }).url);
    const response = (r: { ok: boolean; type: string; body: string }) => ({ ...r, clone: () => response(r) });
    const scope: ShellWorkerScope = {
        registration: { scope: scopeUrl },
        caches: {
            open: async (name) => {
                const store = stores.get(name) ?? new Map<string, unknown>();
                stores.set(name, store);
                return {
                    match: async (request) => store.get(keyOf(request)),
                    put: async (request, value) => void store.set(keyOf(request), value),
                    addAll: async (urls) => {
                        for (const url of urls) store.set(url, response(await network(url)));
                    },
                };
            },
            keys: async () => [...stores.keys()],
            delete: async (name) => stores.delete(name),
        },
        fetch: async (request) => response(await network(keyOf(request))),
        addEventListener: (type, listener) => void listeners.set(type, listener),
    };
    const fire = async (type: string, event: Record<string, unknown>) => {
        let pending: Promise<unknown> | undefined;
        let responded: Promise<unknown> | undefined;
        listeners.get(type)?.({
            ...event,
            waitUntil: (p: Promise<unknown>) => (pending = p),
            respondWith: (p: Promise<unknown>) => (responded = p),
        } as never);
        await pending;
        return responded;
    };
    return { scope, stores, fire };
}

describe("installShellHandlers", () => {
    it("precaches the shell, serves the page offline and drops older builds", async () => {
        let online = true;
        const network = jest.fn(async (url: string) => {
            if (!online) throw new TypeError("offline");
            return { ok: true, type: "basic", body: url };
        });
        const { scope, stores, fire } = fakeWorker(network);
        await scope.caches.open(SHELL_CACHE_PREFIX + "old");
        await scope.caches.open("someone-elses-cache");
        installShellHandlers(scope, ["./", "assets/main.0123abcd.js"], "new");

        await fire("install", {});
        expect([...stores.get(SHELL_CACHE_PREFIX + "new")!.keys()]).toEqual([
            scopeUrl,
            scopeUrl + "assets/main.0123abcd.js",
        ]);
        await fire("activate", {});
        expect([...stores.keys()].sort()).toEqual([SHELL_CACHE_PREFIX + "new", "someone-elses-cache"]);

        online = false;
        const page = (await fire("fetch", { request: get(scopeUrl + "u/someone", "navigate") })) as { body: string };
        expect(page.body).toBe(scopeUrl);
        const asset = (await fire("fetch", { request: get(scopeUrl + "assets/main.0123abcd.js") })) as {
            body: string;
        };
        expect(asset.body).toBe(scopeUrl + "assets/main.0123abcd.js");
    });

    it("leaves API and journal requests to the network and caches nothing for them", async () => {
        const { scope, stores, fire } = fakeWorker(async (url) => ({ ok: true, type: "basic", body: url }));
        installShellHandlers(scope, [], "b");
        for (const url of [scopeUrl + "journal/convos", scopeUrl + "api/x", scopeUrl + "config.json"])
            expect(await fire("fetch", { request: get(url) })).toBeUndefined();
        expect(stores.size).toBe(0);
    });

    it("caches a lazy bundle on first fetch, but not an error response", async () => {
        const { scope, stores, fire } = fakeWorker(async (url) => ({
            ok: !url.includes("missing"),
            type: "basic",
            body: url,
        }));
        installShellHandlers(scope, [], "b");
        await fire("fetch", { request: get(scopeUrl + "assets/lazy.0123abcd.js") });
        await fire("fetch", { request: get(scopeUrl + "assets/missing.0123abcd.js") });
        expect([...stores.get(SHELL_CACHE_PREFIX + "b")!.keys()]).toEqual([scopeUrl + "assets/lazy.0123abcd.js"]);
    });
});

describe("registerAppWorker", () => {
    const base = { publicPath: "/app/", production: true, pageUrl: "https://example.com/app/u/x" };

    it("registers sw.js at the app scope in production", () => {
        const register = jest.fn(async () => undefined);
        expect(registerAppWorker({ ...base, serviceWorker: { register } })).toBe(true);
        expect(register).toHaveBeenCalledWith("https://example.com/app/sw.js", { scope: "/app/" });
    });

    it("does nothing in development, without workers, or for assets on another origin", () => {
        const register = jest.fn(async () => undefined);
        expect(registerAppWorker({ ...base, production: false, serviceWorker: { register } })).toBe(false);
        expect(registerAppWorker({ ...base, serviceWorker: undefined })).toBe(false);
        expect(
            registerAppWorker({ ...base, publicPath: "https://cdn.example.net/", serviceWorker: { register } }),
        ).toBe(false);
        expect(register).not.toHaveBeenCalled();
    });
});

describe("web app manifest", () => {
    it("has what browsers need to install the app", () => {
        expect(manifest).toMatchObject({ display: "standalone", start_url: "./", scope: "./", id: "./" });
        expect(manifest.name).toBeTruthy();
        expect(manifest.short_name).toBeTruthy();
        expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
        const icons = manifest.icons as Array<{ src: string; sizes: string; type: string; purpose?: string }>;
        for (const size of ["192x192", "512x512"]) {
            expect(icons.some((i) => i.sizes === size && i.type === "image/png" && !i.purpose)).toBe(true);
            expect(icons.some((i) => i.sizes === size && i.purpose === "maskable")).toBe(true);
        }
        for (const icon of icons) expect(icon.src.startsWith("/")).toBe(false);
    });
});
