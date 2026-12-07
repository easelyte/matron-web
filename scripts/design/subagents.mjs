/* Subagent geometry measured against the default prototype (notes/subagents-gaps.md). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const output = path.join(OUT, "subagents");
fs.mkdirSync(output, { recursive: true });
const failures = [];

// Every name must retain its intrinsic width, even when the run overflows.
async function chipRun(run) {
    return run.evaluate((el) => ({
        fullNames: [...el.querySelectorAll(".mj_SubagentPill")].every((chip) => {
            const name = chip.querySelector(".mj_SubagentPill_name");
            return (
                getComputedStyle(chip).maxWidth === "none" &&
                getComputedStyle(name).maxWidth === "none" &&
                name.scrollWidth <= name.clientWidth
            );
        }),
        scrollable: getComputedStyle(el).overflowX === "auto" && getComputedStyle(el).scrollbarWidth === "none",
        overflows: el.scrollWidth > el.clientWidth,
    }));
}
try {
    for (const width of [1280, 390]) {
        for (const theme of ["light", "dark"]) {
            const { page, context } = await openPage(browser, {
                viewport: { width, height: 900 },
                theme,
                installed: true,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&helperCard=1&subagents=1&theme=${theme}&look.shell=new&look.chats=new`,
            });
            try {
                const strip = page.locator(".mj_SubagentStrip");
                await strip.waitFor();
                await page.locator('[data-look="new"] .mj_SubagentStrip').waitFor();
                await page.screenshot({ path: path.join(output, `strip-${width}-${theme}.png`) });
                const height = (await strip.boundingBox()).height;
                const surface = await strip.evaluate((el) => getComputedStyle(el).backgroundColor);
                const inline = page.locator(".mj_HelperTile .mj_SubagentCard_done").first();
                await inline.waitFor();
                const inlineHeight = (await inline.boundingBox()).height;
                await inline.locator("button[aria-expanded]").click();
                const resultFont = await inline
                    .locator(".mj_SubagentCard_result")
                    .evaluate((el) => getComputedStyle(el.querySelector("p") ?? el).fontSize);
                const rawSteps = await inline.locator(".mj_SubagentCard_raw li").count();
                const linkBorder = await inline
                    .locator(".mj_TurnCard_helperOpen")
                    .evaluate((el) => getComputedStyle(el).borderTopWidth);
                await page.screenshot({ path: path.join(output, `inline-${width}-${theme}.png`) });
                await inline.locator("button[aria-expanded]").click();
                const chips = await strip.locator(".mj_SubagentPill").count();
                const glyphs = await strip.locator(".mn_HelperGlyph").count();
                const meta = await strip.locator(".mn_HelperMeta").count();
                const chipContents = await strip.locator(".mj_SubagentPill").evaluateAll((buttons) =>
                    buttons.map((button) => ({
                        name: button.querySelector(".mj_SubagentPill_name")?.textContent,
                        weight: getComputedStyle(button.querySelector(".mj_SubagentPill_name") ?? button).fontWeight,
                        status: button.querySelector(".mn_HelperGlyph")?.className,
                        meta: Array.from(button.querySelectorAll(".mn_HelperMeta"), (node) => node.textContent),
                    })),
                );
                const count = await page.locator(".mn_ChatRow_subs").allTextContents();
                const disclosure = page.getByRole("button", { name: "Show subagents" });
                const sidebarChevron =
                    width !== 1280 ||
                    ((await disclosure.isVisible()) &&
                        (await disclosure.locator(".mn_ChatRow_subs").textContent()) === "3 sub-agents" &&
                        (await disclosure.locator("> svg").count()) === 1);
                const rowFont = await page
                    .locator(".mn_ChatRow_subs")
                    .first()
                    .evaluate((el) => getComputedStyle(el).fontSize)
                    .catch(() => null);
                const stripRun = await chipRun(strip.locator(".mj_SubagentStrip_run"));
                await strip.locator(".mj_SubagentPill").filter({ hasText: "Review the notes" }).click();
                const pane = page.locator(".mj_SubChatPane");
                await pane.locator(".mj_SubChatPane_title").waitFor();
                const box = await pane.boundingBox();
                const hasGauge = (await pane.locator("meter").count()) === 1;
                const hasReadOnly = (await pane.locator(".mj_SubChatPane_state").textContent()).includes("Read-only");
                await page.screenshot({ path: path.join(output, `sheet-${width}-${theme}.png`) });
                const switchRun = await chipRun(pane.locator(".mn_HelperSwitch"));
                const closeBox = await pane.locator(".mj_SubChatPane_close").boundingBox();
                const handle = await pane.evaluate((el) => {
                    const style = getComputedStyle(el, "::before");
                    return style.content !== "none" && parseFloat(style.width) >= 32 && parseFloat(style.height) >= 4;
                });
                const scrim = page.locator(".mn_HelperPaneScrim");
                const scrimVisible = await scrim.isVisible();
                const scrimCovers =
                    scrimVisible &&
                    (await scrim.evaluate((el) => {
                        const style = getComputedStyle(el);
                        return (
                            style.backgroundColor ===
                                (document.documentElement.dataset.theme === "dark"
                                    ? "rgba(0, 0, 0, 0.333)"
                                    : "rgba(0, 0, 0, 0.267)") && document.elementFromPoint(10, 10) === el
                        );
                    }));
                console.log({
                    width,
                    theme,
                    height,
                    chips,
                    glyphs,
                    meta,
                    count,
                    box,
                    stripRun,
                    switchRun,
                    surface,
                    closeBox,
                    handle,
                    scrimCovers,
                    inlineHeight,
                    resultFont,
                    rawSteps,
                    linkBorder,
                });
                for (const [condition, label] of [
                    [height === (width === 390 ? 35 : 34), "strip height"],
                    [
                        surface ===
                            (theme === "light"
                                ? width === 390
                                    ? "rgb(247, 245, 240)"
                                    : "rgb(255, 255, 255)"
                                : width === 390
                                  ? "rgb(20, 26, 36)"
                                  : "rgb(28, 36, 49)"),
                        "strip surface",
                    ],
                    [
                        width !== 390 || (stripRun.fullNames && stripRun.scrollable && stripRun.overflows),
                        "phone full strip chips and scrolling",
                    ],
                    [
                        width !== 390 || (switchRun.fullNames && switchRun.scrollable),
                        "phone full sibling chips and scrolling",
                    ],
                    [width !== 390 || (closeBox.width === 44 && closeBox.height === 44), "phone close target"],
                    [width !== 390 || handle, "phone sheet handle"],
                    [width === 390 ? scrimCovers : !scrimVisible, "phone sheet scrim"],
                    [
                        chips === 3 &&
                            glyphs === 3 &&
                            meta === 6 &&
                            [
                                ["Review the notes", "done", "3s"],
                                ["Run the tests", "running", "8s"],
                                ["Explore the timers", "failed", "8s"],
                            ].every(([name, status, duration]) =>
                                chipContents.some(
                                    (chip) =>
                                        chip.name === name &&
                                        chip.weight === "600" &&
                                        chip.status?.includes(`mn_HelperGlyph_${status}`) &&
                                        chip.meta.join(" ") === `Sonnet ${duration}`,
                                ),
                            ),
                        "chip contents",
                    ],
                    [Math.abs(inlineHeight - (width === 390 ? 44 : 26)) <= 2, "inline collapsed height"],
                    [
                        resultFont === "12px" && rawSteps === 1 && linkBorder === "0px",
                        "inline result, raw steps and open link",
                    ],
                    [
                        width === 390
                            ? box.y > 300 && box.height <= 550
                            : box.width >= 350 && box.width <= 390 && box.x > 800,
                        "sheet placement",
                    ],
                    [(await pane.locator(".mn_HelperSwitch button").count()) === 3, "sibling chips"],
                    [
                        count.some((text) => text.includes("3 sub-agents")) && rowFont === "12px" && sidebarChevron,
                        "sidebar count",
                    ],
                    [hasGauge && hasReadOnly, "sheet context and read-only"],
                ])
                    if (!condition) failures.push(`${width} ${theme}: ${label}`);
                if (width === 1280) {
                    await pane.locator(".mj_SubChatPane_close").click();
                    await page.getByRole("button", { name: "Show subagents" }).click();
                    const rows = page.locator(".mj_ConversationListItem_sub");
                    if ((await rows.count()) !== 3) failures.push(`${width} ${theme}: expanded rows`);
                    await page.screenshot({ path: path.join(output, `sidebar-${width}-${theme}.png`) });
                } else {
                    if (scrimCovers) {
                        await scrim.click({ position: { x: 10, y: 10 } });
                        if (await pane.isVisible()) failures.push(`${width} ${theme}: scrim dismisses sheet`);
                    }
                    await page.goto(
                        `${base}/?screen=chats&helperCard=1&subagents=1&list=1&theme=${theme}&look.shell=new&look.chats=new`,
                    );
                    const phoneCount = page.locator(".mn_ChatRow_side > .mn_ChatRow_subs").first();
                    await phoneCount.waitFor();
                    if ((await phoneCount.textContent()) !== "3 sub-agents")
                        failures.push(`${width} ${theme}: visible phone count`);
                    await page.screenshot({ path: path.join(output, `sidebar-${width}-${theme}.png`) });
                }
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
assert.deepEqual(failures, []);
