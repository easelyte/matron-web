/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One search field. Opens every screen and sheet that has one, at 390 and 1440, with a finger and
 * with a mouse, reads it light and dark, and checks:
 *
 *   surface    the card fill (white in light), a 1 px hairline, 11 round; no shadow, no blur
 *   size       44 high on a phone, 40 on a desktop (find in chat keeps its header bar's 28), a 15 px
 *              glyph, and 16 text wherever focusing could zoom the page (a phone's width, or touch)
 *   contrast   the hairline 1.5:1 against what the field sits on (page, white sheet, header bar),
 *              the placeholder 4.5:1 on the fill
 *   fade       the Search page's filter chips fade at a clipped edge, and only there
 *
 *   node scripts/design/search-field.mjs [--shots dir]   (after `pnpm build:design`)
 *
 * Prints the problems and exits non-zero when any is found.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

const argv = process.argv.slice(2);
const SHOTS = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : undefined;
const NOW = Date.parse("2026-06-10T10:42:00Z");
const LOOKS = "for-you shell settings memories search mission projects chats tasks"
    .split(" ")
    .map((name) => `look.${name}=new`)
    .join("&");

const phone = (page) => page.viewportSize().width < 600;
const tabBar = (page) => page.locator('[data-testid="shell-tab-bar"]');
const fromMore = async (page, label) => {
    await tabBar(page).getByRole("button", { name: /^More/ }).click();
    await page.locator(".mn_ShellMore_row", { hasText: label }).first().click();
};
const settings = (page) => (phone(page) ? fromMore(page, "Settings") : page.locator(".mj_NavRail_settings").click());
const settingsGroup = async (page, group) => {
    await settings(page);
    await page.locator(`.mn_SetNav_item[data-group="${group}"]`).click();
};
const overflow = async (page, item) => {
    await page.locator(".mj_HeaderOverflowTrigger").click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
};
const openIfShown = async (locator) => {
    if (await locator.isVisible()) await locator.click();
};
const FOR_YOU = "screen=for-you&state=list&view=list";

/** Each screen: how the harness opens it, how to reach the field, and the field's own box. */
const FIELDS = {
    chats: { params: "screen=chats&list=1", box: ".mj_ConversationSearch_field" },
    docs: { params: "screen=docs", box: ".mn_DocsList .mj_ConversationSearch_field" },
    "for-you": {
        params: FOR_YOU,
        go: async (page) => {
            await page.locator(".mn_FyRows").waitFor();
            await openIfShown(page.locator(".mn_FySearchToggle"));
        },
        box: ".mn_FySearch .mn_SearchCapsule_box",
    },
    memories: {
        params: `${FOR_YOU}&memories=demo`,
        go: async (page) => {
            if (phone(page)) await fromMore(page, "Memories");
            else await page.locator(".mj_NavRail").getByText("Memories", { exact: true }).first().click();
            await page.locator(".mn_Memories").waitFor();
            await openIfShown(page.getByRole("button", { name: "Search memories" }));
        },
        box: ".mn_MemSearch .mn_SearchCapsule_box",
    },
    projects: {
        params: "screen=projects",
        go: async (page) => {
            await page.locator(".mn_PxHost[data-layout] :is(.mn_PxCard, .mn_PxRow)").first().waitFor();
            await openIfShown(page.getByRole("button", { name: "Choose a page" }));
            await page
                .locator(".mn_PxSheet .mn_PxNav, .mn_PxSide .mn_PxNav")
                .filter({ hasText: "All projects" })
                .first()
                .click();
        },
        box: ".mn_PxFilter_field",
    },
    settings: { params: FOR_YOU, go: settings, box: ".mn_Settings .mn_SearchCapsule_box" },
    integrations: {
        params: "screen=chats&list=1&settings-screen=1&integrations=search",
        go: async (page) => {
            if (!phone(page)) return settingsGroup(page, "integrations");
            await tabBar(page).getByRole("button", { name: /^More/ }).click();
            await page.locator('.mn_ShellMore_row[data-nav="integrations"]').click();
        },
        box: ".mn_Integrations .mn_SearchCapsule_box",
    },
    search: {
        params: `${FOR_YOU}&search=demo`,
        go: async (page) => {
            await page.locator(".mn_FyRows").waitFor();
            if (phone(page)) await page.locator(".mn_ShellSearch:visible").first().click();
            else await page.keyboard.press("Control+k");
        },
        box: ".mn_Search .mn_SearchCapsule_box",
    },
    "find-in-chat": {
        params: "screen=chats&status=1&usage=1&find=1",
        go: (page) => page.locator('.mj_ChatHeader [aria-label="Search in chat"]').click(),
        box: ".mj_FindInChat_input",
    },
    "coordinator-chooser": {
        params: "screen=chats&list=1&people-settings=list&sheet-titles=1",
        go: async (page) => {
            await settingsGroup(page, "coordinator");
            await page
                .locator('[data-setting="coordinator"]')
                .getByRole("button", { name: /Choose…|Change…/ })
                .click();
        },
        box: ".mn_Cs .mn_SearchCapsule_box",
    },
    "move-pin": {
        params: "screen=chats&chat=c-desk",
        go: (page) => overflow(page, "Move Pin…"),
        box: ".mn_PinSheet .mn_SearchCapsule_box",
    },
    "emoji-search": {
        params: "screen=chats&chat=c-desk",
        go: async (page) => {
            await overflow(page, "Edit Pin…");
            const field = page.locator(".mn_PinSheet .mn_SearchCapsule_box");
            const picker = page.locator(".mn_PinSheet [class*=PinPicker] button").first();
            await field.or(picker).first().waitFor();
            if (!(await field.count())) await picker.click();
        },
        box: ".mn_PinSheet .mn_SearchCapsule_box",
    },
    "share-contacts": {
        params: "screen=chats&share-fixture=empty",
        go: async (page) => {
            await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
            await page.getByRole("menuitem", { name: "Share", exact: true }).click();
        },
        box: '.mn_ShareSheet input[aria-label="Search contacts"]',
    },
    "doc-share-contacts": {
        params: "screen=chats&docs-share=owner",
        go: async (page) => {
            await page.locator(".mn_DocCard").first().click();
            await page.getByRole("button", { name: "Share", exact: true }).first().click();
        },
        box: ".mn_DocShare_picker .mn_SearchCapsule_box",
    },
    "comment-chat-picker": {
        params: "screen=chats&docs-share=received-card",
        go: async (page) => {
            await page.getByRole("button", { name: "Alex commented on Packing plan" }).click();
            await page.getByRole("button", { name: "Ask your agent", exact: true }).click();
        },
        box: ".mn_DocShare_picker input",
    },
};

/** The field as drawn, what it should be drawn with, and its two contrasts. */
function measure(box) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (colour) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
    };
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const luminance = (colour) =>
        colour
            .slice(0, 3)
            .map((v) => v / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => {
        const [high, low] = [luminance(a), luminance(b)].sort((m, n) => n - m);
        return (high + 0.05) / (low + 0.05);
    };
    const same = (a) => a.join(",");
    const token = (value) => {
        const probe = document.createElement("i");
        probe.style.color = value;
        box.parentElement.append(probe);
        const colour = rgba(getComputedStyle(probe).color);
        probe.remove();
        return colour;
    };
    const under = [];
    for (let el = box.parentElement; el; el = el.parentElement)
        under.unshift(rgba(getComputedStyle(el).backgroundColor));
    const ground = under.reduce((low, top) => over(top, low), [255, 255, 255, 1]);
    const style = getComputedStyle(box);
    const input = box.matches("input") ? box : box.querySelector("input");
    const icon = box.querySelector("svg");
    const fill = over(rgba(style.backgroundColor), ground);
    const line = over(rgba(style.borderTopColor), ground);
    const placeholder = rgba(getComputedStyle(input, "::placeholder").color);
    return {
        height: box.getBoundingClientRect().height,
        radius: style.borderTopLeftRadius,
        border: style.borderTopWidth,
        fill: same(fill),
        wantFill: same(token("var(--matron-surface-card)")),
        line: same(line),
        wantLine: same(token("color-mix(in srgb, var(--matron-text-tertiary) 36%, var(--matron-surface-page))")),
        ink: same(placeholder),
        wantInk: same(token("var(--matron-text-tertiary)")),
        shadow: style.boxShadow,
        blur: style.backdropFilter || "none",
        text: getComputedStyle(input).fontSize,
        icon: icon ? icon.getBoundingClientRect().width : null,
        lineContrast: ratio(line, ground),
        textContrast: ratio(over(placeholder, fill), fill),
    };
}

function judge(name, width, touch, m) {
    const narrow = width < 600;
    const find = name === "find-in-chat";
    // Find in chat keeps the prototype's 13 in a narrow window that has a mouse (nothing zooms).
    const text = touch || (narrow && !find) ? "16px" : "13px";
    const want = {
        height: narrow ? 44 : find ? 28 : 40,
        radius: "11px",
        border: "1px",
        fill: m.wantFill,
        line: m.wantLine,
        ink: m.wantInk,
        shadow: "none",
        blur: "none",
        text,
        icon: m.icon === null ? null : 15,
    };
    const problems = Object.entries(want)
        .filter(([key, value]) => m[key] !== value)
        .map(([key, value]) => `${key} ${m[key]}, want ${value}`);
    // 1.45: "about 1.5"; the darkest ground is the header's find bar.
    if (m.lineContrast < 1.45) problems.push(`hairline ${m.lineContrast.toFixed(2)}:1`);
    if (m.textContrast < 4.5) problems.push(`placeholder ${m.textContrast.toFixed(2)}:1`);
    return problems;
}

/** The Search page's chips: a fade where the row scrolls on, none where it ends. */
function chips() {
    const row = document.querySelector(".mn_Search_chips");
    const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    const mask = getComputedStyle(row).maskImage;
    return end === (mask !== "none") ? undefined : `chips ${end ? "clipped with no fade" : "fit but fade"}`;
}

async function check(browser, base, [name, field], width, touch) {
    const at = `${name} ${width} ${touch ? "touch" : "mouse"}`;
    const { context, page, errors } = await openPage(browser, {
        viewport: { width, height: width < 600 ? 844 : 900 },
        device: { hasTouch: touch },
        theme: "light",
        now: NOW,
        url: `${base}/?${field.params}&${LOOKS}&theme=light`,
    });
    const problems = [];
    try {
        page.setDefaultTimeout(15_000);
        await field.go?.(page);
        const box = page.locator(field.box).first();
        await box.waitFor();
        for (const theme of ["light", "dark"]) {
            await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
            await page.mouse.move(0, 0);
            await page.evaluate(() => document.activeElement?.blur());
            // Longer than the field's own colour transition.
            await page.waitForTimeout(250);
            problems.push(...judge(name, width, touch, await box.evaluate(measure)).map((p) => `${theme}: ${p}`));
            if (name === "search") {
                const fade = await page.evaluate(chips);
                if (fade) problems.push(`${theme}: ${fade}`);
            }
            if (SHOTS && touch === width < 600)
                await page.screenshot({ path: path.join(SHOTS, `${name}-${width}-${theme}.png`) });
        }
        problems.push(...errors);
    } catch (error) {
        problems.push(String(error).split("\n")[0]);
    } finally {
        await context.close();
    }
    return problems.map((problem) => `${at} ${problem}`);
}

ensureDesign();
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const queue = Object.entries(FIELDS).flatMap((field) =>
    [390, 1440].flatMap((width) => [true, false].map((touch) => [field, width, touch])),
);
const total = queue.length;
const problems = [];
try {
    // Four pages at a time keeps the run under a minute.
    await Promise.all(
        Array.from({ length: 4 }, async () => {
            for (let job = queue.shift(); job; job = queue.shift())
                problems.push(...(await check(browser, base, ...job)));
        }),
    );
} finally {
    await browser.close();
    server.close();
}
if (problems.length) {
    console.log(`search-field: ${problems.length} problem(s)`);
    for (const problem of problems.sort()) console.log(`  ${problem}`);
    process.exit(1);
}
console.log(`search-field: ${Object.keys(FIELDS).length} fields, ${total} pages, light and dark: ok`);
