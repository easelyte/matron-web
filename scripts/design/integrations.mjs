/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { chromium, webkit } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { openPage, serve } from "./lib.mjs";

const shots = process.argv.find((arg) => arg.startsWith("--shots="))?.slice(8);
if (shots) fs.mkdirSync(shots, { recursive: true });
const { base, server } = await serve();
const failures = [];
let count = 0;

async function scenario(browser, width, theme, mode, run) {
    const phone = width === 390;
    const { context, page, errors } = await openPage(browser, {
        viewport: { width, height: phone ? 844 : 900 },
        device: { deviceScaleFactor: 2 },
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&list=1&look.shell=new&look.settings=new&settings-screen=1&theme=${theme}${mode ? `&integrations=${mode}` : ""}`,
    });
    const check = (name, ok) => {
        count++;
        if (!ok) failures.push(`${browser.browserType().name()} ${width} ${theme} ${mode}: ${name}`);
    };
    const openMore = () => page.getByRole("button", { name: /^More/ }).click();
    const settings = () =>
        phone
            ? page.locator('.mn_ShellMore_row[data-nav="settings"]').click()
            : page.locator(".mj_NavRail_settings").click();
    const entry = phone
        ? page.locator('.mn_ShellMore_row[data-nav="integrations"]')
        : page.locator('.mn_SetNav_item[data-group="integrations"]');
    try {
        await run({ page, check, phone, openMore, settings, entry });
        check(`page errors ${errors.join(", ")}`, errors.length === 0);
    } catch (error) {
        failures.push(`${width} ${theme} ${mode}: ${error}`);
    } finally {
        await context.close();
    }
}

async function rows(locator) {
    return locator.evaluateAll((elements) =>
        elements.map((row) => {
            const rect = row.getBoundingClientRect();
            const css = getComputedStyle(row);
            const tile = row.querySelector(".mn_IntegrationLogo")?.getBoundingClientRect();
            const mark = row.querySelector(".mn_IntegrationLogo img")?.getBoundingClientRect();
            const text = row.querySelector(".mj_SettingsSheet_switchText .mj_SettingsSheet_help");
            const name = row.querySelector("strong");
            const line = getComputedStyle(row, "::before");
            return {
                height: rect.height,
                font: css.fontSize,
                help: text && getComputedStyle(text).fontSize,
                padding: [css.paddingBlockStart, css.paddingInlineStart],
                gap: css.columnGap,
                weight: name && getComputedStyle(name).fontWeight,
                divider: line.content === "none" ? null : parseFloat(line.left),
                textStart: name && name.getBoundingClientRect().left - rect.left,
                tile: tile?.width,
                mark: mark?.width,
                centered:
                    !tile ||
                    (Math.abs(tile.y + tile.height / 2 - rect.y - rect.height / 2) <= 0.5 &&
                        (!mark ||
                            (Math.abs(mark.x + mark.width / 2 - tile.x - tile.width / 2) <= 0.5 &&
                                Math.abs(mark.y + mark.height / 2 - tile.y - tile.height / 2) <= 0.5))),
                fits:
                    row.scrollWidth <= row.clientWidth &&
                    [...row.children].every((child) => {
                        const childRect = child.getBoundingClientRect();
                        return (
                            childRect.left >= rect.left - 0.5 &&
                            childRect.right <= rect.right + 0.5 &&
                            childRect.top >= rect.top - 0.5 &&
                            childRect.bottom <= rect.bottom + 0.5 &&
                            child.scrollWidth <= child.clientWidth
                        );
                    }),
            };
        }),
    );
}

const sizes = (locator) =>
    locator.evaluateAll((buttons) =>
        buttons.map((button) => {
            const css = getComputedStyle(button);
            const rect = button.getBoundingClientRect();
            return {
                like: [rect.height, css.fontSize, css.fontWeight, css.borderRadius].join(" "),
                width: rect.width,
                right: rect.right,
                // The tap band a phone draws around a control.
                tap: parseFloat(getComputedStyle(button, "::after").height) || rect.height,
            };
        }),
    );

/** A service's page with its switches, and what a change comes to. */
async function switches({ page, check, phone, openMore, settings, entry }, engine, theme, mode) {
    if (phone) await openMore();
    await settings();
    await page.locator(".mn_Settings").waitFor();
    // The switch is the app's segmented control: Appearance has the other one on this screen.
    await page.locator('.mn_SetNav_item[data-group="appearance"]').click();
    const appearance = page.locator(".mn_Settings .mj_SettingsSheet_appearance button");
    await appearance.first().waitFor();
    const reference = await sizes(appearance);
    if (phone) {
        await page.getByRole("button", { name: "Back to Settings" }).click();
        await page.getByRole("button", { name: "Back to More" }).click();
    }
    await entry.click();
    const list = page.locator(".mn_Integrations");
    await list.getByRole("button", { name: /^Gmail/ }).waitFor();
    const shot = async (name) => {
        if (shots && engine === chromium) {
            await page.screenshot({ path: path.join(shots, `${name}-${phone ? "phone" : "mac"}-${theme}.png`) });
        }
    };
    if (mode === "switch") {
        const drive = list.getByRole("button", { name: /^Google Drive/ }).locator(".mn_IntegrationState");
        check("Claude off, Codex on reads Differs", (await drive.textContent()) === "Differs");
        check("no read-only note", (await list.getByText("You can't change anything here yet.").count()) === 0);
        await shot("list");
    }
    await list.getByRole("button", { name: /^Gmail/ }).click();
    const group = list.getByRole("group", { name: "When Claude can use Gmail on studio" });
    await group.waitFor();
    check("a switch per box", (await list.getByRole("group").count()) === 2);
    const choose = (name) => group.getByRole("button", { name, exact: true }).click();
    if (mode === "switch") {
        const buttons = await sizes(group.getByRole("button"));
        check(
            `segment as Appearance: ${buttons[0].like} / ${reference[0].like}`,
            buttons.every((button) => button.like === reference[0].like),
        );
        if (phone)
            check(
                "44 px targets",
                buttons.every((button) => button.tap >= 44 && button.width >= 44),
            );
        const edges = await sizes(list.getByRole("group").getByRole("button", { name: "Every chat" }));
        check("switches end on one edge", Math.abs(edges[0].right - edges[1].right) <= 0.5);
    } else if (mode === "saving" || mode === "waiting") {
        if (mode === "saving") await choose("Off");
        await group
            .locator("xpath=..")
            .getByText(mode === "saving" ? "Saving…" : "Waiting for studio", { exact: true })
            .waitFor();
    } else {
        await choose("Off");
        await list.getByRole("alert").getByText("Couldn't save this").waitFor();
        if (phone) check("44 px Retry", (await list.getByRole("button", { name: "Retry" }).boundingBox()).height >= 44);
    }
    check(
        "nothing overflows",
        await list.evaluate((el) =>
            [...el.querySelectorAll(".mj_SettingsSheet_row")].every((row) => row.scrollWidth <= row.clientWidth),
        ),
    );
    await shot(mode === "switch" ? "on" : mode === "save-error" ? "error" : mode);
}

try {
    for (const [engine, width] of [
        [chromium, 390],
        [chromium, 1440],
        [webkit, 390],
    ]) {
        const browser = await engine.launch();
        try {
            for (const theme of ["dark", "light"]) {
                await scenario(
                    browser,
                    width,
                    theme,
                    "1",
                    async ({ page, check, phone, openMore, settings, entry }) => {
                        if (phone) await openMore();
                        await settings();
                        await page.locator(".mn_Settings").waitFor();
                        if (!phone) await page.locator('.mn_SetNav_item[data-group="newChats"]').click();
                        const neighbor = page.locator(
                            phone ? ".mn_SetInlineChats .mj_SettingsSheet_row" : ".mn_SetGroup .mj_SettingsSheet_row",
                        );
                        await neighbor.first().waitFor();
                        const reference = (await rows(neighbor)).find((row) => row.help);
                        check("neighbor reference has secondary text", !!reference);
                        if (phone) {
                            await page.getByRole("button", { name: "Back to More" }).click();
                            await entry.waitFor();
                            check(
                                "entry immediately before Settings",
                                await entry.evaluate((el) => el.nextElementSibling?.dataset.nav === "settings"),
                            );
                        }
                        await entry.click();
                        const list = page.locator(".mn_Integrations");
                        const row = list.locator(".mn_IntegrationRow");
                        await row.first().waitFor();
                        check(
                            "route",
                            new URL(page.url()).pathname === (phone ? "/app/integrations" : "/app/settings"),
                        );
                        if (phone) {
                            const bar = page.getByTestId("shell-tab-bar");
                            check("phone list keeps the tab bar", await bar.isVisible());
                            const barBox = await bar.boundingBox();
                            const listBox = await list.boundingBox();
                            check("list clears the tab bar", barBox && listBox.y + listBox.height <= barBox.y);
                        }
                        check("seven rows", (await row.count()) === 7);
                        check(
                            "a logo for each known service",
                            (await list.locator(".mn_IntegrationLogo img").count()) === 6,
                        );
                        check("search hidden for seven rows", (await list.getByRole("searchbox").count()) === 0);
                        const metrics = await rows(row);
                        const first = metrics[0];
                        check(
                            "rows equal height",
                            metrics.every((m) => Math.abs(m.height - first.height) <= 0.5),
                        );
                        check(
                            "logos centered within 0.5 px",
                            metrics.every((m) => m.centered && m.tile === 36 && (!m.mark || m.mark === 18)),
                        );
                        check(
                            "row height as drawn",
                            metrics.every((m) => Math.abs(m.height - (phone ? 56 : 48)) <= 0.5),
                        );
                        check(
                            "semibold names, dividers from the text",
                            metrics.every(
                                (m) =>
                                    m.weight === "600" &&
                                    (m.divider === null || Math.abs(m.divider - m.textStart) <= 0.5),
                            ),
                        );
                        check(
                            "8 px logo gap",
                            metrics.every((m) => m.gap === "8px"),
                        );
                        check(
                            "44 px row targets",
                            metrics.every((m) => m.height >= 44),
                        );
                        check(
                            "rows fit",
                            metrics.every((m) => m.fits),
                        );
                        check(
                            "neighbor typography and padding",
                            !!reference &&
                                metrics.every(
                                    (m) =>
                                        m.font === reference.font &&
                                        m.help === reference.help &&
                                        m.padding.join() === reference.padding.join(),
                                ),
                        );
                        const note = list.getByText("You can't change anything here yet.");
                        check(
                            "list fits in the visible pane",
                            await note.evaluate(
                                (el) =>
                                    el.getBoundingClientRect().bottom <=
                                    (el.closest(".mn_SetPane")?.getBoundingClientRect().bottom ?? innerHeight),
                            ),
                        );
                        console.log(
                            `${engine.name()} ${width} ${theme} rows ${JSON.stringify(first)} settings ${JSON.stringify(reference)}`,
                        );
                        if (shots && engine === chromium && (phone || theme === "dark")) {
                            await page.screenshot({
                                path: path.join(
                                    shots,
                                    phone ? `list-phone${theme === "light" ? "-light" : ""}.png` : "list-mac.png",
                                ),
                            });
                        }
                        await list.getByRole("button", { name: /^Gmail/ }).click();
                        await list.getByRole("heading", { name: "Gmail" }).waitFor();
                        if (phone)
                            check(
                                "phone detail hides the tab bar",
                                !(await page.getByTestId("shell-tab-bar").isVisible()),
                            );
                        check(
                            "both boxes",
                            (await list.getByRole("heading", { name: /^(laptop|desk)$/ }).count()) === 2,
                        );
                        check(
                            "both agents on each box",
                            (await list.getByText("Claude", { exact: true }).count()) === 2 &&
                                (await list.getByText("Codex", { exact: true }).count()) === 2,
                        );
                        check("one check time per box", (await list.getByText(/^Checked /).count()) === 2);
                        const service = await rows(list.locator(".mj_SettingsSheet_rows .mj_SettingsSheet_row"));
                        check(
                            "service rows: semibold, dividers from the text",
                            service.every(
                                (m) =>
                                    m.weight === "600" &&
                                    m.height >= (phone ? 56 : 44) &&
                                    (m.divider === null || Math.abs(m.divider - m.textStart) <= 0.5),
                            ),
                        );
                        const link = list.getByRole("link", { name: "Connect or disconnect it on claude.ai" });
                        check(
                            "account link target and tap area",
                            (await link.getAttribute("href")) === "https://claude.ai/settings/connectors" &&
                                (await link.boundingBox()).height >= 44,
                        );
                        if (shots && engine === chromium && theme === "dark") {
                            await page.screenshot({
                                path: path.join(shots, phone ? "service-phone.png" : "service-mac.png"),
                            });
                        }
                        const back = page.getByRole("button", { name: "Back to Integrations" });
                        check("back tap area", (await back.boundingBox()).height >= 44);
                        await back.click();
                        await row.first().waitFor();
                        if (phone) {
                            await page.getByRole("button", { name: "Back to More" }).click();
                            await entry.waitFor();
                            check("back returns to More", new URL(page.url()).pathname === "/app/more");
                        }
                    },
                );
            }
        } finally {
            await browser.close();
        }
    }

    const browser = await chromium.launch();
    try {
        for (const mode of [null, "empty", "error", "one-box", "search"]) {
            await scenario(browser, 390, "dark", mode, async ({ page, check, openMore, entry }) => {
                await openMore();
                await page.getByRole("heading", { name: "More" }).waitFor();
                if (!mode) {
                    check("feature disabled hides entry", (await entry.count()) === 0);
                    return;
                }
                await entry.click();
                const list = page.locator(".mn_Integrations");
                await list.waitFor();
                if (mode === "empty") {
                    await list.getByText("No box has reported yet.").waitFor();
                    check("no empty groups", (await list.locator(".mj_SettingsSheet_group").count()) === 0);
                } else if (mode === "error") {
                    await list.getByRole("alert").getByText("Couldn't load this").waitFor();
                    await list.getByRole("button", { name: "Retry" }).click();
                    await list.getByRole("button", { name: /^Gmail/ }).waitFor();
                    check("retry clears error", (await list.getByRole("alert").count()) === 0);
                } else if (mode === "one-box") {
                    await list.getByRole("button", { name: /^Gmail/ }).click();
                    await list.getByRole("heading", { name: "Gmail" }).waitFor();
                    check(
                        "single box hides its heading",
                        (await list.getByRole("heading", { name: "laptop" }).count()) === 0,
                    );
                } else {
                    const search = list.getByRole("searchbox", { name: "Search integrations" });
                    await search.fill("reading");
                    check(
                        "filters rows",
                        (await list.locator(".mn_IntegrationRow").count()) === 1 &&
                            (await list.getByRole("button", { name: /^Reading list/ }).isVisible()),
                    );
                    await search.fill("no matches expected");
                    await list.getByText("No integrations match.").waitFor();
                }
            });
        }
    } finally {
        await browser.close();
    }

    for (const [engine, width] of [
        [chromium, 390],
        [chromium, 1440],
        [webkit, 390],
    ]) {
        const browser = await engine.launch();
        try {
            for (const theme of ["dark", "light"]) {
                for (const mode of ["switch", "saving", "waiting", "save-error"]) {
                    await scenario(browser, width, theme, mode, (run) => switches(run, engine, theme, mode));
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}

console.log(`${count - failures.length}/${count} passed; ${failures.length} failures`);
for (const failure of failures) console.log(failure);
if (failures.length) process.exitCode = 1;
