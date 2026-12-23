/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Chats list column in the new look, measured against the prototype's frame.
 *
 *   node scripts/design/chats-list.mjs                    compare with design/chats-list-reference.json
 *   node scripts/design/chats-list.mjs --proto <file>     also measure the prototype page and show both
 *   node scripts/design/chats-list.mjs --proto <file> --write   rewrite the reference from the prototype
 *   add --strict to exit non-zero on any measure off by more than its tolerance
 *
 * Run after `pnpm build:design`. Each measure is read from layout boxes and computed styles of
 * the same part of the column on both pages (the selectors below), at the web width and on an
 * iPhone. Lengths are in CSS pixels, relative to the column's left edge where they are offsets.
 * The reference holds only these numbers, so it can be committed; the prototype itself is not
 * needed to run the comparison. Writes .design-out/chats-list/<platform>.json and a side-by-side
 * shot of the column per platform when the prototype is given.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";
import { compareMeasures, readParts } from "./parts-lib.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
const PROTO = value("--proto");
const REFERENCE = path.join("design", "chats-list-reference.json");
const NOW = Date.parse("2026-06-10T10:42:00Z");

export const PLATFORMS = {
    web: { viewport: { width: 1280, height: 860 }, app: "web", proto: "web" },
    iphone: { viewport: { width: 390, height: 844 }, app: "iphone", proto: "phone" },
    /** Dark theme at the web width: colours only. */
    "web-dark": { viewport: { width: 1280, height: 860 }, app: "web", proto: "web", theme: "dark", colours: true },
};

/** The same part of the column on each page. `null` means the page has no such part. */
export const PARTS = {
    column: { app: ".mj_ConversationListPanel", proto: "section.col", protoPhone: ".frame .scr, .frame" },
    title: { app: ".mj_ConversationListTitle", proto: ".colh .ttl", protoPhone: ".nav .ttl" },
    search: { app: ".mj_ConversationSearch_field", proto: ".sfield" },
    tabs: { app: ".mn_ChatTabs", proto: ".tabs2" },
    tab: { app: ".mn_ChatTabs_tab", proto: ".tabs2 > button" },
    tabCount: { app: ".mn_ChatTabs_count", proto: ".tabs2 .num2" },
    boxFilter: { app: ".mn_BoxFilter", proto: ".bxrow" },
    boxChip: { app: ".mn_BoxFilter_chip", proto: ".bxsc > button" },
    section: { app: ".mj_ConversationListGroup_label", proto: ".scroll .sec" },
    row: { app: ".mn_ChatRow", proto: ".crow" },
    rowTitle: { app: ".mn_ChatRow_title", proto: ".crow .t" },
    rowMeta: { app: ".mn_ChatRow_meta > *", proto: ".crow .cmeta > *" },
    rowPreview: { app: ".mn_ChatRow_text:not(.mn_ChatRow_unread) .mn_ChatRow_preview", proto: ".crow .snip:not(.unr)" },
    rowTime: { app: ".mn_ChatRow_time", proto: ".crow .r > span:first-child" },
    header: { app: ".mj_ConversationListHeader", proto: ".colh" },
    newButton: { app: ".mn_ChatList_new", proto: ".colh .b" },
    searchIcon: { app: ".mj_ConversationSearch_field svg", proto: ".sfield svg" },
    tabOn: { app: '.mn_ChatTabs_tab[aria-pressed="true"]', proto: ".tabs2 > .on" },
    boxLabel: { app: ".mn_BoxFilter_label", proto: ".bxrow > .lo" },
    boxChipOn: { app: '.mn_BoxFilter_chip[aria-pressed="true"]', proto: ".bxsc > button.on" },
    boxChipOff: { app: '.mn_BoxFilter_chip[aria-pressed="false"]', proto: ".bxsc > button:not(.on)" },
    sectionCount: { app: ".mn_ChatList_groupCount", proto: ".scroll .sec > .lo" },
    rowBox: { app: ".mn_ChatRow_box", proto: ".crow .cmeta .bx" },
    needsPill: { app: ".mn_ChatRow_needs", proto: ".crow .pill-n" },
    unreadPill: { app: ".mn_ChatRow_unreadCount", proto: ".crow .badges .un" },
    selectedRow: { app: ".mj_ConversationListItem_selected", proto: ".crow.sel" },
};

