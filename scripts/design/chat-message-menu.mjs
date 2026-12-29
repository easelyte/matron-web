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
const transcript = ".mj_ChatView_messageList";
const sender = ".mj_SenderName";
const bubble = ".mj_Markdown";
const corners = ".mj_MessageCorner";
const reply = ".mj_QuoteReplyCorner";
const latestCopy = ".mj_CopyMessageCorner[data-latest]";
const continuation = '.mj_TurnBlock[data-event-id="5"]';
// Event 5 in the status fixture, measured on fork/main (cd79d6a7) after fonts load.
const continuationHeight = { 1280: 38.796875, 900: 59.59375, 390: 66 };

async function continuationGeometry(page, width) {
    const row = page.locator(continuation);
    const body = row.locator(bubble);
    const actions = body.locator(corners);
    await body.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await row.locator(sender).count(), 0, "specimen is a continuation");
    const before = await body.boundingBox();
    assert(
        Math.abs(before.height - continuationHeight[width]) <= 0.5,
        `continuation matches fork/main height (${before.height} vs ${continuationHeight[width]})`,
    );
    if (width === 390) {
        assert.deepEqual(
            await actions.evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity)),
            ["0", "0"],
            "older continuation actions stay hidden until keyboard focus on touch",
        );
        return;
    }

    const opacity = () => actions.evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity));
    assert.deepEqual(await opacity(), ["0", "0"]);
    for (const dir of ["ltr", "rtl"]) {
        await page.evaluate((dir) => (document.documentElement.dir = dir), dir);
        const restingBody = await body.boundingBox();
        const restingRow = await row.boundingBox();
        await body.hover({ position: { x: restingBody.width / 2, y: restingBody.height / 2 } });
        assert.deepEqual(await opacity(), ["1", "1"]);
        assert.deepEqual(await body.boundingBox(), restingBody, "hover leaves the continuation bubble in place");
        assert.deepEqual(await row.boundingBox(), restingRow, "hover leaves the continuation row in place");
        const geometry = await body.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            const column = el.closest(".mj_ChatView_messageList");
            const lane = column.getBoundingClientRect();
            const laneStyle = getComputedStyle(column);
            const group = el.querySelector(".mj_MessageActions");
            return {
                rect: rect.toJSON(),
                laneLeft: lane.left + parseFloat(laneStyle.paddingLeft),
                laneRight: lane.right - parseFloat(laneStyle.paddingRight),
                inlineInset: parseFloat(style.borderInlineEndWidth),
                copy: group.querySelector(".mj_CopyMessageCorner").getBoundingClientRect().toJSON(),
                controls: Array.from(group.children, (button) => button.getBoundingClientRect().toJSON()),
            };
        });
        const { rect, laneLeft, laneRight, inlineInset, copy, controls } = geometry;
        const distanceToEnd = dir === "rtl" ? copy.left - rect.left : rect.right - copy.right;
        assert(Math.abs(distanceToEnd - inlineInset) <= 0.5, `${dir} Copy aligns to the bubble's inline end`);
        for (const control of controls) {
            assert(control.top < rect.top && control.bottom > rect.top, "continuation actions straddle the top edge");
            assert(
                control.left >= laneLeft && control.right <= laneRight,
                "continuation actions stay inside the column",
            );
        }
        await page.mouse.move(0, 0);
    }
    await row.focus();
    const focusedRow = await row.boundingBox();
    for (const name of ["Reply", "Copy message"]) {
        await page.keyboard.press("Tab");
        const button = actions.and(row.getByRole("button", { name, exact: true }));
        assert(await button.evaluate((el) => el.matches(":focus-visible")), `${name} takes visible keyboard focus`);
        assert.deepEqual(await opacity(), ["1", "1"]);
        assert.equal(
            (await row.boundingBox()).height,
            focusedRow.height,
            "focus leaves the continuation height unchanged",
        );
    }
}

