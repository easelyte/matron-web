/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const look = "&look.shell=new&look.chats=new&look.for-you=new";
const detail = "screen=for-you&state=detail-question&platform=iphone";
const panel = "screen=chats&itemPanel=1";
const reply = "screen=chats&replyCards=actions";
const action = ".mj_TrackerAction";
let checks = 0;
let minimumContrast = Infinity;

async function style(button, state, { hover = true } = {}) {
    await button.waitFor({ timeout: 8000 });
    const read = (expected, strength) =>
        button.evaluate(
            (el, { expected, strength }) => {
                const css = getComputedStyle(el);
                const accent = css.getPropertyValue("--matron-accent-fill").trim();
                const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
                function pixels(color) {
                    context.clearRect(0, 0, 1, 1);
                    context.fillStyle = color;
                    context.fillRect(0, 0, 1, 1);
                    return [...context.getImageData(0, 0, 1, 1).data];
                }
                const tint = `color-mix(in srgb, ${accent} ${strength}%, transparent)`;
                const bg = pixels(css.backgroundColor);
                const solid = pixels(accent);
                const same = (a, b) => a.every((channel, i) => channel === b[i]);
                if (expected === "solid") {
                    return { solid: same(bg, solid), shadow: css.boxShadow };
                }
                if (expected === "outline") {
                    return {
                        solid: same(bg, solid),
                        shadow: css.boxShadow,
                        outlined:
                            css.borderTopWidth === "1px" &&
                            css.borderTopStyle === "solid" &&
                            pixels(css.borderTopColor)[3] > 0,
                    };
                }
                const layers = [bg];
                for (let parent = el.parentElement; parent && layers.at(-1)[3] !== 255; parent = parent.parentElement) {
                    layers.push(pixels(getComputedStyle(parent).backgroundColor));
                }
                const surface = layers.reduceRight(
                    (under, [r, g, b, a]) => [r, g, b].map((channel, i) => (channel * a + under[i] * (255 - a)) / 255),
                    pixels(css.getPropertyValue("--matron-surface-page")).slice(0, 3),
                );
                const luminance = (rgb) =>
                    rgb.slice(0, 3).reduce((sum, channel, i) => {
                        const v = channel / 255;
                        return (
                            sum +
                            [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
                        );
                    }, 0);
                const label = pixels(css.color);
                const levels = [luminance(surface), luminance(label)];
                return {
                    tint: same(bg, pixels(tint)),
                    label: same(label, solid),
                    borderColor: same(pixels(css.borderTopColor), solid),
                    border: css.borderTopWidth,
                    shadow: css.boxShadow,
                    weight: css.fontWeight,
                    contrast: (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05),
                };
            },
            { expected, strength },
        );
    if (state === "recommended") {
        const assertTint = async (strength) => {
            const css = await read(state, strength);
            const label = `${strength}% tint for ${await button.innerText()} on ${button.page().url()}`;
            assert.ok(css.tint && css.label && css.borderColor, `${label}: ${JSON.stringify(css)}`);
            assert.equal(css.border, "1px", label);
            assert.match(css.shadow, /0px 0px 0px 1px inset/, label);
            assert.equal(css.weight, "600", label);
            assert.ok(css.contrast >= 4.5, `${label}: ${css.contrast.toFixed(2)}:1`);
            minimumContrast = Math.min(minimumContrast, css.contrast);
            checks += 5;
        };
        await assertTint(14);
        if (hover) {
            await button.hover();
            await assertTint(22);
            await button.page().mouse.move(0, 0);
        }
        const shifts = await button.evaluate((el) => {
            const box = () => [...el.parentElement.children].map((sibling) => sibling.getBoundingClientRect().toJSON());
            const before = box();
            const classes = el.className;
            if (el.classList.contains("mn_PillButton_recommended")) {
                el.classList.replace("mn_PillButton_recommended", "mn_PillButton_outline");
            } else {
                el.classList.remove("mj_ReplyCard_recommended", "mj_TrackerAction_recommended");
            }
            const after = box();
            el.className = classes;
            return after.map((rect, i) =>
                Math.max(...["x", "y", "width", "height"].map((key) => Math.abs(rect[key] - before[i][key]))),
            );
        });
        assert.ok(
            shifts.every((shift) => shift === 0),
            `answer layout shifted: ${shifts}`,
        );
        checks++;
    } else {
        const css = await read(state, 14);
        assert.equal(css.solid, state === "solid", await button.innerText());
        assert.equal(css.shadow, "none");
        if (state === "outline") assert.ok(css.outlined);
        checks += state === "outline" ? 3 : 2;
    }
}

async function visit(theme, width, query, run, itemNumber, overrides) {
    const { context, page } = await openPage(browser, {
        viewport: { width, height: 844 },
        device: width === 390 ? { hasTouch: true } : undefined,
        theme,
        now: "2026-12-03T09:41:00Z",
        url: `${base}/?${query}${look}&theme=${theme}`,
        prepare:
            itemNumber &&
            ((page) =>
                page.route("**/state-detail-question.json", async (route) => {
                    const response = await route.fetch();
                    const data = await response.json();
                    await route.fulfill({ json: { ...data, selected_id: itemNumber, overrides } });
                })),
    });
    try {
        await run(page);
    } finally {
        await context.close();
    }
}

try {
    for (const theme of ["light", "dark"]) {
        await visit(
            theme,
            390,
            detail,
            async (page) => {
                const buttons = page.locator(`.mn_FyDetail .mj_TrackerItemActions ${action}`);
                await style(buttons.getByText("Update now", { exact: true }), "recommended", { hover: false });
                await style(buttons.getByText("Not yet", { exact: true }), "outline");
            },
            102,
        );
        await visit(
            theme,
            390,
            detail,
            async (page) => {
                const buttons = page.locator(`.mn_FyDetail .mj_TrackerItemActions ${action}`);
                await style(buttons.getByText("Update now", { exact: true }), "outline");
                await style(buttons.getByText("Not yet", { exact: true }), "outline");
            },
            102,
            [{ item_id: 102, recommended_index: null }],
        );
        await visit(
            theme,
            390,
            detail,
            (page) =>
                style(
                    page.locator(".mj_TrackerConsent").getByRole("button", { name: "Approve", exact: true }),
                    "solid",
                ),
            101,
        );
        await visit(
            theme,
            390,
            detail,
            (page) => style(page.locator(".mn_FyDetail").getByRole("button", { name: "Seen", exact: true }), "solid"),
            105,
        );
        await visit(theme, 1440, panel + "&recommend=1&chosen=1", async (page) => {
            await page.locator('a[href="matron://item/21"]').first().click();
            const buttons = page.locator(`.mn_ItemPreview .mj_TrackerComment_agent ${action}`);
            const chosen = buttons.getByText("Approve", { exact: true });
            await style(chosen, "solid");
            assert.equal(await chosen.getAttribute("aria-pressed"), "true");
            assert.ok(await chosen.isDisabled());
            checks += 2;
            await style(buttons.getByText("Wait", { exact: true }), "outline");
        });
        for (const width of [390, 1050, 1440]) {
            await visit(theme, width, panel + "&recommend=1", async (page) => {
                await page.locator('a[href="matron://item/21"]').first().click();
                const buttons = page.locator(`.mn_ItemPreview .mj_TrackerComment_agent ${action}`);
                await style(buttons.getByText("Approve", { exact: true }), "recommended", { hover: width !== 390 });
                await style(buttons.getByText("Wait", { exact: true }), "outline");
            });
        }
        await visit(theme, 1440, reply, async (page) => {
            const card = page.locator(".mj_ReplyCard");
            for (const name of ["Approve", "Wait"]) await style(card.getByRole("button", { name }), "outline");
        });
        await visit(theme, 1440, reply + "&recommend=1", async (page) => {
            await style(page.locator(".mj_ReplyCard").getByRole("button", { name: "Approve" }), "recommended");
        });
        await visit(theme, 390, "screen=for-you&state=list&platform=iphone", async (page) => {
            await style(page.locator('[data-num="102"] .mn_PillButton'), "recommended", { hover: false });
            for (const num of [101, 105]) {
                await style(page.locator(`[data-num="${num}"] .mn_PillButton`), "solid");
            }
        });
        await visit(theme, 390, "screen=for-you&state=no-recommendation&platform=iphone", async (page) => {
            await style(page.locator('[data-num="106"] .mn_PillButton'), "outline");
        });
        await visit(theme, 1440, "screen=chats&look.tasks=new&tasks=1&taskRows=panel&recommend=1", async (page) => {
            const pane = page.locator(".mj_ChatTasks");
            await style(pane.getByRole("button", { name: "Approve, number 51" }), "solid");
            await style(pane.getByRole("button", { name: "Seen, number 52" }), "solid");
            await pane.locator('[data-num="53"] .mn_FyRow_open').click();
            await style(pane.getByRole("button", { name: "Review now", exact: true }), "recommended");
            await style(pane.getByRole("button", { name: "Review later", exact: true }), "outline");
        });
        await visit(theme, 390, "screen=mission&look.mission=next&platform=iphone", async (page) => {
            await style(
                page.locator(".mn_WaitCard").getByRole("button", { name: "Keep it", exact: true }),
                "recommended",
                { hover: false },
            );
            await style(page.locator(".mn_WaitCard").getByRole("button", { name: "Seen", exact: true }), "solid");
        });
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`${checks} answer-emphasis checks passed, minimum tint contrast ${minimumContrast.toFixed(2)}:1`);
