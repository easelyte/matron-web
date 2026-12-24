/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Find in chat and the usage details in the new Chats look, against the design:
 *
 *   - once Find in chat is open, its bar starts exactly where the header ends (the design puts it
 *     under the header, above the summary);
 *   - the usage details (a popover under the gauge at 1280, a bottom sheet from the ⋯ menu at 390)
 *     measure what the design measures: the box (size, position against the gauge or the screen,
 *     radius, border, shadow, padding), each row (height, spacing, type sizes and weights,
 *     colours), the bar, the Compact link and the box vitals block.
 *
 * Each number below is measured from the design (the Chats screen with a chat open; the gauge's
 * popover and the Session status sheet), in both themes. The app omits the desktop popover's
 * account line and Edit pin / See all boxes rows. The phone uses the existing Session status
 * sheet, including its account subtitle and Model and Effort rows (see status-sheet-head.mjs).
 *
 *   node scripts/design/chat-find-usage.mjs        (after `pnpm build:design`)
 *
 * Exits non-zero on any mismatch.
 */

import { chromium } from "@playwright/test";

import { openPage, serve } from "./lib.mjs";

const NOW = Date.parse("2026-06-10T10:42:00Z");
const TOL = 0.5;

/** Colours the design uses in the details, per theme. */
const COLORS = {
    light: {
        surface: "rgb(255, 255, 255)",
        line: "rgb(216, 209, 197)",
        text: "rgb(27, 24, 21)",
        quiet: "rgb(92, 87, 79)",
        accent: "rgb(10, 96, 109)",
        track: "rgb(246, 244, 240)",
        ring: "rgba(27, 24, 21, 0.24)",
        ok: "rgb(10, 122, 47)",
        warn: "rgb(203, 122, 0)",
        sunken: "rgb(230, 228, 222)",
    },
    dark: {
        surface: "rgb(28, 36, 49)",
        line: "rgb(44, 54, 70)",
        text: "rgb(230, 234, 241)",
        quiet: "rgb(175, 184, 198)",
        accent: "rgb(110, 205, 220)",
        track: "rgb(43, 54, 72)",
        ring: "rgba(230, 234, 241, 0.18)",
        ok: "rgb(47, 191, 106)",
        warn: "rgb(255, 194, 51)",
        sunken: "rgb(15, 20, 28)",
    },
};

/** Rows in the order the design lists them: name, percent, which fill colour, the Compact link. */
const ROWS = [
    { name: "Context", pct: 41, fill: "ok", compact: true, value: /^41% · 410k\/1m$/ },
    { name: "Week", pct: 63, fill: "warn", value: /^63% · resets \S/ },
    { name: "Fable", pct: 18, fill: "ok", value: /^18% · resets \S/ },
    { name: "CPU", pct: 34, fill: "ok", vitals: true, value: /^34%$/ },
    { name: "RAM", pct: 62, fill: "warn", vitals: true, value: /^62%$/ },
];

/** The design's numbers for each form, measured from the box's own top-left corner. */
const DESIGN = {
    popover: {
        width: 360,
        radius: "12px",
        border: 1,
        shadow: "0px 14px 40px",
        shadowColor: [0, 0, 0, 0.267],
        // Right edge on the gauge's right edge, below the header row.
        rightOfGauge: 0,
        belowGauge: 15,
        // Where the first row starts: the design's 35.8 minus its account line (16.8 + 8 gap).
        firstRowY: 11,
        rowX: 17,
        compactRight: 17,
    },
    sheet: {
        width: 390,
        radius: "16px 16px 0px 0px",
        shadow: "0px 16px 50px",
        shadowColor: [0, 0, 0, 0.4],
        padding: "0px 0px 34px",
        grab: { x: 177, y: 6, w: 36, h: 5, radius: "3px" },
        // Type roles: the phone sheet title is 15/19.5, so the head is 52 tall.
        head: { y: 15, h: 52 },
        title: { x: 16 },
        close: { rightInset: 16, size: 32 },
        // Two model/effort rows and their bottom border, then the meter body's inset.
        modelEffortHeight: 89,
        firstRowFromModelEffort: 12,
        rowX: 18,
        compactRight: 18,
    },
    row: { height: 30, pitch: 40, headHeight: 18, trackHeight: 8, trackRadius: "4px", fontSize: "13px" },
    compact: { fontSize: "12px", fontWeight: "500", width: 68, height: 18 },
    vitals: {
        titleFontSize: "11px",
        titleWeight: "500",
        titleLetterSpacing: 0.55,
        // From the end of the last limit row down to the title, and from the title down to the first bar.
        titleBelowRows: 21,
        rowBelowTitle: 25.39,
    },
};

