/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new frame's rail, measured against the prototype's.
 *
 *   node scripts/design/rail.mjs                          compare with design/rail-reference.json
 *   node scripts/design/rail.mjs --proto <file>           also measure the prototype page and show both
 *   node scripts/design/rail.mjs --proto <file> --write   rewrite the reference from the prototype
 *   add --strict to exit non-zero on any measure off by more than its tolerance
 *
 * Run after `pnpm build:design`. Each measure comes from layout boxes and computed styles of the
 * same part of the rail on both pages: the Coordinator's tile, the pins and the hairlines around
 * them, the destinations, Search and Settings at the foot, and every count badge. Lengths are
 * CSS pixels relative to the part they belong to (a tile's top, an avatar's or a shape's centre),
 * so the two pages need not hold the same number of pins. Each destination's glyph is compared by
 * a hash of its drawing (viewBox, element names and geometry, whitespace normalised). The
 * reference holds only these numbers and hashes, so it can be committed; the prototype is not
 * needed to compare. Checks emoji and letter pin font sizes at 1440 and 1000.
 * Checks responsive rail roles at the two window zoom matrices and the 900/600 boundaries,
 * in both themes and display modes: label fit, accessible names and count-aware hints.
 * Checks that the rail's footer stays reachable in short windows.
 * Checks browser and installed rail fit at 1440 and 900, both themes, with and without pins:
 * equal destination label steps, pin and separator pitches, Coordinator avatar size and centre
 * relative to the list header, label overflow in both normal and wider fallback faces, and
 * clearance from each preceding label to the next badge (including Projects).
 * Checks that the Chats badge has the For you badge's measures and the Coordinator's unread
 * colours, at 1440 and 390, both themes.
 * Without `chatsUnread` the fixture's Chats has no badge, and the responsive steps require that.
 * Also checks the installed window's history arrows at 1440 and 1000:
 * appearance against the prototype, placement against the app's fixture headers (the controls
 * beside the arrows can differ). Writes .design-out/rail/<step>.json, and a side-by-side pair
 * of rail shots per step when the prototype is given.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => (argv.indexOf(name) >= 0 ? argv[argv.indexOf(name) + 1] : undefined);
const PROTO = value("--proto");
const REFERENCE = path.join("design", "rail-reference.json");
const NOW = Date.parse("2026-06-10T10:42:00Z");
const HEIGHT = 900;

/** The narrow widths use the same labelled rail geometry as 900px. */
export const STEPS = {
    "web-1440": { width: 1440, theme: "light" },
    "web-1440-dark": { width: 1440, theme: "dark", colours: true },
    // Only the new pin glyph-size assertion is required at this additional width.
    "web-1000": { width: 1000, theme: "light", glyphSizesOnly: true },
    "web-900": { width: 900, theme: "light" },
    "web-778": { width: 778, theme: "light", referenceStep: "web-900" },
    "web-700": { width: 700, theme: "light", referenceStep: "web-900" },
    "web-390": { width: 390, theme: "light" },
};

const LOOKS = ["for-you", "shell", "chats", "memories", "search", "projects", "settings"]
    .map((look) => `look.${look}=new`)
    .join("&");

/** The same parts on each page. */
const SELECTORS = {
    app: {
        rail: ".mj_NavRail",
        coordinator: '.mj_NavRail_entry[data-nav="coordinator"]',
        coordinatorAvatar: ".mj_NavRail_icon",
        pins: ".mn_RailPins",
        pin: ".mn_RailPin:not(.mn_RailPins_more)",
        pinAvatar: ".mn_RailPin_avatar",
        emojiAvatar: ".em",
        nav: '.mj_NavRail_entry[data-nav]:not([data-nav="coordinator"]):not(.mn_RailPin)',
        shape: ".mj_NavRail_icon",
        shapePseudo: null,
        glyph: ".mj_NavRail_icon > svg",
        label: ".mj_NavRail_label",
        badge: ".mj_NavRail_badge, .mn_ShellBadge",
        // Amber: an entry's needs-you count (every entry's but the Coordinator's
        // unread), and an avatar's top-left count.
        needs: [
            ".mj_NavRail_badge_needs",
            ".mn_RailPin_needs",
            '.mj_NavRail_entry:not([data-nav="coordinator"]) > .mj_NavRail_icon > .mj_NavRail_badge',
        ].join(", "),
        open: '.mn_RailPin[data-open="true"]',
        running: ".mn_RailPin_running",
        active: '.mj_NavRail_entry[aria-current="page"]',
    },
    proto: {
        rail: ".fw .frame:not(.phone) .rail",
        coordinator: ".ri.rco",
        coordinatorAvatar: ".pg",
        pins: null,
        pin: ".ri:not(.rco):not(.more):has(.ico .pg)",
        pinAvatar: ".pg",
        emojiAvatar: ".em",
        nav: ".ri:not(.rco):not(.more):not(:has(.pg))",
        shape: ".ico",
        shapePseudo: "::before",
        glyph: ".ico svg.ic",
        label: ".lb",
        badge: ".bd",
        needs: ".bd.need",
        open: ".ri.sel",
        running: ".runring",
        active: ".ri.on",
    },
};

