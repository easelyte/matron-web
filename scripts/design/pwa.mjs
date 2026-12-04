/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * PWA check on the production build (webapp/): the manifest is valid and the app is installable,
 * and the service worker never answers or stores API or journal requests from a cache.
 *
 *   node scripts/design/pwa.mjs [--dir webapp] [--require-worker]
 *
 * Installability comes from two places: Chrome's own verdict (CDP Page.getAppManifest and
 * Page.getInstallabilityErrors) and our own reading of the manifest fields, which is stricter than
 * Chrome and also covers what other browsers need (a 192 and a 512 PNG icon, a maskable icon,
 * colours, an id).
 *
 * The cache check serves a fake journal on the same origin (/journal/…, the default
 * journal_server_url) and on another origin, both answering with a new serial number on every
 * request. With the service worker in control, the page fetches each URL twice: the second answer
 * must be newer than the first. Then every Cache Storage entry is listed, and none may be an API,
 * journal or config URL.
 *
 * Writes .design-out/pwa.json and exits non-zero on any problem.
 */

import { chromium } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { OUT, ROOT } from "./lib.mjs";

const MIME = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".wasm": "application/wasm",
};

/** The cross-origin journal the check pretends the user signed in to. */
export const OTHER_JOURNAL = "https://journal.example";

/** URLs the service worker must never answer from, or put in, a cache. */
export function neverCache(url, base) {
    const u = new URL(url, base);
    if (u.origin !== new URL(base).origin) return true; // the journal, push services, anything remote
    return /^\/(journal|api|_matrix|notify|coordinator)(\/|$)/.test(u.pathname) || u.pathname === "/config.json";
}

/**
 * Serves `dir` at /, a fake journal at /journal/ (a new serial on every request) and config.json
 * with a serial too. `override` maps a path to a body that replaces the file (self-tests).
 */
function serve(dir, override = {}) {
    let serial = 0;
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const urlPath = decodeURIComponent(req.url.split("?")[0]);
            if (/^\/(journal|api)(\/|$)/.test(urlPath)) {
                res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
                res.end(JSON.stringify({ serial: ++serial, path: urlPath }));
                return;
            }
            const rel = path.normalize(urlPath === "/" ? "index.html" : urlPath.slice(1));
            if (rel.startsWith("..")) {
                res.writeHead(404);
                res.end();
                return;
            }
            const send = (data) => {
                res.writeHead(200, { "content-type": MIME[path.extname(rel)] ?? "application/octet-stream" });
                res.end(data);
            };
            if ("/" + rel in override) return send(override["/" + rel]);
            fs.readFile(path.join(dir, rel), (err, data) => {
                if (err) {
                    res.writeHead(404);
                    res.end("not found");
                    return;
                }
                if (rel === "config.json") {
                    const config = JSON.parse(data.toString());
                    return send(JSON.stringify({ ...config, harness_serial: ++serial }));
                }
                send(data);
            });
        });
        server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
    });
}

