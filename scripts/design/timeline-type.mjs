/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* New-look typography regression: timeline controls, attachment labels and phone sheet fields. */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";
import { EXPECTED_BLOCKED } from "./shell.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const looks = "look.chats=new&look.shell=new&look.signin=new&look.settings=new";
const now = "2026-06-10T10:42:00Z";

async function checkType(locator, expected, label) {
    await locator.waitFor();
    const got = await locator.evaluate((el) => {
        const css = getComputedStyle(el);
        return [css.fontSize, css.fontWeight, css.lineHeight];
    });
    assert.deepEqual(got, expected, label);
}

async function fixture(width, theme, query, check) {
    const { context, page, errors, blocked } = await openPage(browser, {
        viewport: { width, height: width === 390 ? 844 : 900 },
        now,
        theme,
        url: `${base}/?screen=chats&${looks}&theme=${theme}&platform=${width === 390 ? "iphone" : "web"}&${query}`,
    });
    try {
        await check(page);
        assert.deepEqual(errors, []);
        // Settings fixtures also read these fake account endpoints.
        const expectedBlocked = new Set(EXPECTED_BLOCKED);
        if (query.includes("settings-screen=1")) {
            expectedBlocked.add("GET https://example.com/notify");
            expectedBlocked.add("GET https://example.com/coordinator");
        }
        assert.deepEqual(
            blocked.filter((request) => !expectedBlocked.has(request)),
            [],
        );
    } finally {
        await context.close();
    }
}

async function openSettings(page, width) {
    if (width === 390) {
        await page.locator('[data-testid="shell-tab-bar"]').getByRole("button", { name: /^More/ }).click();
        await page.locator('.mn_ShellMore_row[data-nav="settings"]').click();
    } else await page.locator(".mj_NavRail_settings").click();
}

try {
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            await fixture(width, theme, "scrollResize=1&delayedHistory=1", async (page) => {
                const button = page.getByRole("button", { name: "Load earlier messages", exact: true });
                await button.scrollIntoViewIfNeeded();
                // Shared quiet pill role: meta, medium, meta leading.
                const pill = ["12px", "500", "16.8px"];
                await checkType(button, pill, "history control");
                if (width === 390) {
                    const box = await button.boundingBox();
                    assert.ok(box.height >= 44 && box.width >= 44, "history target is at least 44×44");
                    assert.ok(
                        await button.evaluate((el) => {
                            const rect = el.getBoundingClientRect();
                            return [rect.top + 1, rect.bottom - 1].every((y) =>
                                el.contains(document.elementFromPoint(rect.x + rect.width / 2, y)),
                            );
                        }),
                        "history control's full height takes taps",
                    );
                }
                await button.click();
                const loading = page.getByRole("button", { name: "Loading…", exact: true });
                assert.ok(await loading.isDisabled());
                await checkType(loading, pill, "loading history control");
                await page.evaluate(() => document.dispatchEvent(new Event("fixture-history")));
                await loading.waitFor({ state: "detached" });
                assert.equal(await button.count(), 0);
            });
            await fixture(width, theme, "", async (page) => {
                const link = page.locator(".mj_ChatView_timeline .mj_File").filter({ hasText: "timeline-wide.svg" });
                await checkType(link.locator(".mj_FileName"), ["13px", "400", "18.2px"], "attachment link");
                await checkType(
                    link.locator("xpath=following-sibling::*[1]"),
                    ["12px", "400", "16.8px"],
                    "attachment size",
                );
            });
            await fixture(width, theme, "list=1&settings-screen=1&sheet-titles=1", async (page) => {
                await openSettings(page, width);
                if (width !== 390) await page.locator('.mn_SetNav_item[data-group="account"]').click();
                await page.locator('[data-action="account-email"]').click();
                const input = page.locator(".mn_DeviceSheet input[type=email]");
                // The harness is a browser that focusing a field cannot zoom: body size at both widths.
                const expected = ["13px", "400", "18.2px"];
                await checkType(input, expected, "Settings email field");
                await checkType(
                    page.locator(".mn_DeviceSheet input[type=password]"),
                    expected,
                    "Settings password field",
                );
                // Where it can zoom (ios-field-zoom.ts leaves the root unmarked), a phone field is 16.
                if (width === 390) {
                    await page.evaluate(() => delete document.documentElement.dataset.fieldZoom);
                    await checkType(input, ["16px", "400", "22.4px"], "Settings email field that could zoom");
                }
            });
            await fixture(width, theme, "list=1&people-settings=list", async (page) => {
                await openSettings(page, width);
                await page.locator('.mn_SetNav_item[data-group="people"]').click();
                await page.locator('[data-action="paste-invite"]').click();
                const input = page.locator(".mn_DeviceSheet input[type=text]");
                // People has an established medium-weight field; only its phone leading was too tight.
                const expected = ["13px", "500", width === 390 ? "18.2px" : "16.8px"];
                await checkType(input, expected, "People invite field");
            });
            console.log(`${width} ${theme}: typography roles passed`);
        }
    }
} finally {
    await browser.close();
    server.close();
}
