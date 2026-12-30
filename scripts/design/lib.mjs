/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Shared pieces of the design harness: where things live, the pinned design checkout, a static
 * server for the harness build plus the design repo, and a deterministic page.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export const ROOT = process.cwd();
export const DIST = path.join(ROOT, ".design-dist");
export const DESIGN = process.env.MATRON_DESIGN_DIR
    ? path.resolve(process.env.MATRON_DESIGN_DIR)
    : path.join(ROOT, ".design");
export const OUT = process.env.MATRON_DESIGN_OUT
    ? path.resolve(process.env.MATRON_DESIGN_OUT)
    : path.join(ROOT, ".design-out");
export const DESIGN_REPO = "https://github.com/Matronhq/matron-design.git";

/** The design commit this app pins, from design.lock (one line, a full commit sha). */
export function pinnedCommit() {
    const sha = fs.readFileSync(path.join(ROOT, "design.lock"), "utf8").trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`design.lock: expected a full commit sha, got "${sha}"`);
    return sha;
}

/** Fetches the pinned design commit into DESIGN, unless it is already checked out there. */
export function ensureDesign() {
    const sha = pinnedCommit();
    const git = (...args) =>
        execFileSync("git", ["-C", DESIGN, ...args], { stdio: ["ignore", "pipe", "inherit"] })
            .toString()
            .trim();
    if (fs.existsSync(path.join(DESIGN, ".git"))) {
        try {
            if (git("rev-parse", "HEAD") === sha) return sha;
        } catch {
            /* fall through and fetch */
        }
    } else {
        fs.mkdirSync(DESIGN, { recursive: true });
        git("init", "-q");
        git("remote", "add", "origin", DESIGN_REPO);
    }
    git("fetch", "-q", "--depth", "1", "origin", sha);
    git("checkout", "-q", "--detach", sha);
    return sha;
}

export function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

const MIME = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".json": "application/json",
};

/** Serves the harness build at / and the design checkout's fixtures and generated files under /design/. */
export function serve({ productionWorker = false, localOnly = false } = {}) {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const urlPath = decodeURIComponent(req.url.split("?")[0]);
            let file;
            if (urlPath.startsWith("/design/")) {
                const rel = path.normalize(urlPath.slice("/design/".length));
                if (rel.startsWith("..") || !/^(fixtures|generated|tokens)\//.test(rel)) {
                    res.writeHead(404);
                    res.end();
                    return;
                }
                file = path.join(DESIGN, rel);
            } else {
                const rel = path.normalize(urlPath === "/" ? "index.html" : urlPath.slice(1));
                if (rel.startsWith("..")) {
                    res.writeHead(404);
                    res.end();
                    return;
                }
                file = path.join(DIST, rel);
                if (productionWorker && (rel === "sw.js" || (rel.startsWith("assets/") && !fs.existsSync(file)))) {
                    file = path.join(ROOT, "webapp", rel);
                }
            }
            fs.readFile(file, (err, data) => {
                if (err) {
                    res.writeHead(404);
                    res.end("not found");
                    return;
                }
                const headers = { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" };
                if (localOnly) {
                    // Keep fixtures local without routing every asset through Playwright, which disables its cache.
                    headers["content-security-policy"] = "default-src 'self' blob: data: 'unsafe-inline'";
                    if (urlPath.startsWith("/assets/")) headers["cache-control"] = "max-age=3600";
                }
                res.writeHead(200, headers);
                res.end(data);
            });
        });
        server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
    });
}

/** Viewport per frame platform: the frames' own sizes (frames/metrics.json frame_sizes). */
export function viewports() {
    const sizes = readJson(path.join(DESIGN, "frames", "metrics.json")).frame_sizes;
    return Object.fromEntries(Object.entries(sizes).map(([p, [width, height]]) => [p, { width, height }]));
}

/** Answers a local script request, held back until `slow.until(page)` if its text has `slow.marker`. */
async function holdBack(route, page, slow) {
    const response = await route.fetch();
    const body = await response.body();
    if (body.includes(slow.marker)) await slow.until(page);
    return route.fulfill({ response, body });
}

/**
 * A page with a frozen clock, reduced motion, a fixed locale and time zone, and no network
 * beyond the local server. `now` is the fixture's clock. `slow`, for the self-test only, holds
 * back each script whose text contains `slow.marker` until `slow.until(page)` resolves, as a slow
 * network would.
 */
export async function openPage(browser, { viewport, now, theme, url, slow, installed = false, device, prepare }) {
    const context = await browser.newContext({
        deviceScaleFactor: 1,
        ...device,
        viewport: viewport ?? device?.viewport,
        locale: "en-US",
        timezoneId: "UTC",
        colorScheme: theme,
        reducedMotion: "reduce",
        serviceWorkers: "block",
    });
    if (installed) {
        await context.addInitScript(
            (mode) => {
                const matchMedia = window.matchMedia.bind(window);
                window.matchMedia = (query) => {
                    const result = matchMedia(query);
                    if (query === `(display-mode: ${mode})`) Object.defineProperty(result, "matches", { value: true });
                    return result;
                };
            },
            installed === true ? "standalone" : installed,
        );
    }
    const page = await context.newPage();
    const host = new URL(url).host;
    await page.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (slow && u.host === host && u.pathname.endsWith(".js")) return holdBack(route, page, slow);
        if (u.host === host || u.protocol === "data:" || u.protocol === "blob:") return route.continue();
        blocked.push(`${route.request().method()} ${u.origin}${u.pathname}`);
        return route.abort();
    });
    // Uncaught exceptions fail the shot. Requests that leave the local server are blocked and
    // listed: the fake client should make none, so they show where a stub is missing.
    const errors = [];
    const blocked = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    if (now) await page.clock.setFixedTime(new Date(now));
    await prepare?.(page);
    await page.goto(url);
    await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 30_000 });
    const ready = await page.evaluate(() => document.documentElement.dataset.ready);
    if (ready !== "1" || errors.length) throw new Error(`${url}: page failed to render: ${errors.join(" | ")}`);
    await page.evaluate(() => document.fonts.ready);
    return { context, page, errors, blocked };
}
