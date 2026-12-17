/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { chromium, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";
import fs from "node:fs";
import path from "node:path";

const shots = process.argv.find((arg) => arg.startsWith("--shots="))?.slice(8);
const prefix = process.argv.find((arg) => arg.startsWith("--prefix="))?.slice(9) ?? "after";
const { base, server } = await serve();
let count = 0;
const failures = [];
for (const [width, height, engine] of [
    [1440, 900, chromium],
    [390, 844, chromium],
    [390, 844, webkit],
]) {
    const browser = await engine.launch();
    try {
        for (const theme of ["light", "dark"]) {
            const { context, page } = await openPage(browser, {
                viewport: { width, height },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&list=1&theme=${theme}&look.shell=new&look.settings=new&settings-screen=1`,
            });
            const check = (name, ok) => {
                count++;
                if (!ok) failures.push(`${engine.name()} ${width} ${theme}: ${name}`);
            };
            try {
                if (width === 390) {
                    await page.locator('[data-testid="shell-tab-bar"]').getByRole("button", { name: /^More/ }).click();
                    await page.locator('.mn_ShellMore_row[data-nav="settings"]').click();
                } else await page.locator(".mj_NavRail_settings").click();
                await page.locator(".mn_Settings").waitFor();
                if (shots && theme === "light") {
                    fs.mkdirSync(shots, { recursive: true });
                    await page.screenshot({ path: path.join(shots, `${prefix}-${width}-light.png`) });
                }
                check("route", new URL(page.url()).pathname === "/app/settings");
                check(
                    "screen, not a sheet",
                    (await page.locator(".mn_SettingsScreen").count()) === 1 &&
                        (await page.locator(".mj_SettingsScrim").count()) === 0,
                );
                const full = (await page.locator(".mn_SettingsScreen").count()) === 1;
                const surface = await page.locator(".mj_SettingsSheet").boundingBox();
                const host = await page.locator(".mj_ChatView_wrapper").boundingBox();
                check(
                    "fills main region",
                    full && Math.abs(surface.width - host.width) <= 1 && Math.abs(surface.height - host.height) <= 1,
                );
                check("no Done", (await page.locator(".mn_SetDone").count()) === 0);
                if (width === 1440) {
                    check("rail selected", await page.locator('.mj_NavRail_settings[aria-current="page"]').isVisible());
                    const nav = await page.locator(".mn_SetNav").boundingBox();
                    const search = await page.locator(".mn_SetSearch").boundingBox();
                    const signout = await page.locator(".mn_SetSignOut").boundingBox();
                    check(
                        "search starts navigation",
                        search.y - nav.y <= 12 && Math.abs(search.width - nav.width) <= 20,
                    );
                    check("40 px search field", Math.abs(search.height - 40) <= 1);
                    const groups = await page
                        .locator(".mn_SetNav_item")
                        .evaluateAll((es) => es.map((e) => e.dataset.group));
                    check(
                        "wide group order",
                        groups.join(",") ===
                            "newChats,boxes,coordinator,notifications,account,appearance,forYou,archive,devices,people,users,developer",
                    );
                    check("sign out at foot", nav.y + nav.height - signout.y - signout.height <= 16);
                } else {
                    check("screen back", await page.locator(".mn_SetScreenBack").isVisible());
                    const target = await page.locator(".mn_SetNav_item").first().boundingBox();
                    check("44 px group target", target.height >= 44);
                    check(
                        "Account inline before New chats",
                        (await page.locator(".mn_SetInlineAccount").count()) === 1 &&
                            (await page.locator(".mn_SetInlineChats").count()) === 1 &&
                            (await page.locator(".mn_SetInlineAccount").boundingBox()).y <
                                (await page.locator(".mn_SetInlineChats").boundingBox()).y,
                    );
                    const signout = await page.locator(".mn_SetSignOut").boundingBox();
                    check("44 px sign out", signout.height >= 44);
                }
                const signout = page.locator(".mn_SetSignOut");
                await signout.click();
                check("sign out confirmation", await page.getByText("Sign out of this device?").isVisible());
                await page.locator('[data-action="sign-out-cancel"]').click();
                check("sign out cancel keeps Settings", await page.locator(".mn_Settings").isVisible());
                if (width === 1440 || !(await page.locator(".mn_SetInlineAccount").count()))
                    await page.locator('.mn_SetNav_item[data-group="account"]').click();
                const rows = page.locator("#mj-settings-account + .mj_SettingsSheet_rows > .mj_SettingsSheet_row");
                await rows.first().waitFor();
                const labels = await rows.evaluateAll((es) =>
                    es.slice(0, 4).map((e) => e.querySelector("span")?.textContent),
                );
                check("account row order", labels.join(",") === "User,Server,Device,Connection");
                check(
                    "account device name",
                    (await rows.nth(2).locator(".mn_SetValue").textContent()) === "alice-laptop",
                );
                const geometry = await rows.evaluateAll((es) =>
                    es.slice(0, 4).map((e) => e.getBoundingClientRect().height),
                );
                check(
                    "account row height",
                    geometry.length === 4 && geometry.every((h) => Math.abs(h - (width === 1440 ? 40 : 50)) <= 1),
                );
                if (width === 1440) {
                    const search = page.getByRole("searchbox", { name: "Search settings" });
                    await search.fill("default model");
                    await page.locator('.mn_SetNav_item[data-group="account"]').waitFor({ state: "detached" });
                    check(
                        "search filters groups",
                        (await page.locator('.mn_SetNav_item[data-group="account"]').count()) === 0,
                    );
                    await search.fill("");
                    await page.locator('.mn_SetNav_item[data-group="newChats"]').click();
                }
                const model = page.locator('select[data-setting="default_model"]');
                const first = page.locator("#mj-settings-new-chats + .mj_SettingsSheet_rows select").first();
                check(
                    "default model first",
                    full &&
                        (await model.count()) === 1 &&
                        (await first.getAttribute("data-setting")) === "default_model",
                );
                if (width === 390) {
                    const modelTarget =
                        full && (await model.count()) === 1
                            ? await model.evaluate((el) => ({
                                  height: el.getBoundingClientRect().height,
                                  font: parseFloat(getComputedStyle(el).fontSize),
                              }))
                            : null;
                    check(
                        "44 px model target, no iOS zoom",
                        !!modelTarget && modelTarget.height >= 44 && modelTarget.font >= 16,
                    );
                }
                // Measure the actual rows rather than a CSS declaration; pushed groups and
                // the inline Developer control must use the same scale as Account/New chats.
                const checkRows = async (name, locator) => {
                    const metrics = await locator.evaluateAll((es) =>
                        es
                            .filter((e) => e.getBoundingClientRect().height > 0)
                            .map((e) => ({
                                font: getComputedStyle(e).fontSize,
                                height: e.getBoundingClientRect().height,
                            })),
                    );
                    check(
                        `${name} row scale: ${JSON.stringify(metrics)}`,
                        metrics.length > 0 &&
                            metrics.every(
                                (m) =>
                                    m.font === (width === 390 ? "16px" : "13px") &&
                                    m.height >= (width === 390 ? 44 : 40),
                            ),
                    );
                };
                const paneRows = page.locator(".mn_SetGroup .mj_SettingsSheet_row");
                const back = page.locator(".mn_SetScreenBack");
                if (width === 390) {
                    await checkRows("Account", page.locator(".mn_SetInlineAccount .mj_SettingsSheet_row"));
                    await checkRows("New chats", page.locator(".mn_SetInlineChats .mj_SettingsSheet_row"));
                    await checkRows("Developer (inline)", page.locator(".mn_SetPhoneDeveloper .mj_SettingsSheet_row"));
                    await checkRows("navigation", page.locator(".mn_SetNav_item"));
                    await checkRows("Sign out", page.locator(".mn_SetSignOut"));
                }
                for (const group of ["coordinator", "appearance", "notifications", "devices"]) {
                    await page.locator(`.mn_SetNav_item[data-group="${group}"]`).click();
                    await paneRows.first().waitFor();
                    await checkRows(group, paneRows);
                    if (width === 390) await back.click();
                }
                if (width === 390) {
                    const search = page.getByRole("searchbox", { name: "Search settings" });
                    await search.fill("default");
                    await page.locator(".mn_SetResult").first().waitFor();
                    await checkRows("search results", page.locator(".mn_SetResult"));
                    await search.fill("developer");
                    await page.locator('.mn_SetGroup[data-group="developer"] .mj_SettingsSheet_row').first().waitFor();
                    await checkRows("Developer (search)", paneRows);
                    await back.click();
                } else {
                    await page.locator('.mn_SetNav_item[data-group="developer"]').click();
                    await checkRows("Developer", paneRows);
                }
                await page.locator('.mn_SetNav_item[data-group="people"]').click();
                const title = page.locator(".mn_SetHead_title");
                check(
                    "People uses the shared Settings header",
                    (await title.textContent()) === (width === 390 ? "People" : "Settings"),
                );
                if (width === 390) {
                    const titleBox = await title.boundingBox();
                    const backBox = await back.boundingBox();
                    check("People 20px title", (await title.evaluate((e) => getComputedStyle(e).fontSize)) === "20px");
                    check(
                        "People glass Back",
                        (await back.evaluate(
                            (e) =>
                                e.classList.contains("mn_Glass") && e.getAttribute("aria-label") === "Back to Settings",
                        )) &&
                            backBox.width >= 44 &&
                            backBox.height >= 44,
                    );
                    check("People title beside Back", titleBox.x >= backBox.x + backBox.width && titleBox.x < 80);
                    check("No old People header", (await page.locator(".mn_SetPeopleHead").count()) === 0);
                    await back.click();
                    check("People Back returns to Settings", await page.locator(".mn_SetInlineAccount").isVisible());
                }
                if (full) {
                    if (width === 1440) await page.keyboard.press("Escape");
                    else await page.locator(".mn_SetScreenBack").click();
                    await page.locator(".mn_SettingsScreen").waitFor({ state: "detached" });
                }
                check(
                    "Back/Escape leaves Settings",
                    full && new URL(page.url()).pathname === (width === 390 ? "/app/more" : "/app/chats"),
                );
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
}
// The look switch still promises a sheet in the current look, even with the new shell.
const legacyBrowser = await chromium.launch();
try {
    for (const theme of ["light", "dark"]) {
        const { context, page } = await openPage(legacyBrowser, {
            viewport: { width: 1440, height: 900 },
            theme,
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&list=1&theme=${theme}&look.shell=new&look.settings=current&settings-screen=1`,
        });
        try {
            const before = new URL(page.url()).pathname;
            await page.locator(".mj_NavRail_settings").click();
            const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
            await sheet.waitFor();
            count++;
            if (
                new URL(page.url()).pathname !== before ||
                !(await page.locator(".mj_SettingsScrim").isVisible()) ||
                (await page.locator(".mn_SettingsScreen").count()) !== 0
            )
                failures.push(`current ${theme}: Settings opens a sheet without routing`);
            await sheet.getByRole("button", { name: "Done", exact: true }).click();
            await sheet.waitFor({ state: "detached" });
            count++;
            if (new URL(page.url()).pathname !== before) failures.push(`current ${theme}: Done retains the route`);
        } finally {
            await context.close();
        }
    }
} finally {
    await legacyBrowser.close();
}
server.close();
console.log(`${count - failures.length}/${count} passed; ${failures.length} failures`);
for (const failure of failures) console.log(failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
