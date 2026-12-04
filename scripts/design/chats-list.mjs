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

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
const PROTO = value("--proto");
const REFERENCE = path.join("design", "chats-list-reference.json");
const NOW = Date.parse("2026-06-10T10:42:00Z");

export const PLATFORMS = {
    web: { viewport: { width: 1280, height: 860 }, app: "web", proto: "web" },
    iphone: { viewport: { width: 390, height: 844 }, app: "iphone", proto: "phone" },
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
    avatar: { app: ".mn_ChatRow .mn_ChatAvatar", proto: ".crow .ava" },
    rowTitle: { app: ".mn_ChatRow_title", proto: ".crow .t" },
    rowMeta: { app: ".mn_ChatRow_meta > *", proto: ".crow .cmeta > *" },
    rowPreview: { app: ".mn_ChatRow_preview", proto: ".crow .snip" },
    rowTime: { app: ".mn_ChatRow_time", proto: ".crow .r > span:first-child" },
};

/** Measures per part: [name, reader, tolerance]. Readers run in the page on the part's element. */
const BOX = ["x", "y", "width", "height"];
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
    ],
    tabs: [["height", 1]],
    tab: [
        ["left", 1],
        ["fontSize", 0.5],
        ["fontWeight", 0],
        ["gapNext", 2],
    ],
    tabCount: [["fontSize", 0.5]],
    boxFilter: [["height", 1]],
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
    avatar: [
        ["left", 1],
        ["width", 1],
    ],
    rowTitle: [
        ["left", 1],
        ["fontSize", 0.5],
        ["fontWeight", 0],
    ],
    rowMeta: [["fontSize", 0.5]],
    rowPreview: [
        ["fontSize", 0.5],
        ["gapAbove", 1],
    ],
    rowTime: [["fontSize", 0.5]],
};

/** In-page: measure every part. The column's left edge is the origin for offsets. */
function readColumn({ parts, measures, side, phone }) {
    const pick = (spec) => {
        const sel = phone && spec[`${side}Phone`] ? spec[`${side}Phone`] : spec[side];
        if (!sel) return null;
        return (
            [...document.querySelectorAll(sel)].find((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            }) ?? null
        );
    };
    const round = (v) => Math.round(v * 10) / 10;
    const column = pick(parts.column);
    const origin = column ? column.getBoundingClientRect() : { x: 0, right: innerWidth };
    const out = {};
    for (const [part, spec] of Object.entries(parts)) {
        const el = pick(spec);
        if (!el) {
            out[part] = null;
            continue;
        }
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const next = el.nextElementSibling;
        const prev = el.previousElementSibling;
        const read = {
            left: () => round(r.x - origin.x),
            right: () => round(origin.right - r.right),
            width: () => round(r.width),
            height: () => round(r.height),
            fontSize: () => round(parseFloat(cs.fontSize)),
            fontWeight: () => Number(cs.fontWeight),
            lineHeight: () => (cs.lineHeight === "normal" ? "normal" : round(parseFloat(cs.lineHeight))),
            letterSpacing: () => (cs.letterSpacing === "normal" ? 0 : round(parseFloat(cs.letterSpacing))),
            borderRadius: () => round(parseFloat(cs.borderTopLeftRadius)),
            gapNext: () => (next ? round(next.getBoundingClientRect().x - r.right) : null),
            gapAbove: () => (prev ? round(r.y - prev.getBoundingClientRect().bottom) : null),
        };
        out[part] = Object.fromEntries(measures[part].map(([name]) => [name, read[name]()]));
    }
    return out;
}

async function measure(browser, url, platform, side) {
    const { viewport } = PLATFORMS[platform];
    const opened =
        side === "app"
            ? await openPage(browser, { viewport, now: NOW, theme: "light", url })
            : await (async () => {
                  const context = await browser.newContext({ viewport });
                  const page = await context.newPage();
                  await page.goto(url);
                  return { context, page };
              })();
    const { context, page } = opened;
    await page.waitForTimeout(1200);
    const values = await page.evaluate(readColumn, {
        parts: PARTS,
        measures: MEASURES,
        side,
        phone: platform === "iphone",
    });
    const shot = await page.screenshot();
    await context.close();
    return { values, shot };
}

function compare(app, reference) {
    const rows = [];
    for (const [part, list] of Object.entries(MEASURES)) {
        for (const [name, tolerance] of list) {
            const want = reference[part]?.[name];
            const got = app[part]?.[name];
            if (want === undefined || want === null) continue;
            const off =
                got === undefined || got === null
                    ? true
                    : typeof want === "number" && typeof got === "number"
                      ? Math.abs(got - want) > tolerance
                      : got !== want;
            rows.push({ measure: `${part}.${name}`, prototype: want, app: got ?? "missing", off });
        }
    }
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
        const appUrl = `${base}/?screen=chats&theme=light&platform=${spec.app}&look.shell=new&look.chats=new${platform === "iphone" ? "&list=1" : ""}`;
        const app = await measure(browser, appUrl, platform, "app");
        if (PROTO) {
            const protoUrl = `file://${path.resolve(PROTO)}#screen=convos&dev=${spec.proto}&theme=light&capfreeze=1&nofit=1&chrome=0`;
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
        const rows = compare(app.values, reference[platform]);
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
