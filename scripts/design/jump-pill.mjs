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
if (!before) sizes.push({ width: 375, height: 844 }, { width: 320, height: 844 });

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
            const own = page.locator(".mj_JumpToLastOwn");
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
                assert.ok(
                    await thinking.evaluate((el) => {
                        // Glyph ink can extend below the line box without increasing scrollHeight.
                        const text = document.createRange();
                        text.selectNodeContents(el);
                        return (
                            el.scrollHeight <= el.clientHeight &&
                            text.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom
                        );
                    }),
                    `Thinking descenders fit inside the clip box at ${width}px`,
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

            const [timeline, bar, ownBox] = await Promise.all([
                page.locator(".mj_ChatView_timeline").boundingBox(),
                composer.boundingBox(),
                own.boundingBox(),
            ]);
            const y = Math.floor(Math.min(bar.y - 60, ownBox ? ownBox.y - 8 : Infinity));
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

            if (!before && width < 400) {
                // Lift the fixture's motion override after capturing the still.
                await page.evaluate(() => {
                    for (const style of document.querySelectorAll("head style")) {
                        if (style.textContent.includes("animation:none!important")) style.disabled = true;
                    }
                });
                for (const reducedMotion of ["no-preference", "reduce"]) {
                    await page.emulateMedia({ reducedMotion });
                    const positions = await jump.evaluate(async (button) => {
                        const own = button.parentElement.querySelector(".mj_JumpToLastOwn");
                        const label = button.querySelector(".mn_ChatJump_label > span");
                        button.setAttribute("data-sent", "true");
                        const raised = own.getBoundingClientRect().y;
                        const row = button.getBoundingClientRect().y;
                        await Promise.all(label.getAnimations().map((animation) => animation.finished));
                        button.removeAttribute("data-sent");
                        const collapsing = own.getBoundingClientRect().y;
                        const fade = label.getAnimations();
                        await Promise.all(fade.map((animation) => animation.finished));
                        const collapsed = own.getBoundingClientRect().y;
                        return { raised, row, collapsing, collapsed, fading: fade.length > 0 };
                    });
                    assert.equal(positions.fading, reducedMotion === "no-preference");
                    assert.ok(positions.raised < positions.row, `Last-message button has its own row at ${width}px`);
                    assert.equal(
                        positions.collapsing,
                        reducedMotion === "reduce" ? positions.row : positions.raised,
                        `Last-message button during collapse at ${width}px with ${reducedMotion}`,
                    );
                    assert.equal(positions.collapsed, positions.row, `Last-message button returns at ${width}px`);
                }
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
