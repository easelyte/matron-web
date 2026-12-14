/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new Chats look's chat header against the design prototype. Opens the Chats demo with the
 * session status and Tasks counter (`&status=1&title=short&taskBadge=1`) at 1440, 1280, 1100, 1000, 900, 778, 700 and 390 wide, light and dark,
 * measures the header (height, title and meta baselines, usage bars, buttons, paddings) and
 * compares each number with the one measured in the prototype, within 0.5 px.
 *
 * It also checks that the header settles: after the thread is scrolled up 500 px the header's
 * height is the same on 10 consecutive animation frames, at every width, with a short title and
 * with the demo's long one.
 *
 *   node scripts/design/chat-header.mjs [--strict]       (after `pnpm build:design`)
 *
 *   node scripts/design/chat-header.mjs --proto <file> --write  (refresh header geometry)
 *
 * Without --strict the mismatches are listed and the exit code stays 0; with it any mismatch
 * (or a header that does not settle) exits 1.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

import { openPage, serve } from "./lib.mjs";

const STRICT = process.argv.includes("--strict");
const NOW = Date.parse("2026-06-10T10:42:00Z");
const TOLERANCE = 0.5;
const WIDTHS = [1440, 1280, 1100, 1000, 900, 778, 700, 390];

/*
 * What the prototype's header measures (matron-ui-proposal-v3, "2 Chats and chat", the open chat's
 * header; the Web app (installed) frame at each window width, the iPhone frame at 390; the same
 * numbers in light and dark). Positions are in px from the header's top (baselines), its centre
 * (bar and button centres), its left edge (x positions) or its right edge (rightPad). At 700 the
 * prototype puts Back in a bar above the header and the app keeps it in the header, so its left
 * positions are not compared. The gap is from the end of the visible title text to the mission chip; the
 * phone puts the chip on the second line instead.
 */