/** In-page: every measure of one rail. */
function readRail(s) {
    const q = (sel, root = document) => (sel ? root.querySelector(sel) : null);
    const qa = (sel, root = document) => [...root.querySelectorAll(sel)];
    const box = (el) => el.getBoundingClientRect();
    const cs = (el, pseudo) => getComputedStyle(el, pseudo ?? null);
    const r1 = (v) => Math.round(v * 10) / 10;
    const shown = (el) => el && box(el).height > 0 && box(el).width > 0;
    const rail = q(s.rail);
    if (!shown(rail)) return { rail: { shown: false } };
    const R = box(rail);
    const rs = cs(rail);
    // The rail's edge: a border on one page, an inset hairline on the other.
    const inset = /(rgba?\([^)]*\))\s+-1px 0px 0px 0px inset/.exec(rs.boxShadow);
    const edge = parseFloat(rs.borderRightWidth) > 0 ? rs.borderRightColor : inset ? inset[1] : "none";
    const centre = (el) => {
        const b = box(el);
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    };
    const badges = (tile, around) => {
        const c = centre(around);
        return qa(s.badge, tile)
            .filter(shown)
            .map((b) => {
                const bc = centre(b);
                return {
                    tone: b.matches(s.needs) ? "needs" : "count",
                    dx: r1(bc.x - c.x),
                    dy: r1(bc.y - c.y),
                    height: r1(box(b).height),
                    background: cs(b).backgroundColor,
                    colour: cs(b).color,
                    fontSize: parseFloat(cs(b).fontSize),
                    fontWeight: +cs(b).fontWeight,
                };
            });
    };
    const label = (tile) => {
        const l = q(s.label, tile);
        if (!shown(l) || cs(l).position === "absolute") return { shown: false };
        const c = cs(l);
        return {
            shown: true,
            top: r1(box(l).top - box(tile).top),
            maxWidth: parseFloat(c.maxWidth),
            height: r1(box(l).height),
            fontSize: parseFloat(c.fontSize),
            fontWeight: +c.fontWeight,
            lineHeight: r1(parseFloat(c.lineHeight)),
            letterSpacing: r1(parseFloat(c.letterSpacing) || 0),
            colour: c.color,
        };
    };
    const avatarTile = (tile, avatarSel) => {
        const a = q(avatarSel, tile);
        const ab = box(a);
        return {
            height: r1(box(tile).height),
            width: r1(box(tile).width),
            left: r1(box(tile).left - R.left),
            avatar: r1(ab.width),
            avatarTop: r1(ab.top - box(tile).top),
            label: label(tile),
            badges: badges(tile, a),
        };
    };
    const out = { rail: { shown: true, width: r1(R.width), background: rs.backgroundColor, edge } };

    const coord = q(s.coordinator, rail);
    out.rail.firstTileTop = r1(box(coord).top - R.top);
    out.coordinator = avatarTile(coord, s.coordinatorAvatar);
    const robot = q(`${s.coordinatorAvatar} svg`, coord);
    out.coordinator.glyph = r1(box(robot).width);
    out.coordinator.glyphTop = r1(box(robot).top - box(coord).top);

    const pins = qa(s.pin, rail).filter(shown);
    out.pin = avatarTile(pins[0], s.pinAvatar);
    for (const [kind, emoji] of [
        ["emoji", true],
        ["letter", false],
    ]) {
        const avatars = pins.map((pin) => q(s.pinAvatar, pin)).filter((a) => a.matches(s.emojiAvatar) === emoji);
        if (avatars.length) {
            const sizes = [...new Set(avatars.map((a) => parseFloat(cs(a).fontSize)))];
            out.pin[`${kind}FontSize`] = sizes.length === 1 ? sizes[0] : sizes.join(", ");
        }
    }
    out.pin.pitch = r1(box(pins[1]).top - box(pins[0]).top);
    const pinAv = q(s.pinAvatar, pins[0]);
    out.pin.background = cs(pinAv).backgroundColor;
    out.pin.colour = cs(pinAv).color;
    out.pin.countBadges = badges(pins[1], q(s.pinAvatar, pins[1]));
    const open = q(s.open, rail);
    out.pin.openRing = open ? cs(q(s.pinAvatar, open)).boxShadow : "none";
    const run = qa(s.running, rail)[0];
    if (run) {
        const a = cs(run, "::after");
        const rb = box(run);
        out.pin.running = {
            inset: r1(-parseFloat(a.top) || 0),
            ring: r1(parseFloat(a.width) - rb.width),
            width: r1(parseFloat(a.borderTopWidth)),
            top: a.borderTopColor,
            right: a.borderRightColor,
            bottom: a.borderBottomColor,
        };
    }

    // The hairlines: elements on one page, the pins block's ::before and ::after on the other.
    const navs = qa(s.nav, rail).filter(shown);
    const firstPin = box(pins[0]);
    const lastPin = box(pins[pins.length - 1]);
    let rules;
    if (s.pins) {
        const block = q(s.pins, rail);
        const before = cs(block, "::before");
        const after = cs(block, "::after");
        const top = box(block).top + parseFloat(before.marginTop);
        const bottomRuleTop = box(block).bottom - parseFloat(after.marginBottom) - parseFloat(after.height);
        rules = [
            { top, width: parseFloat(before.width), colour: before.backgroundColor },
            { top: bottomRuleTop, width: parseFloat(after.width), colour: after.backgroundColor },
        ];
    } else {
        rules = qa(".rsep", rail)
            .filter(shown)
            .map((el) => ({ top: box(el).top, width: box(el).width, colour: cs(el).backgroundColor }));
    }
    out.rules = {
        width: r1(rules[0].width),
        colour: rules[0].colour,
        aboveFirst: r1(rules[0].top - box(coord).bottom),
        belowFirst: r1(firstPin.top - rules[0].top - 1),
        aboveSecond: r1(rules[1].top - lastPin.bottom),
        belowSecond: r1(box(navs[0]).top - rules[1].top - 1),
    };

    // The destinations, Search and Settings: the first one's geometry, every one's glyph.
    const nav = navs[0];
    const shapeEl = q(s.shape, nav);
    const shape = cs(shapeEl, s.shapePseudo);
    const sb = s.shapePseudo
        ? (() => {
              const c = centre(shapeEl);
              const w = parseFloat(shape.width);
              const h = parseFloat(shape.height);
              return { top: c.y - h / 2, width: w, height: h };
          })()
        : box(shapeEl);
    const glyph = q(s.glyph, nav);
    out.nav = {
        height: r1(box(nav).height),
        width: r1(box(nav).width),
        left: r1(box(nav).left - R.left),
        pitch: r1(box(navs[1]).top - box(navs[0]).top),
        shapeWidth: r1(sb.width),
        shapeHeight: r1(sb.height),
        shapeRadius: parseFloat(shape.borderTopLeftRadius),
        shapeTop: r1(sb.top - box(nav).top),
        glyph: r1(box(glyph).width),
        glyphTop: r1(box(glyph).top - box(nav).top),
        stroke: parseFloat(cs(glyph).strokeWidth),
        colour: cs(glyph).color,
        label: label(nav),
        badges: navs.flatMap((n) => badges(n, q(s.shape, n))).slice(0, 1),
    };
    const foot = navs.slice(-2);
    out.foot = {
        pitch: r1(box(foot[1]).top - box(foot[0]).top),
        inset: r1(R.bottom - box(foot[1]).bottom),
    };
    const active = q(s.active, rail);
    const activeShape = cs(q(s.shape, active), s.shapePseudo);
    out.active = {
        background: activeShape.backgroundColor,
        glyph: cs(q(s.glyph, active)).color,
        label: label(active).colour ?? null,
    };

    // Each glyph's drawing, in order from the top: its viewBox, element names and geometry only.
    const ATTRS = ["d", "cx", "cy", "r", "rx", "ry", "x", "y", "width", "height", "points", "x1", "y1", "x2", "y2"];
    out.glyphs = navs.map((n) => {
        const svg = q(s.glyph, n);
        const parts = qa("*", svg).map(
            (el) =>
                `${el.tagName.toLowerCase()}(${ATTRS.filter((a) => el.hasAttribute(a))
                    .map((a) => `${a}=${el.getAttribute(a).replace(/\s+/g, " ").trim()}`)
                    .join(";")})`,
        );
        const viewBox = (svg.getAttribute("viewBox") ?? "")
            .split(/[\s,]+/)
            .map((v) => Number(v))
            .join(" ");
        return { label: (q(s.label, n)?.textContent ?? "").trim(), drawing: `viewBox(${viewBox})${parts.join("")}` };
    });
    return out;
}

