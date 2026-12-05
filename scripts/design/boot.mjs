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
                await splash.locator("svg").evaluate((el) => getComputedStyle(el).fill),
                css(ref[theme].text),
            );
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
                        const mark = el.querySelector("svg");
                        const r = mark.getBoundingClientRect();
                        const s = el.getBoundingClientRect();
                        return {
                            bg: getComputedStyle(el).backgroundColor,
                            fill: getComputedStyle(mark).fill,
                            width: r.width,
                            height: r.height,
                            x: r.x + r.width / 2 - innerWidth / 2,
                            y: r.y + r.height / 2 - innerHeight / 2,
                            full: s.x === 0 && s.y === 0 && s.width === innerWidth && s.height === innerHeight,
                            text: el.textContent.trim(),
                            duration: parseFloat(getComputedStyle(el).transitionDuration) * 1000,
                        };
                    });
                    for (const [key, value] of Object.entries({
                        bg: css(expected.page),
                        fill: css(expected.text),
                        width: ref.markSize,
                        height: ref.markSize,
                        x: 0,
                        y: 0,
                        full: true,
                        text: "",
                        duration: reducedMotion === "reduce" ? ref.reducedMotionMs : ref.fadeMs,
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
} finally {
    await browser.close();
    await server.close();
}
for (const failure of failures) console.error(failure);
console.log(`Boot: ${count - failures.length}/${count} checks passed`);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
