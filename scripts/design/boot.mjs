/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Use the production HTML and real app entry, not a fixture imitation of the boot screen.
import { chromium } from "@playwright/test";
import path from "node:path";
import sharp from "sharp";
import { readJson } from "./lib.mjs";
import { serveApp } from "../perf/lib/serve.mjs";

const ref = readJson("design/boot-reference.json");
const manifest = readJson("webapp/manifest.json");
const failures = [];
let count = 0;
function check(label, actual, expected) {
    count++;
    if (actual !== expected) failures.push(`${label}: expected ${expected}, got ${actual}`);
}
const rgb = (hex) => [...Buffer.from(hex.slice(1), "hex")];
const css = (hex) => `rgb(${rgb(hex).join(", ")})`;
for (const [key, value] of Object.entries(ref.manifest)) check(`manifest ${key}`, manifest[key], value);

const server = await serveApp({ webDir: path.resolve("webapp"), journalUrl: "http://localhost:1" });
const browser = await chromium.launch();
try {
    // The markup must remain visible without even the pre-paint script.
    for (const theme of ["light", "dark"]) {
        const page = await browser.newPage({ javaScriptEnabled: false, colorScheme: theme });
        try {
            await page.goto(server.url);
            const splash = page.locator("#boot-splash");
            await splash.waitFor();
            check(
                `no JS ${theme} page`,
                await splash.evaluate((el) => getComputedStyle(el).backgroundColor),
                css(ref[theme].page),
            );
            check(
                `no JS ${theme} mark`,
                await splash.locator("span").evaluate((el) => getComputedStyle(el).backgroundColor),
                css(ref[theme].text),
            );
            const mark = await splash.locator("span").screenshot();
            const pixels = await sharp(mark).removeAlpha().raw().toBuffer();
            const ink = rgb(ref[theme].text);
            let matching = 0;
            for (let i = 0; i < pixels.length; i += 3) {
                if (ink.every((channel, j) => Math.abs(pixels[i + j] - channel) <= 8)) matching++;
            }
            check(`no JS ${theme} visible mark pixels`, matching > 100, true);
        } finally {
            await page.close();
        }
    }
    for (const width of ref.widths) {
        for (const theme of ["light", "dark"]) {
            for (const reducedMotion of ["no-preference", "reduce"]) {
                const label = `${width} ${theme} ${reducedMotion}`;
                const expected = ref[theme];
                // Alternate between OS default and explicit override of the opposite OS scheme.
                const explicit = width % 100 !== 0;
                const page = await browser.newPage({
                    viewport: { width, height: width === 390 ? 844 : ref.height },
                    colorScheme: explicit ? (theme === "light" ? "dark" : "light") : theme,
                    reducedMotion,
                    serviceWorkers: "block",
                });
                const errors = [];
                page.on("pageerror", (e) => errors.push(e.message));
                page.on("console", (m) => {
                    if (m.type() === "error") errors.push(m.text());
                });
                if (explicit) await page.addInitScript((theme) => localStorage.setItem("matron-theme", theme), theme);
                let release;
                const held = new Promise((resolve) => {
                    release = resolve;
                });
                await page.route("**/assets/*.js", async (route) => {
                    await held;
                    await route.continue();
                });
                // Synthetic, empty config: no live account or journal is needed for the sign-in screen.
                await page.route("**/config.json", (route) => route.fulfill({ json: {} }));
                try {
                    await page.goto(server.url, { waitUntil: "commit" });
                    const splash = page.locator("#boot-splash");
                    await splash.waitFor();
                    const initial = await splash.evaluate((el) => {
                        const mark = el.querySelector("span");
                        const r = mark.getBoundingClientRect();
                        const s = el.getBoundingClientRect();
                        return {
                            bg: getComputedStyle(el).backgroundColor,
                            fill: getComputedStyle(mark).backgroundColor,
                            mask: new URL(getComputedStyle(mark).maskImage.slice(5, -2)).pathname,
                            width: r.width,
                            height: r.height,
                            x: r.x + r.width / 2 - innerWidth / 2,
                            y: r.y + r.height / 2 - innerHeight / 2,
                            full: s.x === 0 && s.y === 0 && s.width === innerWidth && s.height === innerHeight,
                            text: el.textContent.trim(),
                            duration: parseFloat(getComputedStyle(el).transitionDuration) * 1000,
                            easing: getComputedStyle(el).transitionTimingFunction,
                        };
                    });
                    for (const [key, value] of Object.entries({
                        bg: css(expected.page),
                        fill: css(expected.text),
                        mask: ref.markAsset,
                        width: ref.markSize,
                        height: ref.markSize,
                        x: 0,
                        y: 0,
                        full: true,
                        text: "",
                        duration: reducedMotion === "reduce" ? ref.reducedMotionMs : ref.fadeMs,
                        easing: reducedMotion === "reduce" ? "ease" : "ease-out",
                    }))
                        check(`${label} ${key}`, initial[key], value);
                    async function sample(stage) {
                        const image = await page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 } });
                        const pixel = await sharp(image).removeAlpha().raw().toBuffer();
                        // GPU alpha blending can round a channel down by one during a fade.
                        const tolerance = stage === "hand-off" ? 1 : 0;
                        check(
                            `${label} ${stage} page pixel (${[...pixel]})`,
                            rgb(expected.page).every((channel, i) => Math.abs(channel - pixel[i]) <= tolerance),
                            true,
                        );
                    }
                    await sample("before");
                    // Capture each animation frame's opacity and underlying canvas colour, plus actual
                    // composited corner pixels before, during and after the transition.
                    await page.evaluate(() => {
                        window.bootFrames = [];
                        function frame() {
                            const el = document.getElementById("boot-splash");
                            if (!el) return;
                            if (el.hasAttribute("data-leaving")) {
                                window.bootFrames.push({
                                    opacity: Number(getComputedStyle(el).opacity),
                                    body: getComputedStyle(document.body).backgroundColor,
                                    app: document.querySelector("#matron")?.childElementCount > 0,
                                });
                            }
                            requestAnimationFrame(frame);
                        }
                        requestAnimationFrame(frame);
                    });
                    release();
                    await page.waitForFunction(
                        () =>
                            !document.getElementById("boot-splash") ||
                            document.getElementById("boot-splash").hasAttribute("data-leaving"),
                    );
                    await sample("hand-off");
                    await splash.waitFor({ state: "detached" });
                    await page.locator("#matron > *").first().waitFor();
                    await sample("after");
                    const frames = await page.evaluate(() => window.bootFrames);
                    check(
                        `${label} intermediate opacity`,
                        frames.some((f) => f.opacity > 0 && f.opacity < 1),
                        reducedMotion !== "reduce",
                    );
                    check(
                        `${label} canvas throughout`,
                        frames.every((f) => f.body === css(expected.page) && f.app),
                        true,
                    );
                    check(`${label} console errors`, errors.join("; "), "");
                } finally {
                    release();
                    await page.close();
                }
            }
        }
    }
    // Trigger readiness at controlled times while the actual app bundle is held back.
    // Measure from the first frame containing the splash, not navigation start.
    for (const [readyAfter, reducedMotion] of [
        [0, "no-preference"],
        [150, "no-preference"],
        [400, "no-preference"],
        [0, "reduce"],
    ]) {
        const page = await browser.newPage({ reducedMotion, serviceWorkers: "block" });
        try {
            // Keep the bundle pending rather than generating a script load error.
            await page.route("**/assets/*.js", () => {});
            await page.addInitScript((readyAfter) => {
                function firstFrame() {
                    const splash = document.getElementById("boot-splash");
                    if (!splash) return requestAnimationFrame(firstFrame);
                    const start = performance.now();
                    const timing = (window.bootTiming = { start });
                    const observer = new MutationObserver(() => {
                        if (splash.dataset.leaving && timing.leaving === undefined) {
                            timing.leaving = performance.now();
                        }
                        if (!splash.isConnected) {
                            timing.removed = performance.now();
                            observer.disconnect();
                        }
                    });
                    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
                    document.addEventListener(
                        "transitionend",
                        (event) => {
                            if (event.target !== splash || event.propertyName !== "opacity") return;
                            timing.fade = event.elapsedTime * 1000;
                            timing.opacity = Number(getComputedStyle(splash).opacity);
                        },
                        true,
                    );
                    setTimeout(() => {
                        timing.ready = performance.now();
                        dispatchEvent(new Event("boot-ready"));
                    }, readyAfter);
                }
                requestAnimationFrame(firstFrame);
            }, readyAfter);
            await page.goto(server.url, { waitUntil: "commit" });
            await page.waitForFunction(() => window.bootTiming?.removed !== undefined);
            const timing = await page.evaluate(() => window.bootTiming);
            const label = `ready after ${readyAfter}ms ${reducedMotion}`;
            if (reducedMotion === "reduce") {
                check(`${label} immediate removal`, timing.removed - timing.ready < 50, true);
                check(`${label} no fade`, timing.leaving, undefined);
            } else {
                const expected = Math.max(timing.start + ref.minHoldMs, timing.ready);
                check(
                    `${label} remaining hold`,
                    timing.leaving >= expected - 5 && timing.leaving < expected + 80,
                    true,
                );
                check(`${label} fade duration`, timing.fade, ref.fadeMs);
                check(`${label} final opacity`, timing.opacity, 0);
                check(
                    `${label} removal time`,
                    timing.removed - timing.leaving >= ref.fadeMs - 20 &&
                        timing.removed - timing.leaving < ref.fadeMs + 100,
                    true,
                );
            }
        } finally {
            await page.close();
        }
    }
    // A saved session whose initial snapshot never returns must expose the app's loading view.
    for (const reducedMotion of ["no-preference", "reduce"]) {
        const page = await browser.newPage({ reducedMotion, serviceWorkers: "block" });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => {
            if (message.type() === "error") errors.push(message.text());
        });
        await page.addInitScript(() => {
            document.addEventListener(
                "transitionend",
                (event) => {
                    if (event.target.id === "boot-splash" && event.propertyName === "opacity") {
                        window.bootFadeMs = event.elapsedTime * 1000;
                    }
                },
                true,
            );
            localStorage.setItem(
                "matron_journal_session_v1",
                JSON.stringify({
                    serverUrl: location.origin + "/journal",
                    token: "test-token",
                    userId: 1,
                    deviceId: 1,
                    username: "test",
                }),
            );
        });
        await page.route("**/config.json", (route) => route.fulfill({ json: {} }));
        let release;
        const hung = new Promise((resolve) => {
            release = resolve;
        });
        await page.route("**/journal/**", async (route) => {
            await hung;
            await route.fulfill({ json: {} }).catch(() => {});
        });
        try {
            const requested = page.waitForRequest("**/journal/**");
            await page.goto(server.url, { waitUntil: "commit" });
            const splash = page.locator("#boot-splash");
            await splash.waitFor();
            await page.getByRole("status").filter({ hasText: "Connecting…" }).waitFor();
            check(`hung ${reducedMotion} journal requested`, (await requested).url().includes("/journal/"), true);
            await page.waitForFunction(
                () =>
                    !document.querySelector("#boot-splash") ||
                    document.querySelector("#boot-splash").hasAttribute("data-leaving"),
            );
            const elapsed = await page.evaluate(() => performance.now());
            check(
                `hung ${reducedMotion} deadline`,
                elapsed >= ref.handoffMs - 100 && elapsed < ref.handoffMs + 500,
                true,
            );
            await splash.waitFor({ state: "detached" });
            check(
                `hung ${reducedMotion} fade duration`,
                await page.evaluate(() => window.bootFadeMs ?? 0),
                reducedMotion === "reduce" ? ref.reducedMotionMs : ref.fadeMs,
            );
            check(
                `hung ${reducedMotion} connecting visible`,
                await page.getByText("Connecting…", { exact: true }).isVisible(),
                true,
            );
            check(`hung ${reducedMotion} console errors`, errors.join("; "), "");
        } finally {
            await page.close();
            release();
        }
    }
} finally {
    await browser.close();
    await server.close();
}
for (const failure of failures) console.error(failure);
console.log(`Boot: ${count - failures.length}/${count} checks passed`);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
