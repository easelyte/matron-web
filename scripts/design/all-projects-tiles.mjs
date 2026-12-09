/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * All projects tiles (prototype build 48362a5b, add 65), at 390 and 1440 in both themes.
 * Run after build:design. To capture the reference from the prototype:
 *   pnpm design:all-projects-tiles --proto <html> --write
 * The checked-in metrics allow CI to run without the prototype.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";
import { compareMeasures, readParts } from "./parts-lib.mjs";

const args = process.argv.slice(2);
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : undefined;
const write = args.includes("--write");
const referencePath = "design/all-projects-tiles-reference.json";
const output = path.join(OUT, "all-projects-tiles");
const reference = write ? {} : JSON.parse(fs.readFileSync(referencePath, "utf8"));
const now = Date.parse("2026-06-10T10:42:00Z");
const parts = {
    grid: { app: ".mn_PxAllGrid", proto: ".r36c-grid" },
    card: { app: ".mn_PxCard", proto: ".pcard" },
    art: { app: ".mn_PxArt", proto: ".pcard > .art" },
    body: { app: ".mn_PxCard_body", proto: ".pcb" },
    title: { app: ".mn_PxCard_title", proto: ".pcb > b" },
    moved: { app: ".mn_PxAllMoved", proto: ".r36c-moved" },
    marks: { app: ".mn_PxMarks", proto: ".pmarks" },
    pill: { app: ".mn_NeedPill", proto: ".pill-n" },
    count: { app: ".mn_PxFlat_count", proto: ".pmarks .lo" },
};
const text = [
    ["fontSize", 0.5],
    ["fontWeight", 0],
    ["colour", "colour"],
];
const measures = {
    grid: [
        ["width", 2],
        ["columns", 0],
        ["columnGap", 1],
    ],
    card: [
        ["width", 2],
        ["height", 3],
        ["borderRadius", 1],
        ["borderWidth", 0.5],
        ["background", "colour"],
        ["borderColour", "colour"],
    ],
    // Art is fixture-specific; only the shared panel's dimensions are compared.
    art: [["height", 1]],
    body: [
        ["paddingLeft", 1],
        ["paddingTop", 1],
    ],
    title: [...text, ["lineHeight", 1], ["height", 1]],
    moved: [...text, ["gapAbove", 1]],
    marks: [
        ["columnGap", 1],
        ["height", 1],
        ["gapAbove", 2],
    ],
    // The app uses its existing shared Needs you pill (including the shared theme tint).
    pill: [...text, ["height", 1], ["borderRadius", 1], ["paddingLeft", 1]],
    count: text,
};
const read = (page, side, width) =>
    page.evaluate(readParts, { parts, measures, side, phone: width === 390, origin: "grid" });

async function selectAll(page, width) {
    if (width === 390) await page.getByRole("button", { name: "Choose a page" }).click();
    await page
        .locator(width === 390 ? ".mn_PxSheet .mn_PxNav" : ".mn_PxSide .mn_PxNav")
        .filter({ hasText: "All projects" })
        .click();
}

fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
const { server, base } = await serve();
try {
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            const key = `${width}-${theme}`;
            const viewport = { width, height: 844 };
            const phone = width === 390;
            if (proto) {
                const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce" });
                const page = await context.newPage();
                await page.goto(
                    `file://${path.resolve(proto)}#screen=weeks&dev=${phone ? "phone" : "web"}&mw=${width}&theme=${theme}&capfreeze=1&nofit=1&chrome=0&alltiles=1`,
                );
                await page.evaluate(() => {
                    S.wk = "all";
                    render();
                });
                await page.locator(".r36c-grid .pcard").first().waitFor();
                await page.evaluate(() => document.fonts.ready);
                const captured = await read(page, "proto", width);
                assert.ok(Object.values(captured).every(Boolean), `${key}: missing prototype part`);
                reference[key] = captured;
                await context.close();
            }
            if (write) continue;
            const ref = reference[key];
            assert.ok(ref && Object.values(ref).every(Boolean), `${key}: complete reference required`);
            const url = `${base}/?screen=projects&directory=1&theme=${theme}&platform=${phone ? "iphone" : "web"}&look.shell=new&look.projects=new&look.mission=new`;
            const { context, page, errors, blocked } = await openPage(browser, { viewport, now, theme, url });
            await page.locator(".mn_PxMain .mn_PxCard").first().waitFor();
            await selectAll(page, width);
            assert.equal(
                await page.getByRole("tab", { name: "List" }).getAttribute("aria-selected", { timeout: 3000 }),
                "true",
            );
            const titles = await page
                .locator(".mn_PxMain .mn_PxList")
                .first()
                .locator(".mn_PxFlat_title")
                .allTextContents();
            await page.getByRole("tab", { name: "Tiles" }).click();
            const cards = page.locator(".mn_PxAllGrid > .mn_PxCard");
            await cards.first().waitFor();
            assert.deepEqual(
                await cards.locator(".mn_PxCard_title").allTextContents(),
                titles,
                "list order is preserved",
            );
            await page.locator(".mn_PxAllGrid .mn_PxArt img").first().waitFor();
            await page.screenshot({ path: path.join(output, `${key}.png`) });
            const app = await read(page, "app", width);
            // The prototype's auto-fill makes four columns at mw=1440. The directory specification
            // calls for three at that width; retain the measured gutter and usable width.
            const cols = phone ? 2 : 3;
            const expected = {
                ...ref,
                grid: { ...ref.grid, columns: cols },
                card: { ...ref.card, width: (ref.grid.width - (cols - 1) * ref.grid.columnGap) / cols },
            };
            const { rows, missing } = compareMeasures(app, expected, measures);
            const off = rows.filter((row) => row.off);
            assert.deepEqual(missing, [], `${key}: missing parts`);
            assert.deepEqual(off, [], `${key}: measured differences`);
            const filter = page.getByRole("searchbox", { name: "Filter projects" });
            await filter.fill("Faster search");
            assert.deepEqual(await cards.locator(".mn_PxCard_title").allTextContents(), ["Faster search"]);
            assert.equal(await page.locator(".mn_PxFilter_count").textContent(), `1 of ${titles.length}`);
            // The fixture server serves the entry URL, not the app's rewritten /app/projects URL.
            // A new document at the fixture entry preserves the origin's local storage.
            await page.goto(url);
            await page.locator(".mn_PxMain .mn_PxCard").first().waitFor();
            await selectAll(page, width);
            assert.equal(await page.getByRole("tab", { name: "Tiles" }).getAttribute("aria-selected"), "true");
            assert.equal(await cards.count(), titles.length);
            assert.deepEqual(errors, [], "page errors");
            // The harness already blocks these background shell reads, unrelated to Projects.
            assert.deepEqual(
                blocked.filter((request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request)),
                [],
                "unexpected non-fixture requests",
            );
            console.log(`${key}: ${rows.length} measures match; layout, filter and reload pass`);
            await context.close();
        }
    }
    if (write) {
        assert.ok(proto, "--write requires --proto");
        fs.writeFileSync(referencePath, JSON.stringify(reference, null, 2) + "\n");
        console.log(`Wrote ${referencePath}`);
    }
} finally {
    await browser.close();
    server.close();
}
