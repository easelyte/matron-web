/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import path from "node:path";
import { chromium, webkit } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

ensureDesign();
const failures = [];
const shots = process.env.CODE_OVERFLOW_SHOTS;
const { server, base } = await serve();

try {
    for (const width of [960, 1280, 390]) {
        const phone = width === 390;
        const height = phone ? 844 : 800;
        const browser = await (phone ? webkit : chromium).launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
        try {
            for (const [surface, specimen] of [
                ["item", "code"],
                ["chat", "code"],
                ["chat", "all"],
            ]) {
                const item = surface === "item";
                const label = `${surface} ${specimen} at ${width}×${height}`;
                const before = failures.length;
                const check = (condition, description) => {
                    if (!condition) failures.push(`${label}: ${description}`);
                };
                const params = item
                    ? "screen=for-you&state=detail-question&look.for-you=new&look.chats=current"
                    : "screen=chats&look.chats=new";
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height },
                    device: phone ? { hasTouch: true } : undefined,
                    theme: "light",
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?${params}&look.shell=new&codeOverflow=${specimen}&platform=${phone ? "iphone" : "web"}&theme=light`,
                });
                try {
                    const paneSelector = item ? ".mj_TrackerDetail_scroll" : ".mj_ChatView_messagePanel";
                    const pane = page.locator(paneSelector);
                    const bubble = pane
                        .locator(item ? ".mj_TrackerComment_agent .mj_TrackerProse" : ".mj_Markdown")
                        .filter({ has: page.getByRole("button", { name: "Copy code" }) });
                    await bubble.waitFor();
                    if (item)
                        check((await page.locator(".mn_FyList").isVisible()) === !phone, "For you list visibility");
                    const geometry = await bubble.evaluate((el, paneSelector) => {
                        const pane = el.closest(paneSelector);
                        const box = el.getBoundingClientRect();
                        const left = pane.getBoundingClientRect().left + pane.clientLeft;
                        const right = left + pane.clientWidth;
                        const inner = el.parentElement.getBoundingClientRect();
                        const withinBubble = (rect) => rect.left >= box.left - 1 && rect.right <= box.right + 1;
                        const scroller = (selector) => {
                            const block = el.querySelector(selector);
                            if (!block) return null;
                            const fits = withinBubble(block.getBoundingClientRect());
                            block.scrollLeft = block.scrollWidth;
                            const scrolls = block.scrollLeft > 1;
                            block.scrollLeft = 0;
                            return { fits, scrolls };
                        };
                        const code = scroller(".mj_CodeBlock");
                        const table = scroller(".mn_MarkdownTable");
                        const link = el.querySelector('a[href^="https://example.com/exports/"]');
                        const text = document.createRange();
                        if (link) text.selectNodeContents(link);
                        const fragments = [...text.getClientRects()];
                        return {
                            overhang: Math.max(
                                left - box.left,
                                box.right - right,
                                inner.left - box.left,
                                box.right - inner.right,
                            ),
                            paneOverflow: pane.scrollWidth - pane.clientWidth,
                            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                            code,
                            table,
                            urlWraps: fragments.length > 1 && fragments.every(withinBubble),
                        };
                    }, paneSelector);
                    check(geometry.overhang <= 1, `bubble overhangs its lane by ${geometry.overhang}px`);
                    check(geometry.paneOverflow <= 1, `pane scrolls horizontally by ${geometry.paneOverflow}px`);
                    check(geometry.pageOverflow <= 1, `page scrolls horizontally by ${geometry.pageOverflow}px`);
                    check(geometry.code?.fits && geometry.code.scrolls, "code scrolls within the bubble");
                    if (specimen === "all") {
                        check(geometry.table?.fits && geometry.table.scrolls, "table scrolls within the bubble");
                        check(geometry.urlWraps, "unbroken URL wraps within the bubble");
                    }
                    check(networkProblems(errors, blocked).length === 0, "fixture runs without network or page errors");

                    if (shots && ((item && width !== 1280) || (specimen === "all" && width !== 1280))) {
                        await pane.evaluate((el) => {
                            el.scrollTop = 0;
                            el.scrollLeft = 0;
                        });
                        const box = await pane.boundingBox();
                        const message = await bubble.boundingBox();
                        const x = phone ? 0 : Math.max(0, Math.floor(box.x) - (item ? 155 : 12));
                        const y = item ? Math.max(0, Math.floor(box.y) - 26) : Math.max(0, Math.floor(message.y) - 70);
                        const right = Math.min(width, Math.ceil(box.x + box.width));
                        const bottom = Math.min(
                            height,
                            Math.ceil(box.y + box.height),
                            Math.ceil(message.y + message.height) + 32,
                        );
                        await page.screenshot({
                            clip: { x, y, width: right - x, height: bottom - y },
                            path: path.resolve(`${shots}-${surface}-${width}.png`),
                        });
                    }
                    if (before === failures.length) console.log(`PASS ${label}`);
                } finally {
                    await context.close();
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}

if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
