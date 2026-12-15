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
const prefix = process.env.MATRON_ITEM_DROP_SHOTS ?? path.join(OUT, "item-drop", "item");
fs.mkdirSync(path.dirname(prefix), { recursive: true });

const failures = [];
const names = ["review.txt", "notes.txt"];
const detail = "screen=for-you&state=detail-question";
const cases = [
    ["desktop-for-you", 1440, `${detail}&look.for-you=new`, ".mj_TrackerComposer_input"],
    ["desktop-tracker", 1440, `${detail}&look.for-you=current&look.tasks=new`, ".mj_TrackerDetail_scroll"],
    ["desktop-preview", 1440, "screen=chats&itemPanel=1&look.chats=new", ".mj_TrackerComposer_input"],
    ["phone-for-you", 390, `${detail}&look.for-you=new&platform=iphone`, ".mj_TrackerComposer_input"],
];

try {
    for (const [name, width, query, targetSelector] of cases) {
        const { page, context, errors } = await openPage(browser, {
            viewport: { width, height: width === 390 ? 844 : 1000 },
            device: width === 390 ? { hasTouch: true } : undefined,
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?${query}&look.shell=new&theme=light`,
        });
        try {
            if (name === "desktop-preview") {
                await page.locator('a[href^="matron://item/"]').first().click();
                await page.locator(".mn_ItemPreview").waitFor();
            }
            const composer = page.locator(".mj_TrackerComposer");
            await composer.waitFor();
            const target = page.locator(targetSelector);
            const transfer = await page.evaluateHandle((names) => {
                const data = new DataTransfer();
                for (const name of names) data.items.add(new File(["sample"], name, { type: "text/plain" }));
                return data;
            }, names);

            // Take the drag screenshot over the input, then move to the actual drop target.
            const field = composer.locator("textarea");
            await field.dispatchEvent("dragenter", { dataTransfer: transfer });
            await composer.screenshot({ path: `${prefix}-${name}-drag.png` });
            const overlay = composer.locator(".mj_DragOverlay");
            const affordance = await overlay.evaluateAll((elements) =>
                elements.map((el) => {
                    const css = getComputedStyle(el);
                    const sample = document.createElement("span");
                    sample.style.color = "var(--matron-accent-fill)";
                    el.append(sample);
                    const accent = getComputedStyle(sample).color;
                    sample.remove();
                    return [
                        el.textContent,
                        css.borderTopStyle,
                        css.pointerEvents,
                        css.borderTopColor === accent && css.color === accent,
                    ];
                }),
            );
            if (JSON.stringify(affordance) !== JSON.stringify([["Drop files to attach", "dashed", "none", true]])) {
                failures.push(
                    `${name}: expected the shared drop affordance on dragenter, got ${JSON.stringify(affordance)}`,
                );
            }

            await target.dispatchEvent("dragover", { dataTransfer: transfer });
            await target.dispatchEvent("drop", { dataTransfer: transfer });
            await composer.screenshot({ path: `${prefix}-${name}-staged.png` });
            const staged = await composer.locator(".mj_TrackerComposer_chipName").allTextContents();
            if (JSON.stringify(staged) !== JSON.stringify(names)) {
                failures.push(`${name}: expected ${names.join(", ")}, staged ${JSON.stringify(staged)}`);
            }
            assert.equal(await page.locator(".mj_DragOverlay").count(), 0, name);
            assert.equal(await page.locator(".mj_ChatView .mj_StagedAttachment").count(), 0, name);
            assert.deepEqual(errors, [], name);
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
assert.deepEqual(failures, []);
console.log("Item drop passed in For you, tracker detail, item preview, and at phone width");
