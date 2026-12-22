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
                    if (look === "detail") {
                        const scroll = page.locator(".mj_TrackerDetail_scroll");
                        const jump = page.locator(".mn_FyDetail .mj_JumpToBottom");
                        const composer = page.locator(".mj_TrackerComposer");
                        // Late layout (fonts, pills resolving) can grow the thread after one scroll, so keep
                        // scrolling to the end until the jump button goes.
                        await page.waitForFunction(() => {
                            const el = document.querySelector(".mj_TrackerDetail_scroll");
                            el.scrollTop = el.scrollHeight;
                            const button = document.querySelector(".mn_FyDetail .mj_JumpToBottom");
                            return !button || !button.checkVisibility();
                        });
                        await jump.waitFor({ state: "hidden" });
                        await scroll.evaluate((el) => {
                            el.scrollTop = 100;
                        });
                        await jump.waitFor();
                        const j = await jump.boundingBox();
                        const c = await composer.boundingBox();
                        check(name + " jump size", j.width === 36 && j.height === 36);
                        check(name + " jump above composer", Math.abs(c.y - j.y - j.height - 8) <= 1);
                        check(name + " jump at composer right", c.x + c.width - j.x - j.width < 16);
                        const hit = await jump.evaluate((el) => {
                            const r = el.getBoundingClientRect();
                            return document.elementFromPoint(r.x + r.width / 2, r.y - 3) === el;
                        });
                        check(name + " jump 44px touch target", hit);
                        await page.screenshot({ path: path.join(out, `jump-${width}-${theme}.png`) });
                        await jump.click();
                        await jump.waitFor({ state: "hidden" });
                        check(
                            name + " jump reaches bottom",
                            await scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 1),
                        );
                        const latest = await page.locator(".mj_TrackerComment").last().boundingBox();
                        check(name + " latest comment above composer", latest.y + latest.height <= c.y);
                        await scroll.evaluate((el) => {
                            el.scrollTop = 0;
                        });
                    }
                    const m = await prose.evaluate((root) => {
                        const cornerSelector = ".mj_MessageActions";
                        const style = (el, keys) => {
                            const s = getComputedStyle(el);
                            return Object.fromEntries(keys.map((k) => [k, s[k]]));
                        };
                        const heading = [...root.querySelectorAll("h1,h2,h3,h4")].map((el) => ({
                            tag: el.tagName,
                            first: el.matches(`:nth-child(1 of :not(${cornerSelector}))`),
                            ...style(el, ["fontSize", "fontWeight", "lineHeight", "marginTop", "color"]),
                        }));
                        const tables = [...root.querySelectorAll("table")].map((table) => {
                            const region = table.parentElement;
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
                                hugging: (() => {
                                    const clone = table.cloneNode(true);
                                    clone.style.cssText =
                                        "position:absolute;width:max-content;max-width:none;visibility:hidden";
                                    region.append(clone);
                                    const natural = clone.getBoundingClientRect().width;
                                    clone.remove();
                                    const available =
                                        root.clientWidth -
                                        parseFloat(getComputedStyle(root).paddingLeft) -
                                        parseFloat(getComputedStyle(root).paddingRight);
                                    return Math.abs(bounds.width - Math.min(natural + 2, available)) <= 1;
                                })(),
                                full:
                                    Math.abs(
                                        table.getBoundingClientRect().width -
                                            (root.clientWidth -
                                                parseFloat(getComputedStyle(root).paddingLeft) -
                                                parseFloat(getComputedStyle(root).paddingRight)),
                                    ) <= 3,
                                contained: [...table.querySelectorAll("th,td")].every((cell) => {
                                    const range = document.createRange();
                                    range.selectNodeContents(cell);
                                    const bounds = cell.getBoundingClientRect();
                                    return [...range.getClientRects()].every(
                                        (r) => r.left >= bounds.left - 1 && r.right <= bounds.right + 1,
                                    );
                                }),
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
                        const block = root.querySelector(".mj_CodeBlock");
                        const header = block.querySelector(".mj_CodeBlock_header");
                        const label = header.querySelector(".mj_CodeBlock_lang");
                        const button = header.querySelector("button");
                        const typeKeys = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "color"];
                        const bounds = header.getBoundingClientRect();
                        const code = {
                            block: style(block, [
                                "backgroundColor",
                                "borderWidth",
                                "borderRadius",
                                "boxShadow",
                                "margin",
                            ]),
                            header: style(header, [
                                ...typeKeys,
                                "backgroundColor",
                                "padding",
                                "borderWidth",
                                "borderBottomColor",
                                "borderBottomStyle",
                            ]),
                            label: { text: label?.textContent, ...style(label, typeKeys) },
                            button: {
                                text: button.textContent,
                                ...style(button, [
                                    ...typeKeys,
                                    "backgroundColor",
                                    "padding",
                                    "borderWidth",
                                    "marginTop",
                                    "minHeight",
                                ]),
                                height: button.getBoundingClientRect().height,
                            },
                            aligned:
                                Math.abs(
                                    label.getBoundingClientRect().left -
                                        bounds.left -
                                        parseFloat(getComputedStyle(header).paddingLeft),
                                ) < 1 &&
                                Math.abs(
                                    bounds.right -
                                        button.getBoundingClientRect().right -
                                        parseFloat(getComputedStyle(header).paddingRight),
                                ) < 1,
                            body: style(block.querySelector("code"), [
                                ...typeKeys,
                                "backgroundColor",
                                "padding",
                                "whiteSpace",
                            ]),
                            inline: style(root.querySelector(".mj_InlineCode"), [
                                ...typeKeys,
                                "backgroundColor",
                                "padding",
                                "borderRadius",
                            ]),
                        };
                        const timeline = root.closest(".mj_ChatView_messagePanel, .mj_TrackerDetail_scroll");
                        const probe = document.createElement("span");
                        root.append(probe);
                        probe.style.color = "var(--matron-text-secondary)";
                        probe.style.backgroundColor = "var(--matron-surface-sunken)";
                        const expected = style(probe, ["color", "backgroundColor"]);
                        probe.remove();
                        // Measure prose overflow independently of the corner buttons' intentional overhang.
                        const corners = root.querySelectorAll(`:scope > ${cornerSelector}`);
                        for (const corner of corners) corner.style.setProperty("display", "none");
                        const bubble = [root.clientWidth, root.scrollWidth];
                        for (const corner of corners) corner.style.removeProperty("display");
                        return {
                            expected,
                            code,
                            newLook: !!root.closest('[data-look="new"]'),
                            heading,
                            tables,
                            bubble,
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
                            // Old look: same cell skin as before, but tables now scroll in a region and keep words whole.
                            `${name} old look tables keep their skin and scroll`,
                            m.tables.length === 3 &&
                                m.tables.every(
                                    (t) =>
                                        t.region === "region" &&
                                        t.tab === "0" &&
                                        t.regionStyle.overflowX === "auto" &&
                                        t.style.overflowWrap === "normal" &&
                                        t.style.wordBreak === "normal" &&
                                        t.style.paddingLeft === "12px" &&
                                        t.style.borderBottomWidth === "1px" &&
                                        t.header.backgroundColor === surface &&
                                        t.header.fontWeight === "600",
                                ),
                        );
                        // Current-look code styles captured before changing the new skin.
                        const dark = theme === "dark";
                        const secondary = dark ? "rgb(163, 158, 149)" : "rgb(107, 101, 92)";
                        const { block, header, label, button, body, inline, aligned } = m.code;
                        check(
                            `${name} old code block unchanged`,
                            block.backgroundColor === (dark ? "rgb(38, 36, 33)" : "rgb(255, 255, 255)") &&
                                block.borderWidth === "1px" &&
                                block.borderRadius === "6px" &&
                                block.boxShadow === "none" &&
                                block.margin === "12px 0px",
                        );
                        check(
                            `${name} old code header and label unchanged`,
                            header.backgroundColor === (dark ? surface : "rgb(247, 245, 240)") &&
                                header.padding === "6px 12px" &&
                                header.borderWidth === "0px 0px 1px" &&
                                header.borderBottomColor === (dark ? "rgb(51, 48, 43)" : "rgb(231, 226, 217)") &&
                                label.text === "bash" &&
                                label.color === secondary &&
                                label.fontSize === "11px" &&
                                label.lineHeight === "16px" &&
                                label.fontFamily.includes("monospace") &&
                                aligned,
                        );
                        check(
                            `${name} old copy button unchanged`,
                            m.copy &&
                                button.text === "copy" &&
                                button.fontSize === "11px" &&
                                button.fontWeight === "400" &&
                                button.color === secondary &&
                                button.lineHeight === "14px" &&
                                button.padding === "0px" &&
                                button.backgroundColor === "rgba(0, 0, 0, 0)" &&
                                button.minHeight === "auto",
                        );
                        check(
                            `${name} old block and inline code type unchanged`,
                            body.fontSize === "12px" &&
                                body.lineHeight === "16px" &&
                                body.padding === "12px" &&
                                body.backgroundColor === "rgba(0, 0, 0, 0)" &&
                                body.fontFamily === "monospace" &&
                                inline.fontSize === "13.5px" &&
                                inline.lineHeight === "20.25px" &&
                                inline.padding === "1px 4px" &&
                                inline.borderRadius === "4px" &&
                                inline.backgroundColor === (dark ? "rgb(51, 48, 43)" : "rgb(230, 228, 222)"),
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
                        m.heading[0]?.first && m.heading.every((h) => h.marginTop === "10px"),
                    );
                    // Computed from the final prototype at both widths and in both themes.
                    const dark = theme === "dark";
                    const sunken = dark ? "rgb(15, 20, 28)" : "rgb(230, 228, 222)";
                    const line = dark ? "rgb(44, 54, 70)" : "rgb(216, 209, 197)";
                    const secondary = dark ? "rgb(173, 182, 195)" : "rgb(92, 87, 79)";
                    const accent = dark ? "rgb(110, 205, 220)" : "rgb(10, 96, 109)";
                    const transparent = "rgba(0, 0, 0, 0)";
                    const mono = "ui-monospace, Menlo, monospace";
                    const { block, header, label, button, body, inline, aligned } = m.code;
                    check(
                        `${name} code block surface and spacing`,
                        block.backgroundColor === sunken &&
                            block.borderWidth === "0px" &&
                            block.borderRadius === "7px" &&
                            block.margin === "0px 0px 8px" &&
                            block.boxShadow === `${line} 0px 0px 0px 1px inset`,
                    );
                    check(
                        `${name} code header`,
                        header.fontSize === "11px" &&
                            header.fontWeight === "400" &&
                            header.lineHeight === "15.62px" &&
                            header.color === secondary &&
                            header.padding === "2px 8px" &&
                            header.backgroundColor === transparent &&
                            header.borderWidth === "0px 0px 1px" &&
                            header.borderBottomColor === line &&
                            header.borderBottomStyle === "solid",
                    );
                    check(
                        `${name} code language label and alignment`,
                        label.text === "bash" &&
                            label.fontSize === "11px" &&
                            label.color === secondary &&
                            label.fontFamily === header.fontFamily &&
                            label.lineHeight === header.lineHeight &&
                            aligned,
                    );
                    check(
                        `${name} code copy button`,
                        m.copy &&
                            button.text === "Copy code" &&
                            button.fontSize === "12px" &&
                            button.fontWeight === "500" &&
                            button.color === accent &&
                            button.padding === "1px 6px" &&
                            button.backgroundColor === transparent &&
                            button.borderWidth === "0px" &&
                            button.lineHeight === "17.04px" &&
                            button.marginTop === "5px" &&
                            button.fontFamily === header.fontFamily &&
                            (width === 390
                                ? button.minHeight === "44px" && button.height >= 44
                                : button.minHeight === "auto"),
                    );
                    check(
                        `${name} code body`,
                        body.color === (dark ? "rgb(230, 234, 241)" : "rgb(27, 24, 21)") &&
                            body.fontFamily === mono &&
                            body.fontSize === "11px" &&
                            body.lineHeight === "16.5px" &&
                            body.padding === "5px 9px" &&
                            body.backgroundColor === transparent &&
                            body.whiteSpace === "pre",
                    );
                    check(
                        `${name} inline code`,
                        inline.fontFamily === mono &&
                            inline.fontSize === "12px" &&
                            inline.lineHeight === "17.04px" &&
                            inline.padding === "0px 4px" &&
                            inline.borderRadius === "4px" &&
                            inline.backgroundColor ===
                                (dark
                                    ? "color(srgb 0.901961 0.917647 0.945098 / 0.08)"
                                    : "color(srgb 0.105882 0.0941176 0.0823529 / 0.08)"),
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
                        m.tables[1]?.scroll === 0 &&
                            (width === 1440 && look === "new" ? m.tables[1]?.hugging : m.tables[1]?.full) &&
                            m.tables[1]?.contained,
                    );
                    for (const [i, t] of m.tables.entries()) {
                        check(`${name} table ${i} content contained`, t.contained);
                        check(
                            `${name} table ${i} sizes to message`,
                            width === 1440 && look === "new" ? t.hugging : t.scroll > 0 || t.full,
                        );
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
                            // Cells never break inside a word, so a wide table keeps its scroll range on a
                            // phone; inline code in a cell may break anywhere (checked by the hash containment case).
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
                    if (look === "detail") {
                        await prose.locator("table").nth(1).scrollIntoViewIfNeeded();
                        await page.screenshot({ path: path.join(out, `${width}-${theme}-detail-hash.png`) });
                    }
                    if (look === "new") {
                        // An agent bubble's task checkbox is the item marker: it sits on the
                        // bullet edge of an ordinary list, inside the clipping box, and a
                        // wrapped line hangs under the item text.
                        const t = await prose.evaluate((root) => {
                            const left = (el) => el.getBoundingClientRect().left;
                            const bulletLi = root.querySelector("ul:not(.contains-task-list) > li");
                            const items = [...root.querySelectorAll(".task-list-item")];
                            let clip = items[0].parentElement;
                            while (clip && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
                            const item = items[1];
                            const extra = document.createTextNode(
                                " then confirm the build on every phone and tablet in the lab".repeat(3),
                            );
                            item.append(extra);
                            const range = document.createRange();
                            range.selectNodeContents(extra);
                            const lines = [...range.getClientRects()];
                            const firstText = [...item.childNodes].find(
                                (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
                            );
                            const first = document.createRange();
                            first.setStart(firstText, firstText.textContent.search(/\S/));
                            first.setEnd(firstText, firstText.length);
                            const wrap = {
                                lines: new Set(lines.map((r) => Math.round(r.top))).size,
                                hang: Math.min(...lines.map((r) => r.left)),
                                text: first.getClientRects()[0].left,
                            };
                            extra.remove();
                            return {
                                bullet: left(bulletLi),
                                boxes: items.map((li) => left(li.querySelector("input"))),
                                clip: clip ? left(clip) : -Infinity,
                                wrap,
                            };
                        });
                        check(
                            `${name} task box on bullet edge`,
                            t.boxes.every((x) => Math.abs(x - t.bullet) < 0.5 && x >= t.clip - 0.5),
                        );
                        check(
                            `${name} task wrap hangs under text`,
                            t.wrap.lines > 1 && Math.abs(t.wrap.hang - t.wrap.text) < 0.5,
                        );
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
