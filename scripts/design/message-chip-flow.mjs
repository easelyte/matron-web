/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "message-chip-flow");
fs.mkdirSync(out, { recursive: true });
try {
    const { page, context } = await openPage(browser, {
        viewport: { width: 390, height: 844 },
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richTextChips=single&theme=light`,
    });
    const run = page.locator(".mj_EventTile .mn_ItemRef_run").first();
    await run.locator(".mn_ItemRef_title").waitFor();
    const metrics = await run.evaluate((el) => {
        const chip = el.querySelector(".mn_ItemRef");
        const fragments = [...chip.getClientRects()];
        const last = fragments.at(-1);
        const range = document.createRange();
        range.selectNodeContents(el.lastChild);
        const closing = range.getBoundingClientRect();
        return {
            fragments: fragments.length,
            endGap: closing.left - last.right,
            overlapsClosing: closing.top < last.bottom && closing.bottom > last.top,
            height: last.height,
            line: parseFloat(getComputedStyle(el.parentElement).lineHeight),
            display: getComputedStyle(el).display,
        };
    });
    console.log(metrics);
    await page.screenshot({ path: path.join(out, "390-light.png") });
    assert.equal(metrics.display, "inline");
    assert.ok(metrics.fragments > 1);
    assert.ok(Math.abs(metrics.endGap) <= 1 && metrics.overlapsClosing);
    assert.ok(metrics.height <= metrics.line);
    await context.close();
} finally {
    await browser.close();
    server.close();
}
