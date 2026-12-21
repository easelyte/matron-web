/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// After pnpm build:design, run with [--before] [--out DIR]. Run from the build's worktree.
// For a baseline without &stay=thinking, copy the design fixture before building.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

import { OUT, openPage, serve } from "./lib.mjs";

const args = process.argv.slice(2);
const before = args.includes("--before");
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(OUT, "jump-pill");
const sizes = [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
];
if (!before) sizes.push({ width: 320, height: 844 });

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const { server, base } = await serve();
try {
    for (const viewport of sizes) {
        const { width, height } = viewport;
        const platform = width < 600 ? "iphone" : "web";
        const { context, page, errors } = await openPage(browser, {
            viewport,
            theme: "dark",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&stay=thinking&platform=${platform}&theme=dark`,
        });
        try {
            const panel = page.locator(".mj_ChatView_messagePanel");
            const composer = page.locator(".mj_Composer");
            const send = composer.locator(".mj_ComposerSend");
            const jump = page.locator(".mj_JumpToBottom");
            const activity = page.locator('[data-spec="chat.activity"]');
            const stop = page.locator(".mj_StopTurn");
            const arrow = jump.locator("svg");
            const arrowSize = () =>
                arrow.evaluate((el) => {
                    const { width, height } = el.getBoundingClientRect();
                    return { width, height, stroke: getComputedStyle(el).strokeWidth };
                });

            await panel.hover();
            await page.mouse.wheel(0, -1500);
            await jump.waitFor();
            const roundArrow = await arrowSize();
            await composer.locator("textarea").fill("Please check the next example.");
            await send.click();
            const pill = page.locator(before ? ".mj_JumpToBottom_pill" : ".mn_ChatJump[data-sent]");
            await pill.waitFor();
            const thinking = activity.getByText("Thinking", { exact: true });
            await thinking.waitFor();

            if (!before) {
                assert.equal(await jump.count(), 1);
                assert.ok(
                    await thinking.evaluate((el) => el.scrollWidth <= el.clientWidth),
                    `Thinking fits at ${width}px`,
                );
                assert.deepEqual(await arrowSize(), roundArrow);
                assert.equal(
                    await pill.locator(".mn_ChatJump_label").innerText(),
                    width < 600 ? "Sent · Jump to latest" : "Sent ✓ · Jump to latest",
                );
                const type = (locator) =>
                    locator.evaluate((el) => {
                        const { fontSize, fontWeight, lineHeight } = getComputedStyle(el);
                        return { fontSize, fontWeight, lineHeight };
                    });
                assert.deepEqual(
                    await type(pill.locator(".mn_ChatJump_label")),
                    await type(activity.locator(".mn_ActivityText")),
                );
                const own = page.locator(".mj_JumpToLastOwn");
                const boxes = await Promise.all(
                    [activity, jump, own, stop, send].map((control) => control.boundingBox()),
                );
                for (const [index, a] of boxes.entries()) {
                    assert.equal(a.height, 36, `Control ${index} at ${width}px`);
                    assert.ok(a.x >= 0 && a.x + a.width <= width, `Control ${index} fits at ${width}px`);
                    for (const [offset, b] of boxes.slice(index + 1).entries()) {
                        assert.ok(
                            a.x + a.width <= b.x ||
                                b.x + b.width <= a.x ||
                                a.y + a.height <= b.y ||
                                b.y + b.height <= a.y,
                            `Controls ${index} and ${index + offset + 1} overlap at ${width}px`,
                        );
                    }
                }
            }

            if (width !== 320) {
                const timeline = await page.locator(".mj_ChatView_timeline").boundingBox();
                const bar = await composer.boundingBox();
                const y = Math.floor(bar.y) - 60;
                const file = path.join(out, `${before ? "before" : "after"}-${width}.png`);
                await page.screenshot({
                    path: file,
                    clip: {
                        x: Math.ceil(timeline.x),
                        y,
                        width: Math.floor(timeline.width),
                        height: Math.min(height, Math.ceil(bar.y + bar.height)) - y,
                    },
                    animations: "disabled",
                    caret: "hide",
                });
                console.log(file);
            }
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
