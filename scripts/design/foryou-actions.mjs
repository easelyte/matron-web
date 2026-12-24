/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

const widths = [390, 700, 1280];
const stackedActionWidth = 400;
const referencePath = "design/foryou-action-reference.json";
const args = process.argv.slice(2);
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : undefined;
const browser = await chromium.launch();
const reference = args.includes("--write") ? {} : readJson(referencePath);
function measure(row, prototype) {
    const find = (app, proto) => row.querySelector(prototype ? proto : app);
    const button = find(".mn_FyRow_button", ".btns .b.p");
    const summary = find(".mn_FyRow_summary", ".sn");
    const meta = find(".mn_FyRow_meta", ".m");
    const time = find(".mn_FyRow_time", ".tm");
    const head = row.querySelector(".mn_FyRow_head");
    const r = row.getBoundingClientRect(),
        b = button.getBoundingClientRect(),
        s = summary.getBoundingClientRect(),
        m = meta.getBoundingClientRect(),
        t = time.getBoundingClientRect();
    const c = getComputedStyle(button);
    const label = button.firstElementChild ?? button;
    const l = getComputedStyle(label);
    const mission = meta.querySelector(".mn_FyRow_missionName");
    const ellipsized = (el) =>
        el &&
        el.scrollWidth > el.clientWidth &&
        getComputedStyle(el).textOverflow === "ellipsis" &&
        getComputedStyle(el).whiteSpace === "nowrap";
    const overlaps = (rect) =>
        Math.min(b.right, rect.right) > Math.max(b.left, rect.left) &&
        Math.min(b.bottom, rect.bottom) > Math.max(b.top, rect.top);
    const h = head?.getBoundingClientRect();
    return {
        width: b.width,
        height: b.height,
        right: r.right - b.right,
        center: (b.top + b.bottom - s.top - m.bottom) / 2,
        rowHeight: r.height,
        timeRight: r.right - t.right,
        fontSize: parseFloat(c.fontSize),
        fontWeight: Number(c.fontWeight),
        lineHeight: parseFloat(c.lineHeight),
        paddingLeft: parseFloat(c.paddingLeft),
        paddingTop: parseFloat(c.paddingTop),
        radius: parseFloat(c.borderRadius),
        border: parseFloat(c.borderWidth),
        gap: b.left - s.right,
        clear: s.right < b.left && m.right < b.left,
        belowMeta: b.top >= m.bottom,
        alignedWithText: Math.abs(b.left - s.left) <= 0.5,
        fullPreview: h && Math.abs(s.left - h.left) <= 0.5 && Math.abs(s.right - h.right) <= 0.5,
        overlaps: h
            ? [
                  ["title/time", h],
                  ["preview", s],
                  ["meta", m],
              ]
                  .filter(([, rect]) => overlaps(rect))
                  .map(([name]) => name)
            : [],
        emptyPreview: !summary.textContent,
        contained: b.left >= r.left && b.right <= r.right && b.bottom <= r.bottom && b.top >= r.top,
        clean:
            !/[*`#]|\]\(/.test(summary.textContent) &&
            summary.textContent.startsWith("Verdict: re-check box_a and notes."),
        comments: !!meta.querySelector(".mn_FyRow_comments"),
        previewEllipsis: ellipsized(summary),
        metaEllipsis: ellipsized(mission),
        truncated: label.scrollWidth > label.clientWidth && l.textOverflow === "ellipsis" && l.whiteSpace === "nowrap",
        accessible: button.title === button.textContent && button.getAttribute("aria-label") === button.textContent,
        capped: b.width <= r.width * 0.45 + 0.5,
    };
}
let failures = 0,
    checks = 0;
function check(ok, name) {
    checks++;
    if (!ok) {
        failures++;
        console.error(name);
    }
}
function checkLayout(row, narrow, label) {
    check(row.contained, label + ": action stays within the row");
    check(!row.overlaps.length, label + ": action overlaps " + row.overlaps.join(", "));
    if (narrow) {
        check(row.belowMeta, label + ": action sits below the meta line");
        check(row.alignedWithText, label + ": action aligns with the text column");
        check(row.fullPreview, label + ": preview fills the text column");
    } else {
        check(row.clear, label + ": preview and meta leave room beside the action");
    }
}
const shots = process.env.FY_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
if (proto) {
    for (const width of widths) {
        const page = await browser.newPage({ viewport: { width, height: 844 } });
        await page.goto(
            pathToFileURL(proto).href +
                "#screen=foryou&dev=" +
                (width === 390 ? "phone" : "pwa") +
                "&chrome=0&theme=light&mw=" +
                width,
        );
        await page.evaluate(() => document.fonts.ready);
        const row = page
            .locator(".row.fy:visible")
            .filter({ has: page.locator(".btns .b.p", { hasText: /^Approve$/ }) })
            .first();
        const values = await row.evaluate(measure, true);
        reference[width] = Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === "number"));
        if (shots) await page.screenshot({ path: shots + "/foryou-proto-" + width + ".png" });
        await page.close();
    }
    if (args.includes("--write")) fs.writeFileSync(referencePath, JSON.stringify(reference, null, 4) + "\n");
} else if (args.includes("--write")) throw new Error("--write requires --proto");
ensureDesign();
const { server, base } = await serve();
const now = readJson(DESIGN + "/fixtures/for-you/state-list.json").clock.now;
try {
    for (const width of widths) {
        const { context, page, errors } = await openPage(browser, {
            viewport: { width, height: 844 },
            now,
            theme: "light",
            installed: width !== 390,
            url:
                base +
                "/?screen=for-you&state=list&view=list&theme=light&look.for-you=new&look.shell=new&row-cases=1&platform=" +
                (width === 390 ? "iphone" : "web"),
        });
        await page.locator(".mn_FyRow_button").last().waitFor();
        const narrow = (await page.locator(".mn_FyList").boundingBox()).width < stackedActionWidth;
        const rows = [];
        for (const row of await page.locator(".mn_FyRow").all()) rows.push(await row.evaluate(measure, false));
        check(rows.length === 2 && errors.length === 0, width + ": fixture rows");
        for (const [i, row] of rows.entries()) {
            checkLayout(row, narrow, width + " row " + i);
            for (const key of ["clean", "comments", "accessible", "capped", "previewEllipsis", "metaEllipsis"])
                check(row[key], width + " row " + i + ": " + key);
            if (i === 1) check(row.truncated, width + ": long action ellipsis");
            for (const [key, prototypeValue] of Object.entries(reference[width])) {
                const want = key === "fontWeight" ? 600 : prototypeValue;
                if (key === "width" && i === 1) continue;
                if (narrow && ["right", "center", "rowHeight", "gap"].includes(key)) continue;
                const tolerance = key === "width" ? 3 : 0.5;
                check(
                    Math.abs(row[key] - want) <= tolerance,
                    width + " row " + i + ": " + key + " " + row[key] + " vs " + want,
                );
            }
        }
        if (shots) await page.screenshot({ path: shots + "/foryou-app-" + width + ".png" });
        await context.close();
    }
    for (const width of [960, 1100, 1280, 1440, 390]) {
        const phone = width === 390;
        const { context, page, errors } = await openPage(browser, {
            viewport: { width, height: 844 },
            now,
            theme: "light",
            url:
                base +
                "/?screen=for-you&state=list&view=list&theme=light&look.for-you=new&look.shell=new&row-cases=split&edge-nav=1&platform=" +
                (phone ? "iphone" : "web"),
        });
        const rows = page.locator(".mn_FyRow");
        const list = page.locator(".mn_FyList");
        const detail = page.locator(".mn_FyDetail");
        const divider = page.getByRole("separator", { name: "Resize the list" });
        const checkRows = async (state) => {
            const listWidth = (await list.boundingBox()).width;
            const narrow = listWidth < stackedActionWidth;
            const label = `${width} viewport, ${listWidth}px list, ${state}`;
            check((await rows.count()) === 3, label + ": fixture rows");
            for (const [i, row] of (await rows.all()).entries()) {
                const result = await row.evaluate(measure, false);
                checkLayout(result, narrow, `${label}: row ${i + 1}`);
                check(result.height === 24, `${label}: row ${i + 1} action height`);
                check(result.accessible && result.capped, `${label}: row ${i + 1} action label and width`);
                if (i > 0) check(result.truncated, `${label}: row ${i + 1} long action ellipsis`);
                check(result.emptyPreview === (i === 2), `${label}: row ${i + 1} preview fixture`);
            }
        };
        // The opened item's header names its owner chat after the age (its own line on a phone).
        // It never overlaps the header's other parts and never pushes the header wider than the
        // detail; a long title is cut with an ellipsis.
        const checkOwnerChat = async (state) => {
            const label = `${width} viewport, ${state}: owner chat`;
            const head = detail.locator(".mj_TrackerDetail_head");
            const result = await head.evaluate((h) => {
                const owner = h.querySelector(".mn_FyOwnerChat");
                if (!owner) return null;
                const o = owner.getBoundingClientRect();
                const k = h.querySelector(".mj_TrackerItemHead_kind").getBoundingClientRect();
                const parts = [...h.children].filter((e) => e !== owner && e.getBoundingClientRect().width > 0);
                const overlaps = parts.some((e) => {
                    const r = e.getBoundingClientRect();
                    return (
                        Math.min(r.right, o.right) - Math.max(r.left, o.left) > 0.5 &&
                        Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 0.5
                    );
                });
                const title = owner.querySelector(".mn_FyOwnerChat_title");
                return {
                    sameRow: Math.abs(o.top + o.height / 2 - (k.top + k.height / 2)) < 2,
                    below: o.top >= k.bottom - 1,
                    overlaps,
                    fits: h.scrollWidth <= h.clientWidth + 1,
                    clipped:
                        title.scrollWidth <= title.clientWidth + 1 ||
                        getComputedStyle(title).textOverflow === "ellipsis",
                    size: getComputedStyle(owner).fontSize,
                };
            });
            check(result !== null, label + " shown");
            if (!result) return;
            check(phone ? result.below : result.sameRow, label + (phone ? " on its own line" : " on the header row"));
            check(!result.overlaps, label + " overlaps the header");
            check(result.fits && result.clipped, label + " fits the header");
            check(result.size === "12px", label + " meta size " + result.size);
        };
        const resize = async (x) => {
            const box = await divider.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + 40);
            await page.mouse.down();
            await page.mouse.move(x, box.y + 40);
            await page.mouse.up();
        };
        const screenshot = async (name) => {
            const column = await list.boundingBox();
            const last = await rows.last().boundingBox();
            const x = Math.floor(column.x);
            const y = Math.floor(column.y);
            await page.screenshot({
                path: `${shots}/${name}.png`,
                clip: {
                    x,
                    y,
                    width: Math.min(width - x, Math.ceil(column.width) + 360),
                    height: last.y + last.height - y + 8,
                },
            });
        };
        await rows.last().locator(".mn_FyRow_button").waitFor();
        await checkRows("closed");
        if (shots && phone) await screenshot("390");
        if (!phone) {
            await resize(0);
            check((await list.boundingBox()).width === 280, width + ": minimum list width");
            await checkRows("closed at minimum");
        }
        await rows.nth(1).locator(".mn_FyRow_open").click();
        await page.locator(".mn_ForYou[data-has-detail]").waitFor();
        await detail.locator(".mj_TrackerDetail_head").waitFor();
        await checkOwnerChat("open");
        if (phone) {
            check(!(await list.isVisible()), width + ": item replaces list on phone");
            await page.getByRole("button", { name: "Back to For you" }).click();
            await list.waitFor();
            await checkRows("back from item");
        } else {
            await checkRows("open at minimum");
            if (shots && width === 960) await screenshot("960-open");
            await resize(width - 1);
            check((await list.boundingBox()).width > 280, width + ": expanded list");
            await checkRows("open expanded");
            await checkOwnerChat("open expanded");
            if (shots && width === 1440) await screenshot("1440-open");
        }
        check(errors.length === 0, width + ": no page errors");
        await context.close();
    }
    // The row menu names the owner chat: "Go to chat", right after "Open in detail", in the menu a
    // right-click opens (Mac and web) or a long-press opens (phone). It
    // leaves For you for that chat.
    for (const width of [1280, 700, 390]) {
        const phone = width === 390;
        const { context, page, errors } = await openPage(browser, {
            viewport: { width, height: 844 },
            now,
            theme: "light",
            url:
                base +
                "/?screen=for-you&state=list&view=list&theme=light&look.for-you=new&look.shell=new&platform=" +
                (phone ? "iphone" : "web"),
        });
        const rows = page.locator(".mn_FyRow");
        await rows.first().waitFor();
        const label = `${width} viewport: row menu`;
        const row = rows.first();
        if (phone) {
            const box = await row.boundingBox();
            const cdp = await context.newCDPSession(page);
            const touchPoints = [{ x: box.x + 40, y: box.y + box.height / 2 }];
            await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
            await page.waitForTimeout(700);
            await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } else {
            await row.click({ button: "right", position: { x: 40, y: 20 } });
        }
        const menu = page.locator(".mn_Menu[role=menu]");
        await menu.waitFor();
        const labels = (await menu.locator("[role=menuitem]").allInnerTexts()).map((t) => t.trim());
        const at = labels.indexOf("Go to chat");
        check(at > 0 && labels[at - 1] === "Open in detail", `${label}: Go to chat after Open in detail (${labels})`);
        // The For you menu has no caption style, so neither menu is headed.
        check((await menu.locator(".mn_Menu_caption").count()) === 0, `${label}: no heading`);
        if (phone)
            check((await page.locator(".mn_ForYou[data-has-detail]").count()) === 0, `${label}: press opens no item`);
        if (at >= 0) await menu.locator("[role=menuitem]").nth(at).click();
        await page
            .locator(".mn_FyList")
            .waitFor({ state: "detached", timeout: 5000 })
            .catch(() => undefined);
        check((await page.locator(".mn_FyList").count()) === 0, `${label}: Go to chat leaves For you`);
        check(errors.length === 0, `${width} viewport: row menu, no page errors`);
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`For you action rows: ${checks - failures}/${checks} passed, ${failures} failed`);
if (failures && args.includes("--strict")) process.exitCode = 1;
