/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { chromium, expect } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const query = "screen=chats&parts=permissions&mode=quiet&platform=iphone&look.shell=new";
const target = "docs/release-notes.md";
const viewport = { width: 390, height: 844 };
const theme = "light";

try {
    const { context, page, errors } = await openPage(browser, {
        viewport,
        theme,
        url: `${base}/?${query}&look.chats=new&permissionProse=1`,
    });
    const card = (title) => page.locator(".mj_PromptCard").filter({ has: page.getByText(title, { exact: true }) });
    for (const [title, input] of [
        ["Allow Read?", target],
        ["Allow Work Calendar (list calendars)?", "pageSize"],
    ]) {
        const prompt = card(title);
        const details = prompt.locator("details");
        const summary = details.locator("summary");
        const raw = details.locator("pre");
        await expect(prompt).toBeVisible();
        await expect(summary, `${title} has a Details disclosure`).toHaveText("Details");
        await expect(prompt.locator("pre:visible")).toHaveCount(0);
        expect(await prompt.ariaSnapshot()).not.toContain(input);

        await summary.focus();
        await page.keyboard.press("Enter");
        await expect(raw).toBeVisible();
        await expect(raw).toContainText(input);
        expect(await prompt.ariaSnapshot()).toContain(input);
        await expect(summary).toBeFocused();
        await page.keyboard.press("Space");
        await expect(raw).toBeHidden();
        await page.keyboard.press("Tab");
        await expect(prompt.getByRole("button", { name: "Allow once" })).toBeFocused();
    }

    const command = page.locator('[data-event-id="3"] .mj_PromptCard pre:visible');
    await expect(command).toHaveText('printf "%s\\n" "' + "example-".repeat(12) + 'report"');
    await expect(command).toHaveCSS("white-space", "pre-wrap");
    await expect(command).toHaveCSS("overflow-wrap", "anywhere");
    await expect(card("Allow Glob?").locator("details, pre")).toHaveCount(0);
    await expect(page.locator('[data-event-id="5"] .mj_PromptCard pre:visible')).toHaveText("[ ]");
    expect(errors).toEqual([]);
    await context.close();

    const old = await openPage(browser, { viewport, theme, url: `${base}/?${query}&look.chats=current` });
    const read = old.page.locator('[data-event-id="1"] .mj_PromptCard');
    await expect(read.locator(".mj_PromptQuestion")).toContainText(target);
    await expect(read.locator("details")).toHaveCount(0);
    expect(old.errors).toEqual([]);
    await old.context.close();
    console.log("Quiet permission disclosures, keyboard access, command wrapping and old look passed");
} finally {
    await browser.close();
    server.close();
}
