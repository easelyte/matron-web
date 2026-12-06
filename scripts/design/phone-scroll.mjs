/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Installed phone scroll ranges, including screens behind portalled sheets.
 * Horizontal scrollers are explicitly exempted, not their outer surfaces.
 * Run after build:design; --measure prints all measured scroll containers.
 * --webkit uses mobile WebKit with simulated safe-area values.
 */
import { chromium, webkit } from "@playwright/test";
import path from "node:path";
import { DESIGN, ensureDesign, readJson, serve } from "./lib.mjs";
import { PAGES, openPhone } from "./phone.mjs";

const pages = { ...PAGES, "chat-stress": { ...PAGES.chat, params: PAGES.chat.params + "&scrollStress=1" } };
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
const problems = [];
ensureDesign();
const list = readJson(path.join(DESIGN, "fixtures", "for-you", "state-list.json"));
const { server, base } = await serve();
const browser = await (process.argv.includes("--webkit") ? webkit : chromium).launch();
try {
    for (const [name, page] of Object.entries(pages)) {
        if (only && !only.includes(name)) continue;
        for (const width of [390, 375]) {
            const { context, tab } = await openPhone(browser, base, page, {
                size: { width, height: width === 390 ? 844 : 812 },
                theme: "light",
                standalone: true,
                now: page.params.startsWith("screen=chats") ? "2026-06-10T10:42:00Z" : list.clock.now,
            });
            try {
                const facts = await tab.evaluate(() => {
                    const roots = "html, body, #matron, .mj_App_wrapper, .mj_App";
                    const horizontal = [
                        ".mn_FyTabs",
                        ".mn_BoxFilter",
                        ".mn_Search_chips",
                        ".mn_MemTabs",
                        ".mn_MemTypes",
                        ".mj_CodeBlock",
                        ".mj_DiffCard_body",
                        ".mj_UsageBars",
                        ".mj_SubagentStrip_run",
                        ".mj_UploadConfirm_strip",
                        ".mj_MediaBrowser_tabs",
                        ".mj_OpsBoxSwitch",
                        "table",
                        ".mn_MarkdownTable",
                        ".mj_MediaViewer_thumbs",
                        ".mj_MediaViewer_stage",
                        ".mn_FilePreview_table",
                    ].join(",");
                    return [...document.querySelectorAll("*")]
                        .filter((el) => {
                            const cs = getComputedStyle(el);
                            return (
                                el.clientWidth &&
                                (el.matches(roots) ||
                                    /auto|scroll/.test(cs.overflowY) ||
                                    /auto|scroll/.test(cs.overflowX))
                            );
                        })
                        .map((el) => {
                            const cs = getComputedStyle(el);
                            return {
                                element: el.tagName + "." + el.getAttribute("class"),
                                width: el.clientWidth,
                                scrollWidth: el.scrollWidth,
                                height: el.clientHeight,
                                scrollHeight: el.scrollHeight,
                                x: cs.overflowX,
                                exempt: el.matches(horizontal) || el.matches("textarea"),
                                behavior: cs.overscrollBehaviorX,
                            };
                        });
                });
                if (process.argv.includes("--measure")) console.log(name, width, JSON.stringify(facts));
                for (const f of facts) {
                    if (!f.exempt && f.scrollWidth > f.width)
                        problems.push(
                            `${name} ${width}: ${f.element} scrollWidth ${f.scrollWidth} > clientWidth ${f.width}`,
                        );
                    if (!f.exempt && f.behavior !== "none")
                        problems.push(`${name} ${width}: ${f.element} overscroll-behavior-x ${f.behavior}`);
                }
                if (name === "chat-stress") {
                    for (const selector of [".mj_CodeBlock", ".mn_MarkdownTable"]) {
                        const inner = await tab
                            .locator(selector)
                            .first()
                            .evaluate((el) => {
                                el.scrollLeft = 100;
                                const moved = el.scrollLeft > 0;
                                el.scrollLeft = 0;
                                return moved && /auto|scroll/.test(getComputedStyle(el).overflowX);
                            });
                        if (!inner) problems.push(`${name} ${width}: ${selector} lost its horizontal scroll range`);
                    }
                }
            } finally {
                await context.close();
            }
        }
        console.log(`checked ${name}`);
    }
} finally {
    await browser.close();
    server.close();
}
for (const problem of problems) console.error("FAIL", problem);
console.log(`${problems.length} problems`);
if (problems.length) process.exitCode = 1;
