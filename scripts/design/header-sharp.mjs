/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Header glyphs must not be descendants of a filtered surface. Test the actual
 * rendered CSS/DOM, not a pixel comparison: desktop WebKit cannot reproduce
 * every iOS standalone compositor bug. Glass must still be painted behind the
 * controls, without intercepting their touches. Run after build:design.
 */
import assert from "node:assert/strict";
import { chromium, devices, webkit } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";
import { openPhone, PAGES } from "./phone.mjs";

const cases = [
    ["chat", ".mj_ChatHeader_heading", [".mj_ChatHeader .mj_BackButton", ".mj_HeaderControls"]],
    ["coordinator", ".mj_ChatHeader_heading", [".mj_HeaderControls"]],
    ["chats", ".mj_ConversationListTitle", [".mj_ConversationListHeaderActions"]],
    ["for-you", ".mn_FyHeader_title", [".mn_FySearchToggle"]],
    ["for-you-item", ".mj_TrackerItemHead_kind", [".mj_TrackerBack", ".mj_TrackerMenu_button"]],
    ["memories", ".mn_MemHeader_title", [".mn_MemBarCapsule"]],
    ["memory", ".mn_MemBar_title", [".mn_MemBar_back", ".mn_MemBar_actions"]],
    ["settings", ".mn_SetHead_title", [".mn_SetScreenBack"]],
    ["projects", ".mn_PxBar_title", [".mn_PxBar_back"]],
    ["project", ".mn_PageTitle", [".mn_PageHead .mn_Back", ".mn_PageHead > .mn_IconButton"]],
    ["mission", ".mn_PageTitle", [".mn_PageHead .mn_Back", ".mn_PageHead > .mn_IconButton"]],
    ["viewer-wide", ".mj_MediaViewer_name", [".mj_MediaViewer_download", ".mj_MediaViewer_close"]],
];

ensureDesign();
const { server, base } = await serve();
const browser = await (process.argv.includes("--chromium") ? chromium : webkit).launch();
const failures = [];
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
try {
    for (const [name, title, pills] of cases) {
        if (only && !only.includes(name)) continue;
        for (const theme of ["light", "dark"]) {
            const key = `${name} ${theme}`;
            let context;
            try {
                const opened = await openPhone(browser, base, PAGES[name], {
                    size: { width: 390, height: 844 },
                    device: devices["iPhone 13"],
                    standalone: true,
                    theme,
                    now: "2026-06-10T10:42:00Z",
                });
                ({ context } = opened);
                const { tab, errors } = opened;
                assert.equal(await tab.locator(".mj_App_wrapper").getAttribute("data-phone-home-screen"), "");
                const problems = await tab.evaluate(
                    ({ title, pills }) => {
                        const issues = [];
                        const filtered = (css) =>
                            [css.backdropFilter, css.webkitBackdropFilter].some((v) => v && v !== "none");
                        const visible = (el) => el.getBoundingClientRect().width && el.getBoundingClientRect().height;
                        const check = (selector, glass) => {
                            const elements = [...document.querySelectorAll(selector)].filter(visible);
                            if (!elements.length) issues.push(`missing ${selector}`);
                            for (const el of elements) {
                                // Include the control itself: filtering a pill filters its glyph.
                                for (let node = el; node; node = node.parentElement) {
                                    const css = getComputedStyle(node);
                                    if (filtered(css)) issues.push(`${selector}: filtered ancestor ${node.className}`);
                                    if (
                                        css.transform !== "none" ||
                                        (css.translate && css.translate !== "none") ||
                                        (css.scale && css.scale !== "none") ||
                                        css.willChange !== "auto" ||
                                        css.filter !== "none"
                                    )
                                        issues.push(`${selector}: promoted foreground ${node.className}`);
                                }
                                if (!glass && [".mj_ChatHeader_heading", ".mn_FyHeader_title"].includes(selector)) {
                                    if (
                                        !(Number(getComputedStyle(el).zIndex) >= 1) ||
                                        getComputedStyle(el).position === "static"
                                    )
                                        issues.push(`${selector}: title is not painted above the glass`);
                                }
                                if (glass) {
                                    const bg = getComputedStyle(el, "::before");
                                    if (
                                        !filtered(bg) ||
                                        bg.content !== '""' ||
                                        bg.position !== "absolute" ||
                                        !(Number(bg.zIndex) < 0) ||
                                        bg.pointerEvents !== "none" ||
                                        bg.boxShadow === "none"
                                    )
                                        issues.push(`${selector}: no separate painted glass background`);
                                    for (const glyph of el.querySelectorAll("button, svg")) {
                                        if (filtered(getComputedStyle(glyph)))
                                            issues.push(`${selector}: filtered glyph ${glyph.tagName}`);
                                    }
                                    const css = getComputedStyle(el);
                                    if (css.position === "static" || css.zIndex === "auto")
                                        issues.push(`${selector}: glass is not contained in a local stacking context`);
                                }
                            }
                        };
                        check(title, false);
                        pills.forEach((selector) => check(selector, true));
                        return issues;
                    },
                    { title, pills },
                );
                assert.deepEqual([...problems, ...errors], []);
                console.log(`${key}: PASS`);
            } catch (error) {
                failures.push(`${key}: ${error.message}`);
            } finally {
                await context?.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
