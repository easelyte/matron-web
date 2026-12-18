/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One search field. Every in-flow search field in the new look (the Search screen, the Chats
 * list, For you, Memories, Settings, the Projects filter) is the same flat filled field at every
 * width: only its width changes. Opens each screen at 320, 390, 430, 600, 900 and 1280, light and
 * dark, and checks:
 *
 *   same       background, border-radius, height, box-shadow, backdrop-filter, border width and the
 *              text and placeholder size are identical at every width and on every screen, for the
 *              same pointer (touch: 16, or iOS zooms in; mouse: body size, 13, even in a narrow window)
 *   glass      no field is glass (a blur or a shadow): only things that float over content are
 *   glyph      the search glyph is at least 16 px
 *   fade       the Search screen's filter chips show a soft fade at the clipped edge when they
 *              overflow, and none when they fit; they scroll sideways and their text size is the
 *              same at every width
 *
 *   node scripts/design/search-field.mjs [--shots dir]   (after `pnpm build:design`)
 *
 * Prints the problems and exits non-zero when any is found.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, readJson, serve } from "./lib.mjs";
import { openPhone } from "./phone.mjs";

const WIDTHS = [320, 390, 430, 600, 900, 1280];
const THEMES = ["light", "dark"];
/** The pointer decides the text size (16 on touch, or iOS zooms in; body size otherwise), never the width. */
const POINTERS = [
    { name: "touch", touch: true, text: "16px" },
    { name: "mouse", touch: false, text: "13px" },
];
const argv = process.argv.slice(2);
const SHOTS = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : undefined;

/** The field's own box, per screen. */
const FIELD = ".mn_SearchCapsule_box, .mj_ConversationSearch_field, .mn_PxFilter_field";

const phone = (width) => width < 600;
const tabBar = (page) => page.locator('[data-testid="shell-tab-bar"]');

async function openMore(page, label, wait) {
    await tabBar(page).getByRole("button", { name: /^More/ }).click();
    await page.locator(".mn_ShellMore_row", { hasText: label }).first().click();
    await page.locator(wait).first().waitFor();
}

async function openRail(page, label, wait) {
    await page.locator(".mj_NavRail").getByText(label, { exact: true }).first().click();
    await page.locator(wait).first().waitFor();
}

const SCREENS = {
    search: {
        params: "screen=for-you&state=list&view=list&search=demo",
        go: async (page, width) => {
            if (phone(width)) await page.locator(".mn_ShellSearch:visible").first().click();
            else await page.keyboard.press("Control+k");
            await page.locator("#global-search-input").waitFor();
        },
        field: ".mn_Search .mn_SearchCapsule_box",
    },
    chats: {
        params: "screen=chats&list=1",
        go: async (page) => page.locator(".mj_ConversationSearch_field").first().waitFor(),
        field: ".mj_ConversationSearch_field",
    },
    "for-you": {
        params: "screen=for-you&state=list&view=list",
        go: async (page, width) => {
            // The narrow layouts open the field from the header's button.
            const toggle = page.locator(".mn_FySearchToggle");
            if (await toggle.isVisible()) await toggle.click();
            await page.locator(".mn_FySearch .mn_SearchCapsule_box").waitFor();
        },
        field: ".mn_FySearch .mn_SearchCapsule_box",
    },
    memories: {
        params: "screen=for-you&state=list&view=list&memories=demo",
        go: async (page, width) => {
            if (phone(width)) await openMore(page, "Memories", ".mn_Memories");
            else await openRail(page, "Memories", ".mn_Memories");
            const open = page.getByRole("button", { name: "Search memories" });
            if (await open.isVisible()) await open.click();
            await page.locator(".mn_MemSearch .mn_SearchCapsule_box").waitFor();
        },
        field: ".mn_MemSearch .mn_SearchCapsule_box",
    },
    projects: {
        params: "screen=projects",
        go: async (page) => {
            const pick = page.getByRole("button", { name: "Choose a page" });
            if (await pick.isVisible()) await pick.click();
            await page
                .locator(".mn_PxSheet .mn_PxNav, .mn_PxSide .mn_PxNav")
                .filter({ hasText: "All projects" })
                .first()
                .click();
            await page.locator(".mn_PxFilter_field").first().waitFor();
        },
        field: ".mn_PxFilter_field",
    },
};