/** Measures per part: [name, reader, tolerance]. Readers run in the page on the part's element. */
export const MEASURES = {
    column: [["width", 1]],
    title: [
        ["left", 1],
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["lineHeight", 1],
    ],
    search: [
        ["left", 1],
        ["right", 1],
        ["height", 1],
        ["borderRadius", 1],
        ["fontSize", 0.5],
        ["background", "colour"],
        ["paddingLeft", 1],
    ],
    tab: [
        ["left", 1],
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["gapNext", 2],
    ],
    tabCount: [
        ["fontSize", 0.5],
        ["fontWeight", 0],
    ],
    tabs: [
        ["height", 1],
        ["counts", 0],
    ],
    boxFilter: [
        ["height", 1],
        ["borderBottomWidth", 0.5],
    ],
    boxChip: [
        ["height", 1],
        ["fontSize", 0.5],
        ["borderRadius", 1],
    ],
    section: [
        ["left", 1],
        ["height", 1],
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["letterSpacing", 0.2],
    ],
    row: [
        ["left", 1],
        ["right", 1],
        ["height", 2],
        ["borderRadius", 1],
    ],
    rowTitle: [
        ["fontSize", 0.5],
        ["fontWeight", 0],
    ],
    rowMeta: [["fontSize", 0.5]],
    rowPreview: [
        ["fontSize", 0.5],
        ["gapAbove", 1],
        ["lineHeight", 0.5],
    ],
    rowTime: [
        ["fontSize", 0.5],
        ["relativeTime", 0],
    ],
    header: [["height", 1]],
    newButton: [
        ["width", 2],
        ["height", 1],
        ["borderRadius", 1],
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["background", "colour"],
        ["borderWidth", 0.5],
    ],
    searchIcon: [["width", 1]],
    tabOn: [
        ["borderBottomWidth", 0.5],
        ["borderBottomColour", "colour"],
        ["fontWeight", 0],
    ],
    boxLabel: [["fontSize", 0.5]],
    boxChipOn: [
        ["background", "colour"],
        ["colour", "colour"],
        ["fontWeight", 0],
    ],
    boxChipOff: [
        ["background", "colour"],
        ["colour", "colour"],
        ["fontWeight", 0],
    ],
    sectionCount: [
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["letterSpacing", 0.2],
    ],
    rowBox: [
        ["fontSize", 0.5],
        ["fontWeight", 0],
    ],
    needsPill: [
        ["width", 2],
        ["height", 1],
        ["background", "colour"],
        ["colour", "colour"],
    ],
    unreadPill: [
        ["width", 2],
        ["height", 1],
        ["borderRadius", 1],
    ],
    selectedRow: [
        ["background", "colour"],
        ["shadow", 0],
        ["borderRadius", 1],
    ],
};

/** Measures read in the dark theme: the colours that must follow it. */
export const DARK_MEASURES = {
    search: [
        ["background", "colour"],
        ["colour", "colour"],
    ],
    column: [["background", "colour"]],
    rowTitle: [["colour", "colour"]],
    rowPreview: [["colour", "colour"]],
    boxChipOn: [
        ["background", "colour"],
        ["colour", "colour"],
    ],
    selectedRow: [["background", "colour"]],
    newButton: [["background", "colour"]],
};

