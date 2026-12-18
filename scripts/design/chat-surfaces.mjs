/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * B29/C28 and B35, measured in the prototype at 1280 and 390 in both themes.
 * The live chat strip (not the rounded specimen on the board) spans the chat pane,
 * after the header/summary, before the timeline. The blocked link card uses the
 * B35 specimen's width and content, without the board's specimen label or spare grid space.
 * Every measurement is a gate, with 0.5px tolerance and exact computed colours.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const COLORS = {
    light: {
        offline: ["rgb(167, 28, 28)", "color(srgb 0.924706 0.841647 0.824784)"],
        reconnecting: ["rgb(92, 87, 79)", "rgb(230, 228, 222)"],
        surface: "rgb(255, 255, 255)",
        ink: "rgb(27, 24, 21)",
        quiet: "rgb(92, 87, 79)",
        line: "rgb(216, 209, 197)",
        accent: "rgb(10, 96, 109)",
        onAccent: "rgb(255, 255, 255)",
        cancel: "rgb(255, 255, 255)",
        cancelBorder: "color(srgb 0.105882 0.0941176 0.0823529 / 0.18)",
    },
    dark: {
        offline: ["rgb(239, 159, 159)", "color(srgb 0.198667 0.17498 0.208706)"],
        reconnecting: ["rgb(175, 184, 198)", "rgb(15, 20, 28)"],
        surface: "rgb(28, 36, 49)",
        ink: "rgb(230, 234, 241)",
        quiet: "rgb(175, 184, 198)",
        line: "rgb(44, 54, 70)",
        accent: "rgb(110, 205, 220)",
        onAccent: "rgb(22, 24, 26)",
        cancel: "rgb(38, 49, 67)",
        cancelBorder: "color(srgb 0.901961 0.917647 0.945098 / 0.18)",
    },
};

const failures = [];
let checked = 0;
function equal(name, actual, expected) {
    checked++;
    if (
        typeof expected === "number"
            ? Math.abs(actual - expected) > 0.5 || typeof actual !== "number"
            : actual !== expected
    )
        failures.push(`${name}: expected ${expected}, got ${actual}`);
}
function assertMetrics(name, actual, expected) {
    for (const [key, value] of Object.entries(expected)) equal(`${name} ${key}`, actual[key], value);
}

// CSS and relative positions come from the rendered elements, not the implementation's tokens.
async function measure(locator) {
    return locator.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        return {
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
            bottom: r.bottom,
            color: s.color,
            fill: s.backgroundColor,
            font: parseFloat(s.fontSize),
            weight: s.fontWeight,
            line: parseFloat(s.lineHeight),
            padX: parseFloat(s.paddingLeft),
            padY: parseFloat(s.paddingTop),
            padRight: parseFloat(s.paddingRight),
            padBottom: parseFloat(s.paddingBottom),
            gap: parseFloat(s.gap),
            radius: parseFloat(s.borderTopLeftRadius),
            border: parseFloat(s.borderTopWidth),
            borderColor: s.borderTopColor,
            shadow: s.boxShadow,
            filter: s.backdropFilter,
            text: e.textContent.trim(),
        };
    });
}

