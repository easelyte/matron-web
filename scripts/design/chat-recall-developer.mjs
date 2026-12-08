/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Strict behavioural and layout checks for recall and Developer view, using fixture data only. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const out = path.join(OUT, "chat-recall-developer");
fs.mkdirSync(out, { recursive: true });
const url = `${base}/?screen=chats&look.chats=new&look.shell=new&look.settings=new&status=1&recall=1`;
const check = async (name, viewport, theme, test, device) => {
    const { context, page, errors, blocked } = await openPage(browser, {
        viewport,
        now: Date.parse("2026-06-10T10:42:00Z"),
        theme,
        url: url + `&theme=${theme}` + (device ? "&list=1" : ""),
        device,
    });
    try {
        await test(page);
        assert.deepEqual(errors, []);
        assert.deepEqual(
            blocked.filter(
                (request) =>
                    !["GET https://journal.example/notify", "GET https://journal.example/coordinator"].includes(
                        request,
                    ),
            ),
            [],
        );
        console.log(`PASS ${name}`);
    } catch (error) {
        failures.push(`${name}: ${error.message}`);
        console.error(failures.at(-1));
    } finally {
        await context.close();
    }
};
const settings = async (page, phone = false) => {
    if (phone) {
        await page.locator('[data-testid="shell-tab-bar"]').getByRole("button", { name: /^More/ }).click();
        await page.locator(".mn_ShellMore_row", { hasText: "Settings" }).first().click();
    } else {
        await page.locator(".mj_NavRail_settings").click();
    }
    await page.locator(".mn_SettingsScreen .mn_Settings").waitFor();
};
try {
    for (const theme of ["light", "dark"]) {
        await check(`desktop recall ${theme}`, { width: 1280, height: 860 }, theme, async (page) => {
            const field = page.locator("textarea.mj_ComposerInput_input");
            await field.focus();
            await field.press("ArrowUp");
            assert.equal(await field.inputValue(), "", "timeline messages must not seed recall");
            for (const message of ["First line\nSecond line", "Newest message"]) {
                await field.fill(message);
                await page.getByRole("button", { name: "Send message", exact: true }).click();
                await field.waitFor();
                await page.waitForFunction(() => document.querySelector(".mj_ComposerInput_input").value === "");
            }
            for (const [key, expected] of [
                ["Shift+ArrowUp", ""],
                ["ArrowUp", "Newest message"],
                ["ArrowUp", "First line\nSecond line"],
                ["ArrowUp", "First line\nSecond line"],
                ["ArrowDown", "Newest message"],
                ["ArrowDown", ""],
                ["ArrowUp", "Newest message"],
                ["Escape", ""],
            ]) {
                await field.press(key);
                assert.equal(await field.inputValue(), expected, key);
            }
            await field.press("ArrowUp");
            await page.screenshot({ path: path.join(out, `recall-${theme}.png`) });
        });
        await check(`desktop Developer ${theme}`, { width: 1280, height: 860 }, theme, async (page) => {
            const cards = page.locator(".mj_EventTile:not(.mj_AgentTurn) .mj_ToolCard");
            assert.equal(await cards.count(), 0);
            await settings(page);
            await page.locator('button[data-group="developer"]').click();
            const toggle = page.getByRole("switch", { name: "Developer view" });
            assert.equal(await toggle.getAttribute("aria-checked"), "false");
            await toggle.click();
            assert.equal(await toggle.getAttribute("aria-checked"), "true");
            await page.screenshot({ path: path.join(out, `settings-${theme}.png`) });
            await page.locator('.mj_NavRail [data-nav="conversations"]').click();
            await page.locator(".mn_SettingsScreen").waitFor({ state: "detached" });
            assert.equal(await cards.count(), 2);
            const first = cards.first();
            const dimensions = await first.locator("summary").evaluate((el) => {
                const style = getComputedStyle(el);
                return [style.paddingTop, style.paddingLeft, getComputedStyle(el.parentElement).borderRadius];
            });
            assert.deepEqual(dimensions, ["4px", "8px", "10px"]);
            await first.locator("summary").click();
            assert.ok(await first.locator("pre").isVisible());
            assert.match(await first.locator(".mj_ToolCard_meta").textContent(), /exit 0/);
            await page.screenshot({ path: path.join(out, `developer-${theme}.png`) });
            await page.goto(url + `&theme=${theme}`);
            await page.locator(".mj_ToolCard").first().waitFor();
            await settings(page);
            await page.locator('button[data-group="developer"]').click();
            await toggle.click();
            await page.locator('.mj_NavRail [data-nav="conversations"]').click();
            await page.locator(".mn_SettingsScreen").waitFor({ state: "detached" });
            assert.equal(await cards.count(), 0);
        });
        await check(
            `phone Developer ${theme}`,
            { width: 390, height: 844 },
            theme,
            async (page) => {
                await settings(page, true);
                const toggle = page.getByRole("switch", { name: "Developer view" });
                assert.equal(await toggle.count(), 1, "Developer switch belongs directly in the phone list");
                const signOut = page.getByRole("button", { name: "Sign out", exact: true });
                assert.ok(
                    await toggle.evaluate((el) => el.closest(".mn_SetNav") !== null),
                    "switch is in the settings list",
                );
                await toggle.scrollIntoViewIfNeeded();
                const a = await toggle.boundingBox(),
                    b = await signOut.boundingBox();
                assert.ok(a.y + a.height <= b.y, "Developer precedes Sign out");
                await toggle.click();
                assert.equal(await toggle.getAttribute("aria-checked"), "true");
                await page.screenshot({ path: path.join(out, `phone-${theme}.png`) });
            },
            devices["iPhone 13"],
        );
    }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
}
