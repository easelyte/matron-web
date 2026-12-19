/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, webkit } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

const { server, base } = await serve();
const engine = process.argv.includes("--webkit") ? webkit : chromium;
const browser = await engine.launch();
const out = path.join(OUT, "item-refs");
fs.mkdirSync(out, { recursive: true });

try {
    for (const width of [390, 1024, 1440]) {
        for (const theme of ["light", "dark"]) {
            const name = `${width}-${theme}`;
            const { context, page, errors, blocked } = await openPage(browser, {
                viewport: { width, height: width === 390 ? 844 : 960 },
                theme,
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&inlinePills=1&theme=${theme}`,
            });
            try {
                const prose = page.locator(".mj_EventTile .mj_Markdown").filter({ hasText: "For the handoff" });
                const pills = prose.locator(".mn_ItemRef");
                await pills.last().locator(".mn_ItemRef_title").waitFor();
                assert.equal(await pills.count(), 4);
                await prose.screenshot({ path: path.join(out, `${name}.png`) });

                await prose.locator(".mj_TrackerLinkTarget").waitFor();
                const { plainHeight, references, wrapped, missing, washes, pieces } = await prose.evaluate((body) => {
                    const [chatLine, itemLine, plainLine, wrapped, missing] = body.querySelectorAll("p");
                    function lines(paragraph) {
                        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
                        const range = document.createRange();
                        const tops = new Set();
                        while (walker.nextNode()) {
                            const node = walker.currentNode;
                            if (!node.data.trim() || node.parentElement.closest(".mj_ScreenReaderOnly")) continue;
                            range.selectNodeContents(node);
                            for (const rect of range.getClientRects()) tops.add(rect.top);
                        }
                        // Text in one line box can start at slightly different tops; a new line is a jump of
                        // more than half a line.
                        const half = parseFloat(getComputedStyle(paragraph).lineHeight) / 2;
                        const starts = [];
                        for (const top of [...tops].sort((a, b) => a - b)) {
                            if (!starts.length || top - starts.at(-1) > half) starts.push(top);
                        }
                        return { height: paragraph.getBoundingClientRect().height, count: starts.length };
                    }
                    // How far each pill text fragment's baseline sits from the plain text on its line. Text
                    // boxes in one font share a descent, so equal bottoms mean equal baselines.
                    function pillPieces(paragraph) {
                        const half = parseFloat(getComputedStyle(paragraph).lineHeight) / 2;
                        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
                        const range = document.createRange();
                        const boxes = [];
                        while (walker.nextNode()) {
                            const node = walker.currentNode;
                            if (!node.data.trim() || node.parentElement.closest(".mj_ScreenReaderOnly")) continue;
                            const pill = !!node.parentElement.closest(".mn_ItemRef, .mj_TrackerLinkTarget");
                            range.selectNodeContents(node);
                            for (const rect of range.getClientRects()) {
                                if (rect.width) boxes.push({ pill, top: rect.top, bottom: rect.bottom });
                            }
                        }
                        const plain = boxes.filter((box) => !box.pill);
                        return boxes
                            .filter((box) => box.pill)
                            .map((box) => {
                                const line = plain.filter((other) => Math.abs(other.top - box.top) < half);
                                return line.length
                                    ? Math.max(...line.map((other) => Math.abs(other.bottom - box.bottom)))
                                    : null;
                            });
                    }
                    // The bottom of an empty inline block with baseline alignment is its baseline.
                    function baseline(parent) {
                        const marker = document.createElement("span");
                        marker.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
                        parent.prepend(marker);
                        const y = marker.getBoundingClientRect().bottom;
                        marker.remove();
                        return y;
                    }
                    return {
                        plainHeight: lines(plainLine).height,
                        wrapped: lines(wrapped),
                        missing: lines(missing),
                        pieces: pillPieces(wrapped),
                        // Every painted fragment of every pill and the quiet "not found" chip.
                        washes: [...body.querySelectorAll(".mn_ItemRef, .mj_TrackerLinkTarget")].flatMap((el) =>
                            [...el.getClientRects()].map((rect) => rect.height),
                        ),
                        references: [chatLine, itemLine].map((line) => {
                            const pill = line.querySelector(".mn_ItemRef");
                            const title = pill.querySelector(".mn_ItemRef_title");
                            const glyph = pill.querySelector("svg");
                            const number = pill.querySelector(".mn_ItemRef_number");
                            const bodyStyle = getComputedStyle(line);
                            const style = getComputedStyle(pill);
                            return {
                                kind: pill.dataset.kind,
                                ...lines(line),
                                baselineOffset: baseline(title) - baseline(line),
                                fontSize: style.fontSize,
                                bodySize: bodyStyle.fontSize,
                                lineHeight: style.lineHeight,
                                bodyLineHeight: bodyStyle.lineHeight,
                                display: style.display,
                                padding: style.padding,
                                ink: style.color,
                                glyphInk: getComputedStyle(glyph).stroke,
                                glyphHeight: glyph.getBoundingClientRect().height,
                                numberInk: number && getComputedStyle(number).color,
                                numberWeight: number && getComputedStyle(number).fontWeight,
                            };
                        }),
                    };
                });
                assert.ok(plainHeight > 0);
                assert.ok(wrapped.count > 1, `${name} wraps the longer message`);
                assert.equal(wrapped.height, wrapped.count * plainHeight, `${name} wrapped line box height`);
                assert.equal(missing.count, 1, `${name} the not-found line is one line`);
                assert.equal(missing.height, plainHeight, `${name} not-found line box height`);
                assert.ok(washes.length >= 5, `${name} pill fragments measured`);
                assert.equal(new Set(washes).size, 1, `${name} every pill and chip is one height: ${washes}`);
                assert.ok(washes[0] < plainHeight - 1, `${name} pill height ${washes[0]} fits inside the line`);
                assert.ok(pieces.length >= 4 && !pieces.includes(null), `${name} wrapped pill pieces: ${pieces}`);
                for (const offset of pieces) {
                    assert.ok(offset <= 1, `${name} wrapped pill piece baseline is ${offset}px off its line`);
                }
                assert.deepEqual(
                    references.map((ref) => ref.kind),
                    ["convo", "item"],
                );
                for (const ref of references) {
                    const label = `${name} ${ref.kind}`;
                    assert.equal(ref.height, ref.count * plainHeight, `${label} line box height`);
                    assert.equal(ref.baselineOffset, 0, `${label} baseline offset`);
                    assert.equal(ref.fontSize, ref.bodySize, `${label} font size`);
                    assert.equal(ref.lineHeight, ref.bodyLineHeight, `${label} line height`);
                    assert.equal(ref.display, "inline", `${label} display`);
                    assert.equal(ref.padding, "0px 4px", `${label} padding`);
                    assert.equal(ref.glyphInk, ref.ink, `${label} glyph ink`);
                    assert.ok(ref.glyphHeight > 0 && ref.glyphHeight < parseFloat(ref.fontSize), `${label} glyph size`);
                }
                assert.equal(references[1].numberInk, references[1].ink);
                assert.equal(references[1].numberWeight, "500");

                for (const [index, visible, full] of [
                    [0, "Release desk", "Release desk"],
                    [1, "Paint the garden gate", "Paint the garden gate"],
                    [2, "Release documentation and…", "Release documentation and verification checklist"],
                    [
                        3,
                        "Choose a new colour for the…",
                        "Choose a new colour for the garden shed and prepare a detailed list of supplies for the weekend",
                    ],
                ]) {
                    const pill = pills.nth(index);
                    assert.equal(await pill.locator(".mn_ItemRef_title").textContent(), visible);
                    assert.equal(await pill.getAttribute("title"), full);
                    const name = index === 1 ? `item #21 ${full}` : index === 3 ? `item #22 ${full}` : full;
                    assert.equal(await prose.getByRole("link", { name, exact: true }).count(), 1);
                }

                const first = pills.first();
                const link = first.locator("..");
                const colours = (pill, tint) =>
                    pill.evaluate((el, amount) => {
                        const actual = getComputedStyle(el);
                        const sample = document.createElement("span");
                        sample.style.cssText = `color:var(--matron-text-primary);background:color-mix(in srgb,var(--matron-accent-fill) ${amount}%,transparent)`;
                        el.append(sample);
                        const expected = getComputedStyle(sample);
                        const result = [
                            actual.color === expected.color,
                            actual.backgroundColor === expected.backgroundColor,
                        ];
                        sample.remove();
                        return result;
                    }, tint);
                assert.deepEqual(await colours(first, 10), [true, true]);
                await first.hover();
                assert.deepEqual(await colours(first, 20), [true, true]);
                await page.mouse.move(0, 0);
                await page.keyboard.press("Tab");
                await link.focus();
                assert.ok(await link.evaluate((el) => el.matches(":focus-visible")));
                assert.deepEqual(await colours(first, 20), [true, true]);

                // A "not found" chip never parts from the link's last word or the punctuation after it,
                // wherever the line ends: grow the text before the link, and the link itself, word by word.
                const parted = await prose.locator(".mj_TrackerLinkTarget").evaluate((chip) => {
                    const paragraph = chip.closest("p");
                    const lead = paragraph.firstChild;
                    const words = document.createTreeWalker(chip.closest("a"), NodeFilter.SHOW_TEXT).nextNode();
                    const [leadText, linkText] = [lead.data, words.data];
                    const range = document.createRange();
                    const top = (node, offset) => {
                        range.setStart(node, offset);
                        range.setEnd(node, offset + 1);
                        return range.getBoundingClientRect().top;
                    };
                    const found = [];
                    for (let n = 0; n < 280; n++) {
                        words.data = n < 140 ? linkText : `${linkText} and the older radar notes`;
                        lead.data = "x".repeat(n % 7) + " " + "word ".repeat(Math.floor((n % 140) / 7)) + leadText;
                        const texts = [];
                        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
                        while (walker.nextNode()) texts.push(walker.currentNode);
                        const at = texts.findIndex((node) => chip.contains(node));
                        const [before, inside, after] = [texts[at - 1], texts[at], texts[at + 1]];
                        const chipTop = top(inside, 0);
                        if (
                            Math.abs(top(before, before.data.length - 1) - chipTop) > 2 ||
                            Math.abs(top(after, 0) - chipTop) > 2
                        )
                            found.push(n);
                    }
                    lead.data = leadText;
                    words.data = linkText;
                    return found;
                });
                assert.deepEqual(parted, [], `${name} the not-found chip stays with its link and full stop`);
                assert.deepEqual(networkProblems(errors, blocked), []);
                console.log(
                    `${engine.name()} ${name}: ${plainHeight}px line boxes, ${washes[0]}px pills, 0px chat and item baseline offsets`,
                );
            } finally {
                await context.close();
            }
        }
    }
    // Long tracker links, long URLs and inline code wrap inside their bubble.
    const wrapProblems = [];
    for (const width of [390, 1440]) {
        for (const surface of ["chat", "comment"]) {
            const name = `${width} ${surface} link wrap`;
            const phone = width === 390;
            const { context, page } = await openPage(browser, {
                viewport: { width, height: phone ? 844 : 960 },
                theme: "light",
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&linkWrap=1${surface === "comment" ? "&itemPanel=1" : ""}`,
            });
            try {
                if (surface === "comment") {
                    await page.locator('a[href="matron://item/21"]').first().click();
                    await page.locator(".mn_ItemPreview").waitFor();
                    await page.waitForTimeout(350);
                }
                const scope = surface === "chat" ? page.locator(".mj_EventTile") : page.locator(".mn_ItemPreview");
                const prose = scope.locator(".mj_Markdown, .mj_TrackerProse").filter({ hasText: "Docs:" }).first();
                await prose.waitFor();
                await prose.locator("a").first().waitFor();
                await page.waitForTimeout(250);
                const result = await prose.evaluate((root) => {
                    const bubble =
                        root.closest('[data-layout="bubble"], .mj_TrackerComment_agent, .mj_TrackerComment') ?? root;
                    const box = bubble.getBoundingClientRect();
                    const clip = Math.min(box.right, window.innerWidth);
                    const stray = [];
                    for (const el of [bubble, ...bubble.querySelectorAll("*")]) {
                        if (el.closest("svg, .mj_ScreenReaderOnly")) continue;
                        for (const r of el.getClientRects()) {
                            if (r.width && r.right > clip + 1) stray.push(`${el.className || el.tagName} ${r.right}`);
                        }
                    }
                    return {
                        stray: stray.slice(0, 5),
                        scroll: bubble.scrollWidth - bubble.clientWidth,
                        links: root.querySelectorAll("a").length,
                        chips: root.querySelectorAll(".mn_ItemRef").length,
                    };
                });
                console.log(name, JSON.stringify(result));
                if (
                    result.stray.length ||
                    result.scroll > 1 ||
                    result.links < 3 ||
                    (surface === "chat" && !result.chips)
                )
                    wrapProblems.push(`${name}: ${JSON.stringify(result)}`);
                await page.screenshot({ path: path.join(out, `link-wrap-${width}-${surface}.png`) });
            } finally {
                await context.close();
            }
        }
    }
    assert.deepEqual(wrapProblems, [], "links, URLs and inline code stay inside their bubble");
} finally {
    await browser.close();
    server.close();
}
