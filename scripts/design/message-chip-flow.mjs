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
        viewport: { width: 1440, height: 1000 },
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richTextChips=single&theme=light`,
    });
    const run = page.locator(".mj_EventTile .mn_ItemRef_run").first();
    await run.locator(".mn_ItemRef_title").waitFor();
    const metrics = await run.evaluate((el) => {
        el.querySelector(".mn_ItemRef_title").textContent =
            "A very long item title that should truncate instead of reserving empty space around the chip ".repeat(3);
        const a = el.querySelector("a");
        const chip = a.querySelector(".mn_ItemRef");
        const range = document.createRange();
        range.selectNodeContents(el.lastChild);
        const closing = range.getBoundingClientRect();
        return {
            run: el.getBoundingClientRect().width,
            endGap: el.getBoundingClientRect().right - closing.right,
            chipGap: a.getBoundingClientRect().right - chip.getBoundingClientRect().right,
            height: chip.getBoundingClientRect().height,
            line: parseFloat(getComputedStyle(el.parentElement).lineHeight),
            display: getComputedStyle(el).display,
            margin: getComputedStyle(chip).margin,
        };
    });
    console.log(metrics);
    await page.screenshot({ path: path.join(out, "1440-light.png") });
    assert.equal(metrics.display, "inline-flex");
    assert.equal(metrics.margin, "0px");
    assert.ok(metrics.endGap < 1 && metrics.chipGap < 1);
    assert.ok(metrics.height <= metrics.line);
    await context.close();
} finally {
    await browser.close();
    server.close();
}