/** What the field and the glyph and text in it measure. */
async function measure(page, selector) {
    return page.evaluate((sel) => {
        const box = document.querySelector(sel);
        if (!box) return null;
        const cs = getComputedStyle(box);
        const input = box.querySelector("input");
        const icon = box.querySelector("svg");
        const r = icon?.getBoundingClientRect();
        return {
            background: cs.backgroundColor,
            radius: cs.borderTopLeftRadius,
            height: box.getBoundingClientRect().height,
            shadow: cs.boxShadow,
            blur: cs.backdropFilter || cs.webkitBackdropFilter || "none",
            border: cs.borderTopWidth,
            text: input ? getComputedStyle(input).fontSize : null,
            placeholder: input ? getComputedStyle(input, "::placeholder").fontSize : null,
            glyph: r ? Math.min(r.width, r.height) : 0,
        };
    }, selector);
}

async function chipsState(page) {
    return page.evaluate(() => {
        const row = document.querySelector(".mn_Search_chips");
        if (!row) return null;
        const cs = getComputedStyle(row);
        const chip = row.querySelector(".mn_Search_chip");
        return {
            overflow: row.scrollWidth > row.clientWidth + 1,
            mask: cs.maskImage && cs.maskImage !== "none" ? cs.maskImage : cs.webkitMaskImage || "none",
            scrolls: cs.overflowX === "auto" || cs.overflowX === "scroll",
            font: chip ? getComputedStyle(chip).fontSize : null,
        };
    });
}

export async function run() {
    ensureDesign();
    const list = readJson(path.join(DESIGN, "fixtures", "for-you", "state-list.json"));
    const { server, base } = await serve();
    const browser = await chromium.launch();
    const problems = [];
    const seen = new Map();
    const chipFonts = new Set();
    try {
        for (const { name: pointer, touch, text } of POINTERS)
            for (const theme of THEMES) {
                for (const width of WIDTHS) {
                    for (const [name, screen] of Object.entries(SCREENS)) {
                        const { context, tab } = await openPhone(
                            browser,
                            base,
                            { params: screen.params, wait: "body" },
                            { size: { width, height: 800 }, theme, now: list.clock.now, isMobile: false, touch },
                        );
                        const at = `${name} ${width} ${theme} ${pointer}`;
                        try {
                            await tab.waitForTimeout(800);
                            await screen.go(tab, width);
                            await tab.waitForTimeout(300);
                            if (name === "search") await tab.locator("#global-search-input").blur();
                            const m = await measure(tab, screen.field);
                            if (!m) {
                                if (!screen.optional) problems.push(`${at}: no search field`);
                            } else {
                                if (m.glyph < 16) problems.push(`${at}: glyph ${m.glyph}px, want 16 or more`);
                                if (m.shadow !== "none" || m.blur !== "none")
                                    problems.push(`${at}: field is glass (shadow ${m.shadow}, blur ${m.blur})`);
                                const key = `${theme} ${pointer}`;
                                if (m.text !== text || m.placeholder !== text)
                                    problems.push(`${at}: text ${m.text}, placeholder ${m.placeholder}, want ${text}`);
                                const { glyph, ...same } = m;
                                const sig = JSON.stringify(same);
                                if (!seen.has(key)) seen.set(key, { sig, at, same });
                                else if (seen.get(key).sig !== sig) {
                                    const first = seen.get(key);
                                    const diff = Object.keys(same)
                                        .filter((k) => same[k] !== first.same[k])
                                        .map((k) => `${k} ${same[k]} (${first.same[k]} at ${first.at})`);
                                    problems.push(`${at}: differs: ${diff.join(", ")}`);
                                }
                            }
                            if (name === "search") {
                                const c = await chipsState(tab);
                                if (!c) problems.push(`${at}: no chips row`);
                                else {
                                    chipFonts.add(c.font);
                                    if (!c.scrolls) problems.push(`${at}: chips row does not scroll sideways`);
                                    if (c.overflow && c.mask === "none")
                                        problems.push(`${at}: chips overflow with no fade`);
                                    if (!c.overflow && c.mask !== "none")
                                        problems.push(`${at}: chips fit but show a fade`);
                                }
                            }
                            if (SHOTS) {
                                fs.mkdirSync(SHOTS, { recursive: true });
                                await tab.screenshot({
                                    path: path.join(SHOTS, `${name}-${width}-${theme}-${pointer}.png`),
                                });
                            }
                        } catch (error) {
                            problems.push(`${at}: ${String(error).split("\n")[0]}`);
                        }
                        await context.close();
                    }
                }
            }
        if (chipFonts.size > 1) problems.push(`chip text size differs across widths: ${[...chipFonts].join(", ")}`);
    } finally {
        await browser.close();
        server.close();
    }
    return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const problems = await run();
    if (problems.length) {
        console.log(`search-field: ${problems.length} problem(s)`);
        for (const p of problems) console.log(`  ${p}`);
        process.exit(1);
    }
    console.log("search-field: ok");
}
