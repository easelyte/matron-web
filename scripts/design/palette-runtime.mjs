/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, OUT, serve } from "./lib.mjs";
import { colours, legacyPalette } from "./old-palette.mjs";

ensureDesign();
const palette = legacyPalette(fs.readFileSync("src/journal/shell.pcss", "utf8"));
const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "palette-runtime");
fs.mkdirSync(out, { recursive: true });
const failures = [];
const looks = [
    "shell",
    "chats",
    "projects",
    "boxes",
    "settings",
    "for-you",
    "tasks",
    "files",
    "mission",
    "channels",
    "memories",
    "search",
    "signin",
    "newsession",
]
    .map((screen) => `look.${screen}=new`)
    .join("&");

async function inspect(page, label) {
    // Some light neutrals and light sepia glass shadows are explicitly shared with
    // the prototype. Only accept them in the theme that actually defines them.
    const { tokens, entries } = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const tokens = Array.from(root)
            .filter((key) => key.startsWith("--matron-"))
            .map((key) => root.getPropertyValue(key));
        const entries = [];
        // All look switches are new in these cases. Include body portals, even while a
        // deferred component has not mounted its final look root yet.
        for (const el of document.querySelectorAll("*")) {
            if (!el.getClientRects().length) continue;
            for (const pseudo of [null, "::before", "::after", "::placeholder"]) {
                if (pseudo === "::placeholder" && !el.matches("input, textarea")) continue;
                const s = getComputedStyle(el, pseudo);
                if (
                    s.display === "none" ||
                    s.visibility === "hidden" ||
                    (pseudo && pseudo !== "::placeholder" && ["none", "normal"].includes(s.content))
                )
                    continue;
                const properties = [
                    "backgroundColor",
                    "backgroundImage",
                    "color",
                    "boxShadow",
                    "textShadow",
                    "fill",
                    "stroke",
                ];
                if (s.outlineStyle !== "none") properties.push("outlineColor");
                if (
                    el.scrollHeight > el.clientHeight ||
                    el.scrollWidth > el.clientWidth ||
                    el === document.documentElement
                )
                    properties.push("scrollbarColor");
                for (const side of ["Top", "Right", "Bottom", "Left"])
                    if (parseFloat(s[`border${side}Width`])) properties.push(`border${side}Color`);
                for (const prop of properties)
                    entries.push([el.tagName + "." + (el.getAttribute("class") || "") + (pseudo || ""), prop, s[prop]]);
            }
        }
        return { tokens, entries };
    });
    const allowed = new Set(tokens.flatMap(colours));
    const hits = new Set();
    for (const [element, prop, value] of entries) {
        if (colours(value).some((rgb) => palette.has(rgb) && !allowed.has(rgb)))
            hits.add(`${element} ${prop}: ${value}`);
    }
    for (const hit of hits) failures.push(`${label}: ${hit}`);
    console.log(`${label}: ${entries.length} computed properties, ${hits.size} legacy hits`);
    await page.screenshot({ path: path.join(out, label + ".png") });
}

