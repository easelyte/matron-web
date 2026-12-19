/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 900 },
                theme,
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&parts=filecards&theme=${theme}`,
            });
            try {
                const card = page.locator(".mn_FileCard").filter({ hasText: "plan.docx" });
                await card.waitFor();
                assert.equal(await card.locator("button").count(), 1);
                const box = await card.locator("button").boundingBox();
                assert.equal(box.width, width === 390 ? 44 : 32);
                assert.equal(box.height, box.width);
                const large = page.locator(".mn_FileCard").filter({ hasText: "budget-large.csv" });
                await large.getByRole("button", { name: "Preview", exact: true }).waitFor();
                assert.ok(
                    !(await page.evaluate(() => window.fixtureMediaCalls.full)).includes("fixture-budget-large.csv"),
                );
                await large.getByRole("button", { name: "Preview", exact: true }).click();
                await large.locator("table").waitFor();
                assert.equal(await large.locator("tr").count(), 4);
                assert.equal(await large.locator("td,th").count(), 16);
                // A caption is the agent message's own bubble, right under the card.
                const notes = page.locator(".mn_FileCard").filter({ hasText: "notes.md" });
                assert.equal(await notes.locator(".mn_FileCardCaption").count(), 0);
                const caption = notes.locator("xpath=following-sibling::*[1][contains(@class, 'mn_FileCardCaption')]");
                assert.equal(await caption.textContent(), "Random pick: docs/notes.md");
                assert.equal(await page.locator(".mj_FileCaption").count(), 0);
                const style = (loc) =>
                    loc.evaluate((el) => {
                        const cs = getComputedStyle(el);
                        return [
                            cs.fontSize,
                            cs.fontWeight,
                            cs.lineHeight,
                            cs.color,
                            cs.paddingTop,
                            cs.paddingLeft,
                            cs.backgroundColor,
                            cs.borderTopWidth,
                            cs.borderTopColor,
                            cs.borderTopLeftRadius,
                            cs.boxShadow,
                        ].join("|");
                    });
                const message = page.locator(".mj_Markdown").filter({ hasText: "Random pick" });
                assert.equal(await style(caption), await style(message), `${theme} ${width} caption style`);
                const cardBox = await notes.boundingBox();
                const capBox = await caption.boundingBox();
                assert.ok(Math.abs(capBox.x - cardBox.x) <= 0.5, `${theme} ${width} caption aligned to the card`);
                const gap = capBox.y - (cardBox.y + cardBox.height);
                assert.ok(gap >= -0.5 && gap <= 6.5, `${theme} ${width} caption right under the card: ${gap}`);
            } finally {
                await context.close();
            }
        }
    }
    console.log("File card design checks passed.");
} finally {
    await browser.close();
    server.close();
}