const failures = [];
let checked = 0;

function parseColor(text) {
    const srgb = text.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);
    if (srgb) return [...srgb.slice(1, 4).map((v) => Math.round(v * 255)), srgb[4] === undefined ? 1 : +srgb[4]];
    const rgb = text.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/);
    if (rgb) return [+rgb[1], +rgb[2], +rgb[3], rgb[4] === undefined ? 1 : +rgb[4]];
    return null;
}

function sameColor(got, want) {
    const a = parseColor(got);
    const b = Array.isArray(want) ? want : parseColor(want);
    return Boolean(a && b) && a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= 1) && Math.abs(a[3] - b[3]) <= 0.01;
}

function check(name, ok, got, want) {
    checked += 1;
    if (!ok) failures.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

const near = (name, got, want) => check(name, Math.abs(got - want) <= TOL, Math.round(got * 100) / 100, want);
const equal = (name, got, want) => check(name, got === want, got, want);
const colour = (name, got, want) => check(name, sameColor(got, want), got, want);

/** The numbers measured in the page for an open usage popover or sheet. */
function measureUsage(phone) {
    const root = document.querySelector(".mn_UsagePopover");
    if (!root) return null;
    const box = root.getBoundingClientRect();
    const rel = (element) => {
        const r = element.getBoundingClientRect();
        const cs = getComputedStyle(element);
        return {
            x: r.x - box.x,
            y: r.y - box.y,
            right: r.right - box.x,
            w: r.width,
            h: r.height,
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            color: cs.color,
            background: cs.backgroundColor,
            letterSpacing: cs.letterSpacing,
            textTransform: cs.textTransform,
            radius: cs.borderRadius,
            shadow: cs.boxShadow,
        };
    };
    const rootStyle = getComputedStyle(root);
    const gauge = document.querySelector(".mn_UsageGauge_trigger")?.getBoundingClientRect();
    const rows = [...root.querySelectorAll(".mn_UsageDetail")].map((row) => ({
        row: rel(row),
        head: rel(row.querySelector(".mn_UsageDetail_head")),
        name: rel(row.querySelector("b")),
        nameText: row.querySelector("b").textContent,
        value: rel(row.querySelector(".mn_UsageDetail_value")),
        valueText: row.querySelector(".mn_UsageDetail_value").textContent,
        track: rel(row.querySelector(".mn_UsageDetail_track")),
        fill: rel(row.querySelector(".mn_UsageDetail_fill")),
        compact: row.querySelector(".mn_UsageDetail_compact")
            ? rel(row.querySelector(".mn_UsageDetail_compact"))
            : null,
    }));
    const title = root.querySelector(".mn_UsagePanel_vitalsTitle");
    const vitals = root.querySelector(".mn_UsagePanel_vitals");
    const sheetHead = root.querySelector(".mn_UsagePanel_sheetHead");
    return {
        box: { ...rel(root), border: parseFloat(rootStyle.borderTopWidth), padding: rootStyle.padding },
        viewport: { w: innerWidth, h: innerHeight },
        gauge: gauge && { right: gauge.right, bottom: gauge.bottom },
        boxEdges: { right: box.right, top: box.top, bottom: box.bottom, left: box.left },
        rows,
        title: title && rel(title),
        vitalsBorder: vitals && {
            width: getComputedStyle(vitals).borderTopWidth,
            color: getComputedStyle(vitals).borderTopColor,
        },
        phone: phone
            ? {
                  grab: rel(root.querySelector(".mn_UsagePanel_grab")),
                  head: rel(sheetHead),
                  title: rel(sheetHead.querySelector("b")),
                  close: rel(sheetHead.querySelector("button")),
                  modelEffort: rel(root.querySelector(".mn_SessionStatusRows")),
              }
            : null,
    };
}

function checkUsage(label, m, theme, phone) {
    const c = COLORS[theme];
    const d = phone ? DESIGN.sheet : DESIGN.popover;
    if (!m) {
        check(`${label} usage details open`, false, "missing", "present");
        return;
    }
    near(`${label} box width`, m.box.w, d.width);
    equal(`${label} box radius`, m.box.radius, d.radius);
    check(`${label} box shadow`, m.box.shadow.includes(d.shadow), m.box.shadow, d.shadow);
    const shadowColour = m.box.shadow.match(/rgba?\([^)]*\)/g)?.at(-1);
    check(
        `${label} box shadow colour`,
        Boolean(shadowColour) && sameColor(shadowColour, d.shadowColor),
        shadowColour,
        d.shadowColor,
    );
    colour(`${label} box background`, m.box.background, c.surface);
    colour(`${label} box text colour`, m.box.color, c.text);
    equal(`${label} box type size`, m.box.fontSize, DESIGN.row.fontSize);
    if (phone) {
        equal(`${label} box padding`, m.box.padding, d.padding);
        near(`${label} sheet left edge`, m.boxEdges.left, 0);
        near(`${label} sheet bottom edge`, m.boxEdges.bottom, m.viewport.h);
        const p = m.phone;
        near(`${label} grab x`, p.grab.x, d.grab.x);
        near(`${label} grab y`, p.grab.y, d.grab.y);
        near(`${label} grab width`, p.grab.w, d.grab.w);
        near(`${label} grab height`, p.grab.h, d.grab.h);
        equal(`${label} grab radius`, p.grab.radius, d.grab.radius);
        colour(`${label} grab colour`, p.grab.background, c.line);
        near(`${label} head y`, p.head.y, d.head.y);
        near(`${label} head height`, p.head.h, d.head.h);
        colour(`${label} head background`, p.head.background, c.surface);
        near(`${label} head title x`, p.title.x, d.title.x);
        equal(`${label} head title weight`, p.title.fontWeight, "600");
        // The phone sheet title follows the shared sheet-title style (design:sheet-titles), not the row size.
        equal(`${label} head title size`, p.title.fontSize, "15px");
        near(`${label} close size`, p.close.w, d.close.size);
        near(`${label} close height`, p.close.h, d.close.size);
        near(`${label} close right inset`, m.box.w - p.close.right, d.close.rightInset);
        equal(`${label} close radius`, p.close.radius, "50%");
        colour(`${label} close colour`, p.close.color, c.quiet);
        colour(`${label} close background`, p.close.background, c.sunken);
        near(`${label} Model and Effort directly below head`, p.modelEffort.y, p.head.y + p.head.h);
        near(`${label} Model and Effort height`, p.modelEffort.h, d.modelEffortHeight);
        near(
            `${label} first row below Model and Effort`,
            m.rows[0].row.y - (p.modelEffort.y + p.modelEffort.h),
            d.firstRowFromModelEffort,
        );
    } else {
        near(`${label} box border`, m.box.border, d.border);
        near(`${label} right edge against gauge`, m.boxEdges.right - m.gauge.right, d.rightOfGauge);
        near(`${label} top below gauge`, m.boxEdges.top - m.gauge.bottom, d.belowGauge);
        near(`${label} first row y`, m.rows[0].row.y, d.firstRowY);
    }
    equal(`${label} row count`, m.rows.length, ROWS.length);
    m.rows.forEach((row, index) => {
        const want = ROWS[index];
        if (!want) return;
        const at = `${label} ${want.name}`;
        equal(`${at} name`, row.nameText, want.name);
        check(`${at} value`, want.value.test(row.valueText), row.valueText, String(want.value));
        near(`${at} x`, row.row.x, d.rowX);
        near(
            `${at} width`,
            row.row.w,
            m.box.w - m.box.border * 2 - 2 * (d.rowX - m.box.border) + (phone ? m.box.border * 2 : 0),
        );
        near(`${at} height`, row.row.h, DESIGN.row.height);
        near(`${at} head height`, row.head.h, DESIGN.row.headHeight);
        if (index > 0 && ROWS[index - 1].vitals === want.vitals) {
            near(`${at} pitch`, row.row.y - m.rows[index - 1].row.y, DESIGN.row.pitch);
        }
        equal(`${at} name size`, row.name.fontSize, DESIGN.row.fontSize);
        equal(`${at} name weight`, row.name.fontWeight, "600");
        colour(`${at} name colour`, row.name.color, c.text);
        equal(`${at} value size`, row.value.fontSize, DESIGN.row.fontSize);
        equal(`${at} value weight`, row.value.fontWeight, "400");
        colour(`${at} value colour`, row.value.color, c.quiet);
        near(
            `${at} value right edge`,
            m.box.w - row.value.right - (row.compact ? DESIGN.compact.width + 10 : 0),
            d.compactRight,
        );
        near(`${at} bar height`, row.track.h, DESIGN.row.trackHeight);
        near(`${at} bar width`, row.track.w, row.row.w);
        near(`${at} bar y`, row.track.y - row.row.y, 22);
        equal(`${at} bar radius`, row.track.radius, DESIGN.row.trackRadius);
        colour(`${at} bar track`, row.track.background, c.track);
        check(
            `${at} bar ring`,
            row.track.shadow.includes("inset") &&
                sameColor(row.track.shadow.match(/(?:rgba?|color)\([^)]*\)/)?.[0] ?? "", parseColor(c.ring)),
            row.track.shadow,
            c.ring,
        );
        near(`${at} fill width`, row.fill.w, (row.track.w * want.pct) / 100);
        colour(`${at} fill colour`, row.fill.background, c[want.fill]);
        if (want.compact) {
            check(`${at} Compact link`, Boolean(row.compact), null, "present");
            if (row.compact) {
                equal(`${at} Compact size`, row.compact.fontSize, DESIGN.compact.fontSize);
                equal(`${at} Compact weight`, row.compact.fontWeight, DESIGN.compact.fontWeight);
                colour(`${at} Compact colour`, row.compact.color, c.accent);
                near(`${at} Compact width`, row.compact.w, DESIGN.compact.width);
                near(`${at} Compact height`, row.compact.h, DESIGN.compact.height);
                near(`${at} Compact right inset`, m.box.w - row.compact.right, d.compactRight);
            }
        } else {
            check(`${at} no Compact link`, !row.compact, "present", "absent");
        }
    });
    const t = m.title;
    check(`${label} vitals title`, Boolean(t), null, "present");
    if (t) {
        equal(`${label} vitals title size`, t.fontSize, DESIGN.vitals.titleFontSize);
        equal(`${label} vitals title weight`, t.fontWeight, DESIGN.vitals.titleWeight);
        equal(`${label} vitals title case`, t.textTransform, "uppercase");
        near(`${label} vitals title tracking`, parseFloat(t.letterSpacing), DESIGN.vitals.titleLetterSpacing);
        colour(`${label} vitals title colour`, t.color, c.quiet);
        const lastLimit = m.rows[2].row;
        near(`${label} vitals title below limits`, t.y - (lastLimit.y + lastLimit.h), DESIGN.vitals.titleBelowRows);
        near(`${label} first vitals bar below title`, m.rows[3].row.y - t.y, DESIGN.vitals.rowBelowTitle);
        near(`${label} vitals rule`, parseFloat(m.vitalsBorder.width), 1);
        colour(`${label} vitals rule colour`, m.vitalsBorder.color, c.line);
    }
}

