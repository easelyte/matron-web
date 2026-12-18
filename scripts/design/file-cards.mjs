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
                // A caption takes the agent message's text style, inside the card.
                const notes = page.locator(".mn_FileCard").filter({ hasText: "notes.md" });
                const caption = notes.locator(".mn_FileCardCaption");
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
                        ].join("|");
                    });
                const message = page.locator(".mj_Markdown").filter({ hasText: "Random pick" });
                assert.equal(await style(caption), await style(message), `${theme} ${width} caption style`);
                const cardBox = await notes.boundingBox();
                const capBox = await caption.boundingBox();
                assert.ok(capBox.x >= cardBox.x && capBox.x + capBox.width <= cardBox.x + cardBox.width + 0.5);
                assert.ok(capBox.y + capBox.height <= cardBox.y + cardBox.height + 0.5);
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