const out = path.join(OUT, "chat-surfaces");
fs.mkdirSync(out, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
try {
    for (const width of [1280, 390])
        for (const theme of ["light", "dark"]) {
            const colors = COLORS[theme];
            const label = `${width} ${theme}`;
            for (const state of ["offline", "reconnecting", "blocked"]) {
                const name = `${label} ${state}`;
                const { context, page, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: 860 },
                    theme,
                    now: NOW,
                    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&title=short&theme=${theme}&${state === "blocked" ? "blockedLink=1" : `connection=${state}`}`,
                });
                try {
                    if (state !== "blocked") {
                        equal(
                            `${name} composer placeholder`,
                            await page.locator(".mj_ComposerRow textarea").getAttribute("placeholder"),
                            "Reconnecting…",
                        );
                        const strip = page.locator(".mn_ConnectionStrip");
                        await strip.waitFor({ timeout: 6000 });
                        const m = await measure(strip);
                        const pane = await measure(page.locator(".mj_ChatView_body"));
                        const tl = await measure(page.locator(".mj_ChatView_timeline"));
                        const previous = await strip.evaluate(
                            (e) => e.previousElementSibling.getBoundingClientRect().bottom,
                        );
                        assertMetrics(name, m, {
                            x: pane.x,
                            w: pane.w,
                            h: 24.796875,
                            y: previous,
                            bottom: tl.y,
                            color: colors[state][0],
                            fill: colors[state][1],
                            font: 12,
                            weight: "400",
                            line: 16.8,
                            padX: 12,
                            padRight: 12,
                            padY: 4,
                            padBottom: 4,
                            gap: 8,
                            radius: 0,
                            border: 0,
                            shadow: "none",
                            filter: "none",
                            text: state === "offline" ? "Offline. Reconnecting…" : "Reconnecting…",
                        });
                        equal(name + " strip width", pane.w, width === 390 ? 390 : 763);
                        equal(name + " old warning", await page.locator(".mn_Toast, .mj_ConnectionBanner").count(), 0);
                        equal(name + " action count", await strip.locator("button").count(), 0);
                        if (state === "offline") {
                            const icon = await measure(strip.locator("svg"));
                            assertMetrics(name + " icon", icon, {
                                w: 14,
                                h: 14,
                                x: m.x + 12,
                                y: m.y + (m.h - 14) / 2,
                                color: colors[state][0],
                            });
                            equal(
                                name + " glyph",
                                await strip
                                    .locator("svg path")
                                    .evaluateAll((es) => es.map((e) => e.getAttribute("d")).join("|")),
                                "M4 9.5a12 12 0 0 1 16 0M7 13a8 8 0 0 1 10 0|M4 4l16 16",
                            );
                            const bold = await measure(strip.locator("b"));
                            assertMetrics(name + " label", bold, { weight: "600", x: icon.x + 22 });
                        } else equal(name + " icon count", await strip.locator("svg").count(), 0);
                        console.log(name, JSON.stringify(m));
                    } else {
                        const trigger = page.getByRole("button", { name: "Blocked fixture", exact: true });
                        await trigger.click({ timeout: 6000 });
                        const dialog = page.locator(".mn_BlockedLinkDialog");
                        const m = await measure(dialog);
                        // At phone size the title is the 15px sheet title (type roles) and fits one line.
                        const titleHeight = width === 390 ? 19.5 : 22;
                        const dialogHeight = 82.39 - 16.8 + titleHeight;
                        assertMetrics(name, m, {
                            x: (width - 337) / 2,
                            y: (860 - dialogHeight) / 2,
                            w: 337,
                            h: dialogHeight,
                            padX: 10,
                            padRight: 10,
                            padY: 8,
                            padBottom: 8,
                            gap: 6,
                            border: 1,
                            radius: 10,
                            fill: colors.surface,
                            color: colors.ink,
                            borderColor: colors.line,
                            font: 12,
                            line: 16.8,
                            weight: "400",
                        });
                        const title = await measure(dialog.locator("b"));
                        const url = await measure(dialog.locator(".mn_BlockedLinkUrl"));
                        const actions = await measure(dialog.locator(".mn_BlockedLinkActions"));
                        assertMetrics(name + " title", title, {
                            x: m.x + 11,
                            y: m.y + 9,
                            h: titleHeight,
                            font: width === 390 ? 15 : 16,
                            line: width === 390 ? 19.5 : 22,
                            text: "This link can't be opened from Matron",
                            weight: "600",
                            color: colors.ink,
                        });
                        assertMetrics(name + " URL", url, {
                            x: title.x,
                            y: title.bottom + 6,
                            h: 16.8,
                            text: "example:blocked",
                            color: colors.quiet,
                            weight: "400",
                        });
                        assertMetrics(name + " actions", actions, { x: url.x, y: url.bottom + 6, gap: 6, h: 18.8 });
                        const copy = await measure(dialog.getByRole("button", { name: "Copy Link" }));
                        const cancel = await measure(dialog.getByRole("button", { name: "Cancel" }));
                        for (const [action, metrics] of [
                            ["copy", copy],
                            ["cancel", cancel],
                        ])
                            assertMetrics(name + " " + action, metrics, {
                                h: 18.8,
                                padX: 9,
                                padRight: 9,
                                padY: 0,
                                padBottom: 0,
                                radius: 8,
                                border: 1,
                                font: 12,
                                line: 16.8,
                                weight: "500",
                            });
                        assertMetrics(name + " copy", copy, {
                            x: actions.x,
                            w: 77,
                            fill: colors.accent,
                            color: colors.onAccent,
                            borderColor: colors.accent,
                            shadow: "rgba(20, 40, 20, 0.12) 0px 1px 1px 0px",
                        });
                        assertMetrics(name + " cancel", cancel, {
                            x: copy.x + copy.w + 6,
                            w: 60,
                            fill: colors.cancel,
                            color: colors.ink,
                            borderColor: colors.cancelBorder,
                            shadow: "none",
                        });
                        equal(name + " button count", await dialog.locator("button").count(), 2);
                        equal(name + " live links", await dialog.locator("a").count(), 0);
                        console.log(name, JSON.stringify({ dialog: m, title, url, actions, copy, cancel }));
                    }
                    await page.screenshot({ path: path.join(out, `${state}-${theme}-${width}.png`) });
                    if (state === "blocked") {
                        await page.getByRole("button", { name: "Cancel", exact: true }).click();
                        equal(name + " dismissed", await page.locator(".mn_BlockedLinkDialog").count(), 0);
                    }
                    equal(name + " page errors", errors.length, 0);
                    // The already-online fixture's notifier attempts its two read-only settings calls.
                    // The harness blocks them; no request to any other destination is allowed.
                    const unexpected = blocked.filter(
                        (request) =>
                            state !== "blocked" ||
                            !["GET https://journal.example/notify", "GET https://journal.example/coordinator"].includes(
                                request,
                            ),
                    );
                    equal(name + " unexpected external requests", unexpected.join(", "), "");
                } catch (error) {
                    failures.push(`${name}: ${error.message}`);
                } finally {
                    await context.close();
                }
            }
        }
} finally {
    await browser.close();
    server.close();
}
for (const failure of failures) console.error(failure);
console.log(`Chat surfaces: ${checked} assertions, ${failures.length} failures`);
if (failures.length) process.exitCode = 1;
