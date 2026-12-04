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
    avatar: { app: ".mn_ChatRow .mn_ChatAvatar", proto: ".crow .ava" },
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
    avatar: [
        ["left", 1],
        ["width", 1],
        ["insetRing", 0],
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
    // Any CSS colour (rgb(), color(srgb …), a name) as [r, g, b, alpha 0-255], through a canvas.
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    const colour = (css) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const column = pick(parts.column);
    const origin = column ? column.getBoundingClientRect() : { x: 0, right: innerWidth };
    const out = {};
    for (const [part, spec] of Object.entries(parts)) {
        const el = pick(spec);
        if (!el) {
            if (measures[part]) out[part] = null;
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
            paddingLeft: () => round(parseFloat(cs.paddingLeft)),
            borderWidth: () => round(parseFloat(cs.borderTopWidth)),
            borderBottomWidth: () => round(parseFloat(cs.borderBottomWidth)),
            background: () => colour(cs.backgroundColor),
            colour: () => colour(cs.color),
            borderBottomColour: () => colour(cs.borderBottomColor),
            insetRing: () => /inset/.test(cs.boxShadow),
            // Offsets, blur and spread of each shadow layer; the colours are not compared.
            shadow: () => (cs.boxShadow === "none" ? "none" : (cs.boxShadow.match(/-?[\d.]+px/g) ?? []).join(" ")),
            relativeTime: () => /^(now|\d+[smhdw])$/.test(el.textContent.trim()),
            // Rooms and Archived always show their count; Needs you only above zero, which
            // depends on the data, so it is not compared.
            counts: () =>
                [...el.children]
                    .filter((tab) => /^(Rooms|Archived)/.test(tab.textContent.trim()))
                    .map(
                        (tab) =>
                            `${tab.textContent.trim().replace(/[\d\s]+$/, "")}:${/\d/.test(tab.textContent) ? "count" : "none"}`,
                    )
                    .join(","),
        };
        if (!measures[part]) continue;
        out[part] = Object.fromEntries(measures[part].map(([name]) => [name, read[name]()]));
    }
    return out;
}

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
    const values = await page.evaluate(readColumn, {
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

/** A colour matches when every channel is within 4 of the prototype's. */
const COLOUR_TOLERANCE = 4;

function compare(app, reference, platform) {
    const rows = [];
    for (const [part, list] of Object.entries(measuresFor(platform))) {
        for (const [name, tolerance] of list) {
            const want = reference[part]?.[name];
            const got = app[part]?.[name];
            if (want === undefined || want === null) continue;
            const off =
                got === undefined || got === null
                    ? true
                    : tolerance === "colour"
                      ? want.some((channel, i) => Math.abs(channel - got[i]) > COLOUR_TOLERANCE)
                      : typeof want === "number" && typeof got === "number"
                        ? Math.abs(got - want) > tolerance
                        : got !== want;
            const show = (v) => (Array.isArray(v) ? `rgba(${v.join(",")})` : v);
            rows.push({ measure: `${part}.${name}`, prototype: show(want), app: show(got ?? "missing"), off });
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
        const rows = compare(app.values, reference[platform], platform);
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
