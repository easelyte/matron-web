/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The open Find in chat bar, measured live in the design at 1280 (installed web)
 * and 390 (phone), in light and dark. Desktop controls follow the message lane,
 * including its centred cap at the extra-wide test size.
 * The prototype draws 40px arrows and a 38x44 Done link on phone; the app extends
 * those visual bounds to 44x44 hit targets. The question-colour rings are measured
 * on the design's own message bubbles; the app also preserves incoming bubbles'
 * card material inside the ring so both kinds of matching messages remain visible.
 *
 * Run after pnpm build:design. Screenshots in OUT are fixture data only.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

const COLORS = {
    light: {
        ink: "rgb(27, 24, 21)",
        quiet: "rgb(92, 87, 79)",
        tertiary: "rgb(92, 87, 79)",
        sunken: "rgb(230, 228, 222)",
        surface: "rgb(255, 255, 255)",
        line: "rgb(216, 209, 197)",
        accent: "rgb(10, 96, 109)",
        glass: "color(srgb 1 1 1 / 0.5)",
        rim: "rgba(27, 24, 21, 0.09) 0px 0px 0px 1px inset, rgba(255, 255, 255, 0.95) 0px 1px 0px 0px inset, rgba(255, 255, 255, 0.34) 0px 0px 10px 0px inset",
        current: "rgb(119, 79, 0) 0px 0px 0px 2.5px",
        other: "color(srgb 0.466667 0.309804 0 / 0.55) 0px 0px 0px 2px",
    },
    dark: {
        ink: "rgb(230, 234, 241)",
        quiet: "rgb(175, 184, 198)",
        tertiary: "rgb(173, 182, 195)",
        sunken: "rgb(15, 20, 28)",
        surface: "rgb(28, 36, 49)",
        line: "rgb(44, 54, 70)",
        accent: "rgb(110, 205, 220)",
        glass: "color(srgb 0.109804 0.141176 0.192157 / 0.46)",
        rim: "rgba(255, 255, 255, 0.12) 0px 0px 0px 1px inset, rgba(255, 255, 255, 0.298) 0px 1px 0px 0px inset, rgba(255, 255, 255, 0.05) 0px 0px 10px 0px inset",
        current: "rgb(255, 196, 82) 0px 0px 0px 2.5px",
        other: "color(srgb 1 0.768627 0.321569 / 0.55) 0px 0px 0px 2px",
    },
};