const { server, base } = await serve();
const browser = await chromium.launch();

for (const width of [1280, 390])
    for (const theme of ["light", "dark"]) {
        const phone = width < 700;
        const label = `${width} ${theme}`;
        const { page } = await openPage(browser, {
            viewport: { width, height: 860 },
            now: NOW,
            theme,
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&theme=${theme}`,
        });
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        await page.waitForSelector(".mj_ChatView_messagePanel");

        // Find in chat: the bar starts where the header ends.
        await page.click('.mj_ChatHeader [aria-label="Search in chat"]');
        await page.waitForSelector(".mj_FindInChat");
        const find = await page.evaluate(() => ({
            headerBottom: document.querySelector(".mj_ChatHeader").getBoundingClientRect().bottom,
            findTop: document.querySelector(".mj_FindInChat").getBoundingClientRect().top,
        }));
        near(`${label} find bar top against header bottom`, find.findTop - find.headerBottom, 0);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".mj_FindInChat", { state: "detached" }).catch(() => undefined);

        // Usage details: the gauge's popover, or the ⋯ menu's Usage on a phone.
        if (phone) {
            await page.click('.mj_ChatHeader [aria-label="Conversation actions"]');
            await page.click('[role="menuitem"]:has-text("Session status")');
        } else {
            await page.click('.mj_ChatHeader [aria-label="Session status"]');
        }
        await page.waitForSelector(".mn_UsagePopover", { timeout: 3000 }).catch(() => undefined);
        await page.waitForTimeout(150);
        checkUsage(label, await page.evaluate(measureUsage, phone), theme, phone);
        await page.close();
    }

// With the Chats sidebar open, the gauge can be less than a popover-width from the pane edge.
const { page: narrowPage } = await openPage(browser, {
    viewport: { width: 900, height: 700 },
    now: NOW,
    theme: "light",
    url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&usage=1&boxUsage=1&menu-notifications=1`,
});
const narrowHeader = narrowPage.locator(".mj_ChatHeader");
async function checkClamped(trigger, panel) {
    const m = await narrowHeader.locator(panel).evaluate((element, trigger) => {
        const header = element.closest(".mj_ChatHeader");
        const pane = header.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        const anchor = header.querySelector(trigger).getBoundingClientRect();
        const left = Math.max(0, pane.left) + 8;
        const right = Math.min(innerWidth, pane.right) - 8;
        return {
            left: bounds.left,
            right: bounds.right,
            top: bounds.top,
            bottom: bounds.bottom,
            expectedLeft: Math.max(left, Math.min(anchor.right, right) - bounds.width),
            visible: element.contains(document.elementFromPoint(bounds.left + 8, bounds.top + 8)),
            fits: bounds.left >= left - 0.5 && bounds.right <= right + 0.5 && bounds.bottom <= innerHeight,
            noOverflow: element.scrollWidth <= element.clientWidth,
        };
    }, trigger);
    const label = `narrow header ${trigger}`;
    near(`${label} clamped to anchor/pane`, m.left, m.expectedLeft);
    equal(`${label} fits`, m.fits, true);
    equal(`${label} hit test`, m.visible, true);
    equal(`${label} no horizontal overflow`, m.noOverflow, true);
}
const gauge = '[aria-label="Session status"]';
await narrowHeader.locator(gauge).click();
await checkClamped(gauge, ".mn_UsagePopover");
equal(
    "both account meters in the narrow popover",
    await narrowHeader.locator('[role="progressbar"][aria-label="Codex Weekly"]').count(),
    1,
);
await narrowPage.setViewportSize({ width: 800, height: 700 });
await narrowPage.waitForFunction(
    () =>
        document.querySelector(".mn_UsagePopover")?.getBoundingClientRect().left >=
        document.querySelector(".mj_ChatHeader").getBoundingClientRect().left,
);
await checkClamped(gauge, ".mn_UsagePopover");
await narrowPage.keyboard.press("Escape");
await narrowPage.mouse.move(0, 0);
// The mission chip is the row's lowest priority: at this width it has moved into ⋯.
equal("mission chip moved out of the narrow row", await narrowHeader.locator(".mj_MissionChip").isHidden(), true);
for (const trigger of ['[aria-label="Conversation actions"]']) {
    await narrowHeader.locator(trigger).click();
    await checkClamped(trigger, ".mj_HeaderMenu");
    equal(
        "the moved mission is in ⋯",
        await narrowHeader.getByRole("menuitem", { name: /^Mission .+ · Ship 0\.14 to the beta testers$/ }).count(),
        1,
    );
    await narrowPage.keyboard.press("Escape");
}
for (const [name, panel] of [
    ["Rooms · 2", ".mj_RoomsMenu"],
    ["Notifications", ".mj_NotifyMenu"],
]) {
    const more = '[aria-label="Conversation actions"]';
    await narrowHeader.locator(more).click();
    await narrowHeader.getByRole("menuitem", { name, exact: true }).click();
    await checkClamped(more, panel);
    await narrowPage.keyboard.press("Escape");
}
await narrowPage.close();

await browser.close();
server.close();

if (failures.length > 0) {
    console.error(`${failures.length} of ${checked} checks failed:`);
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
}
console.log(`chat find and usage: ${checked} checks pass (1280 and 390, light and dark; narrow header clamping)`);