async function actionGeometry(page, url, phone) {
    const message = phone
        ? page
              .locator(transcript)
              .locator("[data-event-id]")
              .filter({
                  has: page.locator(latestCopy),
              })
        : page
              .locator(transcript)
              .locator(".mj_TurnBlock")
              .filter({ has: page.locator(bubble) });
    const body = message.locator(bubble);
    const header = message.locator(sender);
    const actions = header.locator(corners);
    await header.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    const initialHeader = await header.boundingBox();
    const initialBody = await body.boundingBox();

    if (phone) {
        const copy = header.locator(latestCopy);
        assert.equal(await copy.evaluate((el) => getComputedStyle(el).opacity), "1", "latest Copy visible at rest");
        assert.equal(await header.locator(reply).isVisible(), false, "Reply hidden on touch");
        const box = await copy.boundingBox();
        assert(box.y >= initialHeader.y && box.y + box.height <= initialHeader.y + initialHeader.height);
        assert(Math.abs(box.x + box.width - (initialBody.x + initialBody.width)) <= 1, "Copy at bubble right");
        assert(box.y + box.height <= initialBody.y, "Copy above bubble");
        await continuationGeometry(page, 390);
        return;
    }

    const lane = await page.locator(transcript).evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return { left: left + parseFloat(style.paddingLeft), right: right - parseFloat(style.paddingRight) };
    });
    assert(Math.abs(initialBody.x - lane.left) <= 1, "specimen starts at the message column's left edge");
    assert(Math.abs(initialBody.x + initialBody.width - lane.right) <= 1, "specimen fills the message column");
    assert.equal(await actions.count(), 2);
    const opacity = () => actions.evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity));
    assert.deepEqual(await opacity(), ["0", "0"]);
    await body.hover({ position: { x: 25, y: 20 } });
    assert.deepEqual(await opacity(), ["1", "1"]);
    assert.deepEqual(await header.boundingBox(), initialHeader, "hover leaves the sender row in place");
    assert.deepEqual(await body.boundingBox(), initialBody, "hover leaves the bubble in place");
    const [replyBox, copyBox] = await Promise.all([actions.first().boundingBox(), actions.last().boundingBox()]);
    for (const box of [replyBox, copyBox]) {
        assert(box.x >= lane.left && box.x + box.width <= lane.right, "action stays inside the message column");
        assert(box.y >= initialHeader.y && box.y + box.height <= initialHeader.y + initialHeader.height);
    }
    assert.equal(replyBox.y, copyBox.y);
    assert(copyBox.x > replyBox.x + replyBox.width, "actions have a gap");
    assert(Math.abs(copyBox.x + copyBox.width - lane.right) <= 1, "actions align with the bubble's right edge");
    await page.mouse.move(0, 0);
    await header.locator("a").focus();
    await page.keyboard.press("Tab");
    assert(await actions.first().evaluate((el) => el.matches(":focus-visible")), "Reply takes visible keyboard focus");
    assert.deepEqual(await opacity(), ["1", "1"]);
    await page.keyboard.press("Tab");
    assert(
        await header.getByRole("button", { name: "Copy message" }).evaluate((el) => el.matches(":focus-visible")),
        "Copy follows Reply in the sender row",
    );

    await page.goto(url);
    const own = page
        .locator('.mj_EventTile[data-self="true"]')
        .filter({ has: page.locator(reply) })
        .last();
    await own.locator(bubble).hover();
    assert(
        await own.locator(reply).evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const y = rect.top + rect.height / 2;
            return [rect.left + 1, rect.right - 1].every((x) => el.contains(document.elementFromPoint(x, y)));
        }),
        "both edges of own Reply are clickable",
    );

    await page.mouse.move(0, 0);
    await continuationGeometry(page, page.viewportSize().width);
}

try {
    const url = `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=light`;
    for (const width of [1280, 900, 390]) {
        const phone = width === 390;
        const { page, context } = await openPage(browser, {
            viewport: { width, height: 860 },
            device: phone ? { isMobile: true, hasTouch: true } : undefined,
            now: Date.parse("2026-06-10T10:42:00Z"),
            theme: "light",
            url: phone ? url : `${url}&richText=1`,
        });
        try {
            await actionGeometry(page, url, phone);
        } catch (error) {
            failures.push(`${width} actions: ${error.message}`);
        } finally {
            await context.close();
        }
    }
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
                const holdMessage = async () => {
                    await row.scrollIntoViewIfNeeded();
                    const rect = await row.boundingBox();
                    const pointer = { pointerId: 1, pointerType: "touch", clientX: rect.x + 5, clientY: rect.y + 5 };
                    await row.dispatchEvent("pointerdown", pointer);
                    await menu.waitFor();
                    await row.dispatchEvent("pointerup", pointer);
                };
                if (phone) await holdMessage();
                else {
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
                if (phone) {
                    await menu.getByRole("menuitem", { name: "Select text" }).click();
                    assert(await row.evaluate((el) => el.hasAttribute("data-selecting")));
                    assert(
                        await row.evaluate((el) => {
                            const selection = document.getSelection();
                            return (
                                el.contains(selection.anchorNode) &&
                                selection.toString().trim() === el.textContent.trim()
                            );
                        }),
                        "Select text selects the message body",
                    );
                    await holdMessage();
                    assert.equal(await row.evaluate((el) => el.hasAttribute("data-selecting")), false);
                }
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
    console.log("Message actions, message menu and Event source pass desktop and phone checks.");
}
