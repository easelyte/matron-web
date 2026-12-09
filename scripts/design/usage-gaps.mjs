/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Capture the same gap fixture before and after the daily allowance fix. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const out = process.argv[2];
if (!out) throw new Error("Usage: node scripts/design/usage-gaps.mjs <output directory>");
fs.mkdirSync(out, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
try {
    for (const width of [390, 1440]) {
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width, height: width === 390 ? 844 : 900 },
            now: Date.parse("2026-12-06T20:00:00Z"),
            theme: "light",
            url:
                base +
                "/?screen=for-you&state=list&view=list&ops=fleet&usageGaps=1&look.shell=new&theme=light&platform=web",
        });
        try {
            if (width === 390) {
                await page.getByRole("button", { name: /^More/ }).click();
                await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
            } else await page.getByRole("button", { name: "Boxes", exact: true }).click();
            await page.getByRole("tab", { name: /^Usage( history)?$/ }).click();
            await page.locator(".mn_UoRow").first().waitFor();
            console.log(
                width,
                await page.locator(".mn_UoColumn").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))),
            );
            if (
                errors.length ||
                blocked.some((r) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(r))
            ) {
                throw new Error([...errors, ...blocked].join(", "));
            }
            await page.screenshot({ path: path.join(out, width + ".png") });
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
