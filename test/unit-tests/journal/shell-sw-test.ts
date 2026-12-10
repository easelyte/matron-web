/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import manifest from "../../../res/manifest.json";
import {
    registerAppWorker,
    reloadAppVersion,
    setReloadDraftGuard,
    runsInstalled,
    unregisterAppWorker,
} from "../../../src/journal/app-worker";
import {
    SHELL_CACHE_PREFIX,
    installShellHandlers,
    installShellOffHandlers,
    shellRequestKind,
    type ShellOffWorkerScope,
    type ShellWorkerScope,
} from "../../../src/journal/shell-sw";

const scopeUrl = "https://example.com/app/";
const get = (url: string, mode = "cors") => ({ url, method: "GET", mode });

describe("shellRequestKind", () => {
    it("serves app navigations as the page and hashed bundles as assets", () => {
        expect(shellRequestKind(get(scopeUrl, "navigate"), scopeUrl)).toBe("page");
        expect(shellRequestKind(get(scopeUrl + "index.html?build-check=123", "cors"), scopeUrl)).toBeNull();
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

function fakeWorker(
    network: (url: string, init?: { cache?: string }) => Promise<{ ok: boolean; type: string; body: string }>,
) {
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
                };
            },
            keys: async () => [...stores.keys()],
            delete: async (name) => stores.delete(name),
        },
        fetch: async (request, init) => response(await network(keyOf(request), init)),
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

    it("fetches the shell past the HTTP cache, and fails the install if a file is missing", async () => {
        const network = jest.fn(async (url: string, _init?: { cache?: string }) => ({
            ok: !url.includes("gone"),
            type: "basic",
            body: url,
        }));
        const { scope, stores, fire } = fakeWorker(network);
        installShellHandlers(scope, ["./", "assets/main.0123abcd.js"], "a");
        await fire("install", {});
        expect(network.mock.calls).toEqual([
            [scopeUrl, { cache: "reload" }],
            [scopeUrl + "assets/main.0123abcd.js", { cache: "reload" }],
        ]);

        installShellHandlers(scope, ["./", "assets/gone.0123abcd.js"], "b");
        await expect(fire("install", {})).rejects.toThrow("could not be fetched");
        expect(stores.get(SHELL_CACHE_PREFIX + "b")?.size ?? 0).toBe(0);
    });

    it("bypasses the browser HTTP cache when navigating", async () => {
        const network = jest.fn(async (_url: string, _init?: { cache?: string }) => ({
            ok: true,
            type: "basic",
            body: "fresh",
        }));
        const { scope, fire } = fakeWorker(network);
        installShellHandlers(scope, [], "new");
        await fire("fetch", { request: get(scopeUrl, "navigate") });
        expect(network).toHaveBeenCalledWith(scopeUrl, { cache: "reload" });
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

    it("still serves a fetched bundle when the cache write fails", async () => {
        const { scope, fire } = fakeWorker(async (url) => ({ ok: true, type: "basic", body: url }));
        const open = scope.caches.open;
        scope.caches.open = async (name) => ({
            ...(await open(name)),
            put: async () => {
                throw new DOMException("full", "QuotaExceededError");
            },
        });
        installShellHandlers(scope, [], "b");
        const asset = (await fire("fetch", { request: get(scopeUrl + "assets/lazy.0123abcd.js") })) as {
            body: string;
        };
        expect(asset.body).toBe(scopeUrl + "assets/lazy.0123abcd.js");
    });
});

describe("installShellOffHandlers", () => {
    function offWorker(scriptUrl: string, subscription: unknown) {
        const stores = new Set([SHELL_CACHE_PREFIX + "a", SHELL_CACHE_PREFIX + "b", "other"]);
        const listeners = new Map<string, (event: never) => void>();
        const scope: ShellOffWorkerScope = {
            location: { href: scriptUrl },
            registration: {
                unregister: jest.fn(async () => true),
                pushManager: { getSubscription: jest.fn(async () => subscription) },
            },
            caches: { keys: async () => [...stores], delete: async (name) => stores.delete(name) },
            skipWaiting: jest.fn(async () => undefined),
            addEventListener: (type, listener) => void listeners.set(type, listener),
        };
        const fire = async (type: string) => {
            let pending: Promise<unknown> | undefined;
            listeners.get(type)?.({ waitUntil: (p: Promise<unknown>) => (pending = p) } as never);
            await pending;
        };
        installShellOffHandlers(scope);
        return { scope, stores, listeners, fire };
    }

    it("takes over at once, deletes the shell caches and unregisters, with no fetch handler", async () => {
        const { scope, stores, listeners, fire } = offWorker(scopeUrl + "sw.js", null);
        expect(listeners.has("fetch")).toBe(false);
        await fire("install");
        expect(scope.skipWaiting).toHaveBeenCalled();
        await fire("activate");
        expect([...stores]).toEqual(["other"]);
        expect(scope.registration.unregister).toHaveBeenCalledTimes(1);
    });

    it("clears the caches but keeps the registration while web push uses it", async () => {
        for (const [scriptUrl, subscription] of [
            [scopeUrl + "sw.js", { endpoint: "https://push.example.com/x" }],
            [scopeUrl + "sw.js?push", null],
        ] as const) {
            const { scope, stores, fire } = offWorker(scriptUrl, subscription);
            await fire("activate");
            expect([...stores]).toEqual(["other"]);
            expect(scope.registration.unregister).not.toHaveBeenCalled();
        }
    });
});

describe("registerAppWorker", () => {
    const base = { publicPath: "/app/", production: true, standalone: true, pageUrl: "https://example.com/app/u/x" };

    it("registers sw.js at the app scope in the installed app", () => {
        const register = jest.fn(async () => undefined);
        expect(registerAppWorker({ ...base, serviceWorker: { register } })).toBe(true);
        expect(register).toHaveBeenCalledWith("https://example.com/app/sw.js", { scope: "/app/" });
    });

    it("does nothing in a browser tab, in development, without workers, or for assets on another origin", () => {
        const register = jest.fn(async () => undefined);
        expect(registerAppWorker({ ...base, standalone: false, serviceWorker: { register } })).toBe(false);
        expect(registerAppWorker({ ...base, production: false, serviceWorker: { register } })).toBe(false);
        expect(registerAppWorker({ ...base, serviceWorker: undefined })).toBe(false);
        expect(
            registerAppWorker({ ...base, publicPath: "https://cdn.example.net/", serviceWorker: { register } }),
        ).toBe(false);
        expect(register).not.toHaveBeenCalled();
    });
});

describe("runsInstalled", () => {
    const media = (mode: string) => (query: string) => ({ matches: query === `(display-mode: ${mode})` });

    it("is true for display-mode standalone or for navigator.standalone on iOS", () => {
        expect(runsInstalled({ matchMedia: media("standalone"), navigator: {} })).toBe(true);
        expect(runsInstalled({ matchMedia: media("browser"), navigator: { standalone: true } })).toBe(true);
        expect(runsInstalled({ navigator: { standalone: true } })).toBe(true);
    });

    it("is false in a browser tab", () => {
        expect(runsInstalled({ matchMedia: media("browser"), navigator: { standalone: false } })).toBe(false);
        expect(runsInstalled({ matchMedia: media("browser"), navigator: {} })).toBe(false);
        expect(runsInstalled({ navigator: {} })).toBe(false);
    });

    it("decides whether the page registers the worker", () => {
        const base = { publicPath: "/", production: true, pageUrl: "https://example.com/" };
        for (const [win, registers] of [
            [{ matchMedia: media("browser"), navigator: { standalone: true } }, true],
            [{ matchMedia: media("browser"), navigator: { standalone: false } }, false],
            [{ matchMedia: media("browser"), navigator: {} }, false],
        ] as const) {
            const register = jest.fn(async () => undefined);
            expect(registerAppWorker({ ...base, standalone: runsInstalled(win), serviceWorker: { register } })).toBe(
                registers,
            );
            expect(register).toHaveBeenCalledTimes(registers ? 1 : 0);
        }
    });
});

describe("unregisterAppWorker (the off switch, page side)", () => {
    function worker(registration?: { scriptURL: string; subscription: unknown; scope?: string }) {
        const unregister = jest.fn(async () => true);
        const found = registration && {
            scope: registration.scope ?? "https://example.com/app/",
            active: { scriptURL: registration.scriptURL },
            pushManager: { getSubscription: async () => registration.subscription },
            unregister,
        };
        const getRegistration = jest.fn(async (_scope: string) => found);
        return { serviceWorker: { getRegistration }, getRegistration, unregister };
    }

    it("removes the page's registration", async () => {
        const w = worker({ scriptURL: "https://example.com/app/sw.js", subscription: null });
        await unregisterAppWorker(w.serviceWorker, "/app/");
        expect(w.getRegistration).toHaveBeenCalledWith("/app/");
        expect(w.unregister).toHaveBeenCalledTimes(1);
    });

    it("leaves alone another app's registration higher up the origin", async () => {
        const w = worker({ scriptURL: "https://example.com/sw.js", subscription: null, scope: "https://example.com/" });
        await unregisterAppWorker(w.serviceWorker, "/app/");
        expect(w.getRegistration).toHaveBeenCalledWith("/app/");
        expect(w.unregister).not.toHaveBeenCalled();
    });

    it("keeps a registration web push uses", async () => {
        for (const registration of [
            { scriptURL: "https://example.com/app/sw.js", subscription: { endpoint: "x" } },
            { scriptURL: "https://example.com/app/sw.js?push", subscription: null },
        ]) {
            const w = worker(registration);
            await unregisterAppWorker(w.serviceWorker, "/app/");
            expect(w.unregister).not.toHaveBeenCalled();
        }
    });

    it("deletes the shell caches, and only those, with or without a registration", async () => {
        for (const w of [worker({ scriptURL: "https://example.com/app/sw.js", subscription: null }), worker()]) {
            const stores = new Set([SHELL_CACHE_PREFIX + "a", "other"]);
            const caches = { keys: async () => [...stores], delete: async (name: string) => stores.delete(name) };
            await unregisterAppWorker(w.serviceWorker, "/app/", caches);
            expect([...stores]).toEqual(["other"]);
        }
        const refused = worker({ scriptURL: "https://example.com/app/sw.js", subscription: null });
        const broken = { keys: async () => Promise.reject(new Error("refused")), delete: async () => false };
        await expect(unregisterAppWorker(refused.serviceWorker, "/app/", broken)).resolves.toBeUndefined();
        expect(refused.unregister).toHaveBeenCalledTimes(1);
    });

    it("copes with no registration, no worker support, a refusal or assets on another origin", async () => {
        await expect(unregisterAppWorker(worker().serviceWorker, "/app/")).resolves.toBeUndefined();
        await expect(unregisterAppWorker(undefined, "/app/")).resolves.toBeUndefined();
        const refused = worker({ scriptURL: "https://example.com/app/sw.js", subscription: null });
        refused.unregister.mockRejectedValueOnce(new Error("refused"));
        await expect(unregisterAppWorker(refused.serviceWorker, "/app/")).resolves.toBeUndefined();
        const foreign = worker({ scriptURL: "https://example.com/app/sw.js", subscription: null });
        await unregisterAppWorker(foreign.serviceWorker, "https://cdn.example.net/");
        expect(foreign.getRegistration).not.toHaveBeenCalled();
    });
});

describe("web app manifest", () => {
    it("has what browsers need to install the app", () => {
        expect(manifest).toMatchObject({ display: "standalone", start_url: "index.html", scope: "./", id: "./" });
        expect(manifest.name).toBeTruthy();
        expect(manifest.short_name).toBeTruthy();
        expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
        const icons = manifest.icons as Array<{ src: string; sizes: string; type: string; purpose?: string }>;
        for (const size of ["192x192", "512x512"]) {
            expect(icons.some((i) => i.sizes === size && i.type === "image/png" && !i.purpose)).toBe(true);
            expect(icons.some((i) => i.sizes === size && i.purpose === "maskable")).toBe(true);
        }
        for (const icon of icons) expect(icon.src).toMatch(/^\/?icons\//);
    });
});

describe("reloadAppVersion", () => {
    function page(standalone = false) {
        const waiting = { postMessage: jest.fn() };
        const registration = Object.assign(new EventTarget(), {
            scope: scopeUrl,
            waiting,
            installing: null,
            update: jest.fn(async () => undefined),
        });
        const controller = {};
        const workers = Object.assign(new EventTarget(), {
            controller,
            getRegistration: jest.fn(async () => registration),
        });
        const reload = jest.fn();
        const caches = {
            keys: jest.fn(async () => ["matron-shell-old", "matron-shell-new", "other"]),
            open: jest.fn(async (name: string) => ({
                match: async () => ({
                    text: async () =>
                        name === "matron-shell-old" ? "assets/main.0123abcd.js" : "assets/main.1234abcd.js",
                }),
            })),
            delete: jest.fn(async () => true),
        };
        const win = {
            alert: jest.fn(),
            navigator: { serviceWorker: workers, standalone },
            location: { reload },
            document: { scripts: [{ src: scopeUrl + "assets/main.0123abcd.js" }] },
            caches,
            setTimeout: window.setTimeout.bind(window),
            clearTimeout: window.clearTimeout.bind(window),
        } as unknown as Window;
        return { win, workers, waiting, reload, caches, registration };
    }

    it("messages the waiting worker and reloads once only when the controller changes", async () => {
        const { win, workers, waiting, reload } = page();
        await reloadAppVersion(win);
        await reloadAppVersion(win);
        expect(waiting.postMessage).toHaveBeenCalledTimes(1);
        expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
        workers.dispatchEvent(new Event("controllerchange"));
        expect(reload).not.toHaveBeenCalled();
        workers.controller = {};
        workers.dispatchEvent(new Event("controllerchange"));
        workers.dispatchEvent(new Event("controllerchange"));
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("does not reload over a draft typed while the new worker activates", async () => {
        const { win, workers, reload } = page();
        let idle = true;
        const deferred = jest.fn();
        await reloadAppVersion(win, () => idle, deferred);
        idle = false;
        workers.controller = {};
        workers.dispatchEvent(new Event("controllerchange"));
        expect(reload).not.toHaveBeenCalled();
        expect(deferred).toHaveBeenCalledTimes(1);
        // The user can retry explicitly.
        await reloadAppVersion(win);
        workers.controller = {};
        workers.dispatchEvent(new Event("controllerchange"));
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("defers an automatic reload when draft persistence fails but still updates the worker", async () => {
        const { win, waiting, reload, registration } = page();
        const clear = setReloadDraftGuard(() => false);
        const deferred = jest.fn();
        try {
            await reloadAppVersion(win, () => true, deferred);
            expect(registration.update).toHaveBeenCalledTimes(1);
            expect(waiting.postMessage).not.toHaveBeenCalled();
            expect(reload).not.toHaveBeenCalled();
            expect(deferred).toHaveBeenCalledTimes(1);
        } finally {
            clear();
        }
    });

    it("does not delete shell caches or reload if an editor opens before the iOS fallback", async () => {
        jest.useFakeTimers();
        try {
            const { win, reload, caches } = page(true);
            const deferred = jest.fn();
            let idle = true;
            await reloadAppVersion(win, () => idle, deferred);
            idle = false;
            await jest.advanceTimersByTimeAsync(3000);
            expect(caches.delete).not.toHaveBeenCalled();
            expect(reload).not.toHaveBeenCalled();
            expect(deferred).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it("blocks manual Reload as well if a draft cannot be persisted", async () => {
        const { win, reload, waiting } = page();
        const clear = setReloadDraftGuard(() => false);
        try {
            await reloadAppVersion(win);
            expect(win.alert).toHaveBeenCalledTimes(1);
            expect(waiting.postMessage).not.toHaveBeenCalled();
            expect(reload).not.toHaveBeenCalled();
        } finally {
            clear();
        }
    });

    it("falls back on iOS after three seconds, deleting the old shell only", async () => {
        jest.useFakeTimers();
        try {
            const { win, reload, caches } = page(true);
            await reloadAppVersion(win);
            await jest.advanceTimersByTimeAsync(2999);
            expect(reload).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1);
            expect(caches.delete).toHaveBeenCalledTimes(1);
            expect(caches.delete).toHaveBeenCalledWith("matron-shell-old");
            expect(reload).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });
});
