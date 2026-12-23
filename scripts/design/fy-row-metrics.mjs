/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Row type and spacing from the prototype's For you list, in CSS pixels.
 * The optional --proto argument remeasures the reference; no prototype is needed in CI.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

const WIDTHS = [1440, 1000, 390];
const ROW_COUNT = 5;
const TOLERANCE = 0.5;

// The meta container is 11px, but the displayed number, box and comment count are 12px.
const expected = (width, stacksAnswer) => ({
    height: width === 390 && stacksAnswer ? 110.3 : 70.3,
    paddingTop: 6,
    paddingRight: 12,
    paddingBottom: 6,
    paddingLeft: 12,
    titleSize: 15,
    titleWeight: width === 390 ? 600 : 700,
    titleLine: 19.5,
    titleHeight: 19.5,
    titleTextTop: 6,
    summarySize: 12,
    summaryWeight: 400,
    summaryLine: 16.8,
    summaryHeight: 16.8,
    metaSize: 11,
    metaWeight: 400,
    metaLine: 16.8,
    metaHeight: 18,
    numberSize: 12,
    numberWeight: 400,
    numberLine: 16.8,
    numberHeight: 18,
    boxSize: 12,
    boxWeight: 500,
    boxLine: 16.8,
    boxHeight: 18,
    titleSummaryGap: 2,
    summaryMetaGap: 2,
});

function readRows({ prototype, count }) {
    const selectors = prototype
        ? [".row.fy", ".t", ".sn", ".m", ".num", ".bx", ".cm"]
        : [
              ".mn_FyRow_open",
              ".mn_FyRow_title",
              ".mn_FyRow_summary",
              ".mn_FyRow_meta",
              ".mn_FyRow_num",
              ".mn_FyRow_box",
              ".mn_FyRow_comments",
          ];
    const rect = (el) => el.getBoundingClientRect();
    return [...document.querySelectorAll(selectors[0])]
        .filter((row) => rect(row).width > 0)
        .slice(0, count)
        .map((row) => {
            const [title, summary, meta, number, box, comments] = selectors.slice(1).map((s) => row.querySelector(s));
            const r = rect(row);
            const style = getComputedStyle(row);
            const values = { height: r.height };
            if (!prototype)
                values.stacksAnswer =
                    row.nextElementSibling?.matches(".mn_FyRow_button") &&
                    !["approval", "notice"].includes(row.parentElement.dataset.kind);
            for (const side of ["Top", "Right", "Bottom", "Left"]) {
                values["padding" + side] = parseFloat(style["padding" + side]);
            }
            for (const [name, el] of Object.entries({ title, summary, meta, number, box, comments })) {
                if (!el) continue;
                const cs = getComputedStyle(el);
                values[name + "Size"] = parseFloat(cs.fontSize);
                values[name + "Weight"] = Number(cs.fontWeight);
                values[name + "Line"] = parseFloat(cs.lineHeight);
                values[name + "Height"] = rect(el).height;
            }
            const range = document.createRange();
            range.selectNodeContents(title);
            values.titleTextTop = range.getBoundingClientRect().top - r.top;
            values.titleSummaryGap = rect(summary).top - rect(title).bottom;
            values.summaryMetaGap = rect(meta).top - rect(summary).bottom;
            return values;
        });
}

