/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Links to numbered records in an item comment: a mission, a milestone and an item each show their
// own pill once (no repeated link text, no warning, even when the link's words differ from the
// record's title); a number nobody can resolve gets a quiet neutral chip, not a red warning.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "comment-refs");
fs.mkdirSync(out, { recursive: true });

try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const name = `${width}-${theme}`;
            const { context, page } = await openPage(browser, {
                viewport: { width, height: width === 390 ? 844 : 900 },
                theme,
                url: `${base}/?screen=chats&itemPanel=1&commentRefs=1&look.chats=new&look.shell=new&theme=${theme}`,
            });
            try {
                const first = page.locator('a[href="matron://item/21"]').first();
                await first.waitFor({ timeout: 5000 });
                await first.scrollIntoViewIfNeeded();
                await first.click();
                const panel = page.locator(".mn_ItemPreview");
                await panel.waitFor({ timeout: 5000 });
                const prose = panel.locator(".mj_TrackerProse").first();
                await prose.locator(".mn_ItemRef").nth(2).locator(".mn_ItemRef_title").waitFor();
                await page.waitForTimeout(350);
                await prose.screenshot({ path: path.join(out, `${name}.png`) });

                const kinds = await prose.locator(".mn_ItemRef").evaluateAll((all) => all.map((e) => e.dataset.kind));
                assert.deepEqual(kinds, ["mission", "milestone", "item"], `${name} pills`);
                const text = await prose.innerText();
                assert.ok(!text.includes("Release plan"), `${name} link text is not repeated beside the pill`);
                assert.ok(!text.includes("⚠"), `${name} no warning sign`);
                assert.equal(await prose.locator('[class*="mismatch"]').count(), 0, `${name} no mismatch class`);

                const quiet = prose.locator(".mj_TrackerLinkTarget");
                assert.equal(await quiet.count(), 1, `${name} one chip, for the unknown number`);
                assert.equal((await quiet.innerText()).trim(), "not found");
                const { color, ring, parent } = await quiet.evaluate((e) => ({
                    color: getComputedStyle(e).color,
                    ring: getComputedStyle(e).boxShadow,
                    parent: getComputedStyle(e.parentElement).color,
                }));
                assert.equal(ring, "none", `${name} quiet chip has no outline`);
                const critical = await page.evaluate(() => {
                    const probe = document.createElement("span");
                    probe.style.color = "var(--mj-color-text-critical-primary)";
                    document.body.append(probe);
                    const value = getComputedStyle(probe).color;
                    probe.remove();
                    return value;
                });
                assert.notEqual(color, critical, `${name} quiet chip is not the critical colour (parent ${parent})`);
                console.log(`ok ${name}`);
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
