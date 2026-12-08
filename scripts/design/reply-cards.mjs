/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = process.env.MATRON_REPLY_SHOTS ?? ".superpowers/shots/reply-cards";
fs.mkdirSync(shots, { recursive: true });

const near = (actual, expected, label) =>
    assert(Math.abs(actual - expected) <= 1, `${label}: expected ${expected} ± 1, got ${actual}`);
const measure = (locator) =>
    locator.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            px: parseFloat(s.paddingLeft),
            py: parseFloat(s.paddingTop),
            radius: parseFloat(s.borderTopLeftRadius),
            border: parseFloat(s.borderLeftWidth),
            borderColor: s.borderLeftColor,
            borderTop: parseFloat(s.borderTopWidth),
            borderTopColor: s.borderTopColor,
            bg: s.backgroundColor,
            color: s.color,
            size: parseFloat(s.fontSize),
            weight: s.fontWeight,
            line: parseFloat(s.lineHeight),
            gap: parseFloat(s.columnGap),
            decoration: s.textDecorationLine,
            hit: r.height - 2 * (parseFloat(getComputedStyle(el, "::after").top) || 0),
        };
    });
const colors = {
    light: {
        ink: "rgb(27, 24, 21)",
        muted: "rgb(92, 87, 79)",
        card: "rgb(255, 255, 255)",
        line: "rgb(216, 209, 197)",
        accent: "rgb(10, 96, 109)",
        on: "rgb(255, 255, 255)",
        raised: "rgb(255, 255, 255)",
        buttonBorder: "color(srgb 0.105882 0.0941176 0.0823529 / 0.18)",
        fieldBorder: "color(srgb 0.105882 0.0941176 0.0823529 / 0.34)",
        eventFill: "color(srgb 0.955882 0.952353 0.941765)",
        eventInk: "color(srgb 0.24 0.23 0.22)",
    },
    dark: {
        ink: "rgb(230, 234, 241)",
        muted: "rgb(175, 184, 198)",
        card: "rgb(28, 36, 49)",
        line: "rgb(44, 54, 70)",
        accent: "rgb(110, 205, 220)",
        on: "rgb(22, 24, 26)",
        raised: "rgb(38, 49, 67)",
        buttonBorder: "color(srgb 0.901961 0.917647 0.945098 / 0.18)",
        fieldBorder: "color(srgb 0.901961 0.917647 0.945098 / 0.34)",
        eventFill: "color(srgb 0.0868627 0.112941 0.155098)",
        eventInk: "color(srgb 0.783137 0.801176 0.832157)",
    },
};
function textStyle(m, size, weight, color) {
    near(m.size, size, "font size");
    assert.equal(m.weight, weight);
    assert.equal(m.color, color);
    assert.equal(m.decoration, "none");
}
function button(m, c, kind, phone) {
    near(m.height, 32, "button height");
    near(m.px, 8, "button padding");
    textStyle(m, 12, "500", kind === "primary" ? c.on : kind === "text" ? c.accent : c.ink);
    near(m.radius, kind === "text" ? 0 : 8, "button radius");
    near(m.border, kind === "text" ? 0 : 1, "button border");
    assert.equal(m.bg, kind === "primary" ? c.accent : kind === "text" ? "rgba(0, 0, 0, 0)" : c.raised);
    if (kind === "primary") assert.equal(m.borderColor, c.accent);
    if (kind === "secondary") {
        assert.equal(m.borderColor, c.buttonBorder);
    }
    if (phone) assert(m.hit >= 44);
}
let failures = 0;
try {
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            const c = colors[theme];
            const phone = width === 390;
            for (const mode of ["actions", "long", "answered", "closed", "headings", "milestone"]) {
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: 844 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&replyCards=${mode}&platform=${phone ? "iphone" : "mac"}&theme=${theme}&look.chats=new&look.shell=new`,
                });
                try {
                    if (mode === "milestone") {
                        const card = page.locator("button.mj_TrackerCard");
                        await card.waitFor();
                        assert.equal((await measure(card.locator(".mj_TrackerCard_row"))).bg, "rgba(0, 0, 0, 0)");
                        // The title reads like an item card's: body size, medium weight, two lines at most.
                        const title = await card.locator(".mj_TrackerCard_title").evaluate((el) => {
                            const style = getComputedStyle(el);
                            return [style.fontSize, style.fontWeight, style.webkitLineClamp];
                        });
                        assert.deepEqual(title, ["13px", "500", "2"]);
                        if (theme === "light") await page.screenshot({ path: `${shots}/${width}-milestone.png` });
                        continue;
                    }
                    const card = page.locator(".mj_ReplyCard");
                    await card.waitFor({ timeout: 5000 });
                    if (mode === "headings") {
                        const heading = card.locator(".mj_TrackerProse h2");
                        await heading.waitFor();
                        assert.equal(await heading.evaluate((el) => getComputedStyle(el).display), "inline");
                        assert.equal(
                            await card
                                .locator(".mj_TrackerProse li")
                                .first()
                                .evaluate((el) => getComputedStyle(el, "::before").content),
                            '" · "',
                        );
                        const more = card.getByRole("button", { name: "more" });
                        await more.waitFor();
                        if (theme === "light") await page.screenshot({ path: `${shots}/${width}-headings.png` });
                        await more.click();
                        assert.notEqual(await heading.evaluate((el) => getComputedStyle(el).display), "inline");
                        continue;
                    }
                    if (mode === "closed") {
                        await card.locator(".mj_TrackerStatusPill").getByText("Answered", { exact: true }).waitFor();
                        assert.equal(await card.locator(".mj_ReplyCard_actions").count(), 0);
                        if (theme === "light") await page.screenshot({ path: `${shots}/${width}-closed.png` });
                        continue;
                    }
                    if (mode === "answered")
                        await card.getByText("Replied", { exact: true }).waitFor({ timeout: 2000 });
                    else await card.getByRole("button", { name: "Approve" }).waitFor({ timeout: 2000 });
                    assert.equal(await card.locator(".mj_ReplyCard_head .mj_TrackerStatusPill").count(), 1);
                    const m = await measure(card);
                    const lane = await measure(page.locator(".mj_ChatView_timeline"));
                    // Cards fill the inset phone lane and the full wide chat lane.
                    near(m.width, lane.width - 2 * (m.x - lane.x), "card width");
                    near(m.px, 0, "card padding");
                    near(m.py, 0, "card padding");
                    near(m.radius, 12, "card radius");
                    near(m.border, 1, "card border");
                    assert.equal(m.borderColor, c.line);
                    assert.equal(m.bg, c.card);
                    const head = await measure(card.locator(".mj_ReplyCard_head"));
                    const icon = await measure(card.locator(".mj_ReplyCard_head svg"));
                    const number = await measure(card.locator(".mj_ReplyCard_head a"));
                    near(head.px, 10, "header inset");
                    near(head.gap, 6, "header gap");
                    near(head.py, mode === "answered" ? 6 : 5, "header top inset");
                    near(icon.width, mode === "answered" ? 13 : 16, "glyph width");
                    near(icon.height, mode === "answered" ? 13 : 16, "glyph height");
                    if (mode !== "answered")
                        assert.equal(icon.color, theme === "light" ? "rgb(119, 79, 0)" : "rgb(255, 196, 82)");
                    button(number, c, "text", phone);
                    if (mode === "answered") {
                        near(m.height, 46, "answered height");
                        textStyle(head, 12, "400", c.muted);
                        assert.equal(icon.color, c.muted);
                        assert.equal(await card.locator(".mj_ReplyCard_event").count(), 0);
                        assert.equal(await card.getByRole("button").count(), 0);
                        assert.equal(await card.locator(".mj_ReplyCard_head b").count(), 0);
                    } else {
                        const title = await measure(card.locator(".mj_ReplyCard_head b"));
                        textStyle(title, 13, "600", c.ink);
                        const event = await measure(card.locator(".mj_ReplyCard_event"));
                        const time = await measure(card.locator(".mj_ReplyCard_event time"));
                        near(event.height, 24.8, "event header height");
                        near(event.px, 9, "event horizontal padding");
                        near(event.py, 4, "event vertical padding");
                        assert.equal(event.bg, c.eventFill);
                        textStyle(time, 12, "400", c.eventInk);
                        textStyle(await measure(card.locator(".mj_ReplyCard_event b")), 12, "600", c.ink);
                        near(time.size, 12, "timestamp size");
                        near(m.x + m.width - time.x - time.width, 10, "timestamp right inset");
                        near(time.y - m.y, 5, "timestamp top inset");
                        assert.equal(await page.locator(".mj_ReplyCard ~ .mj_SystemRow_time:visible").count(), 0);
                        const body = card.locator(".mj_ReplyCard_body");
                        const before = await measure(body);
                        textStyle(before, 12, "400", c.ink);
                        near(before.line, 16.8, "comment line height");
                        const prose = await measure(body.locator(".mj_TrackerProse p"));
                        textStyle(prose, 12, "400", c.ink);
                        near(prose.line, 16.8, "rendered comment line height");
                        near(before.x - m.x, 11, "comment inset");
                        const row = await measure(card.locator("div.mj_ReplyCard_actions"));
                        near(row.px, 10, "action row padding");
                        near(row.py, 6, "action row padding");
                        near(row.gap, 6, "action gap");
                        near(row.height, 45, "action row height");
                        near(row.borderTop, 1, "action separator");
                        assert.equal(row.borderTopColor, c.line);
                        assert.equal(row.bg, "rgba(0, 0, 0, 0)");
                        const buttons = card.locator(".mj_ReplyCard_actions button");
                        assert.equal(await buttons.count(), 3);
                        for (let i = 0; i < 3; i++) {
                            const metrics = await measure(buttons.nth(i));
                            button(metrics, c, ["primary", "secondary", "text"][i], phone);
                            near(metrics.y, row.y + 7, "action alignment");
                        }
                        if (mode === "long") {
                            near(before.height, 50.4, "3-line clamp");
                            near(m.height, phone ? 230.75 : 208.1875, "long card height");
                            assert.equal(
                                await body.locator("p").evaluate((el) => getComputedStyle(el).webkitLineClamp),
                                "3",
                            );
                            const more = card.getByRole("button", { name: "more" });
                            const moreMetrics = await measure(more);
                            button(moreMetrics, c, "text", phone);
                            near(moreMetrics.x, before.x, "more inset");
                            near(moreMetrics.y - before.y - before.height, 4, "more gap");
                            near(row.y - moreMetrics.y - moreMetrics.height, 8, "more bottom gap");
                            await more.click();
                            assert((await measure(body)).height > before.height);
                            await card.getByRole("button", { name: "less" }).click();
                        }
                    }
                    console.log(width, theme, mode, "width", m.width, "height", m.height);
                    if ((theme === "light" && mode !== "long") || (phone && theme === "dark" && mode === "actions"))
                        await page.screenshot({
                            path: `${shots}/${width}-${theme === "dark" ? "dark-" : ""}${mode}.png`,
                        });
                    if (mode === "actions") {
                        await card.getByRole("button", { name: "Reply", exact: true }).click();
                        const input = card.getByRole("textbox", { name: "Reply" });
                        await input.waitFor();
                        const field = await measure(input);
                        const form = await measure(card.locator("form"));
                        near(field.height, phone ? 44 : 40, "reply field height");
                        near(field.px, 10, "reply field padding");
                        near(field.radius, 10, "reply field radius");
                        near(field.border, 1, "reply field border");
                        assert.equal(field.borderColor, c.fieldBorder);
                        near(field.size, phone ? 16 : 13, "reply field size");
                        assert.equal(field.bg, c.card);
                        assert.equal(field.color, c.ink);
                        near(form.gap, 6, "reply row gap");
                        near(form.px, 10, "reply row padding");
                        near(form.py, 6, "reply row padding");
                        near(form.height, phone ? 57 : 53, "reply row height");
                        near(form.borderTop, 1, "reply separator");
                        assert.equal(form.borderTopColor, c.line);
                        assert.equal(await input.getAttribute("placeholder"), "Reply…");
                        near(field.x - form.x, 10, "reply field left inset");
                        let previous = field;
                        for (const label of ["Send", "Cancel"]) {
                            const action = await measure(card.getByRole("button", { name: label }));
                            button(action, c, label === "Send" ? "secondary" : "text", phone);
                            near(action.y, field.y, "reply action alignment");
                            near(action.x - previous.x - previous.width, 6, "reply action gap");
                            previous = action;
                        }
                        near(form.x + form.width - previous.x - previous.width, 10, "reply row right inset");
                        if (theme === "light") await page.screenshot({ path: `${shots}/${width}-reply-open.png` });
                        await input.press("Escape");
                        assert.equal(await card.getByRole("textbox").count(), 0);
                    }
                } catch (error) {
                    failures++;
                    console.error(width, theme, mode, error.message);
                } finally {
                    await context.close();
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
