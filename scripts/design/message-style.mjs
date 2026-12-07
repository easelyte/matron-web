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
const out = path.join(OUT, "message-style");
fs.mkdirSync(out, { recursive: true });
try {
    const { page, context } = await openPage(browser, {
        viewport: { width: 1440, height: 1000 },
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richText=1&theme=light`,
    });
    const prose = page
        .locator(".mj_Markdown")
        .filter({ has: page.getByRole("heading", { name: "Release readiness" }) });
    const metrics = () =>
        prose.evaluate((el) => {
            const s = getComputedStyle(el);
            return [s.backgroundColor, s.boxShadow, s.padding, s.borderRadius, s.fontSize, s.lineHeight];
        });
    const grouped = await metrics();
    await page.screenshot({ path: path.join(out, "1440-light-grouped.png") });
    await page.evaluate(() => localStorage.setItem("matron.showTheWork", "true"));
    await page.goto(`${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richText=1&theme=light`);
    await prose.waitFor();
    const standalone = await metrics();
    await page.screenshot({ path: path.join(out, "1440-light-standalone.png") });
    console.log({ grouped, standalone });
    assert.notEqual(grouped[0], "rgba(0, 0, 0, 0)");
    assert.deepEqual(standalone, grouped);
    await context.close();
} finally {
    await browser.close();
    server.close();
}
