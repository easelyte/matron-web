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
const out = path.join(OUT, "message-hover");
fs.mkdirSync(out, { recursive: true });
try {
    const { page, context } = await openPage(browser, {
        viewport: { width: 1440, height: 1000 },
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richText=1&theme=light`,
    });
    const chip = page.locator(".mj_Markdown .mn_ItemRef").first();
    await chip.waitFor();
    const fill = () => chip.evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await fill();
    await chip.hover();
    const after = await fill();
    await page.screenshot({ path: path.join(out, "1440-light-chip.png") });
    console.log({ before, after });
    const link = page.locator(".mj_Markdown a[href]:not(.mj_TrackerLink)").first();
    await link.hover();
    const decoration = await link.evaluate((el) => getComputedStyle(el).textDecorationLine);
    await page.screenshot({ path: path.join(out, "1440-light-link.png") });
    assert.equal(decoration, "underline");
    assert.notEqual(before, after);
    const mission = page.locator(".mj_MissionChip_trigger").first();
    await mission.hover();
    assert.equal(await mission.evaluate((el) => getComputedStyle(el).textDecorationLine), "underline");
    await page.goto(
        `${base}/?screen=chats&chat=c-coord&coordinator=1&coordinatorIdentity=1&look.chats=new&look.shell=new&theme=light`,
    );
    for (const kind of ["item", "mission", "convo"]) {
        const ref = page.locator(`.mn_ItemRef[data-kind="${kind}"]`).first();
        await ref.waitFor();
        await page.mouse.move(0, 0);
        const idleFill = await ref.evaluate((el) => getComputedStyle(el).backgroundColor);
        await ref.hover();
        const hoverFill = await ref.evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.notEqual(hoverFill, idleFill, `${kind} reference hover`);
        await page.screenshot({ path: path.join(out, `1440-light-${kind}-ref.png`) });
    }
    await context.close();
} finally {
    await browser.close();
    server.close();
}