/** In-page: the colours of a destination's shape, glyph and label while hovered. */
function readHover(s) {
    const rail = document.querySelector(s.rail);
    const nav = [...rail.querySelectorAll(s.nav)].find((n) => !n.matches(s.active));
    const shape = getComputedStyle(nav.querySelector(s.shape), s.shapePseudo ?? null);
    const label = nav.querySelector(s.label);
    return {
        background: shape.backgroundColor,
        glyph: getComputedStyle(nav.querySelector(s.glyph)).color,
        label: label ? getComputedStyle(label).color : null,
    };
}

const hash = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 12);

async function hoverFirst(page, s) {
    const at = await page.evaluate((s) => {
        const rail = document.querySelector(s.rail);
        const nav = [...rail.querySelectorAll(s.nav)].find((n) => !n.matches(s.active));
        const b = nav.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }, s);
    await page.mouse.move(at.x, at.y);
    await page.waitForTimeout(300);
}

async function shoot(page, railSel) {
    const clip = await page.evaluate((sel) => {
        const rail = document.querySelector(sel);
        if (!rail || rail.getBoundingClientRect().width === 0) return null;
        const r = rail.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width + 130, height: r.height };
    }, railSel);
    return clip ? page.screenshot({ clip }) : null;
}

/** Holds every animation at its start, so a turning ring is measured and shot the same way. */
const STILL = "*,*::after{animation-play-state:paused!important;animation-delay:0s!important}";

