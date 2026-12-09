/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

// Exercise the actual app's chat link interception and mission screen, not just the lookup result.
const { server, base } = await serve();
try {
    for (const width of [390, 1280]) {
        const phone = width === 390;
        const browser = await (phone ? webkit : chromium).launch();
        try {
            for (const [num, expected] of [
                [12, "mission"],
                [99, "missing"],
            ]) {
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: 844 },
                    device: phone ? { hasTouch: true } : undefined,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    theme: "light",
                    url: `${base}/?screen=chats&itemLinkAny=1&look.chats=new&look.shell=new&look.mission=new&theme=light&platform=${phone ? "iphone" : "web"}`,
                });
                try {
                    await page.locator(`a[href="matron://item/${num}"]`).click();
                    const panel = page.locator(".mn_ItemPreview");
                    if (expected === "mission") {
                        await page.locator(".mn_MissionHost").getByText("Release readiness", { exact: true }).waitFor();
                        await panel.waitFor({ state: "detached" });
                    } else {
                        await panel.getByText("Not found", { exact: true }).waitFor();
                        assert.equal(await panel.getByText(/Check your connection/).count(), 0);
                    }
                    console.log(`${width}px ${expected}: pass`);
                } finally {
                    await context.close();
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
