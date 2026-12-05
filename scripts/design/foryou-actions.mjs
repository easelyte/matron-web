/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

// Prototype's short action pill (Approve), measured at the two frame sizes.
// The prototype places it alongside the text; the dedicated action line deliberately
// changes that placement, retaining the right inset and using its 10px gap vertically.
const reference = readJson("design/foryou-action-reference.json");
ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
let checks = 0;
function check(ok, name) {
    checks++;
    if (!ok) {
        failures++;
        console.error(name);
    }
}
try {
    for (const width of [390, 700, 1280]) {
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
        const rows = await page.locator(".mn_FyRow").evaluateAll((rows) =>
            rows.map((row) => {
                const button = row.querySelector(".mn_FyRow_button");
                const summary = row.querySelector(".mn_FyRow_summary");
                const meta = row.querySelector(".mn_FyRow_meta");
                const r = row.getBoundingClientRect(),
                    b = button.getBoundingClientRect(),
                    s = summary.getBoundingClientRect(),
                    m = meta.getBoundingClientRect();
                const c = getComputedStyle(button);
                return {
                    width: b.width,
                    height: b.height,
                    right: r.right - b.right,
                    fontSize: parseFloat(c.fontSize),
                    fontWeight: Number(c.fontWeight),
                    lineHeight: parseFloat(c.lineHeight),
                    paddingLeft: parseFloat(c.paddingLeft),
                    paddingTop: parseFloat(c.paddingTop),
                    radius: parseFloat(c.borderRadius),
                    border: parseFloat(c.borderWidth),
                    gap: b.top - m.bottom,
                    clear: b.top >= s.bottom && b.top >= m.bottom,
                    contained: b.left >= r.left && b.right <= r.right && b.bottom <= r.bottom,
                    clean:
                        !/[*`#]|\]\(/.test(summary.textContent) &&
                        summary.textContent.startsWith("Verdict: re-check box_a and notes."),
                    comments: !!meta.querySelector(".mn_FyRow_comments"),
                    wraps: b.height > 24 && button.scrollWidth <= button.clientWidth + 1,
                };
            }),
        );
        check(rows.length === 2 && errors.length === 0, width + ": fixture rows");
        for (const [i, row] of rows.entries()) {
            for (const key of ["clear", "contained", "clean", "comments"])
                check(row[key], width + " row " + i + ": " + key);
            check(
                Math.abs(row.gap - (reference[width] ?? reference[390]).prototypeGap) <= 0.5,
                width + " row " + i + ": action gap " + row.gap,
            );
            if (i === 1) check(row.wraps, width + ": long action wraps");
            if (i === 0 && reference[width]) {
                for (const [key, want] of Object.entries(reference[width])) {
                    if (key === "prototypeGap") continue;
                    check(
                        Math.abs(row[key] - want) <= (key === "width" ? 3 : 0.5),
                        width + ": " + key + " " + row[key] + " vs " + want,
                    );
                }
            }
        }
        if (process.env.FY_SHOTS) {
            fs.mkdirSync(process.env.FY_SHOTS, { recursive: true });
            await page.screenshot({ path: process.env.FY_SHOTS + "/foryou-app-" + width + ".png" });
        }
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`For you action rows: ${checks - failures}/${checks} passed, ${failures} failed`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
