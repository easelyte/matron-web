/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

ensureDesign();
const { server, base } = await serve();
const failures = [];
try {
    for (const width of [390, 1440]) {
        const phone = width === 390;
        const browser = await (phone ? webkit : chromium).launch();
        try {
            const { page, context, errors, blocked } = await openPage(browser, {
                viewport: { width, height: phone ? 844 : 900 },
                device: phone ? { hasTouch: true } : undefined,
                theme: "dark",
                now: Date.parse("2026-12-03T09:41:00Z"),
                url: `${base}/?screen=for-you&state=detail-question&look.for-you=new&look.chats=current&look.shell=new&platform=${phone ? "iphone" : "web"}&theme=dark`,
            });
            try {
                const detail = page.locator(".mn_FyDetail");
                await detail.waitFor();
                const table = detail.locator('.mn_FileCard[data-group="table"] .mn_FileCardExcerpt table');
                try {
                    await table.waitFor({ timeout: 5000 });
                    assert.equal(await table.locator("tr").count(), 4);
                    assert.equal(await table.locator("th,td").count(), 16);
                    assert.equal(await table.locator("th").first().textContent(), "box");
                    assert.equal(await table.locator("td").first().textContent(), "build-1");
                    assert.deepEqual(networkProblems(errors, blocked), []);
                    console.log(`PASS For you CSV excerpt at ${width}px`);
                    const expand = detail.getByRole("button", { name: "Open timings.csv full screen" });
                    await expand.focus();
                    await expand.press("Enter");
                    const file = page.locator('[aria-label="File preview"]');
                    await file.locator(".mn_FilePreview_table table").waitFor();
                    await file.getByRole("button", { name: "Close preview" }).click();
                    await file.waitFor({ state: "detached" });
                    assert.ok(await expand.evaluate((el) => document.activeElement === el));
                    console.log(`PASS For you Expand focus restoration at ${width}px`);
                } catch (error) {
                    failures.push(`${width}px: ${error.message}`);
                }
                if (process.env.ITEM_TABLE_SHOTS) {
                    await page.evaluate(() => document.fonts.ready);
                    await page.screenshot({ path: `${process.env.ITEM_TABLE_SHOTS}-${width}.png` });
                }
            } finally {
                await context.close();
            }
            const panelPage = await openPage(browser, {
                viewport: { width, height: phone ? 844 : 900 },
                device: phone ? { hasTouch: true } : undefined,
                theme: "dark",
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&itemPanel=1&replyCards=tables&look.chats=new&look.shell=new&theme=dark`,
            });
            try {
                const reply = panelPage.page.locator(".mj_ReplyCard").filter({ hasText: "Review the example release" });
                await reply.getByRole("button", { name: "more", exact: true }).click();
                const replyTable = reply.locator(".mn_FileCard table");
                await replyTable.waitFor({ timeout: 5000 });
                assert.equal(await replyTable.locator("th,td").count(), 16);
                console.log(`PASS chat item reply TSV excerpt at ${width}px`);
                const link = panelPage.page.locator('a[href="matron://item/21"]').first();
                await link.scrollIntoViewIfNeeded();
                await link.click();
                const table = panelPage.page.locator('.mn_ItemPreview .mn_FileCard[data-group="table"] table');
                await table.waitFor({ timeout: 5000 });
                assert.equal(await table.locator("tr").count(), 4);
                assert.deepEqual(await table.locator("th").allTextContents(), ["a", "b", "c", "d"]);
                assert.deepEqual(await table.locator("tbody tr").first().locator("td").allTextContents(), [
                    "1",
                    "2",
                    "3",
                    "4",
                ]);
                assert.deepEqual(networkProblems(panelPage.errors, panelPage.blocked), []);
                console.log(`PASS item preview TSV excerpt at ${width}px`);
                const item = panelPage.page.locator(".mn_ItemPreview");
                const expand = item.getByRole("button", { name: "Open table.tsv full screen" });
                const downloads = [];
                panelPage.page.on("download", (download) => downloads.push(download.suggestedFilename()));
                await expand.click();
                const file = panelPage.page.locator('[aria-label="File preview"]');
                const fullTable = file.locator(".mn_FilePreview_table table");
                await fullTable.waitFor({ timeout: 5000 });
                assert.deepEqual(await fullTable.locator("th").allTextContents(), ["a", "b", "c", "d", "e"]);
                assert.deepEqual(downloads, []);
                assert.equal(await item.isVisible(), false);
                await file.getByRole("button", { name: "Close preview" }).click();
                await file.waitFor({ state: "detached" });
                assert.equal(await item.isVisible(), true);
                assert.ok(await expand.evaluate((el) => document.activeElement === el));
                console.log(`PASS item preview Expand and focus restoration at ${width}px`);
            } catch (error) {
                failures.push(`${width}px item preview: ${error.message}`);
            } finally {
                await panelPage.context.close();
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
