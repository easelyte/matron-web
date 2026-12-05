/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Strict rich-text geometry, typography and current-look regression check. The
// same made-up specimen runs in Chats and For you, with the new Chats skin off
// for the latter so a missing detail-skin import/provider cannot be masked.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;
const check = (name, condition) => {
    checked++;
    if (!condition) failures.push(name);
};
const out = path.join(OUT, "rich-text");
fs.mkdirSync(out, { recursive: true });

try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            for (const look of ["old", "new", "detail"]) {
                const name = `${width}/${theme}/${look}`;
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: width === 390 ? 844 : 1000 },
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    theme,
                    url:
                        look === "detail"
                            ? `${base}/?screen=for-you&state=detail-question&look.for-you=new&look.chats=current&look.shell=new&richText=1&theme=${theme}`
                            : `${base}/?screen=chats&look.chats=${look === "old" ? "current" : "new"}&look.shell=new&status=1&richText=1&theme=${theme}`,
                });
                try {
                    const prose = page
                        .locator(look === "detail" ? ".mj_TrackerItemBody" : ".mj_Markdown")
                        .filter({ has: page.getByRole("heading", { name: "Release readiness" }) });
                    await prose.waitFor();
                    const m = await prose.evaluate((root) => {
                        const style = (el, keys) => {
                            const s = getComputedStyle(el);
                            return Object.fromEntries(keys.map((k) => [k, s[k]]));
                        };
                        const heading = [...root.querySelectorAll("h1,h2,h3,h4")].map((el) => ({
                            tag: el.tagName,
                            ...style(el, ["fontSize", "fontWeight", "lineHeight", "marginTop", "color"]),
                        }));
                        const tables = [...root.querySelectorAll("table")].map((table) => {
                            const region = table.parentElement;
                            const split = [];
                            for (const cell of table.querySelectorAll("th,td")) {
                                const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
                                while (walker.nextNode()) {
                                    const node = walker.currentNode;
                                    for (const word of node.data.matchAll(/\S+/g)) {
                                        const r = document.createRange();
                                        r.setStart(node, word.index);
                                        r.setEnd(node, word.index + word[0].length);
                                        if (new Set([...r.getClientRects()].map((rect) => rect.top)).size !== 1)
                                            split.push(word[0]);
                                    }
                                }
                            }
                            const aligned = [...table.tBodies[0].rows].every((row) =>
                                [...row.cells].every(
                                    (c, i) =>
                                        Math.abs(
                                            c.getBoundingClientRect().left -
                                                table.tHead.rows[0].cells[i].getBoundingClientRect().left,
                                        ) < 0.1,
                                ),
                            );
                            region.scrollLeft = 100000;
                            const scroll = region.scrollLeft;
                            region.scrollLeft = 0;
                            const bounds = region.getBoundingClientRect(),
                                bubble = root.getBoundingClientRect();
                            return {
                                split,
                                aligned,
                                scroll,
                                region: region.getAttribute("role"),
                                tab: region.getAttribute("tabindex"),
                                label: region.getAttribute("aria-label"),
                                width: region.clientWidth,
                                scrollWidth: region.scrollWidth,
                                bounded: bounds.left >= bubble.left - 1 && bounds.right <= bubble.right + 1,
                                style: style(table.querySelector("td"), [
                                    "overflowWrap",
                                    "wordBreak",
                                    "paddingLeft",
                                    "borderBottomWidth",
                                ]),
                                header: style(table.querySelector("th"), [
                                    "backgroundColor",
                                    "fontWeight",
                                    "paddingLeft",
                                    "textAlign",
                                ]),
                                regionStyle: style(region, ["overflowX", "borderTopWidth", "borderRadius"]),
                                lastRowDivider: getComputedStyle(
                                    table.tBodies[0].rows[table.tBodies[0].rows.length - 1].cells[0],
                                ).borderBottomWidth,
                                firstColumns: [...table.tBodies[0].rows].map((row) =>
                                    [...row.cells].slice(0, 2).map((c) => c.textContent),
                                ),
                            };
                        });
                        const timeline = root.closest(".mj_ChatView_messagePanel, .mj_TrackerDetail_scroll");
                        const probe = document.createElement("span");
                        root.append(probe);
                        probe.style.color = "var(--matron-text-secondary)";
                        probe.style.backgroundColor = "var(--matron-surface-sunken)";
                        const expected = style(probe, ["color", "backgroundColor"]);
                        probe.remove();
                        return {
                            expected,
                            newLook: !!root.closest('[data-look="new"]'),
                            heading,
                            tables,
                            bubble: [root.clientWidth, root.scrollWidth],
                            timeline: [timeline.clientWidth, timeline.scrollWidth],
                            task: [...root.querySelectorAll(".task-list-item")].map((el) => ({
                                marker: getComputedStyle(el).listStyleType,
                                disabled: el.querySelector("input").disabled,
                                checked: el.querySelector("input").checked,
                            })),
                            copy: !!root.querySelector("button[aria-label='Copy code']"),
                            elements: [
                                "ul ul",
                                "ol ol",
                                "ol[start='3']",
                                "blockquote",
                                "a[href]",
                                ".mj_TrackerLink",
                                "hr",
                                "img",
                                "strong",
                                "em",
                                "del",
                                ".mj_InlineCode",
                                "pre code",
                            ].map((s) => [s, !!root.querySelector(s)]),
                        };
                    });
                    console.log(name, JSON.stringify(m));
                    if (look === "old") {
                        // Computed values captured on main with the same fixture and widths.
                        const ink = theme === "dark" ? "rgb(231, 228, 223)" : "rgb(27, 24, 21)";
                        const surface = theme === "dark" ? "rgb(44, 42, 38)" : "rgb(234, 232, 227)";
                        check(
                            `${name} old look headings unchanged`,
                            !m.newLook &&
                                m.heading.length === 7 &&
                                m.heading.every((h) => {
                                    const large = ["H1", "H2"].includes(h.tag);
                                    return (
                                        h.fontSize === (large ? "16px" : "13px") &&
                                        h.lineHeight === (large ? "24px" : "17px") &&
                                        h.fontWeight === "600" &&
                                        h.marginTop === "20px" &&
                                        h.color === ink
                                    );
                                }),
                        );
                        check(
                            `${name} old look tables unchanged`,
                            m.tables.length === 3 &&
                                m.tables.every(
                                    (t) =>
                                        !t.region &&
                                        !t.tab &&
                                        t.style.overflowWrap === "anywhere" &&
                                        t.style.wordBreak === "normal" &&
                                        t.style.paddingLeft === "12px" &&
                                        t.style.borderBottomWidth === "1px" &&
                                        t.header.backgroundColor === surface &&
                                        t.header.fontWeight === "600",
                                ),
                        );
                        check(`${name} old image remains a link`, !m.elements.find(([s]) => s === "img")[1]);
                        continue;
                    }
                    check(`${name} new look active`, m.newLook);
                    check(
                        `${name} all heading levels`,
                        ["H1", "H2", "H3", "H4"].every((tag) => m.heading.some((h) => h.tag === tag)),
                    );
                    check(
                        `${name} H4 secondary ink`,
                        m.heading.filter((h) => h.tag === "H4").every((h) => h.color === m.expected.color),
                    );
                    const sizes = width === 390 ? [16, 15, 15, 13] : [15, 14, 13, 13];
                    for (const h of m.heading) {
                        const size = sizes[Number(h.tag[1]) - 1];
                        check(
                            `${name} ${h.tag} size/weight/line-height`,
                            h.fontSize === `${size}px` &&
                                h.fontWeight === "600" &&
                                Math.abs(parseFloat(h.lineHeight) - size * 1.25) < 0.1,
                        );
                    }
                    check(
                        `${name} heading margin`,
                        m.heading[0]?.marginTop === "0px" && m.heading.slice(1).every((h) => h.marginTop === "10px"),
                    );
                    check(`${name} three tables`, m.tables.length === 3);
                    check(
                        `${name} regression names present`,
                        JSON.stringify(m.tables[0]?.firstColumns) ===
                            JSON.stringify([
                                ["devbox1", "lab-vm2"],
                                ["lab-vm2", "buildbox-a"],
                                ["buildbox-a", "devbox1"],
                            ]),
                    );
                    check(
                        `${name} compact table fits`,
                        m.tables[1]?.scroll === 0 && m.tables[1]?.width < m.tables[2]?.width,
                    );
                    for (const [i, t] of m.tables.entries()) {
                        check(`${name} table ${i} unsplit words: ${t.split.join(",")}`, !t.split.length);
                        check(`${name} table ${i} alignment`, t.aligned);
                        check(
                            `${name} table ${i} header surface`,
                            t.header.backgroundColor === m.expected.backgroundColor && t.header.fontWeight === "600",
                        );
                        check(
                            `${name} table ${i} accessible bounded region`,
                            t.region === "region" &&
                                t.tab === "0" &&
                                t.label &&
                                t.bounded &&
                                t.regionStyle.overflowX === "auto" &&
                                t.regionStyle.borderTopWidth === "1px" &&
                                t.regionStyle.borderRadius === "10px",
                        );
                        check(
                            `${name} table ${i} wrap`,
                            t.style.overflowWrap === "normal" &&
                                t.style.wordBreak === "normal" &&
                                t.style.paddingLeft === t.header.paddingLeft &&
                                t.header.textAlign === "left",
                        );
                        check(
                            `${name} table ${i} hairline dividers`,
                            t.style.borderBottomWidth === "1px" && t.lastRowDivider === "0px",
                        );
                    }
                    check(`${name} wide table scroll`, width !== 390 || m.tables[2]?.scroll > 0);
                    check(
                        `${name} bubble/timeline bounded`,
                        m.bubble[1] <= m.bubble[0] + 1 && m.timeline[1] <= m.timeline[0] + 1,
                    );
                    check(
                        `${name} task list`,
                        m.task.length === 2 &&
                            m.task.every((t) => t.disabled && t.marker === "none") &&
                            m.task[0].checked &&
                            !m.task[1].checked,
                    );
                    check(`${name} Copy`, m.copy);
                    for (const [element, present] of m.elements) check(`${name} ${element}`, present);
                    if (m.elements.find(([s]) => s === "img")[1]) {
                        const img = prose.locator("img");
                        await img.scrollIntoViewIfNeeded();
                        await img.evaluate((el) => el.decode()).catch(() => undefined);
                        check(
                            `${name} image drawn and bounded`,
                            await img.evaluate(
                                (el) =>
                                    el.naturalWidth > 0 &&
                                    getComputedStyle(el).display === "block" &&
                                    getComputedStyle(el).maxWidth === "100%" &&
                                    parseFloat(getComputedStyle(el).borderRadius) > 0,
                            ),
                        );
                    } else {
                        check(`${name} image drawn and bounded`, false);
                    }
                    check(
                        `${name} page errors/requests: ${errors.join(",")} ${blocked.map((u) => new URL(u.split(" ")[1]).hostname).join(",")}`,
                        !errors.length &&
                            blocked.every((request) =>
                                [
                                    "GET https://journal.example/notify",
                                    "GET https://journal.example/coordinator",
                                ].includes(request),
                            ),
                    );
                    await page
                        .locator(look === "detail" ? ".mj_TrackerDetail_scroll" : ".mj_ChatView_messagePanel")
                        .evaluate((el) => {
                            el.scrollTop = 0;
                        });
                    await page.screenshot({ path: path.join(out, `${width}-${theme}-${look}.png`) });
                    if (look === "new") {
                        await prose.locator("table").first().scrollIntoViewIfNeeded();
                        await page.screenshot({ path: path.join(out, `${width}-${theme}-tables.png`) });
                        if (width === 390) {
                            await prose.locator("table").last().scrollIntoViewIfNeeded();
                            await page.screenshot({ path: path.join(out, `${width}-${theme}-wide-table.png`) });
                        }
                    }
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

for (const failure of failures) console.error("FAIL", failure);
console.log(`${checked - failures.length}/${checked} rich-text design checks passed`);
assert.equal(failures.length, 0, "rich-text design checks");
