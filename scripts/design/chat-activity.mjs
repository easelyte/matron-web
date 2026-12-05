/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The activity pill in the new Chats look is fixed over the thread, not part of it. Opens the
 * running demo chat with a long thread (`&long=1`) and checks, at each width in light and dark:
 *
 *   - the pill shows while the chat runs, and its bottom edge is 8 px (±0.5) above the message bar;
 *   - after scrolling the thread 500 px up, the pill has not moved (±0.5 px);
 *   - its bottom edge is level (±0.5 px) with the jump-to-latest arrow that the scroll brings up.
 *
 *   node scripts/design/chat-activity.mjs [--strict]     (after `pnpm build:design`)
 *
 * Prints every failed check; with --strict any failure exits non-zero.
 */

import { chromium } from "@playwright/test";

import { openPage, serve } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const WIDTHS = [1440, 1280, 1000, 778, 700, 390];
const GAP = 8;
const SCROLL = 500;
const strict = process.argv.includes("--strict");

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;

const near = (a, b) => Math.abs(a - b) <= 0.5;

for (const theme of ["light", "dark"])
    for (const width of WIDTHS) {
        const name = `${width} ${theme}`;
        const height = width <= 430 ? 844 : 860;
        const { context, page } = await openPage(browser, {
            viewport: { width, height },
            now: NOW,
            theme,
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&long=1&status=1`,
        });
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        await page.waitForSelector(".mj_ChatView_messagePanel");
        const read = () =>
            page.evaluate(async () => {
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const box = (selector) => {
                    const el = document.querySelector(selector);
                    if (!el) return null;
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0 ? { top: r.top, left: r.left, bottom: r.bottom } : null;
                };
                return {
                    pill: box('[data-spec="chat.activity"]'),
                    bar: box(".mj_Composer_wrapper"),
                    jump: box(".mj_JumpToBottom"),
                };
            });
        await page.evaluate(() => {
            const scroller = document.querySelector(".mj_ChatView_messagePanel");
            scroller.scrollTop = scroller.scrollHeight;
        });
        await page.waitForTimeout(300);
        const atEnd = await read();
        checked++;
        if (!atEnd.pill) {
            failures.push(`${name}: no activity pill while the chat runs`);
            await context.close();
            continue;
        }
        const gap = atEnd.bar.top - atEnd.pill.bottom;
        if (!near(gap, GAP)) failures.push(`${name}: the pill is ${gap.toFixed(1)}px above the bar, expected ${GAP}`);

        await page.evaluate((by) => {
            const scroller = document.querySelector(".mj_ChatView_messagePanel");
            scroller.scrollTop -= by;
        }, SCROLL);
        await page.waitForTimeout(300);
        const scrolled = await read();
        if (!scrolled.pill) failures.push(`${name}: the pill is gone after scrolling up`);
        else {
            if (!near(scrolled.pill.top, atEnd.pill.top) || !near(scrolled.pill.left, atEnd.pill.left))
                failures.push(
                    `${name}: scrolling ${SCROLL}px moved the pill from ${atEnd.pill.left.toFixed(1)},${atEnd.pill.top.toFixed(1)} to ${scrolled.pill.left.toFixed(1)},${scrolled.pill.top.toFixed(1)}`,
                );
            if (!scrolled.jump) failures.push(`${name}: no jump-to-latest arrow after scrolling up`);
            else if (!near(scrolled.jump.bottom, scrolled.pill.bottom))
                failures.push(
                    `${name}: the pill's bottom is ${scrolled.pill.bottom.toFixed(1)}, the jump arrow's ${scrolled.jump.bottom.toFixed(1)}`,
                );
        }
        await context.close();
    }

await browser.close();
server.close();
if (failures.length) {
    console.error(`chat activity: ${failures.length} failure(s)\n${failures.join("\n")}`);
    if (strict) process.exit(1);
} else console.log(`chat activity: ${checked} views, the pill sits 8px above the bar and stays put`);
