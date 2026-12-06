/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, OUT, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "item-drop");
fs.mkdirSync(out, { recursive: true });
try {
    const { page, context, errors } = await openPage(browser, {
        viewport: { width: 1440, height: 1000 },
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=for-you&state=detail-question&look.for-you=new&look.chats=current&look.shell=new`,
    });
    try {
        const composer = page.locator(".mj_TrackerComposer");
        await composer.waitFor();
        const transfer = await page.evaluateHandle(() => {
            const data = new DataTransfer();
            data.items.add(new File(["hello"], "review.txt", { type: "text/plain" }));
            return data;
        });
        await composer.dispatchEvent("dragover", { dataTransfer: transfer });
        const overlay = composer.locator(".mj_DragOverlay");
        await overlay.waitFor();
        assert.equal(await overlay.evaluate((el) => getComputedStyle(el).borderTopStyle), "dashed");
        await page.screenshot({ path: path.join(out, "item-drag-1440.png") });
        await composer.dispatchEvent("drop", { dataTransfer: transfer });
        await overlay.waitFor({ state: "hidden" });
        assert.equal(await composer.locator(".mj_TrackerComposer_chipName").textContent(), "review.txt");
        assert.equal(await composer.locator(".mj_TrackerComposer_attach .mn_BarGlyph").count(), 1);
        assert.deepEqual(errors, []);
        console.log("Item composer drag overlay, staging and plus control pass");
    } finally {
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}