const cases = [
    [
        "chat",
        "screen=chats&scrollResize=1&delayedHistory=1",
        async (page) => {
            await page.locator(".mj_ChatView_body[data-look='new']").waitFor();
            await page.locator("input[type=file]").setInputFiles({
                name: "trace-results.json",
                mimeType: "application/json",
                buffer: Buffer.alloc(48211, 97),
            });
            await page.locator(".mj_StagedAttachment").waitFor();
            await page.locator(".mj_LoadHistory").scrollIntoViewIfNeeded();
            await page.locator(".mj_LoadHistory").waitFor();
        },
    ],
    [
        "projects",
        "screen=projects",
        async (page) => {
            await page.locator(".mn_PxHost").waitFor();
            await page
                .getByRole("button", { name: /All projects/ })
                .first()
                .click();
            await page.getByPlaceholder("Filter projects").waitFor();
        },
    ],
    [
        "for-you",
        "screen=for-you&state=list&view=list",
        async (page) => {
            await page.locator(".mn_FyRows").waitFor();
        },
    ],
    [
        "item-attachment",
        "screen=for-you&state=detail-question",
        async (page) => {
            await page.locator(".mn_FyDetail .mj_TrackerComposer").waitFor();
            await page.locator(".mn_FyDetail input[type=file]").setInputFiles({
                name: "trace-results.json",
                mimeType: "application/json",
                buffer: Buffer.alloc(48211, 97),
            });
            await page.locator(".mj_TrackerComposer_chip").waitFor();
        },
    ],
    [
        "settings-loading",
        "screen=for-you&state=list&view=list",
        async (page) => {
            await page.locator(".mj_NavRail_settings").click();
            await page.waitForURL("**/app/settings");
            await page.locator('[role="status"][aria-label="Settings"][aria-busy="true"]').waitFor();
            if (await page.locator(".mj_SettingsScrim").count()) throw new Error("Settings loading opened a sheet");
        },
    ],
    [
        "settings",
        "screen=for-you&state=list&view=list",
        async (page) => {
            await page.locator(".mj_NavRail_settings").click();
            await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
            await page.locator(".mn_SetNav_item", { hasText: "Appearance" }).click();
            await page.locator(".mj_SettingsSheet_appearance").waitFor();
        },
    ],
    [
        "boxes",
        "screen=for-you&state=list&view=list&ops=fleet",
        async (page) => {
            await page.getByRole("button", { name: "Boxes", exact: true }).click();
            await page.locator(".mn_BxLink").first().waitFor();
        },
    ],
    [
        "tasks-loading",
        "screen=chats&tasks=1&taskState=loading",
        async (page) => {
            await page.getByText("Loading items…", { exact: true }).waitFor();
        },
    ],
    [
        "loading",
        "screen=for-you&state=list&view=list&ops=loading",
        async (page) => {
            await page.getByRole("button", { name: "Boxes", exact: true }).click();
            await page.locator(".mn_BxLink").first().click();
            await page.locator(".mj_OpsSkeleton").first().waitFor();
        },
    ],
];
try {
    for (const theme of ["light", "dark"])
        for (const [name, params, prepare] of cases) {
            const label = `${name}-${theme}`;
            let context;
            let release;
            const held = new Promise((resolve) => {
                release = resolve;
            });
            try {
                const opened = await openPage(browser, {
                    viewport: { width: 1280, height: 860 },
                    theme,
                    url: `${base}/?${params}&${looks}&theme=${theme}`,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    ...(name === "settings-loading"
                        ? {
                              slow: { marker: "mn_SetAppearanceRow", until: () => held },
                          }
                        : {}),
                });
                context = opened.context;
                opened.page.setDefaultTimeout(10000);
                await prepare(opened.page);
                await inspect(opened.page, label);
                if (name === "chat") {
                    await opened.page.locator(".mj_LoadHistory").click();
                    await opened.page.waitForFunction(
                        () => document.querySelector(".mj_LoadHistory")?.textContent?.trim() === "Loading…",
                    );
                    await inspect(opened.page, `history-loading-${theme}`);
                }
                if (name === "loading") {
                    // Exercise the pulse with motion enabled, including both ends and midpoint.
                    await opened.page.emulateMedia({ reducedMotion: "no-preference" });
                    for (const fraction of [0, 0.5, 0.99]) {
                        await opened.page.evaluate((fraction) => {
                            for (const animation of document.getAnimations()) {
                                const duration = animation.effect?.getTiming().duration;
                                if (typeof duration !== "number" || !duration) continue;
                                animation.pause();
                                animation.currentTime = duration * fraction;
                            }
                        }, fraction);
                        await inspect(opened.page, `skeleton-${fraction}-${theme}`);
                    }
                }
                if (opened.errors.length) failures.push(...opened.errors);
            } catch (error) {
                failures.push(`${label}: ${error.message}`);
            } finally {
                release();
                await context?.close();
            }
        }
} finally {
    await browser.close();
    server.close();
}
for (const failure of failures) console.error(failure);
if (failures.length) process.exitCode = 1;
