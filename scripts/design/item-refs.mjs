/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Reference: the prototype's Integrations .ichip (r27.css) at web and phone,
// light and dark. The shared chip measures 12px/15.8px (leaving room for the border), weight 500, radius 9px,
// baseline, secondary ink. The available snapshot has no inline item variant;
// the item-specific outline, accent number and width cap are adaptations.
// --shots records the legacy rendering and new rendering of the same fixture.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

const strict = process.argv.includes("--strict");
const shots = process.argv.includes("--shots");
const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
try {
    for (const [platform, width] of [
        ["web", 1280],
        ["iphone", 390],
    ]) {
        for (const theme of ["light", "dark"]) {
            for (const look of shots ? ["current", "new"] : ["new"]) {
                const { context, page, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: platform === "iphone" ? 844 : 860 },
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    theme,
                    url: `${base}/?screen=chats&parts=timeline&platform=${platform}&theme=${theme}&look.chats=${look}&look.shell=new`,
                });
                try {
                    const paragraph = page.locator(".mj_Markdown p").filter({ hasText: "Garden checklist:" });
                    await paragraph.waitFor();
                    await paragraph
                        .locator(look === "new" ? ".mn_ItemRef_title" : ".mj_TrackerLinkTarget")
                        .last()
                        .waitFor();
                    if (shots) {
                        const dir = ".superpowers/ref-shots";
                        fs.mkdirSync(dir, { recursive: true });
                        await paragraph.screenshot({
                            path: path.join(dir, `${look === "new" ? "after" : "before"}-${platform}-${theme}.png`),
                        });
                    }
                    if (look === "current") continue;
                    const result = await paragraph.evaluate((p) => {
                        const box = (e) => {
                            const { x, y, width, height } = e.getBoundingClientRect();
                            return { x, y, width, height, right: x + width, bottom: y + height };
                        };
                        const chips = Array.from(p.querySelectorAll(".mn_ItemRef"));
                        // Measure actual rendered characters, treating each atomic chip as one box.
                        const characters = chips.map((chip) => ({ ...box(chip), text: chip.textContent }));
                        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
                        const range = document.createRange();
                        while (walker.nextNode()) {
                            const node = walker.currentNode;
                            if (node.parentElement.closest(".mn_ItemRef")) continue;
                            for (let i = 0; i < node.length; i++) {
                                const text = node.data[i];
                                if (/\s/.test(text)) continue;
                                range.setStart(node, i);
                                range.setEnd(node, i + 1);
                                for (const rect of range.getClientRects()) {
                                    characters.push({
                                        x: rect.x,
                                        y: rect.y,
                                        right: rect.right,
                                        bottom: rect.bottom,
                                        text,
                                    });
                                }
                            }
                        }
                        const orphanPunctuation = characters.filter(
                            (c) =>
                                /^[,.;:!?)\]”’"']/u.test(c.text) &&
                                !characters.some(
                                    (other) => other.x < c.x - 0.5 && other.y < c.bottom && other.bottom > c.y,
                                ),
                        );
                        return {
                            orphanPunctuation,
                            paragraph: box(p),
                            chips: chips.map((c) => {
                                const s = getComputedStyle(c);
                                const number = c.querySelector(".mn_ItemRef_number");
                                const title = c.querySelector(".mn_ItemRef_title");
                                return {
                                    ...box(c),
                                    anchor: box(c.parentElement),
                                    number: box(number),
                                    title: box(title),
                                    size: s.fontSize,
                                    weight: s.fontWeight,
                                    radius: s.borderRadius,
                                    vertical: s.verticalAlign,
                                    padding: s.padding,
                                    borderWidth: s.borderWidth,
                                    line: s.lineHeight,
                                    color: s.color,
                                    numberColor: getComputedStyle(number).color,
                                    background: s.backgroundColor,
                                    border: s.borderColor,
                                    truncated: title.scrollWidth > title.clientWidth,
                                    ellipsis: getComputedStyle(title).textOverflow,
                                    whitespace: s.whiteSpace,
                                    oneLink:
                                        c.parentElement.matches("a[href]") &&
                                        c.parentElement.textContent === c.textContent,
                                    lineBoxes: c.getClientRects().length,
                                };
                            }),
                        };
                    });
                    const { chips, paragraph: p } = result;
                    assert.equal(chips.length, 4);
                    assert.deepEqual(result.orphanPunctuation, [], "no line starts with closing punctuation");
                    assert.ok(
                        chips.some((c) => c.truncated),
                        "long title truncates",
                    );
                    assert.ok(new Set(chips.map((c) => c.y)).size > 1, "references wrap");
                    for (const [i, c] of chips.entries()) {
                        assert.ok(
                            c.x >= p.x - 1 && c.right <= p.right + 1 && c.y >= p.y - 1 && c.bottom <= p.bottom + 1,
                            "chip stays in paragraph",
                        );
                        assert.ok(
                            c.oneLink && c.lineBoxes === 1 && Math.abs(c.number.y - c.title.y) < 1,
                            "number and title share a line",
                        );
                        for (const other of chips.slice(i + 1)) {
                            assert.ok(
                                c.right <= other.x + 0.5 ||
                                    other.right <= c.x + 0.5 ||
                                    c.bottom <= other.y + 0.5 ||
                                    other.bottom <= c.y + 0.5,
                                "no overlap",
                            );
                        }
                        assert.equal(c.size, "12px");
                        assert.equal(c.color, theme === "light" ? "rgb(92, 87, 79)" : "rgb(175, 184, 198)");
                        assert.equal(c.weight, "500");
                        assert.equal(c.radius, "9px");
                        assert.equal(c.line, "15.8px");
                        assert.equal(c.vertical, "baseline");
                        // The remaining measurements are the item-specific adaptation of the shared chip.
                        assert.equal(c.padding, "0px 6px");
                        assert.equal(c.borderWidth, "1px");
                        assert.equal(c.numberColor, theme === "light" ? "rgb(10, 96, 109)" : "rgb(110, 205, 220)");
                        assert.equal(c.background, theme === "light" ? "rgb(230, 228, 222)" : "rgb(15, 20, 28)");
                        assert.equal(c.border, theme === "light" ? "rgb(216, 209, 197)" : "rgb(44, 54, 70)");
                        assert.ok(c.width <= 240);
                        assert.ok(Math.abs(c.anchor.width - c.width) < 1, "link hugs the chip");
                        assert.equal(c.ellipsis, "ellipsis");
                        assert.equal(c.whitespace, "nowrap");
                        assert.ok(c.number.x >= c.x && c.title.right <= c.right + 0.5 && c.number.right <= c.title.x);
                    }
                    const firstChip = paragraph.locator(".mn_ItemRef").first();
                    await firstChip.hover();
                    assert.equal(
                        await firstChip.evaluate((c) => getComputedStyle(c).borderColor),
                        chips[0].numberColor,
                    );
                    assert.deepEqual(networkProblems(errors, blocked), []);
                    console.log(`${platform} ${theme}: pass`);
                } catch (error) {
                    failures++;
                    console.error(`${platform} ${theme} ${look}:`, error.message);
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
if (strict && failures) process.exitCode = 1;
