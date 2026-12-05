/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Prototype: top placement, 8px below the timeline's head and clear of its scrollbar.
 * Phone is centred with at least 16px side insets. The material uses the portable glass blur
 * (rather than the prototype's optional Chromium-only SVG refraction).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const colors = {
    light: { fill: "color(srgb 1 1 1 / 0.5)", text: "rgb(27, 24, 21)", accent: "rgb(10, 96, 109)" },
    dark: {
        fill: "color(srgb 0.109804 0.141176 0.192157 / 0.46)",
        text: "rgb(230, 234, 241)",
        accent: "rgb(110, 205, 220)",
    },
};
const near = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) <= 0.5, `${label}: ${actual} vs ${expected}`);
const { server, base } = await serve();
const browser = await chromium.launch();
try {
    fs.mkdirSync(OUT, { recursive: true });
    for (const width of [1280, 390]) {
        for (const theme of ["light", "dark"]) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 860 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&toast=1&theme=${theme}`,
            });
            try {
                const toast = page.locator(".mn_Toast");
                await toast.waitFor({ timeout: 3000 });
                assert.equal(await toast.count(), 1);
                const measured = await toast.evaluate((el) => {
                    const tl = document.querySelector(".mj_ChatView_timeline");
                    const scroll = tl.querySelector(".mj_ChatView_messagePanel");
                    const r = el.getBoundingClientRect(),
                        t = tl.getBoundingClientRect();
                    const s = getComputedStyle(el),
                        action = el.querySelector("button"),
                        a = getComputedStyle(action);
                    const text = el.querySelector(".mn_Toast_text").getBoundingClientRect();
                    const button = action.getBoundingClientRect();
                    return {
                        top: r.top - t.top,
                        right: t.right - r.right - (scroll.offsetWidth - scroll.clientWidth),
                        center: (r.left + r.right) / 2,
                        left: r.left,
                        height: r.height,
                        width: r.width,
                        padding: s.padding,
                        gap: s.gap,
                        radius: s.borderRadius,
                        border: s.borderTopWidth,
                        lineHeight: s.lineHeight,
                        size: s.fontSize,
                        fill: s.backgroundColor,
                        text: s.color,
                        shadow: s.boxShadow,
                        blur: s.backdropFilter,
                        actionSize: a.fontSize,
                        actionWeight: a.fontWeight,
                        actionColor: a.color,
                        actionText: action.textContent,
                        textInset: text.left - r.left,
                        actionInset: r.right - button.right,
                        actionGap: button.left - text.right,
                        count: el.children.length,
                    };
                });
                console.log(width, theme, JSON.stringify(measured));
                near(measured.top, 8, "below timeline header");
                if (width === 390) {
                    near(measured.center, width / 2, "phone centre");
                    assert.ok(measured.left >= 16);
                } else near(measured.right, 8, "desktop right");
                near(measured.height, 36, "height");
                assert.ok(Math.abs(measured.width - 122) <= 1, "content width (prototype 122px)");
                near(measured.textInset, 12, "text inset");
                near(measured.actionInset, 12, "action inset");
                near(measured.actionGap, 12, "action gap");
                assert.equal(measured.padding, "0px 12px");
                assert.equal(measured.gap, "12px");
                assert.equal(measured.radius, "18px");
                assert.equal(measured.border, "0px");
                assert.equal(measured.size, "13px");
                assert.equal(measured.lineHeight, "16.9px");
                assert.equal(measured.fill, colors[theme].fill);
                assert.equal(measured.text, colors[theme].text);
                assert.equal(measured.actionColor, colors[theme].accent);
                assert.equal(measured.actionSize, "12px");
                assert.equal(measured.actionWeight, "600");
                assert.equal(measured.actionText, "Undo");
                assert.equal(measured.count, 2);
                assert.equal(measured.blur, "blur(24px) saturate(1.8)");
                const shadow =
                    theme === "light"
                        ? "rgba(27, 24, 21, 0.09) 0px 0px 0px 1px inset, rgba(255, 255, 255, 0.95) 0px 1px 0px 0px inset, rgba(255, 255, 255, 0.34) 0px 0px 10px 0px inset, rgba(30, 28, 20, 0.05) 0px 1px 3px 0px, rgba(30, 28, 20, 0.07) 0px 6px 18px 0px"
                        : "rgba(255, 255, 255, 0.12) 0px 0px 0px 1px inset, rgba(255, 255, 255, 0.298) 0px 1px 0px 0px inset, rgba(255, 255, 255, 0.05) 0px 0px 10px 0px inset, rgba(0, 0, 0, 0.25) 0px 1px 3px 0px, rgba(0, 0, 0, 0.3) 0px 6px 18px 0px";
                assert.equal(measured.shadow, shadow);
                await page.screenshot({ path: path.join(OUT, `toast-${width}-${theme}.png`) });
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
