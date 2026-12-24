/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { devices, webkit } from "@playwright/test";
import { OUT, serve } from "./lib.mjs";
import { openPhone } from "./phone.mjs";

// Installed iPhone PWA: both entry points share the lazy SessionStatusSheet.
const { server, base } = await serve();
const browser = await webkit.launch();
const failures = [];
const shots = path.join(OUT, "status-sheet-head");
await mkdir(shots, { recursive: true });

async function checkHead(sheet, longName = false) {
    const result = await sheet.evaluate((el, longName) => {
        const head = el.querySelector(".mn_UsagePanel_sheetHead");
        const title = head.querySelector("b");
        const subtitle = head.querySelector("span");
        const close = head.querySelector("button");
        const t = title.getBoundingClientRect();
        const s = subtitle.getBoundingClientRect();
        const c = close.getBoundingClientRect();
        const style = getComputedStyle(subtitle);
        const issues = [];
        const headBg = getComputedStyle(head).backgroundColor;
        // The meter body is transparent and is painted on the sheet surface.
        const surface = getComputedStyle(el).backgroundColor;
        if (s.top <= t.bottom) issues.push(`subtitle top ${s.top} is not below title bottom ${t.bottom}`);
        if (Math.abs(s.left - t.left) > 1) issues.push("subtitle is not left-aligned with title");
        if (s.right > c.left) issues.push("subtitle overlaps close button");
        if (Math.abs((c.top + c.bottom) / 2 - (t.top + s.bottom) / 2) > 1)
            issues.push("close button is not centred on the title block");
        if (headBg !== surface) issues.push(`header ${headBg} differs from sheet surface ${surface}`);
        if (
            longName &&
            !(
                style.whiteSpace === "nowrap" &&
                style.textOverflow === "ellipsis" &&
                style.overflow === "hidden" &&
                subtitle.scrollWidth > subtitle.clientWidth &&
                Math.abs(s.height - parseFloat(style.lineHeight)) <= 1
            )
        )
            issues.push("long box name does not truncate");
        return { issues, titleBottom: t.bottom, subtitleTop: s.top, headBg, surface };
    }, longName);
    console.log(JSON.stringify(result));
    assert.deepEqual(result.issues, []);
}

try {
    for (const theme of ["dark", "light"]) {
        for (const list of [false, true]) {
            const label = `390 standalone ${theme} ${list ? "row Usage" : "avatar"}`;
            let context;
            try {
                const opened = await openPhone(
                    browser,
                    base,
                    {
                        params: `screen=chats&status=1&usage=1&boxUsage=1&title=short${list ? "&list=1" : ""}`,
                        wait: list ? ".mn_ChatRow" : ".mj_HeaderOverflowTrigger",
                    },
                    {
                        size: { width: 390, height: 844 },
                        device: devices["iPhone 13"],
                        standalone: true,
                        theme,
                        now: "2026-06-10T10:42:00Z",
                        timeout: 10000,
                    },
                );
                ({ context } = opened);
                const { tab: page, errors } = opened;
                assert.equal(await page.locator(".mj_App_wrapper").getAttribute("data-phone-home-screen"), "");
                if (list) {
                    const row = page.getByRole("button", { name: /^Open chat Desk,/ });
                    const trigger = row.locator("..").getByRole("button", { name: "Conversation options" });
                    await trigger.focus();
                    await trigger.tap();
                    await page.getByRole("menuitem", { name: "Session status", exact: true }).tap();
                } else {
                    // A phone chat's header has no status avatar: the sheet opens from the ⋯ menu.
                    await page.getByRole("button", { name: "Conversation actions", exact: true }).tap();
                    await page.getByRole("menuitem", { name: "Model and effort…", exact: true }).tap();
                }
                const sheet = page
                    .getByRole("dialog", { name: "Session status", exact: true })
                    .locator(".mn_SessionStatusSheet");
                await sheet.waitFor();
                const subtitle = sheet.locator(".mn_UsagePanel_sheetHead > span");
                assert.match(await subtitle.innerText(), /Claude · .+/);
                await page.screenshot({ path: path.join(shots, `390-${theme}-${list ? "row" : "avatar"}.png`) });
                await checkHead(sheet);
                // Exercise the layout with a long, unbroken box name without
                // changing the fixture's conversation or bridge state.
                await subtitle.evaluate((el) => (el.textContent = "Claude · box-" + "long-workspace-".repeat(12)));
                await checkHead(sheet, true);
                await sheet.getByRole("button", { name: "Close", exact: true }).tap();
                await sheet.waitFor({ state: "detached" });
                assert.deepEqual(errors, []);
                console.log(`${label}: PASS`);
            } catch (error) {
                failures.push(`${label}: ${error.message}`);
            } finally {
                await context?.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
