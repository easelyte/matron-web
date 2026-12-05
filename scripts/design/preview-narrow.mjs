/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Strict check of the real chat's file opening and preview placement in both themes. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, devices, expect } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const shots = path.join(OUT, "preview-narrow");
fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const near = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);

try {
    for (const theme of ["light", "dark"]) {
        for (const [width, mode] of [
            [900, "viewer"],
            [999, "viewer"],
            [1000, "over"],
            [1050, "over"],
            [1099, "over"],
            [1100, "squeeze"],
            [390, "viewer"],
        ]) {
            const { page, context, errors, blocked } = await openPage(browser, {
                device: width === 390 ? devices["iPhone 13"] : undefined,
                viewport: { width, height: 900 },
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                url: `${base}/?screen=chats&look.shell=new&look.chats=new&look.files=new&status=1&previewImage=1&theme=${theme}`,
            });
            try {
                const chat = page.locator(".mj_ChatView_wrapper");
                const chip = chat.locator('[data-file-ref="fixture-wide-timeline.svg"]');
                const pane = page.locator(".mn_FilePreview");
                const viewer = page.locator(".mn_MediaViewer");
                const image = chat.getByRole("button", { name: "Open image, Example chart" });
                await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
                await expect(chip).toBeVisible();
                await expect(image).toBeVisible();
                const before = await chat.boundingBox();
                const shot = async (suffix = "") => {
                    await page.mouse.move(0, 0);
                    await page.evaluate(() => document.fonts.ready);
                    await page.screenshot({
                        path: path.join(shots, `${width}-${theme}${suffix}.png`),
                        animations: "disabled",
                        caret: "hide",
                    });
                };
                const checkViewer = async (opener, suffix) => {
                    await expect(viewer).toBeVisible();
                    await expect(pane).toHaveCount(0);
                    await expect(viewer).toHaveAttribute("role", "dialog");
                    const img = viewer.locator(".mj_MediaViewer_img");
                    await expect(img).toBeVisible();
                    await img.evaluate((el) => el.decode());
                    const box = await viewer.boundingBox();
                    // The existing desktop viewer occupies the entire area beside the navigation rail.
                    const rail = await page.locator(".mj_NavRail").boundingBox();
                    const left = rail ? rail.x + rail.width : 0;
                    near(box.x, left, "viewer starts after navigation");
                    near(box.y, 0, "viewer top edge");
                    near(box.x + box.width, width, "viewer right edge");
                    assert.ok(box.x < before.x || width === 390, "viewer covers the chat list as well");
                    near(box.height, 900, "full viewer height");
                    // The existing full viewer's Close button is its back-to-chat control.
                    const back = viewer.getByRole("button", { name: "Close", exact: true });
                    await expect(back).toBeVisible();
                    await shot(suffix);
                    await back.click();
                    await expect(viewer).toHaveCount(0);
                    await expect(pane).toHaveCount(0);
                    await expect(opener).toBeVisible();
                    await expect(chat).toBeVisible();
                    const after = await chat.boundingBox();
                    near(after.x, before.x, "restored chat left edge");
                    near(after.width, before.width, "restored chat width");
                };
                await chip.click();
                if (mode === "viewer") {
                    await checkViewer(chip, "");
                } else {
                    await expect(viewer).toHaveCount(0);
                    await expect(pane).toHaveAttribute("data-mode", mode);
                    const previewImage = pane.locator(".mn_FilePreview_body img");
                    await expect(previewImage).toBeVisible();
                    await previewImage.evaluate((el) => el.decode());
                    const panel = await pane.boundingBox();
                    const host = await chat.boundingBox();
                    near(panel.x + panel.width, before.x + before.width, "right edge");
                    near(panel.y, before.y, "top edge");
                    near(panel.height, before.height, "height");
                    if (mode === "over") {
                        near(host.x, before.x, "chat left edge");
                        near(host.width, before.width, "chat not squeezed");
                        assert.ok(panel.x > host.x && panel.x < host.x + host.width, "panel overlaps chat");
                    } else {
                        near(host.x + host.width, panel.x, "panel beside chat");
                        assert.ok(host.width >= 415 && panel.width >= 320, "chat and panel keep their minimum widths");
                    }
                    await shot();
                    await pane.getByRole("button", { name: "Close preview" }).click();
                    await expect(pane).toHaveCount(0);
                    await expect(chip).toBeVisible();
                }
                // Inline images already use the full viewer on main, including above the breakpoint.
                await image.click();
                await checkViewer(image, "-image");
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
                console.log(`${width}px ${theme}: ${mode}, back to chat, inline image viewer`);
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
