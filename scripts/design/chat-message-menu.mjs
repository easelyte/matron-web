/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// ADD 24: the message menu and Event source sheet, at desktop and phone widths.
// Measure against the prototype's spacing, typography and responsive sheet geometry.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
const out = path.join(OUT, "chat-message-menu");
fs.mkdirSync(out, { recursive: true });
try {
    for (const width of [1280, 390]) {
        for (const theme of ["light", "dark"]) {
            const phone = width === 390;
            const label = `${width}-${theme}`;
            const { page, context, errors, blocked } = await openPage(browser, {
                viewport: { width, height: 860 },
                device: phone ? { isMobile: true, hasTouch: true } : undefined,
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=${theme}`,
            });
            try {
                const row = page.locator("[data-event-id] .mj_Markdown").last();
                await row.waitFor();
                // Track actual requests (the harness freezes the browser's performance clock).
                const requests = [];
                page.on("request", (request) => requests.push(request.url()));
                const loaded = (assets, name) =>
                    assets.some((asset) => asset.includes(`/assets/${name}.`) && asset.endsWith(".js"));
                const blockedBefore = blocked.length;
                const menu = page.locator(".mj_EventRowMenu");
                if (phone) {
                    await row.scrollIntoViewIfNeeded();
                    const rect = await row.boundingBox();
                    const pointer = { pointerId: 1, pointerType: "touch", clientX: rect.x + 5, clientY: rect.y + 5 };
                    await row.dispatchEvent("pointerdown", pointer);
                    await menu.waitFor();
                    await row.dispatchEvent("pointerup", pointer);
                } else {
                    await row.click({ button: "right" });
                    await menu.waitFor();
                }
                // A request after first opening proves the menu was not loaded at startup.
                const afterMenu = [...requests];
                const items = menu.getByRole("menuitem");
                assert.deepEqual(await items.allTextContents(), [
                    "Reply",
                    "Copy",
                    "Copy as Markdown",
                    ...(phone ? ["Select text"] : []),
                    "View source",
                ]);
                const metrics = await menu.evaluate((el) => {
                    const rect = el.getBoundingClientRect();
                    const item = el.querySelector("button");
                    const icon = item.querySelector("svg");
                    const sep = el.querySelector("[role=separator]");
                    return {
                        width: rect.width,
                        left: rect.left,
                        right: rect.right,
                        top: rect.top,
                        bottom: rect.bottom,
                        rowHeight: item.getBoundingClientRect().height,
                        radius: getComputedStyle(el).borderRadius,
                        padding: getComputedStyle(el).padding,
                        rows: [...el.querySelectorAll("button")].map((button) => {
                            const style = getComputedStyle(button);
                            const glyph = button.querySelector("svg").getBoundingClientRect();
                            return {
                                height: button.getBoundingClientRect().height,
                                radius: style.borderRadius,
                                padding: style.padding,
                                gap: style.gap,
                                weight: style.fontWeight,
                                iconWidth: glyph.width,
                                iconHeight: glyph.height,
                            };
                        }),
                        separatorHeight: sep.getBoundingClientRect().height,
                        separatorMargin: getComputedStyle(sep).margin,
                        font: getComputedStyle(item).fontSize,
                        iconColor: getComputedStyle(icon).color,
                        separatorWidth: sep.getBoundingClientRect().width,
                        focused: document.activeElement === item,
                    };
                });
                await page.screenshot({ path: path.join(out, `menu-${label}.png`) });
                await items.last().click();
                const source = page.getByRole("dialog", { name: "Event source" });
                await source.locator("pre").waitFor();
                const afterSource = [...requests];
                const sheet = await source.evaluate((el) => {
                    const card = el.querySelector(".mj_EventSource");
                    const body = el.querySelector(".mj_EventSource_body");
                    const json = el.querySelector("pre");
                    const meta = el.querySelector(".mj_EventSource_meta");
                    const header = el.querySelector("header");
                    const close = header.querySelector("button");
                    const footer = el.querySelector(".mj_EventSource_footer");
                    const c = getComputedStyle(card);
                    const r = card.getBoundingClientRect();
                    return {
                        width: r.width,
                        top: r.top,
                        bottom: r.bottom,
                        height: r.height,
                        radius: c.borderRadius,
                        background: c.backgroundColor,
                        padding: getComputedStyle(body).padding,
                        headerPadding: getComputedStyle(header).padding,
                        titleFont: getComputedStyle(header.querySelector("h2")).fontSize,
                        columns: getComputedStyle(meta).gridTemplateColumns.split(" ").length,
                        jsonPad: getComputedStyle(json).padding,
                        jsonRadius: getComputedStyle(json).borderRadius,
                        jsonWrap: getComputedStyle(json).whiteSpace,
                        jsonBorder: getComputedStyle(json).borderTopWidth,
                        jsonText: json.textContent,
                        note: footer.querySelector(".mj_EventSource_note").textContent,
                        closeHeight: close.getBoundingClientRect().height,
                        copyHeight: footer.querySelector(".mj_EventSource_copy").getBoundingClientRect().height,
                        focused: document.activeElement === footer.querySelector(".mj_EventSource_copy"),
                    };
                });
                await page.screenshot({ path: path.join(out, `source-${label}.png`) });
                await page.keyboard.press("Escape");
                await source.waitFor({ state: "hidden" });
                const checks = [
                    [loaded(afterMenu, "event-row-menu"), true, "menu chunk loaded on gesture"],
                    [loaded(afterMenu, "event-source"), false, "source not loaded with menu"],
                    [loaded(afterSource, "event-source"), true, "source chunk loaded on selection"],
                    [metrics.width, phone ? 230 : 200, "menu width"],
                    [metrics.font, phone ? "15px" : "13px", "menu font"],
                    [metrics.radius, phone ? "12px" : "9px", "menu radius"],
                    [metrics.padding, "4px", "menu padding"],
                    [metrics.separatorHeight, 1, "separator height"],
                    [metrics.separatorMargin, "4px -4px", "separator margin"],
                    [
                        metrics.rows.every(
                            (row) =>
                                Math.abs(row.height - (phone ? 44 : 28.1875)) <= 0.5 &&
                                row.radius === "5px" &&
                                row.padding === (phone ? "0px 12px" : "5px 9px") &&
                                row.gap === (phone ? "10px" : "8px") &&
                                row.weight === "400" &&
                                row.iconWidth === 15 &&
                                row.iconHeight === 15,
                        ),
                        true,
                        "each menu row",
                    ],
                    [metrics.iconColor, theme === "light" ? "rgb(92, 87, 79)" : "rgb(175, 184, 198)", "menu icon"],
                    [metrics.focused, true, "menu focus"],
                    [
                        metrics.left >= 8 && metrics.right <= width - 8 && metrics.top >= 8 && metrics.bottom <= 852,
                        true,
                        "menu clamp",
                    ],
                    [metrics.separatorWidth >= metrics.width - 2, true, "full-bleed separator"],
                    [sheet.width, phone ? 390 : 640, "source width"],
                    [sheet.radius, phone ? "16px 16px 0px 0px" : "16px", "source radius"],
                    [sheet.background, theme === "light" ? "rgb(255, 255, 255)" : "rgb(28, 36, 49)", "source surface"],
                    [sheet.padding, "10px 12px", "body padding"],
                    [sheet.headerPadding, "10px 12px", "header padding"],
                    [sheet.titleFont, phone ? "15px" : "16px", "title"], // type roles: the phone sheet title
                    [sheet.columns, phone ? 2 : 4, "metadata columns"],
                    [sheet.jsonPad, "10px 12px", "JSON padding"],
                    [sheet.jsonRadius, "10px", "JSON radius"],
                    [sheet.jsonWrap, "pre-wrap", "JSON wrapping"],
                    [sheet.jsonBorder, "0px", "JSON border"],
                    [sheet.note, `Read-only · ${Buffer.byteLength(sheet.jsonText)} bytes`, "byte count"],
                    [JSON.parse(sheet.jsonText).type, "text", "source event type"],
                    [sheet.focused, true, "source focus"],
                    [
                        phone
                            ? sheet.bottom === 860 && sheet.height <= 860 * 0.82 + 1
                            : Math.abs(sheet.top + sheet.height / 2 - 430) <= 1 && sheet.height <= 560,
                        true,
                        "source placement",
                    ],
                    [
                        !phone || (sheet.closeHeight >= 44 && sheet.copyHeight >= 44 && metrics.rowHeight >= 44),
                        true,
                        "phone targets",
                    ],
                    [errors.length, 0, "page errors"],
                    [blocked.length, blockedBefore, "new external requests"],
                ];
                for (const [actual, expected, name] of checks) {
                    if (actual !== expected) failures.push(`${label} ${name}: expected ${expected}, got ${actual}`);
                }
            } catch (error) {
                failures.push(`${label}: ${error.message}`);
            } finally {
                await context.close();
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
} else {
    console.log("Message menu and Event source match the desktop and phone design in both themes.");
}