const TRANSPARENT = "rgba(0, 0, 0, 0)";
const failures = [];
let checked = 0;
const check = (label, got, want) => {
    checked++;
    if (typeof want === "number" ? Math.abs(got - want) <= 0.5 : got === want) return;
    failures.push(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

function measure() {
    const root = document.querySelector(".mj_FindInChat");
    const b = root.getBoundingClientRect();
    const rel = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
            x: r.x - b.x,
            y: r.y - b.y,
            w: r.width,
            h: r.height,
            radius: parseFloat(s.borderRadius),
            pad: s.padding,
            gap: parseFloat(s.gap),
            border: s.borderBottom,
            fill: s.backgroundColor,
            shadow: s.boxShadow,
            color: s.color,
            font: parseFloat(s.fontSize),
            weight: s.fontWeight,
            line: parseFloat(s.lineHeight),
            align: s.textAlign,
            filter: s.backdropFilter,
        };
    };
    const glyph = (svg) =>
        svg
            ? {
                  ...rel(svg),
                  view: (svg.getAttribute("viewBox") ?? "").split(/\s+/).map(Number).join(" "),
                  stroke: Number(svg.getAttribute("stroke-width")),
                  paths: [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d")).join("|"),
                  circle: svg.querySelector("circle")?.getAttribute("r") ?? null,
              }
            : null;
    const buttons = [...root.querySelectorAll("button")].map((el) => {
        const rect = el.getBoundingClientRect();
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        // Check the actual pointer hit areas, not just the dimensions of the expanding pseudo-element.
        const hit = [-21.5, 0, 21.5].every((dx) =>
            [-21.5, 0, 21.5].every((dy) => el.contains(document.elementFromPoint(cx + dx, cy + dy))),
        );
        return { ...rel(el), glyph: glyph(el.querySelector("svg")), hit, text: el.innerText };
    });
    const input = root.querySelector("input");
    const count = root.querySelector("[role=status]");
    const card = document.createElement("span");
    card.style.cssText = "position:absolute;visibility:hidden;box-shadow:var(--matron-shadow-glass)";
    root.append(card);
    const cardShadow = getComputedStyle(card).boxShadow;
    card.remove();
    const matches = [...document.querySelectorAll("[data-find-match]")].map((row) => {
        const bubble = row.querySelector(":scope > .mj_EventTile_line, :scope > .mj_Markdown") ?? row;
        return {
            state: row.dataset.findMatch,
            shadow: getComputedStyle(bubble).boxShadow,
            agentBubble: bubble.matches(".mj_Markdown"),
        };
    });
    const header = document.querySelector(".mj_ChatHeader").getBoundingClientRect();
    return {
        cardShadow,
        bar: rel(root),
        belowHeader: b.top - header.bottom,
        paneWidth: root.parentElement.getBoundingClientRect().width,
        field: {
            ...rel(input),
            placeholder: input.placeholder,
            placeholderColor: getComputedStyle(input, "::placeholder").color,
            borderWidth: parseFloat(getComputedStyle(input).borderWidth),
        },
        icon: glyph(root.querySelector(":scope > svg")),
        count: { ...rel(count), text: count.textContent },
        buttons,
        matches,
    };
}

function verify(label, m, phone, theme) {
    const c = COLORS[theme];
    const eq = (part, object, wanted) => {
        for (const [key, value] of Object.entries(wanted)) check(`${label} ${part} ${key}`, object?.[key], value);
    };
    const w = m.bar.w;
    const gutter = Math.max(14, (m.paneWidth - 1400) / 2);
    const lane = w - 2 * gutter;
    const ring = `${c.line} 0px 0px 0px 1px inset`;
    eq("bar", m.bar, {
        w: m.paneWidth,
        h: phone ? 56 : 39,
        pad: phone ? "6px 16px" : `5px ${gutter}px`,
        gap: 8,
        radius: 0,
        border: phone ? `0px none ${c.ink}` : `1px solid ${c.line}`,
        fill: phone ? TRANSPARENT : c.sunken,
        shadow: "none",
        color: c.ink,
        font: 12,
        line: 16.8,
    });
    check(`${label} top against header`, m.belowHeader, 0);
    eq("field", m.field, {
        x: phone ? 16 : gutter + 22,
        y: phone ? 6 : 5,
        w: phone ? 152 : lane - 170,
        h: phone ? 44 : 28,
        radius: 11,
        pad: phone ? "0px 12px 0px 35px" : "0px 9px",
        // The one search field's surface and hairline (design:search-field), not the header's glass.
        borderWidth: 1,
        fill: c.surface,
        shadow: "none",
        color: c.ink,
        font: 13,
        line: 28,
        placeholder: "Search in chat",
        placeholderColor: c.tertiary,
        filter: "none",
    });
    // A phone's glyph stands in the field, as every search field's does.
    if (phone) eq("search glyph in the field", m.icon, { w: 15, h: 15, x: 28 });
    else
        eq("search glyph", m.icon, {
            x: gutter,
            y: 12,
            w: 14,
            h: 14,
            color: c.ink,
            view: "0.5 0.5 24 24",
            stroke: 1.5,
            paths: "M15.5 15.5L20 20",
            circle: "6",
        });
    eq("count", m.count, {
        x: phone ? 176 : gutter + lane - 140,
        y: phone ? 19.6 : 10.6,
        w: 56,
        h: 16.8,
        color: c.tertiary,
        font: 12,
        weight: "400",
        align: "right",
        text: "2 of 5",
    });
    check(`${label} control count`, m.buttons.length, 3);
    const glyphs = [
        { paths: "M6 14.5l6-6 6 6", view: "0 -0.5 24 24" },
        { paths: "M6 9.5l6 6 6-6", view: "0 0.5 24 24" },
        { paths: "M6.5 6.5l11 11M17.5 6.5l-11 11", view: "0 0 24 24" },
    ];
    for (let i = 0; i < 3; i++) {
        const btn = m.buttons[i];
        const done = phone && i === 2;
        eq(`control ${i}`, btn, {
            x: phone ? 240 + 48 * i : gutter + lane - 76 + 28 * i,
            y: done ? 6 : phone ? 8 : 9,
            w: done ? 38 : phone ? 40 : 20,
            h: done ? 44 : phone ? 40 : 20,
            radius: done ? 0 : 6,
            pad: done ? "0px 4px" : "0px",
            fill: TRANSPARENT,
            shadow: "none",
            color: done ? c.accent : c.quiet,
            font: 12,
            weight: done ? "600" : "400",
        });
        if (phone) check(`${label} control ${i} 44px hit area`, btn?.hit, true);
        if (done) {
            eq("Done", btn, { text: "Done", line: 16.8 });
            eq("close glyph hidden", btn?.glyph, { w: 0, h: 0 });
        } else {
            eq(`control ${i} glyph`, btn?.glyph, {
                ...glyphs[i],
                w: 13,
                h: 13,
                stroke: 1.5,
                x: (btn?.x ?? 0) + (btn?.w - 13) / 2,
                y: (btn?.y ?? 0) + (btn?.h - 13) / 2,
                color: c.quiet,
            });
        }
    }
    check(`${label} current match count`, m.matches.filter((hit) => hit.state === "current").length, 1);
    check(`${label} other match count`, m.matches.filter((hit) => hit.state === "other").length, 4);
    for (const [i, hit] of m.matches.entries()) {
        // The incoming prose bubble retains its card shadow; the outer ring is the same.
        const expected = hit.agentBubble ? `${c[hit.state]}, ${m.cardShadow}` : c[hit.state];
        const ringShadow = hit.shadow.replace(`, ${ring}`, "");
        check(`${label} ${hit.state} match ${i} ring`, ringShadow, expected);
    }
}

const { server, base } = await serve();
const browser = await chromium.launch();
fs.mkdirSync(OUT, { recursive: true });
try {
    for (const width of [1280, 2560, 390]) {
        for (const theme of ["light", "dark"]) {
            const label = `${width} ${theme}`;
            const { page, context, errors, blocked } = await openPage(browser, {
                viewport: { width, height: 860 },
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&find=1&theme=${theme}`,
            });
            try {
                await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
                await page.locator('.mj_ChatHeader [aria-label="Search in chat"]').click();
                const input = page.locator(".mj_FindInChat_input");
                await input.fill("the");
                await input.press("Enter");
                await page.locator(".mj_FindInChat_position").filter({ hasText: "1 of 5" }).waitFor();
                await page.getByRole("button", { name: "Older match" }).click();
                await page.locator(".mj_FindInChat_position").filter({ hasText: "2 of 5" }).waitFor();
                await page.mouse.move(0, 0);
                await page.evaluate(() => document.activeElement?.blur());
                await page.waitForTimeout(150);
                verify(label, await page.evaluate(measure), width === 390, theme);
                await page.screenshot({ path: path.join(OUT, `chat-find-${width}-${theme}.png`) });
                await page.getByRole("button", { name: /close search/i }).click();
                check(`${label} closed bar`, await page.locator(".mj_FindInChat").count(), 0);
                check(`${label} cleared highlights`, await page.locator("[data-find-match]").count(), 0);
                const problems = networkProblems(errors, blocked);
                check(`${label} network and page errors`, problems.join("; "), "");
            } finally {
                await context.close();
            }
        }
    }
    for (const [width, developer] of [
        [1280, false],
        [390, true],
    ]) {
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width, height: 860 },
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&chat=c-coord&coordinatorQuiet=1&look.chats=new&look.shell=new&find=1&mode=quiet${developer ? "&eventWork=1" : ""}`,
        });
        try {
            const summary = page.getByText("1 background event: 1 reply", {
                exact: true,
            });
            const folded = page.locator(".mj_QuietFoldLine", { hasText: "Build monitor update" });
            await summary.waitFor();
            check(`${width} background reply collapsed`, await folded.isVisible(), false);
            await summary.click();
            await folded.waitFor();
            if (width === 390) {
                const entry = folded.locator("button.mj_QuietFoldEntry");
                const hitHeight = await entry.evaluate((button) => {
                    const area = getComputedStyle(button, "::after");
                    return button.getBoundingClientRect().height - parseFloat(area.top) - parseFloat(area.bottom);
                });
                const preview = entry.locator(".mj_QuietFoldPreview");
                const metrics = await preview.evaluate((node) => {
                    const extra = document.createTextNode(" A longer update about the release.".repeat(8));
                    node.append(extra);
                    const text = document.createRange();
                    text.selectNodeContents(node);
                    const lines = new Set([...text.getClientRects()].map((rect) => rect.top)).size;
                    const overflow = node.scrollWidth > node.clientWidth;
                    extra.remove();
                    return { lines, overflow, ellipsis: getComputedStyle(node).textOverflow };
                });
                check("phone preview tap target is at least 44px", hitHeight >= 44, true);
                check("phone long preview stays on one line", metrics.lines, 1);
                check("phone long preview overflows its row", metrics.overflow, true);
                check("phone long preview ends in an ellipsis", metrics.ellipsis, "ellipsis");
            }
            await summary.click();
            await folded.waitFor({ state: "hidden" });
            await page.getByRole("button", { name: "Search in chat" }).click();
            const input = page.locator(".mj_FindInChat_input");
            await input.fill("cache refreshed");
            await input.press("Enter");
            await page
                .locator('[data-find-match="current"]')
                .getByText(/cache refreshed/i)
                .waitFor();
            // The jump to a folded match switches this session to Everything; nothing is stored.
            check(`${width} Everything`, await summary.count(), 0);
            check(
                `${width} nothing stored`,
                await page.evaluate(() => localStorage.getItem("matron.coordinatorAllEvents")),
                null,
            );
            check(`${width} network and page errors`, networkProblems(errors, blocked).join("; "), "");
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(`${failures.length} of ${checked} checks failed:\n  ${failures.join("\n  ")}`);
    process.exit(1);
}
console.log(`chat find: ${checked} checks pass (1280, 2560 and 390, light and dark)`);
