/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The Boxes title row, with the installed window's Back and Forward, stays in view while the page scrolls. */

import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
let checked = 0;
try {
    for (const width of [1280, 800]) {
        for (const theme of ["light", "dark"]) {
            for (const tab of ["Now", "Usage"]) {
                const { page, context } = await openPage(browser, {
                    viewport: { width, height: 300 },
                    theme,
                    installed: true,
                    now: Date.UTC(2026, 5, 10, 10, 42),
                    url: `${base}/?screen=for-you&state=list&view=list&ops=fleet&look.shell=new&theme=${theme}`,
                });
                try {
                    await page.getByRole("button", { name: "Boxes", exact: true }).first().click();
                    await page.getByRole("tab", { name: tab }).click();
                    const body = page.locator(".mj_BoxesPage_body");
                    await page.locator(".mn_Boxes_head .mn_ShellHistory").waitFor();
                    const scrolled = await body.evaluate((e) => {
                        e.scrollTop = e.scrollHeight;
                        return e.scrollTop;
                    });
                    assert.ok(scrolled > 50, `${tab} ${width} ${theme}: page does not scroll (${scrolled})`);
                    const box = await body.boundingBox();
                    for (const selector of [".mn_ShellHistory", ".mn_Boxes_title"]) {
                        const at = await page.locator(`.mn_Boxes_head ${selector}`).boundingBox();
                        assert.ok(
                            at.y >= box.y - 1 && at.y + at.height <= box.y + 80,
                            `${tab} ${width} ${theme}: ${selector} scrolled out of view (y ${at.y}, body ${box.y})`,
                        );
                    }
                    checked++;
                } finally {
                    await context.close();
                }
            }
        }
    }
    console.log(`${checked}/8 Boxes title row stays in view checks passed`);
} finally {
    await browser.close();
    server.close();
}