function iconSizes(icon) {
    return String(icon.sizes ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((s) => s.toLowerCase());
}

/** Our own reading of the manifest: what an installable app needs on Chrome, Android, iOS and desktop. */
export function manifestProblems(manifest, manifestUrl) {
    const problems = [];
    const need = (ok, what) => ok || problems.push(`manifest: ${what}`);
    need(manifest.name || manifest.short_name, "needs a name or short_name");
    need(!manifest.short_name || manifest.short_name.length <= 12, "short_name is longer than 12 characters");
    need(
        ["standalone", "fullscreen", "minimal-ui"].includes(manifest.display) ||
            (manifest.display_override ?? []).some((d) =>
                ["standalone", "fullscreen", "minimal-ui", "window-controls-overlay"].includes(d),
            ),
        `display is "${manifest.display}", needs standalone, fullscreen or minimal-ui`,
    );
    need(manifest.start_url, "needs a start_url");
    if (manifest.start_url) {
        const start = new URL(manifest.start_url, manifestUrl);
        const scope = new URL(manifest.scope ?? "./", manifestUrl);
        need(
            start.origin === scope.origin && start.pathname.startsWith(scope.pathname),
            `start_url ${start.pathname} is outside the scope ${scope.pathname}`,
        );
    }
    need(manifest.id, "needs an id, so the installed app keeps its identity if start_url changes");
    need(manifest.theme_color, "needs a theme_color");
    need(manifest.background_color, "needs a background_color for the splash screen");
    const icons = (manifest.icons ?? []).filter((i) => !i.type || i.type === "image/png");
    const has = (size, purpose = "any") =>
        icons.some((i) => iconSizes(i).includes(size) && (i.purpose ?? "any").split(/\s+/).includes(purpose));
    need(has("192x192"), "needs a 192x192 PNG icon");
    need(has("512x512"), "needs a 512x512 PNG icon");
    need(
        icons.some((i) => (i.purpose ?? "").split(/\s+/).includes("maskable")),
        "needs a maskable icon, or Android shows the icon shrunk on a white disc",
    );
    return problems;
}

/** Fetches each URL twice from the page and returns the pairs of answers. */
async function fetchTwice(page, urls) {
    return page.evaluate(async (list) => {
        const out = [];
        for (const url of list) {
            const read = async () => {
                try {
                    const res = await fetch(url, { credentials: "omit" });
                    return await res.text();
                } catch (err) {
                    return `error: ${err}`;
                }
            };
            out.push({ url, first: await read(), second: await read() });
        }
        return out;
    }, urls);
}

function serialOf(body) {
    try {
        const json = JSON.parse(body);
        return json.serial ?? json.harness_serial ?? null;
    } catch {
        return null;
    }
}

/**
 * Runs the check. `override` replaces served files (self-tests); `requireWorker` fails when the
 * app does not register its service worker on load.
 */
export async function checkPwa({
    dir = path.join(ROOT, "webapp"),
    override = {},
    requireWorker = false,
    quiet = false,
} = {}) {
    if (!fs.existsSync(path.join(dir, "index.html"))) throw new Error(`${dir}: no build here; run pnpm build first`);
    const { server, base } = await serve(dir, override);
    // Full Chromium with a real profile: the headless shell answers getInstallabilityErrors with
    // nothing, and Chrome never calls an incognito (default Playwright) context installable.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "pwa-check-"));
    const context = await chromium.launchPersistentContext(profile, { channel: "chromium", serviceWorkers: "allow" });
    const problems = [];
    const notes = [];
    const report = { base: "(local)", problems, notes };
    try {
        let otherSerial = 0;
        await context.route(`${OTHER_JOURNAL}/**`, (route) =>
            route.fulfill({
                status: 200,
                headers: {
                    "content-type": "application/json",
                    "access-control-allow-origin": "*",
                    "cache-control": "no-store",
                },
                body: JSON.stringify({ serial: ++otherSerial }),
            }),
        );
        const page = context.pages()[0] ?? (await context.newPage());
        const errors = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(base + "/");
        await page.waitForLoadState("networkidle");

        // 1. The manifest, as Chrome reads it and as we read it.
        const cdp = await context.newCDPSession(page);
        const app = await cdp.send("Page.getAppManifest");
        if (!app.url) problems.push("manifest: the page links no manifest");
        for (const e of app.errors ?? []) problems.push(`manifest: Chrome could not parse it: ${e.message}`);
        let manifest = {};
        try {
            manifest = JSON.parse(app.data ?? "{}");
        } catch (err) {
            problems.push(`manifest: not JSON: ${err.message}`);
        }
        problems.push(...manifestProblems(manifest, app.url || base + "/manifest.json"));
        for (const icon of manifest.icons ?? []) {
            const url = new URL(icon.src, app.url || base);
            const res = await context.request.get(url.href);
            if (!res.ok()) problems.push(`manifest: icon ${url.pathname} answers ${res.status()}`);
        }
        const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
        for (const e of installabilityErrors ?? []) {
            const args = (e.errorArguments ?? []).map((a) => `${a.name}=${a.value}`).join(", ");
            problems.push(`installable: Chrome says ${e.errorId}${args ? ` (${args})` : ""}`);
        }
        report.manifest = { url: app.url ? new URL(app.url).pathname : null, chromeErrors: installabilityErrors ?? [] };

        // 2. The service worker: the app's own, or registered here when the app registers it later.
        let registered = await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()));
        report.workerRegisteredByApp = registered;
        if (!registered) {
            (requireWorker ? problems : notes).push("worker: the app registers no service worker on load");
            const sw = fs.existsSync(path.join(dir, "sw.js")) || "/sw.js" in override;
            if (sw) {
                await page.evaluate(() => navigator.serviceWorker.register("/sw.js", { scope: "/" }));
                registered = true;
            }
        }
        if (registered) {
            await page.evaluate(() => navigator.serviceWorker.ready);
            // A controlled page: reload so this page's fetches go through the worker, and let the
            // app make its own journal calls on the way.
            await page.reload();
            await page.waitForLoadState("networkidle");
            const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
            if (!controlled) problems.push("worker: the page is not controlled by the service worker after a reload");

            // 3. Fresh answers for API and journal requests, twice in a row.
            const urls = [
                `${base}/journal/v1/inbox`,
                `${base}/journal/v1/items/it_1?view=full`,
                `${base}/api/v1/status`,
                `${base}/config.json`,
                `${OTHER_JOURNAL}/v1/inbox`,
            ];
            for (const { url, first, second } of await fetchTwice(page, urls)) {
                const a = serialOf(first);
                const b = serialOf(second);
                const where = url.replace(base, "");
                if (a === null || b === null)
                    problems.push(`worker: ${where} did not reach the server (${first.slice(0, 80)})`);
                else if (!(b > a))
                    problems.push(`worker: ${where} answered twice with the same body; it came from a cache`);
            }

            // 4. Nothing in Cache Storage that should never be cached.
            await page.waitForTimeout(300); // a worker may put() after it answers
            const cached = await page.evaluate(async () => {
                const out = [];
                for (const name of await caches.keys()) {
                    const cache = await caches.open(name);
                    for (const req of await cache.keys()) out.push({ cache: name, url: req.url });
                }
                return out;
            });
            report.cached = cached.map((c) => ({ cache: c.cache, url: c.url.replace(base, "") }));
            for (const c of cached) {
                if (neverCache(c.url, base))
                    problems.push(`worker: cache "${c.cache}" holds ${c.url.replace(base, "")}`);
            }
        }
        for (const e of errors) notes.push(`page error: ${e}`);
    } finally {
        await context.close();
        fs.rmSync(profile, { recursive: true, force: true });
        server.close();
    }
    if (!quiet) {
        for (const n of notes) console.log(`note  ${n}`);
        for (const p of problems) console.log(`FAIL  ${p}`);
        console.log(
            `pwa: ${problems.length ? `${problems.length} problems` : "installable, and no API or journal request is cached"}`,
        );
    }
    return report;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const args = process.argv.slice(2);
    const opt = (name) => {
        const i = args.indexOf(name);
        return i >= 0 ? args[i + 1] : undefined;
    };
    const report = await checkPwa({
        dir: opt("--dir") ? path.resolve(opt("--dir")) : undefined,
        requireWorker: args.includes("--require-worker"),
    });
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, "pwa.json"), JSON.stringify(report, null, 2) + "\n");
    if (report.problems.length) process.exit(1);
}
