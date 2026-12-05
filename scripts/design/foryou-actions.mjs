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
try {
    for (const width of widths) {
        const { context, page, errors } = await openPage(browser, {
            viewport: { width, height: 844 },
            now: readJson(DESIGN + "/fixtures/for-you/state-list.json").clock.now,
            theme: "light",
            installed: width !== 390,
            url:
                base +
                "/?screen=for-you&state=list&view=list&theme=light&look.for-you=new&look.shell=new&row-cases=1&platform=" +
                (width === 390 ? "iphone" : "web"),
        });
        await page.locator(".mn_FyRow_button").last().waitFor();
        const rows = [];
        for (const row of await page.locator(".mn_FyRow").all()) rows.push(await row.evaluate(measure, false));
        check(rows.length === 2 && errors.length === 0, width + ": fixture rows");
        for (const [i, row] of rows.entries()) {
            for (const key of [
                "clear",
                "contained",
                "clean",
                "comments",
                "accessible",
                "capped",
                "previewEllipsis",
                "metaEllipsis",
            ])
                check(row[key], width + " row " + i + ": " + key);
            if (i === 1) check(row.truncated, width + ": long action ellipsis");
            for (const [key, want] of Object.entries(reference[width])) {
                if (key === "width" && i === 1) continue;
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
} finally {
    await browser.close();
    server.close();
}
console.log(`For you action rows: ${checks - failures}/${checks} passed, ${failures} failed`);
if (failures && args.includes("--strict")) process.exitCode = 1;