const args = process.argv.slice(2);
const prototype = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : undefined;
const output = args.includes("--output") ? args[args.indexOf("--output") + 1] : undefined;
ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const results = {};
let failures = 0;
try {
    for (const width of WIDTHS) {
        const viewport = { width, height: width === 390 ? 844 : 900 };
        const phone = width === 390;
        const { context, page, errors } = await openPage(browser, {
            viewport,
            now: readJson(DESIGN + "/fixtures/for-you/state-list.json").clock.now,
            theme: "light",
            installed: !phone,
            url:
                base +
                "/?screen=for-you&state=list&view=list&theme=light&look.for-you=new&look.shell=new&platform=" +
                (phone ? "iphone" : "web"),
        });
        const rows = await page.evaluate(readRows, { prototype: false, count: ROW_COUNT });
        if (errors.length) throw new Error("Fixture page errors: " + errors.join(", "));
        await context.close();
        results[width] = { app: rows };
        if (prototype) {
            const context = await browser.newContext({ viewport });
            const page = await context.newPage();
            await page.goto(
                pathToFileURL(prototype).href +
                    "#screen=foryou&dev=" +
                    (phone ? "phone" : "pwa") +
                    "&chrome=0&theme=light&mw=" +
                    width,
            );
            await page.evaluate(() => document.fonts.ready);
            results[width].prototype = await page.evaluate(readRows, { prototype: true, count: ROW_COUNT });
            await context.close();
        }
        let off = 0;
        if (rows.length !== ROW_COUNT) {
            console.error(width + ": expected " + ROW_COUNT + " rows, got " + rows.length);
            off++;
        }
        for (const [index, row] of rows.entries()) {
            const reference = { ...expected(width, row.stacksAnswer) };
            // The first four fixture rows have a comment count. The fifth does not.
            if (index < 4 || "commentsSize" in row)
                Object.assign(reference, {
                    commentsSize: 12,
                    commentsWeight: 400,
                    commentsLine: 16.8,
                    commentsHeight: 18,
                });
            for (const [key, want] of Object.entries(reference)) {
                const got = row[key];
                const tolerance = key.endsWith("Weight") ? 0 : TOLERANCE;
                if (!Number.isFinite(got) || Math.abs(got - want) > tolerance) {
                    console.error(width + " row " + (index + 1) + " " + key + ": " + got + ", expected " + want);
                    off++;
                }
            }
        }
        results[width].answers = [];
        for (const at of ["opening", "comment"]) {
            for (const fixture of ["short", "long", "bullets", "numbered", "mission", "code", "table"]) {
                const { context, page, errors } = await openPage(browser, {
                    viewport,
                    now: readJson(DESIGN + "/fixtures/for-you/state-list.json").clock.now,
                    theme: "light",
                    installed: !phone,
                    url:
                        base +
                        "/?screen=for-you&state=detail-question&theme=light&look.for-you=new&look.shell=new&platform=" +
                        (phone ? "iphone" : "web") +
                        "&answer-case=" +
                        fixture +
                        "&answer-at=" +
                        at,
                });
                const bubble = page.locator(
                    at === "opening" ? ".mj_TrackerItemBody" : ".mj_TrackerComment_agent .mj_TrackerProse",
                );
                const actions = page.locator(".mn_FyDetail .mj_TrackerActions");
                const b = await bubble.boundingBox();
                const a = await actions.boundingBox();
                results[width].answers.push({ at, fixture, buttonLeft: a?.x, bubbleLeft: b?.x });
                if (!a || !b || Math.abs(a.x - b.x) > TOLERANCE || errors.length) {
                    console.error(width + " " + at + " " + fixture + ": answer left " + a?.x + ", bubble left " + b?.x);
                    off++;
                }
                if (output && width === 390 && at === "comment" && fixture === "bullets") {
                    await page.screenshot({ path: output + ".png" });
                }
                await context.close();
            }
        }
        failures += off;
        console.log(
            width + ": " + (off ? off + " measurements off" : "all row and answer alignment measurements match"),
        );
    }
    for (const width of [390, 1280]) {
        const phone = width === 390;
        const fixture = readJson(DESIGN + "/fixtures/for-you/items.json");
        const task = fixture.items.find((item) => item.kind === "task" && item.status === "needs-you");
        const imageTask = {
            ...task,
            id: 1000 + task.id,
            has_image: true,
            attachments: [
                { blob_ref: "fixture-landscape-360-320-1", mime: "image/png", name: "Landscape.png", size: 512 },
            ],
        };
        fixture.items = [task, imageTask];
        const url =
            base +
            "/?screen=for-you&state=list&view=list&look.for-you=new&look.shell=new&platform=" +
            (phone ? "iphone" : "web");
        const { context, page, errors } = await openPage(browser, {
            viewport: { width, height: 900 },
            now: readJson(DESIGN + "/fixtures/for-you/state-list.json").clock.now,
            theme: "light",
            url,
        });
        try {
            await page.route("**/design/fixtures/for-you/items.json", (route) => route.fulfill({ json: fixture }));
            await page.goto(url);
            const rows = page.locator(".mn_FyRow_open");
            await rows.nth(1).waitFor();
            await page.evaluate(() => document.fonts.ready);
            assert.equal(await rows.count(), 2);
            assert.equal(await rows.locator(".mj_TrackerItemRow_thumb, img").count(), 0);
            const [plain, image] = await rows.evaluateAll((buttons) =>
                buttons.map((row) => {
                    const { height, top } = row.getBoundingClientRect();
                    const title = row.querySelector(".mn_FyRow_title").getBoundingClientRect();
                    const glyph = row.querySelector(".mn_KindGlyph_task").getBoundingClientRect();
                    return {
                        height,
                        titleWidth: title.width,
                        titleCenter: title.top + title.height / 2 - top,
                        glyphCenter: glyph.top + glyph.height / 2 - top,
                    };
                }),
            );
            assert.deepEqual(image, plain, `Image and plain row geometry at ${width}px`);
            assert.ok(Math.abs(image.glyphCenter - image.titleCenter) <= 2, `Check and title alignment at ${width}px`);
            assert.deepEqual(errors, []);
            console.log(`${width}: plain and image rows match`, image);
        } finally {
            await context.close();
        }
    }
    if (output) fs.writeFileSync(output, JSON.stringify(results, null, 2) + "\n");
} finally {
    await browser.close();
    server.close();
}
if (failures && args.includes("--strict")) process.exitCode = 1;