async function measureApp(browser, base, step) {
    const { width, theme } = STEPS[step];
    const url = `${base}/?screen=chats&chat=c-desk&theme=${theme}&platform=web&${LOOKS}`;
    const s = SELECTORS.app;
    // The harness page reduces motion; the turning ring is read again with motion on.
    const { context, page } = await openPage(browser, { viewport: { width, height: HEIGHT }, now: NOW, theme, url });
    const out = await page.evaluate(readRail, s);
    if (out.rail.shown) {
        await hoverFirst(page, s);
        out.hover = await page.evaluate(readHover, s);
        await page.mouse.move(0, 0);
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addStyleTag({ content: STILL });
    await page.waitForTimeout(200);
    if (out.pin?.running) out.pin.runningMotion = (await page.evaluate(readRail, s)).pin.running;
    if (out.rail.shown) {
        const clearances = await page
            .locator('.mn_RailPin_running, .mn_RailPin[data-open="true"] .mn_RailPin_avatar')
            .evaluateAll((avatars) =>
                avatars.map((avatar) => {
                    const label = avatar.parentElement.querySelector(".mj_NavRail_label");
                    const running = avatar.classList.contains("mn_RailPin_running");
                    const ring = running ? -parseFloat(getComputedStyle(avatar, "::after").bottom) : 4;
                    return label.getBoundingClientRect().top - avatar.getBoundingClientRect().bottom - ring;
                }),
            );
        if ((!clearances.length || clearances.some((gap) => gap < 1)) && flag("--strict"))
            throw new Error(`Pin avatar rings overlap labels: ${clearances.join(", ")}px`);
    }
    const shot = await shoot(page, s.rail);
    await context.close();
    return { out, shot };
}

async function measureProto(browser, step) {
    const { width, theme } = STEPS[step];
    const s = SELECTORS.proto;
    const context = await browser.newContext({
        viewport: { width: width + 600, height: HEIGHT + 300 },
        deviceScaleFactor: 1,
        colorScheme: theme,
        reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto(
        `file://${path.resolve(PROTO)}#screen=convos&dev=web&inst=1&theme=${theme}&mw=${width}&h=${HEIGHT}`,
    );
    await page.waitForTimeout(1200);
    // The prototype scales its frame to the window; measure it at its own size.
    await page.addStyleTag({ content: "#fw2, .fw { zoom: 1 !important; }" });
    await page.waitForTimeout(400);
    const out = await page.evaluate(readRail, s);
    if (out.rail.shown) {
        await hoverFirst(page, s);
        out.hover = await page.evaluate(readHover, s);
        await page.mouse.move(0, 0);
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addStyleTag({ content: STILL });
    await page.waitForTimeout(200);
    if (out.pin?.running) out.pin.runningMotion = (await page.evaluate(readRail, s)).pin.running;
    const shot = await shoot(page, s.rail);
    await context.close();
    return { out, shot };
}

// Label pitches exclude the flexible spacer before Search and distinguish the pin separators.
function readSteps(s) {
    const rail = document.querySelector(s.rail);
    const coord = rail.querySelector(s.coordinator);
    const avatar = coord.querySelector(s.coordinatorAvatar);
    const box = (e) => e.getBoundingClientRect();
    const mid = (e) => box(e).top + box(e).height / 2;
    const r1 = (n) => Math.round(n * 10) / 10;
    const labelY = (e) => box(e.querySelector(s.label)).top;
    const nav = [...rail.querySelectorAll(s.nav)];
    const pins = [...rail.querySelectorAll(s.pin)];
    const header = document.querySelector(s.rail === ".mj_NavRail" ? ".mj_ConversationListHeader" : ".fw .frame .colh");
    const dest = nav.slice(0, -2);
    return {
        avatarWidth: r1(box(avatar).width),
        avatarHeight: r1(box(avatar).height),
        avatarCentre: r1(mid(avatar) - box(header).top),
        headerCentre: r1(mid(header) - box(header).top),
        centreOffset: r1(mid(avatar) - mid(header)),
        coordinatorToFirst: r1(labelY(pins[0] ?? dest[0]) - labelY(coord)),
        coordinatorToProjects: r1(labelY(dest[0]) - labelY(coord)),
        ...(pins.length
            ? {
                  pinPitch: pins.slice(1).map((p, i) => r1(labelY(p) - labelY(pins[i]))),
                  lastPinToProjects: r1(labelY(dest[0]) - labelY(pins.at(-1))),
              }
            : {}),
        destinationPitch: dest.slice(1).map((n, i) => r1(labelY(n) - labelY(dest[i]))),
        footPitch: r1(labelY(nav.at(-1)) - labelY(nav.at(-2))),
        boxesToSearch: r1(labelY(nav.at(-2)) - labelY(dest.at(-1))),
    };
}

async function measureStepProto(browser, width, theme, pins, dev, step, outDir) {
    const page = await browser.newPage({ viewport: { width: width + 600, height: HEIGHT + 300 }, colorScheme: theme });
    try {
        await page.goto(
            `file://${path.resolve(PROTO)}#screen=convos&dev=${dev}&theme=${theme}&mw=${width}&h=${HEIGHT}`,
        );
        await page.waitForTimeout(900);
        await page.addStyleTag({ content: "#fw2,.fw{zoom:1!important}" });
        // The snapshot has no zero-pin setting. Remove the entire pin section, including
        // its separators, just as the app does when there are no pins.
        if (!pins)
            await page.locator(".fw .frame .rail").evaluate((r) => {
                r.querySelectorAll(".rsep,.rscroll").forEach((e) => e.remove());
            });
        const geometry = await page.evaluate(readSteps, SELECTORS.proto);
        fs.writeFileSync(path.join(outDir, `${step}--prototype.png`), await shoot(page, SELECTORS.proto.rail));
        return geometry;
    } finally {
        await page.close();
    }
}

function stepProblems(got, want, pins) {
    if (!want) return ["missing prototype geometry reference"];
    const problems = [];
    // Different demo pin counts and the flexible footer spacer do not affect the pitches.
    for (const key of [
        "avatarWidth",
        "avatarHeight",
        "avatarCentre",
        "headerCentre",
        "centreOffset",
        "coordinatorToFirst",
        "lastPinToProjects",
        "footPitch",
    ]) {
        const expected = want[key] + (pins && key === "coordinatorToFirst" ? 6 : 0);
        if (key in want && off(key, expected, got[key])) problems.push(`${key}: ${got[key]} (want ${expected})`);
    }
    if (got.destinationPitch.length !== want.destinationPitch.length) problems.push("destination count differs");
    if (pins !== Boolean(got.pinPitch?.length)) problems.push("unexpected pin count");
    const pitch = want.destinationPitch[0];
    for (const [i, step] of got.destinationPitch.entries()) {
        if (Math.abs(step - pitch) > 1) problems.push(`destination step ${i + 1}: ${step} (want ${pitch} ±1)`);
    }
    // The prototype’s first label step is 56px vs 55px for the destinations (its tile
    // step is 57px). That is within the 1px label-step tolerance.
    if (!pins && Math.abs(got.coordinatorToFirst - pitch) > 1)
        problems.push(`Coordinator to Projects: ${got.coordinatorToFirst} (want ${pitch} ±1)`);
    if (pins)
        for (const step of got.pinPitch ?? []) {
            if (Math.abs(step - (want.pinPitch[0] + 6)) > 1)
                problems.push(`pin step: ${step} (want ${want.pinPitch[0] + 6} ±1)`);
        }
    return problems;
}

// The Chats badge (people chats with something new) has For you's box, type, padding, place on its
// icon and ring, and the colours of the Coordinator's unread badge, with one digit, two and the cap,
// on the rail and the tab bar. On the rail it is read on the selected tile (the Chats page).
async function chatsBadgeParity(browser, base, width, theme, count) {
    const phone = width < 600;
    const { context, page } = await openPage(browser, {
        viewport: { width, height: HEIGHT },
        now: NOW,
        theme,
        url:
            `${base}/?screen=chats&${phone ? "list=1" : "chat=c-desk"}&theme=${theme}&platform=web&${LOOKS}` +
            `&chatsUnread=${count}&forYou=${count}`,
    });
    try {
        const host = page.getByTestId(phone ? "shell-tab-bar" : "nav-rail");
        const chats = host.locator(phone ? '[data-tab="chats"]' : '[data-nav="conversations"]');
        const forYou = host.locator(phone ? '[data-tab="for-you"]' : '[data-nav="decisions"]');
        const badge = phone ? ".mn_ShellBadge" : ".mj_NavRail_badge";
        const read = (entry) =>
            entry.locator(badge).evaluate((node) => {
                const box = node.getBoundingClientRect();
                const icon = node.parentElement.getBoundingClientRect();
                const style = getComputedStyle(node);
                const facts = {
                    text: node.textContent,
                    width: box.width,
                    height: box.height,
                    offsetX: box.x - icon.x,
                    offsetY: box.y - icon.y,
                };
                for (const key of [
                    "fontFamily",
                    "fontSize",
                    "fontWeight",
                    "lineHeight",
                    "padding",
                    "minWidth",
                    "borderRadius",
                    "color",
                    "backgroundColor",
                    "boxShadow",
                ])
                    facts[key] = style[key];
                return facts;
            });
        const coordinator = host.locator(
            phone
                ? '[data-tab="coordinator"] .mn_ShellBadge'
                : '[data-nav="coordinator"] .mj_NavRail_badge:not(.mj_NavRail_badge_needs)',
        );
        const unread = await coordinator.evaluate((node) => {
            const style = getComputedStyle(node);
            return { color: style.color, backgroundColor: style.backgroundColor };
        });
        const got = await read(chats);
        const want = { ...(await read(forYou)), ...unread };
        const problems = Object.keys(want)
            .filter((key) => key !== "text")
            .filter((key) =>
                typeof want[key] === "number" ? Math.abs(want[key] - got[key]) > 0.01 : want[key] !== got[key],
            )
            .map((key) => `${key}: ${got[key]} (want ${want[key]})`);
        const shown = count > 99 ? "99+" : String(count);
        if (got.text !== shown) problems.push(`shows ${got.text}, want ${shown}`);
        const name = await chats.getAttribute("aria-label");
        if (name !== `Chats, ${count} unread`) problems.push(`accessible name "${name}"`);
        return { facts: got, problems };
    } finally {
        await context.close();
    }
}

// Check actual label boxes, also in a deliberately wider fallback face.
async function measureRailFit(browser, base, width, theme, pins, installed, step, outDir) {
    const { context, page } = await openPage(browser, {
        viewport: { width, height: HEIGHT },
        now: NOW,
        theme,
        installed,
        url: `${base}/?screen=chats&chat=c-desk&theme=${theme}&platform=web&${LOOKS}&railProjectBadge=1${pins ? "" : "&pins=0"}`,
    });
    const read = () =>
        page.evaluate(() => {
            const rail = document.querySelector(".mj_NavRail");
            const box = (e) => e.getBoundingClientRect();
            const tiles = [...rail.querySelectorAll(".mj_NavRail_entry")];
            const labels = tiles.map((tile) => {
                const label = tile.querySelector(".mj_NavRail_label");
                return { text: label.textContent.trim(), client: label.clientWidth, scroll: label.scrollWidth };
            });
            const gaps = tiles.slice(1).flatMap((tile, i) =>
                [...tile.querySelectorAll(".mj_NavRail_badge, .mn_ShellBadge")].map((badge) => ({
                    above: labels[i].text,
                    below: labels[i + 1].text,
                    gap: box(badge).top - box(tiles[i].querySelector(".mj_NavRail_label")).bottom,
                })),
            );
            return {
                standalone: matchMedia("(display-mode: standalone)").matches,
                avatarTop: box(rail.querySelector('[data-nav="coordinator"] .mj_NavRail_icon')).top - box(rail).top,
                labels,
                gaps,
            };
        });
    try {
        const normal = await read();
        const geometry = await page.evaluate(readSteps, SELECTORS.app);
        fs.writeFileSync(path.join(outDir, `${step}--app.png`), await shoot(page, SELECTORS.app.rail));
        await page.addStyleTag({
            content:
                '.mj_NavRail_label { font-family: -apple-system, "DejaVu Sans", Helvetica, sans-serif !important; }',
        });
        await page.evaluate(() => document.fonts.ready);
        const fallback = await read();
        return { normal, fallback, geometry };
    } finally {
        await context.close();
    }
}

function fitProblems(measured, installed, pins) {
    const problems = [];
    for (const [face, facts] of Object.entries(measured).filter(([face]) => face !== "geometry")) {
        if (facts.standalone !== installed) problems.push(`${face}: incorrect display mode`);
        for (const label of facts.labels) {
            if (!label.client || label.scroll > label.client)
                problems.push(`${face}: ${label.text} clipped (${label.scroll}/${label.client}px)`);
        }
        if (!facts.gaps.length) problems.push(`${face}: no badges measured`);
        if (!pins && !facts.gaps.some((g) => g.above === "Coordinator" && g.below === "Projects"))
            problems.push(`${face}: no Projects badge measured after Coordinator`);
        for (const { above, below, gap } of facts.gaps) {
            if (gap < 4) problems.push(`${face}: ${above} to ${below} badge gap ${gap}px, want >= 4`);
        }
    }
    return problems;
}

// Include the CSS widths of 1440 and 1280 windows at 125%, 150%, 175% and 200% zoom
// and both sides of the layout transitions.
const RESPONSIVE_WIDTHS = [1152, 1024, 960, 900, 899, 853, 823, 778, 777, 731, 720, 640, 600, 599, 390];

async function responsiveRail(browser, base, width, theme, installed, outDir) {
    const phone = width < 600;
    const step = `responsive-${installed ? "standalone" : "browser"}-${width}-${theme}`;
    const { context, page } = await openPage(browser, {
        viewport: { width, height: HEIGHT },
        now: NOW,
        theme,
        installed,
        url: `${base}/?screen=chats&${phone ? "list=1" : "chat=c-desk"}&theme=${theme}&platform=web&${LOOKS}&railProjectBadge=1`,
    });
    try {
        const rail = page.getByTestId("nav-rail");
        const tabBar = page.getByTestId("shell-tab-bar");
        const problems = [];
        const railShown = await rail.isVisible();
        const tabShown = await tabBar.isVisible();
        if (railShown !== !phone || tabShown !== phone)
            problems.push(`rail visible=${railShown}, tab bar visible=${tabShown}`);
        const chats = phone ? tabBar.locator('[data-tab="chats"]') : rail.locator('[data-nav="conversations"]');
        if (!(await chats.isVisible()) || (await chats.getAttribute("aria-label")) !== "Chats")
            problems.push("missing Chats button with a plain accessible name");
        if (await chats.locator(".mj_NavRail_badge, .mn_ShellBadge").count()) problems.push("unexpected Chats badge");
        if (phone || !railShown) return problems;
        const railWidth = (await rail.boundingBox()).width;
        if (Math.abs(railWidth - 82) > 1) problems.push(`rail width ${railWidth} (want 82)`);
        const tiles = await rail.locator(".mj_NavRail_entry").evaluateAll((entries) =>
            entries.map((entry) => {
                const label = entry.querySelector(".mj_NavRail_label");
                return {
                    name: entry.getAttribute("aria-label"),
                    label: label.textContent.trim(),
                    labelFits: label.clientWidth > 0 && label.scrollWidth <= label.clientWidth,
                    hint: entry.querySelector(".mj_NavRail_tip")?.title || entry.title,
                    badges: [...entry.querySelectorAll(".mj_NavRail_badge, .mn_ShellBadge")].map((badge) =>
                        badge.textContent.trim(),
                    ),
                };
            }),
        );
        // The synthetic fixture includes both badge kinds and the Coordinator's dual badge.
        for (const name of [
            "Coordinator, 2 need you, 1 unread",
            "Desk, 1 needs you, 2 unread",
            "Ops, 4 unread, working",
            "Projects, 1 need you",
            "For you, 4 need you",
        ]) {
            if (!tiles.some((tile) => tile.name === name && tile.badges.length))
                problems.push(`missing badge role: ${name}`);
        }
        for (const tile of tiles) {
            if (!tile.labelFits) problems.push(`${tile.label}: label hidden or clipped`);
            if (!tile.name || !(await rail.getByRole("button", { name: tile.name, exact: true }).count()))
                problems.push(`${tile.label}: no accessible name`);
            if (!tile.hint.includes(tile.label) || (tile.badges.length && !tile.hint.startsWith(tile.name)))
                problems.push(`${tile.label}: incomplete tooltip "${tile.hint}" (want ${tile.name})`);
        }
        fs.writeFileSync(path.join(outDir, `${step}.json`), JSON.stringify({ railWidth, tiles }, null, 2));
        return problems;
    } finally {
        await context.close();
    }
}

async function shortRail(browser, base) {
    const width = 700;
    const { context, page, errors } = await openPage(browser, {
        viewport: { width, height: 600 },
        now: NOW,
        theme: "light",
        url: `${base}/?screen=chats&chat=c-desk&theme=light&platform=web&${LOOKS}`,
    });
    const rail = page.getByTestId("nav-rail");
    const problems = [];
    try {
        for (const height of [600, 440]) {
            await page.setViewportSize({ width, height });
            await rail.locator(".mn_RailPins_more").waitFor();
            const result = await rail.evaluate((node) => {
                const overflow = node.scrollHeight - node.clientHeight;
                node.scrollTop = node.scrollHeight;
                const footer = node.querySelector(".mj_NavRail_settings").getBoundingClientRect();
                const bottom = Math.min(node.getBoundingClientRect().bottom, window.innerHeight);
                const overflowY = getComputedStyle(node).overflowY;
                return { overflow, overflowY, scrollTop: node.scrollTop, footerBottom: footer.bottom, bottom };
            });
            if (height === 440 && result.overflow <= 0) problems.push("700x440: rail did not overflow");
            if (result.overflow > 0 && (result.scrollTop === 0 || !["auto", "scroll"].includes(result.overflowY)))
                problems.push(`700x${height}: overflowing rail did not scroll`);
            if (result.footerBottom > result.bottom)
                problems.push(`700x${height}: Settings tile is clipped at the bottom of the rail`);
        }
        return [...problems, ...errors];
    } finally {
        await context.close();
    }
}

// The installed window shares one pair of arrows across these three headers. The prototype's
// Coordinator does not render a pair, so it uses the same size reference as Chats.
const HISTORY_SCREENS = {
    chats: { app: "chats&chat=c-desk", proto: "convos", header: ".mj_ConversationListHeader" },
    forYou: { app: "for-you", proto: "foryou", header: ".mn_FyHeader" },
    coordinator: { app: "chats&chat=c-coord&coordinator=1", proto: "coordwin", header: ".mj_ChatHeader" },
};

/** In-page: both buttons' boxes (also their hit targets when enabled), glyphs and header offsets. */
function readHistory({ group, header }) {
    const r1 = (v) => Math.round(v * 10) / 10;
    const groups = [...document.querySelectorAll(group)].filter((g) => g.getBoundingClientRect().width > 0);
    if (groups.length !== 1) return { count: groups.length };
    const g = groups[0];
    const h = g.closest(header);
    if (!h) return { count: groups.length };
    const H = h.getBoundingClientRect();
    const buttons = [...g.querySelectorAll("button")];
    if (buttons.length !== 2) return { count: groups.length, buttons: buttons.length };
    const appearance = {
        count: groups.length,
        gap: r1(buttons[1].getBoundingClientRect().left - buttons[0].getBoundingClientRect().right),
    };
    const placement = {};
    for (const [i, b] of buttons.entries()) {
        const name = i === 0 ? "back" : "forward";
        const B = b.getBoundingClientRect();
        const svg = b.querySelector("svg");
        const S = svg.getBoundingClientRect();
        const style = getComputedStyle(svg);
        const buttonStyle = getComputedStyle(b);
        appearance[name] = {
            width: r1(B.width),
            height: r1(B.height),
            glyphWidth: r1(S.width),
            glyphHeight: r1(S.height),
            stroke: parseFloat(style.strokeWidth),
            colour: style.color,
            opacity: parseFloat(buttonStyle.opacity),
            disabled: b.disabled,
            pointerEvents: buttonStyle.pointerEvents,
            centreHit: document.elementFromPoint(B.left + B.width / 2, B.top + B.height / 2)?.closest("button") === b,
        };
        // Fresh windows have no history yet. Briefly enable the native button to probe its
        // actual pointer target independently of the fixture's empty history, then restore it.
        const disabled = b.disabled;
        b.disabled = false;
        const hit = (dx, dy) =>
            document.elementFromPoint(B.left + B.width / 2 + dx, B.top + B.height / 2 + dy)?.closest("button") === b;
        const span = (dx, dy) => {
            let distance = 0;
            while (distance < 100 && hit(dx * distance, dy * distance)) distance += 0.5;
            return distance;
        };
        const hitSize = (dx, dy) => (hit(0, 0) ? span(dx, dy) + span(-dx, -dy) - 0.5 : 0);
        appearance[name].hitWidth = r1(hitSize(1, 0));
        appearance[name].hitHeight = r1(hitSize(0, 1));
        b.disabled = disabled;
        placement[name] = {
            left: r1(B.left - H.left),
            right: r1(H.right - B.right),
            verticalCentre: r1(B.top + B.height / 2 - H.top - H.height / 2),
        };
    }
    return { appearance, placement };
}

async function measureHistory(browser, base, width, screen, proto = false) {
    let context, page;
    if (proto) {
        context = await browser.newContext({
            viewport: { width: width + 600, height: HEIGHT + 300 },
            deviceScaleFactor: 1,
            colorScheme: "light",
            reducedMotion: "reduce",
        });
        page = await context.newPage();
        await page.goto(
            `file://${path.resolve(PROTO)}#screen=${screen.proto}&dev=web&inst=1&theme=light&mw=${width}&h=${HEIGHT}`,
        );
        await page.waitForTimeout(1200);
        await page.addStyleTag({ content: "#fw2, .fw { zoom: 1 !important; }" });
        await page.waitForTimeout(400);
    } else {
        ({ context, page } = await openPage(browser, {
            viewport: { width, height: HEIGHT },
            now: NOW,
            theme: "light",
            installed: true,
            url: `${base}/?screen=${screen.app}&theme=light&platform=web&${LOOKS}`,
        }));
    }
    try {
        return await page.evaluate(
            readHistory,
            proto
                ? { group: ".fw .frame.web .navb", header: ".colh,.pnavtop,.chx,.dh2,.ph2" }
                : { group: ".mn_ShellHistory", header: screen.header },
        );
    } finally {
        await context.close();
    }
}

/** Flattens the measures to `path: value`, glyph drawings hashed. */
function flatten(obj, prefix = "", out = {}) {
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (k === "glyphs") {
            for (const g of v) out[`${key}.${g.label || "?"}`] = hash(g.drawing);
        } else if (Array.isArray(v)) {
            out[`${key}.length`] = v.length;
            v.forEach((item, i) => flatten(item, `${key}.${i}`, out));
        } else if (v && typeof v === "object") flatten(v, key, out);
        else out[key] = v;
    }
    return out;
}

/** A computed colour as [r, g, b, a], 0 to 255 and 0 to 1; color-mix() gives color(srgb …). */
const rgba = (text) => {
    const m = /rgba?\(([^)]+)\)/.exec(text);
    if (m) {
        const p = m[1]
            .split(/[ ,/]+/)
            .filter(Boolean)
            .map(Number);
        return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
    const c = /color\(srgb ([^)]+)\)/.exec(text);
    if (!c) return null;
    const p = c[1].split(/[ /]+/).filter(Boolean).map(Number);
    return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1];
};
const isColour = (v) => typeof v === "string" && /^(rgb|color\()/.test(v);

/** The difference between two values, or null when they agree within tolerance: 1px for
 *  lengths, none for font sizes, weights, strokes and counts, 3 per channel for colours. */
function off(key, want, got) {
    if (typeof want === "number" && typeof got === "number") {
        const tol = /fontSize|fontWeight|stroke|length/i.test(key)
            ? 0
            : key.endsWith(".opacity")
              ? 0.02
              : key.startsWith("appearance.")
                ? 0.5
                : 1;
        return Math.abs(want - got) > tol + 1e-6 ? `${got} (want ${want})` : null;
    }
    if (isColour(want) && typeof got === "string") {
        const a = rgba(want);
        const b = rgba(got);
        if (a && b && a.every((v, i) => Math.abs(v - b[i]) <= (i === 3 ? 0.02 : 3))) return null;
        return `${got} (want ${want})`;
    }
    return want === got ? null : `${got} (want ${want})`;
}

async function main() {
    const browser = await chromium.launch();
    const { server, base } = await serve();
    const outDir = path.join(OUT, "rail");
    fs.mkdirSync(outDir, { recursive: true });
    const previous = PROTO && !fs.existsSync(REFERENCE) ? {} : JSON.parse(fs.readFileSync(REFERENCE, "utf8"));
    const reference = PROTO ? {} : previous;
    const app = {};
    const historySteps = [];
    let fitFailures = 0;
    try {
        for (const step of Object.keys(STEPS)) {
            const measured = await measureApp(browser, base, step);
            app[step] = measured.out;
            if (PROTO && !STEPS[step].referenceStep) {
                const proto = await measureProto(browser, step);
                if (proto.out.glyphs && measured.out.glyphs) {
                    const labels = new Set(measured.out.glyphs.map(({ label }) => label));
                    proto.out.glyphs = proto.out.glyphs.filter(({ label }) => labels.has(label));
                }
                reference[step] = proto.out;
                if (proto.shot && measured.shot) {
                    fs.writeFileSync(path.join(outDir, `${step}--prototype.png`), proto.shot);
                    fs.writeFileSync(path.join(outDir, `${step}--app.png`), measured.shot);
                }
            }
            fs.writeFileSync(path.join(outDir, `${step}.json`), JSON.stringify(measured.out, null, 2));
        }
        for (const width of RESPONSIVE_WIDTHS) {
            for (const theme of ["light", "dark"]) {
                for (const installed of [false, true]) {
                    const problems = await responsiveRail(browser, base, width, theme, installed, outDir);
                    fitFailures += problems.length;
                    console.log(
                        `${problems.length ? "off " : "ok  "} responsive ${width} ${theme} installed=${installed}`,
                    );
                    for (const problem of problems) console.log(`  ${problem}`);
                }
            }
        }
        for (const width of [1440, 390]) {
            for (const theme of ["light", "dark"]) {
                for (const count of [2, 12, 120]) {
                    const { facts, problems } = await chatsBadgeParity(browser, base, width, theme, count);
                    fitFailures += problems.length;
                    console.log(
                        `${problems.length ? "off " : "ok  "} Chats badge ${width} ${theme} ${facts.text}: ` +
                            `${facts.width}x${facts.height} ${facts.fontSize}/${facts.fontWeight} padding ${facts.padding} ` +
                            `at ${facts.offsetX},${facts.offsetY} ${facts.color} on ${facts.backgroundColor}`,
                    );
                    for (const problem of problems) console.log(`  ${problem}`);
                }
            }
        }
        const shortProblems = await shortRail(browser, base);
        fitFailures += shortProblems.length;
        console.log(`${shortProblems.length ? "off " : "ok  "} short rail at 700x600 and 700x440`);
        for (const problem of shortProblems) console.log(`  ${problem}`);
        for (const width of [1440, 900]) {
            for (const theme of ["light", "dark"]) {
                for (const pins of [false, true]) {
                    for (const installed of [false, true]) {
                        const step = `geometry-${installed ? "standalone" : "browser"}-${width}-${theme}-${pins ? "pins" : "no-pins"}`;
                        const measured = await measureRailFit(
                            browser,
                            base,
                            width,
                            theme,
                            pins,
                            installed,
                            step,
                            outDir,
                        );
                        if (PROTO)
                            reference[step] = await measureStepProto(
                                browser,
                                width,
                                theme,
                                pins,
                                installed ? "pwa" : "web",
                                step,
                                outDir,
                            );
                        fs.writeFileSync(path.join(outDir, `${step}.json`), JSON.stringify(measured, null, 2));
                        const problems = [
                            ...fitProblems(measured, installed, pins),
                            ...stepProblems(measured.geometry, reference[step], pins),
                        ];
                        fitFailures += problems.length;
                        console.log(`${problems.length ? "off " : "ok  "} ${step}`);
                        for (const problem of problems) console.log(`  ${problem}`);
                    }
                    if (PROTO) {
                        const step = `geometry-mac-${width}-${theme}-${pins ? "pins" : "no-pins"}`;
                        reference[step] = await measureStepProto(browser, width, theme, pins, "mac", step, outDir);
                    }
                }
            }
        }
        // Coordinator is the single-pane destination: its header avatar shares the rail's first
        // avatar centre, rather than the list-header centre measured above.
        for (const width of [1440, 1000, 778, 700, 600]) {
            for (const installed of [false, true]) {
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: HEIGHT },
                    now: NOW,
                    theme: "light",
                    installed,
                    url: `${base}/?screen=chats&chat=c-coord&coordinator=1&theme=light&platform=web&${LOOKS}`,
                });
                try {
                    const offset = await page.evaluate(() => {
                        const centre = (selector) => {
                            const rect = document.querySelector(selector).getBoundingClientRect();
                            if (!rect.height) throw new Error(`Invisible avatar: ${selector}`);
                            return rect.top + rect.height / 2;
                        };
                        return (
                            centre(".mj_ChatHeader .mn_ChatAvatar") -
                            centre('.mj_NavRail_entry[data-nav="coordinator"] .mj_NavRail_icon')
                        );
                    });
                    const ok = Math.abs(offset) <= 1;
                    console.log(
                        `${ok ? "ok" : "off"} Coordinator avatar alignment ${width} installed=${installed}: ${offset}px`,
                    );
                    if (!ok) fitFailures++;
                } finally {
                    await context.close();
                }
            }
        }
        for (const width of [1440, 1000]) {
            let sharedAppearance;
            for (const [name, screen] of Object.entries(HISTORY_SCREENS)) {
                const step = `history-${name}-${width}`;
                historySteps.push(step);
                const measured = await measureHistory(browser, base, width, screen);
                app[step] = measured;
                if (PROTO) {
                    const proto = await measureHistory(browser, base, width, screen, true);
                    if (!proto.appearance && name !== "coordinator") {
                        throw new Error(`${step}: prototype history arrows missing`);
                    }
                    if (name === "chats") sharedAppearance = proto.appearance;
                    // Header controls and widths differ between fixtures; freeze the app's own
                    // placement separately from the prototype's shared appearance.
                    reference[step] = {
                        appearance: proto.appearance ?? sharedAppearance,
                        placement: previous[step]?.placement ?? measured.placement,
                    };
                    fs.writeFileSync(path.join(outDir, `${step}--prototype.json`), JSON.stringify(proto, null, 2));
                }
                fs.writeFileSync(path.join(outDir, `${step}.json`), JSON.stringify(measured, null, 2));
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    if (PROTO && flag("--write")) {
        fs.writeFileSync(REFERENCE, `${JSON.stringify(reference, null, 2)}\n`);
        console.log(`rail: wrote ${REFERENCE}`);
    }
    let problems = 0;
    for (const step of [...Object.keys(STEPS), ...historySteps]) {
        const referenceStep = STEPS[step]?.referenceStep ?? step;
        const want = flatten(STEPS[step]?.glyphSizesOnly ? {} : (reference[referenceStep] ?? {}));
        const got = flatten(app[step] ?? {});
        // Reserve one additional 6px gap below each avatar; the prototype ring otherwise overlaps its label.
        if (want["pin.label.shown"]) {
            for (const key of ["pin.height", "pin.pitch", "pin.label.top"]) if (key in want) want[key] += 6;
        }
        const lines = [];
        if (step === "web-1440" || step === "web-1000") {
            // Both glyph types must be present, and sizes must match exactly.
            want["pin.emojiFontSize"] = 15;
            want["pin.letterFontSize"] = 13;
        }
        if (!STEPS[step]?.glyphSizesOnly && !reference[referenceStep]) lines.push("  missing reference");
        for (const [key, w] of Object.entries(want)) {
            // The dark step checks colours only; the layout is the light step's.
            if (STEPS[step]?.colours && !isColour(w)) continue;
            const diff = key in got ? off(key, w, got[key]) : "missing";
            if (diff) lines.push(`  ${key}: ${diff}`);
        }
        problems += lines.length;
        console.log(`${lines.length ? "off " : "ok  "} ${step}${lines.length ? ` (${lines.length})` : ""}`);
        for (const line of lines) console.log(line);
    }
    console.log(`rail: ${problems} measure${problems === 1 ? "" : "s"} off the prototype`);
    console.log(`rail: ${fitFailures} rail geometry/fit failures`);
    if (flag("--strict") && problems + fitFailures > 0) process.exit(1);
}

await main();
