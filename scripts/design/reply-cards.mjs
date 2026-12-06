/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = process.env.MATRON_REPLY_SHOTS ?? ".superpowers/shots/reply-cards";
fs.mkdirSync(shots, { recursive: true });
let failures = 0;
try {
    for (const width of [390, 1280]) {
        for (const theme of ["light", "dark"]) {
            for (const mode of ["actions", "long", "answered"]) {
                const platform = width === 390 ? "iphone" : "mac";
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: 844 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&replyCards=${mode}&platform=${platform}&theme=${theme}&look.chats=new&look.shell=new`,
                });
                try {
                    const card = page.locator(".mj_ReplyCard");
                    await card.waitFor({ timeout: 5000 });
                    if (mode === "answered") {
                        await card.getByText("✓ Approve").waitFor();
                        assert((await card.boundingBox()).height <= 40);
                    } else {
                        await card.getByRole("button", { name: "Approve" }).waitFor();
                        const metrics = await card.locator(".mj_ReplyCard_actions button").evaluateAll((buttons) =>
                            buttons.map((button) => {
                                const rect = button.getBoundingClientRect();
                                const pseudo = getComputedStyle(button, "::after");
                                return {
                                    height: rect.height,
                                    hit: rect.height - 2 * (parseFloat(pseudo.top) || 0),
                                    y: rect.y,
                                };
                            }),
                        );
                        assert.equal(metrics.length, 3);
                        assert(
                            metrics.every(
                                (metric) =>
                                    metric.height === 32 &&
                                    metric.y === metrics[0].y &&
                                    (width !== 390 || metric.hit >= 44),
                            ),
                        );
                        if (mode === "long") {
                            const body = card.locator(".mj_ReplyCard_body");
                            const before = await body.boundingBox();
                            const line = await body.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
                            assert(Math.abs(before.height - 3 * line) < 1);
                            await card.getByRole("button", { name: "more" }).click();
                            assert((await body.boundingBox()).height > before.height);
                            await card.getByRole("button", { name: "less" }).click();
                        }
                    }
                    const height = (await card.boundingBox()).height;
                    assert(height <= (mode === "long" ? 185 : mode === "actions" ? 135 : 40));
                    console.log(width, theme, mode, "height", height);
                    if (theme === "light" && mode !== "long")
                        await page.screenshot({ path: `${shots}/${width}-${mode}.png` });
                    if (mode === "actions") {
                        await card.getByRole("button", { name: "Reply", exact: true }).click();
                        await card.getByRole("textbox", { name: "Reply" }).waitFor();
                        const openHeight = (await card.boundingBox()).height;
                        assert(openHeight > height && openHeight <= 230);
                        console.log(width, theme, "reply-open", "height", openHeight);
                        if (theme === "light") await page.screenshot({ path: `${shots}/${width}-reply-open.png` });
                        await card.getByRole("textbox").press("Escape");
                        assert.equal(await card.getByRole("textbox").count(), 0);
                    }
                } catch (error) {
                    failures++;
                    console.error(width, theme, mode, error);
                } finally {
                    await context.close();
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