async function measure(browser, url, platform, side) {
    const { viewport, theme = "light" } = PLATFORMS[platform];
    const opened =
        side === "app"
            ? await openPage(browser, { viewport, now: NOW, theme, url })
            : await (async () => {
                  const context = await browser.newContext({ viewport });
                  const page = await context.newPage();
                  await page.goto(url);
                  return { context, page };
              })();
    const { context, page } = opened;
    await page.waitForTimeout(1200);
    if (side === "app") {
        const spacing = await page
            .locator(".mn_ChatRow")
            .filter({ has: page.locator(".mn_ChatRow_preview") })
            .first()
            .evaluate((row) => {
                const { paddingTop, paddingBottom } = getComputedStyle(row);
                const top = (name) => row.querySelector(`.mn_ChatRow_${name}`).getBoundingClientRect().top;
                const bottom = (name) => row.querySelector(`.mn_ChatRow_${name}`).getBoundingClientRect().bottom;
                return [paddingTop, paddingBottom, top("meta") - bottom("title"), top("preview") - bottom("meta")];
            });
        assert.deepEqual(spacing, ["8px", "8px", 3, 3], `${platform} row padding and line gaps`);
        // The demo's API rate limits chat belongs to a device missing from the snapshot roster.
        const fallback = page.locator(".mn_ChatRow").filter({ hasText: "API rate limits" });
        const chip = fallback.locator(".mn_ChatRow_box");
        if ((await chip.textContent()) !== "birch") {
            throw new Error("Chat on a box missing from the roster must show its device name");
        }
        const durable = page.locator(".mn_ChatRow").filter({ hasText: "Staging deploy" });
        if (
            (await durable.locator(".mn_ChatRow_box").textContent()) !== "box-g" ||
            (await page.locator(".mn_BoxFilter_chip").filter({ hasText: "box-g" }).count()) !== 1
        ) {
            throw new Error("Chat on a deleted box must show its stored name and filter chip");
        }
    }
    const values = await page.evaluate(readParts, {
        origin: "column",
        parts: PARTS,
        measures: measuresFor(platform),
        side,
        phone: platform === "iphone",
    });
    const shot = await page.screenshot();
    await context.close();
    return { values, shot };
}

function measuresFor(platform) {
    return PLATFORMS[platform].colours ? DARK_MEASURES : MEASURES;
}

function compare(app, reference, platform) {
    const { rows, missing } = compareMeasures(app, reference, measuresFor(platform));
    // A part the app lacks counts as a difference here: the column has every part.
    for (const { part, where } of missing)
        if (where === "app") rows.push({ measure: part, prototype: "present", app: "missing", off: true });
    return rows;
}

const { server, base } = await serve();
const browser = await chromium.launch();
const reference = fs.existsSync(REFERENCE) ? JSON.parse(fs.readFileSync(REFERENCE, "utf8")) : {};
const dir = path.join(OUT, "chats-list");
fs.mkdirSync(dir, { recursive: true });
let failures = 0;
try {
    for (const [platform, spec] of Object.entries(PLATFORMS)) {
        const theme = spec.theme ?? "light";
        const appUrl = `${base}/?screen=chats&theme=${theme}&platform=${spec.app}&look.shell=new&look.chats=new${platform === "iphone" ? "&list=1" : ""}`;
        const app = await measure(browser, appUrl, platform, "app");
        if (PROTO) {
            const protoUrl = `file://${path.resolve(PROTO)}#screen=convos&dev=${spec.proto}&theme=${theme}&capfreeze=1&nofit=1&chrome=0`;
            const proto = await measure(browser, protoUrl, platform, "proto");
            fs.writeFileSync(path.join(dir, `${platform}--prototype.png`), proto.shot);
            if (flag("--write")) reference[platform] = proto.values;
            else reference[platform] ??= proto.values;
        }
        fs.writeFileSync(path.join(dir, `${platform}--app.png`), app.shot);
        fs.writeFileSync(path.join(dir, `${platform}.json`), JSON.stringify(app.values, null, 2) + "\n");
        if (!reference[platform]) {
            console.log(`${platform}: no reference; run with --proto <file> --write`);
            continue;
        }
        // The owner-approved row is 3px shorter than the prototype, with 3px line gaps.
        const expected = reference[platform];
        const rows = compare(
            app.values,
            {
                ...expected,
                ...(expected.row && { row: { ...expected.row, height: expected.row.height - 3 } }),
                rowPreview: { ...expected.rowPreview, gapAbove: 3 },
            },
            platform,
        );
        const off = rows.filter((row) => row.off);
        failures += off.length;
        console.log(`${platform}: ${rows.length - off.length}/${rows.length} measures match the prototype`);
        for (const row of off) console.log(`  off  ${row.measure}: prototype ${row.prototype}, app ${row.app}`);
    }
    if (PROTO && flag("--write")) {
        fs.writeFileSync(REFERENCE, JSON.stringify(reference, null, 2) + "\n");
        console.log(`wrote ${REFERENCE}`);
    }
} finally {
    await browser.close();
    server.close();
}
if (failures && flag("--strict")) process.exit(1);
