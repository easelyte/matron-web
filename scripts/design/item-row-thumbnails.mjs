/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
try {
    for (const theme of ["light", "dark"]) {
        for (const [query, selector] of [
            ["screen=chats&taskList=1&tasks=1", ".mj_ChatTasks_task"],
            ["screen=for-you&state=list&view=list", ".mn_FyRow_open"],
            ["screen=mission", ".mn_TasksCard .mn_MiniRow"],
        ]) {
            const { page, context, errors } = await openPage(browser, {
                viewport: { width: 1280, height: 900 },
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                url: `${base}/?${query}&rowPreview=1&look.shell=new&look.chats=new&look.tasks=new&look.for-you=new&look.mission=new&theme=${theme}`,
            });
            try {
                const img = page.locator(`${selector} .mn_ItemThumbnail img`);
                await img.waitFor();
                await page.waitForFunction(
                    (sel) => document.querySelector(sel)?.naturalWidth > 0,
                    `${selector} .mn_ItemThumbnail img`,
                );
                const metrics = await img.evaluate((node) => {
                    const { width, height } = node.getBoundingClientRect();
                    const slot = getComputedStyle(node.parentElement);
                    return [width, height, getComputedStyle(node).objectFit, parseFloat(slot.borderRadius)];
                });
                assert.deepEqual(metrics.slice(0, 3), [40, 40, "cover"], query);
                assert.ok(metrics[3] > 0, query);
                assert.equal(await img.getAttribute("loading"), "lazy");
                const calls = await page.evaluate(() => window.fixtureMediaCalls.preview);
                assert.deepEqual(calls, ["fixture-landscape-360-320-1"], query);
                assert.deepEqual(errors, [], query);
                console.log(theme, query, metrics);
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