const EXPECTED = {
    1440: {
        titleChipGap: 8,
        chipNameVisible: true,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 3,
        gridHeight: 35.59,
        gaugeVisible: false,
        barW: 44,
        barH: 5,
        barR: 3,
        barCy: [-0.5, -9.91, 8.89],
        labelBar: 8,
        barPct: 8,
        labelFs: 12,
        pctFs: 12,
        pctFw: 500,
        colGap: 24,
        usageToBtn: 18,
        btnN: 6,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    1280: {
        titleChipGap: 8,
        chipNameVisible: true,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 1,
        gridHeight: 16.8,
        gaugeVisible: true,
        barW: 44,
        barH: 5,
        barR: 3,
        barCy: [-0.52],
        labelBar: 8,
        barPct: 8,
        labelFs: 12,
        pctFs: 12,
        pctFw: 500,
        usageToBtn: 18,
        btnN: 7,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    1100: {
        titleChipGap: 8,
        chipNameVisible: false,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 0,
        gridHeight: 0,
        gaugeVisible: true,
        btnN: 6,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    1000: {
        titleChipGap: 8,
        chipNameVisible: false,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 0,
        gridHeight: 0,
        gaugeVisible: true,
        btnN: 4,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    900: {
        titleChipGap: 8,
        chipNameVisible: false,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 0,
        gridHeight: 0,
        gaugeVisible: true,
        btnN: 4,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    778: {
        titleChipGap: 8,
        chipNameVisible: false,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 0,
        gridHeight: 0,
        gaugeVisible: true,
        btnN: 4,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    700: {
        titleChipGap: 8,
        chipNameVisible: false,
        hdrH: 61,
        titleFs: 15,
        titleFw: 600,
        titleBase: 25.25,
        avatarW: 36,
        boxBase: 44.75,
        dotW: 6,
        modelBase: 44.75,
        modelGap: 8,
        metaFs: 12,
        folderBase: 43.75,
        folderGap: 8,
        groups: 0,
        gridHeight: 0,
        gaugeVisible: true,
        btnN: 7,
        btnW: 32,
        btnH: 32,
        btnRad: 6,
        svgW: 22,
        btnGap: 4,
        btnCy: -0.5,
        rightPad: 12,
    },
    390: {
        hdrH: 58,
        titleFs: 16,
        titleFw: 600,
        titleBase: 23.7,
        boxBase: 43.3,
        dotW: 6,
        // Prototype 42.3; the phone header uses whole-pixel line boxes so iOS draws the text sharp.
        modelBase: 43,
        modelGap: 6,
        metaFs: 11,
        groups: 0,
        gridHeight: 0,
        gaugeVisible: false,
        btnN: 3,
        btnW: 36,
        btnH: 36,
        btnRad: 6,
        svgW: 18,
        btnGap: 0,
        btnCy: -1,
        rightPad: 20,
    },
};
const SKIP = { 700: ["titleX"] };

const METRICS = // evaluated in page: (cfg) => metrics. cfg = selector map
    (cfg) => {
        const vis = function vis(e) {
            const cs = getComputedStyle(e);
            const r = e.getBoundingClientRect();
            if (cs.display === "contents") {
                const p = e.parentElement;
                return !!p && p.getClientRects().length > 0 && vis(p);
            }
            {
                return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
            }
        };
        const q = (root, sel) => [...root.querySelectorAll(sel)].filter(vis);
        const h = q(document, cfg.header).filter((e) => e.getBoundingClientRect().height > 0)[0];
        if (!h) return null;
        const hr = h.getBoundingClientRect();
        const ctx = document.createElement("canvas").getContext("2d");
        // Use the header as the origin, never page or viewport coordinates.
        const rel = (r) => ({
            x: r.left - hr.left,
            y: r.top - hr.top,
            w: r.width,
            h: r.height,
            r: r.right - hr.left,
            b: r.bottom - hr.top,
        });
        const box = (e) => e && rel(e.getBoundingClientRect());
        const firstText = (e) => {
            const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
            let n;
            while ((n = w.nextNode())) if (n.textContent.trim()) return n;
            return null;
        };
        const text = (e) => {
            if (!e) return null;
            const n = firstText(e);
            if (!n) return null;
            const cs = getComputedStyle(n.parentElement);
            const rg = document.createRange();
            rg.selectNodeContents(n);
            const r = rg.getBoundingClientRect();
            ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            const asc = ctx.measureText("x").fontBoundingBoxAscent;
            return {
                fs: parseFloat(cs.fontSize),
                fw: +cs.fontWeight,
                color: cs.color,
                align: cs.textAlign,
                lh: cs.lineHeight,
                x: r.left - hr.left,
                base: r.top - hr.top + asc,
                cy: (r.top + r.bottom) / 2 - hr.top,
                w: r.width,
                fam: cs.fontFamily.split(",")[0].slice(0, 16),
            };
        };
        const o = { hdr: { w: hr.width, h: hr.height } };
        const title = q(h, cfg.title)[0];
        o.title = text(title);
        o.titleBox = box(title);
        const av = q(h, cfg.avatar)[0];
        o.avatar = box(av);
        const paint = (e) => {
            const css = getComputedStyle(e);
            return {
                fill: css.backgroundColor,
                ink: css.color,
                shadow: css.boxShadow,
                fs: parseFloat(css.fontSize),
                fw: Number(css.fontWeight),
            };
        };
        if (av) {
            const ring = getComputedStyle(av, "::after");
            o.avatarPaint = {
                ...paint(av),
                running: ring.content !== "none",
                ringInset: parseFloat(ring.top),
                ringWidth: parseFloat(ring.borderTopWidth),
                ringColor: ring.borderTopColor,
            };
        }
        const badge = h.querySelector(".mj_ChatTasksToggle .mj_TrackerNeedsYouBadge");
        if (badge) {
            const b = box(badge);
            const glyph = box(badge.closest("button").querySelector("svg"));
            o.badge = {
                glyphHidden: getComputedStyle(badge.querySelector("svg")).display === "none",
                ...paint(badge),
                w: b.w,
                h: b.h,
                glyphOffset: b.x + b.w / 2 - glyph.r,
                y: b.y + b.h / 2 - glyph.y,
            };
        }
        const chip = q(h, cfg.chip)[0];
        o.chip = chip
            ? {
                  ...box(chip),
                  t: text(chip),
                  nameVisible: q(chip, cfg.chipName).length > 0,
                  flagVisible: q(chip, ".mj_MissionChip_flag").length > 0,
                  numberVisible: q(chip, ".mj_MissionChip_num").length > 0,
              }
            : null;
        const bx = q(h, cfg.boxChip)[0];
        const dot = bx && q(bx, cfg.dot)[0];
        o.boxChip = bx
            ? {
                  ...box(bx),
                  t: text(bx),
                  dot: box(dot),
                  dotMatchesAvatar:
                      !!dot && !!av && getComputedStyle(dot).backgroundColor === getComputedStyle(av).color,
              }
            : null;
        o.meta = box(q(h, ".mj_HeaderMeta")[0]);
        const mdl = q(h, cfg.model)[0];
        o.model = mdl ? { ...box(mdl), t: text(mdl) } : null;
        const fol = q(h, cfg.folder)[0];
        o.folder = fol ? { ...box(fol), t: text(fol) } : null;
        o.groups = q(h, cfg.usageRow).map((g) => {
            const l = q(g, cfg.usageLabel)[0],
                t = q(g, cfg.usageTrack)[0],
                p = q(g, cfg.usagePct)[0];
            const parts = [l, t, p].filter(Boolean);
            const rr = parts.map((e) => e.getBoundingClientRect());
            const left = Math.min(...rr.map((r) => r.left)),
                right = Math.max(...rr.map((r) => r.right));
            return {
                l: l ? { ...box(l), t: text(l), label: l.textContent } : null,
                bar: t ? { ...box(t), rad: getComputedStyle(t).borderTopLeftRadius } : null,
                pct: p ? { ...box(p), t: text(p) } : null,
                left: left - hr.left,
                right: right - hr.left,
            };
        });
        o.gridHeight = box(q(h, ".mj_UsageBars")[0])?.h ?? 0;
        o.gaugeVisible = q(h, ".mn_UsageGauge_trigger").length > 0;
        o.buttons = q(h, cfg.buttons).map((b) => {
            const s = b.querySelector("svg");
            return {
                ...box(b),
                rad: getComputedStyle(b).borderTopLeftRadius,
                svg: s ? box(s) : null,
                label: b.getAttribute("aria-label"),
            };
        });
        const sum = document.querySelector(".mj_PinnedSummary");
        if (sum) {
            const lead = sum.querySelector(".mj_PinnedSummary_lead");
            const bar = sum.querySelector(".mj_PinnedSummary_bar");
            const style = getComputedStyle(sum);
            o.summary = {
                height: sum.getBoundingClientRect().height,
                collapsed: sum.dataset.collapsed === "true" && !sum.querySelector(".mj_PinnedSummary_body"),
                singleLine:
                    getComputedStyle(lead).whiteSpace === "nowrap" &&
                    getComputedStyle(lead).textOverflow === "ellipsis",
                background: style.backgroundColor,
                barBackground: getComputedStyle(bar).backgroundColor,
                border: style.borderTopColor,
                borderWidth: parseFloat(style.borderTopWidth),
                shadow: style.boxShadow,
                colors: [...bar.children].map((el) => getComputedStyle(el).color),
            };
        }
        return o;
    };

function summarize(m) {
    const r = (v) => (v == null ? null : Math.round(v * 100) / 100);
    const btns = m.buttons.filter((b) => !/^Back/.test(b.label || ""));
    const T = m.title,
        hh = m.hdr.h;
    const o = { hdrW: r(m.hdr.w), hdrH: r(hh), titleFs: T.fs, titleFw: T.fw, titleBase: r(T.base), titleX: r(T.x) };
    o.titleChipGap = m.chip ? r(m.chip.x - Math.min(T.x + T.w, m.titleBox.r)) : null;
    o.chipNameVisible = m.chip?.nameVisible ?? false;
    o.chipPartsVisible = Boolean(m.chip?.flagVisible && m.chip.numberVisible);
    if (m.avatar) {
        o.avatarW = r(m.avatar.w);
    }
    if (m.boxChip) {
        o.boxBase = r(m.boxChip.t.base);
        o.dotW = r(m.boxChip.dot.w);
    }
    if (m.model) {
        o.modelBase = r(m.model.t.base);
        o.modelGap = r(m.model.x - m.boxChip.r);
        o.metaFs = m.model.t.fs;
    }
    if (m.folder) {
        o.folderBase = r(m.folder.t.base);
        o.folderGap = r(m.folder.x - m.model.r);
    }
    o.boxVisible = Boolean(m.boxChip && m.meta && m.boxChip.r <= m.meta.r + 0.5 && m.boxChip.dot?.w === 6);
    if (m.boxChip) {
        o.boxX = r(m.boxChip.x);
        o.boxTitleOffset = r(m.boxChip.x - m.titleBox.x);
        o.boxW = r(m.boxChip.w);
        o.boxGap = r(m.boxChip.t.x - m.boxChip.dot.r);
        o.boxFw = m.boxChip.t.fw;
        o.boxFs = m.boxChip.t.fs;
        o.boxColor = m.boxChip.t.color;
        o.dotMatchesAvatar = m.boxChip.dotMatchesAvatar;
    }
    o.folderW = r(m.folder?.w);
    o.modelVisible = Boolean(m.model && m.meta && m.model.r <= m.meta.r + 0.5);
    o.folderVisible = Boolean(m.folder && m.folder.w > 0);
    o.labels = m.groups.map((g) => g.l.label);
    o.labelXs = m.groups.map((g) => r(g.l.t.x));
    o.labelBases = m.groups.map((g) => r(g.l.t.base));
    o.labelWidths = m.groups.map((g) => r(g.l.w));
    o.trackXs = m.groups.map((g) => r(g.bar.x));
    o.labelGaps = m.groups.map((g) => r(g.bar.x - g.l.r));
    o.labelTextGaps = m.groups.map((g) => r(g.bar.x - g.l.t.x - g.l.t.w));
    o.labelWeights = m.groups.map((g) => g.l.t.fw);
    o.labelSizes = m.groups.map((g) => g.l.t.fs);
    o.labelColors = m.groups.map((g) => g.l.t.color);
    o.labelAligns = m.groups.map((g) => g.l.t.align);
    o.groups = m.groups.length;
    o.gridHeight = r(m.gridHeight);
    o.gaugeVisible = m.gaugeVisible;
    if (m.groups.length) {
        const g = m.groups;
        o.barW = r(g[0].bar.w);
        o.barH = r(g[0].bar.h);
        o.barR = parseFloat(g[0].bar.rad);
        o.barCy = g.map((x) => r(x.bar.y + x.bar.h / 2 - hh / 2));
        o.labelBar = r(g[0].bar.x - g[0].l.r);
        o.barPct = r(g[0].pct.x - g[0].bar.r);
        o.labelFs = g[0].l.t.fs;
        o.pctFs = g[0].pct.t.fs;
        o.pctFw = g[0].pct.t.fw;
        const cols = [];
        for (const x of g) {
            const c = cols.find((c) => Math.abs(c.left - x.left) < 3);
            if (!c) cols.push({ left: x.left, right: x.right });
            else c.right = Math.max(c.right, x.right);
        }
        cols.sort((a, b) => a.left - b.left);
        if (cols.length > 1) o.colGap = r(cols[1].left - cols[0].right);
        o.usageToBtn = r(btns[0].x - Math.max(...g.map((x) => x.right)));
    }
    o.btnN = btns.length;
    o.buttonLabels = btns.map((b) => b.label);
    o.summary = m.summary;
    o.btnW = r(btns[0].w);
    o.btnH = r(btns[0].h);
    o.btnRad = parseFloat(btns[0].rad);
    o.svgW = btns[0].svg ? r(btns[0].svg.w) : null;
    o.btnGap = btns.length > 1 ? r(btns[1].x - btns[0].r) : null;
    o.btnCy = r(btns[0].y + btns[0].h / 2 - hh / 2);
    o.rightPad = r(m.hdr.w - btns[btns.length - 1].r);
    return o;
}

const APP = {
    header: ".mj_ChatHeader",
    title: ".mj_ChatHeader_heading",
    avatar: ".mn_ChatAvatar",
    chip: ".mj_MissionChip_trigger",
    chipName: ".mj_MissionChip_name",
    boxChip: ".mn_ChatMeta_box",
    dot: ".mn_ChatMeta_dot",
    model: ".mj_HeaderMeta .mn_ChatMeta_part:not(.mn_ChatMeta_path)",
    folder: ".mn_ChatMeta_path",
    usageRow: ".mj_UsageRow",
    usageLabel: ".mj_UsageLabel",
    usageTrack: ".mj_UsageTrack",
    usagePct: ".mj_UsagePercent",
    buttons: ".mj_HeaderControls button:not(.mn_UsageGridTrigger), .mj_BackButton",
};

const REFERENCE = new URL("../../design/chat-header-reference.json", import.meta.url);
const FULL_WIDTHS = [1500, ...WIDTHS.filter((width) => width !== 390)];

if (process.argv.includes("--write")) {
    const protoIndex = process.argv.indexOf("--proto");
    if (protoIndex === -1 || !process.argv[protoIndex + 1]) throw new Error("--write requires --proto <file>");
    const proto = pathToFileURL(resolve(process.argv[protoIndex + 1]));
    const browser = await chromium.launch();
    const reference = {};
    try {
        for (const width of [...FULL_WIDTHS, 390]) {
            const page = await browser.newPage({ viewport: { width: width + 600, height: 1160 } });
            const phone = width === 390;
            const frame = phone ? ".fw .frame.phone" : ".fw .frame:not(.phone)";
            proto.hash = phone
                ? "screen=convos&dev=phone&theme=light"
                : `screen=convos&dev=web&inst=1&theme=light&mw=${width}&h=860`;
            await page.goto(proto.href);
            await page.addStyleTag({ content: "#fw2, .fw { zoom: 1 !important; }" });
            await page.waitForTimeout(1200);
            await page.evaluate(() => document.fonts.ready);
            if (width === 700 || phone) {
                await page
                    .locator(`${frame} .crow${phone ? "" : ".sel"}`)
                    .first()
                    .click();
            }
            await page.locator(`${frame} .chx`).waitFor({ state: "visible" });
            reference[width] = await page.evaluate(
                ({ frame, phone }) => {
                    const header = document.querySelector(`${frame} .chx`);
                    const hr = header.getBoundingClientRect();
                    const round = (v) => Math.round(v * 100) / 100;
                    const x = (rect) => round(rect.left - hr.left);
                    const visible = (selector) =>
                        [...header.querySelectorAll(selector)].filter((el) => el.getBoundingClientRect().width > 0);
                    const textX = (el) => {
                        const range = document.createRange();
                        range.selectNodeContents(el);
                        return x(range.getBoundingClientRect());
                    };
                    const titleX = textX(header.querySelector(".ttl2"));
                    if (phone) return { titleX };
                    return {
                        titleX,
                        hdrW: round(hr.width),
                        boxX: x(header.querySelector(".bx").getBoundingClientRect()),
                        labelXs: visible(".ulb").map(textX),
                        trackXs: visible(".tr").map((el) => x(el.getBoundingClientRect())),
                        folderW: round(header.querySelector(".midp").getBoundingClientRect().width),
                    };
                },
                { frame, phone },
            );
            // Back is placed differently in the stacked app header.
            if (width === 700) {
                delete reference[width].boxX;
                delete reference[width].folderW;
            }
            await page.close();
        }
        writeFileSync(REFERENCE, JSON.stringify(reference, null, 2) + "\n");
        console.log("chat-header: refreshed prototype geometry");
    } finally {
        await browser.close();
    }
    process.exit(0);
}

const fullGeometry = JSON.parse(readFileSync(REFERENCE, "utf8"));
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;

function close(a, b) {
    if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((v, i) => close(a[i], v));
    if (typeof b === "number") return typeof a === "number" && Math.abs(a - b) <= TOLERANCE;
    return a === b;
}

for (const theme of ["light", "dark"])
    for (const width of WIDTHS) {
        const name = `${width} ${theme}`;
        const { page, context } = await openPage(browser, {
            viewport: { width, height: 860 },
            now: NOW,
            theme,
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&title=short&header=reference&taskBadge=1&theme=${theme}`,
        });
        await page.waitForSelector(".mj_ChatHeader");
        await page.evaluate(() => document.fonts.ready);
        const measured = await page.evaluate(METRICS, APP);
        const actual = summarize(measured);
        if (width === 390) {
            const back = await page.locator(".mj_ChatHeader .mj_BackButton").boundingBox();
            if (!back || back.width < 44 || back.height < 44)
                failures.push(`${name}: phone Back must have a 44px target`);
            if (await page.locator(".mj_ChatHeader .mn_ShellHistory").count())
                failures.push(`${name}: phone header must not contain previous/forward arrows`);
        }
        // Option B keeps the single 44px back circle and moves recent history into its hold
        // menu, so no history-arrow track is reserved. The independent 44px avatar entry point
        // and its 8px gap still account for the offset from the prototype; wide geometry is unchanged.
        const titleX = fullGeometry[width].titleX + (width === 390 ? 44 + 8 : 0);
        for (const [key, want] of Object.entries({ ...EXPECTED[width], titleX })) {
            if ((SKIP[width] ?? []).includes(key)) continue;
            checked++;
            if (!close(actual[key], want))
                failures.push(
                    `${name}: ${key} is ${JSON.stringify(actual[key])}, the prototype has ${JSON.stringify(want)}`,
                );
        }
        const dark = theme === "dark";
        const surface = dark ? "rgb(28, 36, 49)" : "rgb(255, 255, 255)";
        const line = dark ? "rgb(44, 54, 70)" : "rgb(216, 209, 197)";
        const checks = [
            [
                measured.badge,
                {
                    w: 17,
                    h: 17,
                    glyphOffset: 2,
                    y: -1.5,
                    fs: 11,
                    fw: 600,
                    glyphHidden: true,
                    fill: dark ? "rgb(244, 173, 80)" : "rgb(138, 82, 0)",
                    ink: dark ? "rgb(20, 26, 36)" : "rgb(247, 245, 240)",
                    shadow: `${surface} 0px 0px 0px 2px`,
                },
                "Tasks badge",
            ],
        ];
        if (width !== 390) {
            checks.push([
                measured.avatarPaint,
                {
                    fill: surface,
                    shadow: `${line} 0px 0px 0px 1px inset`,
                    fs: 14,
                    fw: 600,
                    running: true,
                    ringInset: -4.32,
                    ringWidth: 1.5,
                    ringColor: dark
                        ? "color(srgb 0.376471 0.870588 0.945098 / 0.65)"
                        : "color(srgb 0.0392157 0.376471 0.427451 / 0.65)",
                },
                "avatar",
            ]);
            await page.emulateMedia({ reducedMotion: "no-preference" });
            const animated = await page.evaluate(() => {
                // The harness disables animations for deterministic screenshots. Re-enable them
                // only after collecting the static measurements.
                for (const sheet of document.styleSheets)
                    if (sheet.ownerNode?.tagName === "STYLE")
                        for (const rule of sheet.cssRules)
                            if (
                                rule.selectorText === "*, ::after, ::before" ||
                                rule.selectorText === "*, *::before, *::after"
                            )
                                rule.style.removeProperty("animation");
                const ring = getComputedStyle(document.querySelector(".mj_ChatHeader .mn_ChatAvatar"), "::after");
                return {
                    top: ring.borderTopColor,
                    right: ring.borderRightColor,
                    duration: ring.animationDuration,
                    name: ring.animationName,
                };
            });
            checked += 4;
            if (
                animated.top !== (dark ? "rgb(96, 222, 241)" : "rgb(10, 96, 109)") ||
                animated.right !==
                    (dark
                        ? "color(srgb 0.376471 0.870588 0.945098 / 0.45)"
                        : "color(srgb 0.0392157 0.376471 0.427451 / 0.45)") ||
                animated.duration !== "3.2s" ||
                animated.name === "none"
            )
                failures.push(`${name}: running avatar ring does not animate with the prototype colour and duration`);
            const initialMatchesBox = await page.evaluate(() => {
                const avatar = document.querySelector(".mj_ChatHeader .mn_ChatAvatar");
                const dot = document.querySelector(".mn_ChatMeta_dot");
                return getComputedStyle(avatar).color === getComputedStyle(dot).backgroundColor;
            });
            checked++;
            if (!initialMatchesBox) failures.push(`${name}: avatar initial does not match the box colour`);
        }
        for (const [got, expected, label] of checks)
            for (const [key, want] of Object.entries(expected)) {
                checked++;
                if (!close(got?.[key], want))
                    failures.push(
                        `${name}: ${label} ${key} is ${JSON.stringify(got?.[key])}, the prototype has ${JSON.stringify(want)}`,
                    );
            }
        if (width !== 390) {
            const trigger = page.locator(actual.gaugeVisible ? ".mn_UsageGauge_trigger" : ".mn_UsageGridTrigger");
            await trigger.click();
            const popup = await page.locator(".mn_UsagePopover").evaluate((el) => ({
                below: el.getBoundingClientRect().top >= el.closest(".mj_ChatHeader").getBoundingClientRect().bottom,
                labels: [...el.querySelectorAll(".mn_UsageDetail_head > b")].map((label) => label.textContent),
            }));
            for (const [key, want] of Object.entries({
                below: true,
                labels: ["Context", "Week", "Fable"],
            })) {
                checked++;
                if (!close(popup[key], want))
                    failures.push(
                        `${name}: usage popup ${key} is ${JSON.stringify(popup[key])}, expected ${JSON.stringify(want)}`,
                    );
            }
        }
        await context.close();
    }

// Prototype r28.css and r23a.js: the Claude grid's contents need 940px for
// CPU/RAM, >810px for the account grid; below that the Context + gauge and
// then each icon is tested with 16px of clearance after the natural meta line.
// The two 12px header paddings are outside those container widths.
// The reference fixture uses invented box/path text of the same measured width.
const BUTTONS = [
    "Search in chat",
    "Tasks and decisions",
    "Media, files and links",
    "Compact conversation",
    "2 agent chat rooms",
    "Conversation actions",
];
const withGauge = (buttons) => [buttons[0], "Usage details", ...buttons.slice(1)];
const fullLabels = ["Context", "Week", "Fable", "CPU", "RAM"];
// Non-coordinate full-usage expectations; geometry is measured into the reference JSON.
const FULL_EXPECTED = {
    1500: {
        labels: fullLabels,
        labelWidths: [45, 32, 32, 27, 27],
        labelBases: [33.59, 24.2, 43, 24.2, 43],
        labelTextGaps: [8, 8, 9, 9, 8],
        buttonLabels: BUTTONS,
        chipNameVisible: true,
    },
    1440: {
        labels: fullLabels.slice(0, 3),
        labelWidths: [45, 32, 32],
        labelBases: [33.59, 24.2, 43],
        labelTextGaps: [8, 8, 9],
        buttonLabels: BUTTONS,
        chipNameVisible: true,
    },
    1280: {
        labels: ["Context"],
        labelWidths: [45],
        labelBases: [33.59],
        labelTextGaps: [8],
        buttonLabels: withGauge(BUTTONS),
        chipNameVisible: true,
    },
    1100: {
        labels: [],
        buttonLabels: withGauge(BUTTONS.filter((b) => b !== "2 agent chat rooms")),
        chipNameVisible: false,
    },
    1000: {
        labels: [],
        buttonLabels: withGauge([BUTTONS[0], BUTTONS[1], BUTTONS[5]]),
        chipNameVisible: false,
    },
    900: {
        labels: [],
        buttonLabels: withGauge([BUTTONS[0], BUTTONS[1], BUTTONS[5]]),
        chipNameVisible: false,
    },
    778: {
        labels: [],
        buttonLabels: withGauge([BUTTONS[0], BUTTONS[1], BUTTONS[5]]),
        chipNameVisible: false,
    },
    // Back is in the header in the app, above it in the prototype: it takes
    // 50px of the name block. The box/model still fit; only the path clips.
    700: { labels: [], buttonLabels: withGauge(BUTTONS), chipNameVisible: false },
};

function check(name, actual, want) {
    for (const [key, value] of Object.entries(want)) {
        checked++;
        if (!close(actual[key], value))
            failures.push(`${name}: ${key} is ${JSON.stringify(actual[key])}, expected ${JSON.stringify(value)}`);
    }
}

for (const theme of ["light", "dark"]) {
    const light = theme === "light";
    const secondary = light ? "rgb(92, 87, 79)" : "rgb(175, 184, 198)";
    const tertiary = light ? secondary : "rgb(173, 182, 195)";
    const accent = light ? "rgb(10, 96, 109)" : "rgb(110, 205, 220)";
    const openReference = () =>
        openPage(browser, {
            viewport: { width: 1500, height: 860 },
            now: NOW,
            theme,
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&title=short&header=reference&theme=${theme}`,
        });
    let { page, context } = await openReference();
    const read = async (width) => {
        await page.setViewportSize({ width, height: 860 });
        await page.waitForTimeout(100);
        return summarize(await page.evaluate(METRICS, APP));
    };
    for (const width of FULL_WIDTHS) {
        const name = `${width} ${theme} (full usage)`;
        const actual = await read(width);
        const { hdrW, labelXs, trackXs, titleX, ...leftGeometry } = fullGeometry[width];
        // The grid is right-aligned: its header-relative x shifts by the
        // change in available header width, not by the header's page position.
        const dx = actual.hdrW - hdrW;
        const want = {
            ...FULL_EXPECTED[width],
            ...leftGeometry,
            // The shared dot token is 6px; the prototype drew 7px, so the box chip is
            // 1px narrower. A truncated folder chip beside it takes that pixel; one at
            // its natural width does not.
            ...("folderW" in leftGeometry &&
            actual.folderW >= leftGeometry.folderW &&
            actual.folderW <= leftGeometry.folderW + 1 + TOLERANCE
                ? { folderW: actual.folderW }
                : {}),
            ...(width === 700 ? {} : { titleX }),
            labelXs: labelXs.map((x) => x + dx),
            trackXs: trackXs.map((x) => x + dx),
        };
        const n = want.labels.length;
        check(name, actual, {
            ...want,
            labelGaps: Array(n).fill(8),
            labelWeights: Array(n).fill(400),
            labelSizes: Array(n).fill(12),
            labelColors: Array(n).fill(secondary),
            labelAligns: Array(n).fill("left"),
            boxVisible: true,
            dotMatchesAvatar: true,
            modelVisible: true,
            folderVisible: true,
            chipPartsVisible: true,
            boxTitleOffset: 0,
            boxW: 62,
            boxGap: 5,
            boxFw: 500,
            boxFs: 12,
            boxColor: secondary,
            boxBase: 44.75,
            dotW: 6,
        });
        check(name + " summary", actual.summary, {
            collapsed: true,
            singleLine: true,
            height: 36.19,
            background: light ? "rgb(255, 255, 255)" : "rgb(28, 36, 49)",
            barBackground: "rgba(0, 0, 0, 0)",
            borderWidth: 1,
            border: light ? "rgb(216, 209, 197)" : "rgb(44, 54, 70)",
            shadow: "rgba(0, 0, 0, 0.133) 0px 1px 3px 0px",
            colors: [accent, tertiary, secondary, tertiary, tertiary],
        });
        const summaryBar = page.locator(".mj_PinnedSummary_bar");
        await summaryBar.hover();
        await page.waitForTimeout(200);
        check(
            name + " summary hover",
            { background: await summaryBar.evaluate((el) => getComputedStyle(el).backgroundColor) },
            { background: light ? "rgb(230, 228, 222)" : "rgb(15, 20, 28)" },
        );
        const trigger = page.locator(actual.gaugeVisible ? ".mn_UsageGauge_trigger" : ".mn_UsageGridTrigger");
        await trigger.click();
        const popup = await page.locator(".mn_UsagePopover").evaluate((el) => ({
            labels: [...el.querySelectorAll(".mn_UsageDetail_head > b")].map((label) => label.textContent),
            below: el.getBoundingClientRect().top >= el.closest(".mj_ChatHeader").getBoundingClientRect().bottom,
        }));
        // The single-agent box keeps short labels in both the header and popup.
        check(name + " popup", popup, {
            labels: ["Context", "Week", "Fable", "CPU", "RAM"],
            below: true,
        });
        await page.keyboard.press("Escape");
        await page.mouse.move(0, 0);
    }
    // Sweep the prototype's window widths, plus each measured one-pixel
    // transition. Below 778 the layout stacks: the same header grows from a
    // 416px detail pane to window width - 82, so the icons return.
    // Window cutoff (pane cutoff): 1481 (964) CPU/RAM; 1352 (835)
    // Week/Fable -> Context + gauge; 1273 (756) Context and mission name;
    // 1122 (605) Rooms; 1086 (569) Compact; 1050 (533) Files;
    // 778 split/stack. Check exact edges in both directions.
    const widths = [
        ...new Set([
            ...Array.from({ length: 81 }, (_, i) => 1500 - i * 10),
            1481,
            1480,
            1352,
            1351,
            1273,
            1272,
            1122,
            1121,
            1086,
            1085,
            1050,
            1049,
            778,
            777,
        ]),
    ].sort((a, b) => b - a);
    // Start the sweep from a fresh default divider. The shell clamps the
    // list width on resize, retaining that clamped width when growing again.
    // The way back therefore checks the *pane* thresholds, irrespective of
    // the shell's remembered divider position.
    await context.close();
    ({ page, context } = await openReference());
    for (const direction of ["shrink", "grow"]) {
        for (const width of direction === "shrink" ? widths : widths.slice().reverse()) {
            const actual = await read(width);
            const pane =
                direction === "shrink" ? (width >= 778 ? Math.max(416, width - 517) : width - 82) : actual.hdrW;
            const labels =
                pane >= 964 ? fullLabels : pane >= 835 ? fullLabels.slice(0, 3) : pane >= 756 ? ["Context"] : [];
            let buttons = pane >= 835 ? BUTTONS : withGauge(BUTTONS);
            if (pane < 605) buttons = buttons.filter((b) => b !== BUTTONS[4]);
            if (pane < 569) buttons = buttons.filter((b) => b !== BUTTONS[3]);
            if (pane < 533) buttons = buttons.filter((b) => b !== BUTTONS[2]);
            check(`sweep ${direction} ${width} ${theme}`, actual, {
                hdrW: pane,
                labels,
                buttonLabels: buttons,
                chipNameVisible: pane >= 756,
                chipPartsVisible: true,
                boxVisible: true,
                modelVisible: true,
                folderVisible: true,
            });
        }
    }
    await context.close();
}

// The header settles: its height does not change from frame to frame after a scroll.
for (const theme of ["light", "dark"])
    for (const title of ["short", "long"])
        for (const width of WIDTHS) {
            const name = `${width} ${theme} (${title} title)`;
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 860 },
                now: NOW,
                theme,
                url: `${base}/?screen=chats&look.chats=new&look.shell=new&long=1&status=1${title === "short" ? "&title=short" : ""}&theme=${theme}`,
            });
            await page.waitForSelector(".mj_ChatHeader");
            await page.evaluate(() => {
                const panel = document.querySelector(".mj_ChatView_messagePanel");
                const scroller = [...panel.querySelectorAll("*")].find(
                    (el) => el.scrollHeight > el.clientHeight + 50 && getComputedStyle(el).overflowY !== "visible",
                );
                if (scroller) scroller.scrollTop -= 500;
            });
            const heights = await page.evaluate(
                () =>
                    new Promise((resolve) => {
                        const header = document.querySelector(".mj_ChatHeader");
                        const seen = [];
                        const frame = () => {
                            seen.push(header.getBoundingClientRect().height);
                            if (seen.length < 10) requestAnimationFrame(frame);
                            else resolve(seen);
                        };
                        requestAnimationFrame(frame);
                    }),
            );
            checked++;
            if (new Set(heights).size !== 1)
                failures.push(`${name}: the header height changes between frames: ${heights.join(", ")}`);
            await context.close();
        }

await browser.close();
server.close();

if (failures.length) {
    console.log(`chat-header: ${failures.length} of ${checked} checks differ`);
    for (const line of failures) console.log(`  ${line}`);
    if (STRICT) process.exit(1);
} else {
    console.log(`chat-header: ${checked} checks match the prototype`);
}
