/* Subagent geometry measured against the default prototype (notes/subagents-gaps.md). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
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

async function providerChips(run, phone) {
    const chips = await run.locator(".mj_SubagentPill").evaluateAll((buttons) =>
        buttons.map((button) => {
            const slot = button.querySelector(".mn_HelperProvider");
            const mark = slot?.querySelector(":scope > svg");
            const badge = slot?.querySelector(".mn_HelperGlyph");
            const s = slot?.getBoundingClientRect();
            const m = mark?.getBoundingClientRect();
            const b = badge?.getBoundingClientRect();
            const target = button.getBoundingClientRect();
            const label = button.getAttribute("aria-label").toLowerCase();
            const name = button.querySelector(".mj_SubagentPill_name").textContent;
            const status = name === "Run the tests" ? "running" : name === "Explore the timers" ? "failed" : "done";
            const openai = status === "running";
            // The tokens are hex colours; normalize them to the browser's computed rgb values.
            const token = (name) => {
                const hex = getComputedStyle(button).getPropertyValue(`--matron-${name}`).trim();
                return `rgb(${hex
                    .slice(1)
                    .match(/../g)
                    .map((part) => parseInt(part, 16))
                    .join(", ")})`;
            };
            return {
                name,
                provider: slot?.dataset.provider === (openai ? "openai" : "anthropic"),
                mark: mark?.getAttribute("viewBox") === (openai ? "-4 -4 32 32" : "0 0 24 24"),
                geometry:
                    !!s &&
                    !!m &&
                    !!b &&
                    s.width === 13 &&
                    s.height === 13 &&
                    m.width === 13 &&
                    m.height === 13 &&
                    b.width === 8 &&
                    b.height === 8 &&
                    b.right - s.right === 3 &&
                    b.bottom - s.bottom === 2,
                badge:
                    badge?.classList.contains(`mn_HelperGlyph_${status}`) &&
                    (status === "running"
                        ? !!badge.querySelector("path")
                        : !!badge.querySelector(`.mj_V6Icon_${status === "done" ? "check" : "x"}`)),
                colours:
                    !!mark &&
                    !!badge &&
                    getComputedStyle(mark).fill === token("text-secondary") &&
                    getComputedStyle(badge).backgroundColor === token("surface-sunken") &&
                    getComputedStyle(badge).color === token(`status-${status === "running" ? "working" : status}`),
                accessible: label.includes(status) || (status === "done" && label.includes("completed")),
                target: target.width >= 44 && target.height >= 44,
                visualHeight:
                    getComputedStyle(button, "::before").height ===
                    (button.closest(".mj_SubagentStrip") ? "25px" : "23px"),
            };
        }),
    );
    return (
        chips.length === 3 &&
        chips.every(
            (chip) =>
                chip.provider &&
                chip.mark &&
                chip.geometry &&
                chip.badge &&
                chip.colours &&
                chip.accessible &&
                (!phone || (chip.target && chip.visualHeight)),
        )
    );
}

async function checkPlacement() {
    const height = 900;
    const { page, context, errors } = await openPage(browser, {
        viewport: { width: 1050, height },
        theme: "light",
        installed: true,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: base + "/?screen=chats&look.shell=new&look.chats=new&headerHelpers=3&helperLinks=1",
    });
    const near = (actual, expected, label) =>
        assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);
    try {
        const chat = page.locator(".mj_ChatView_wrapper");
        const opener = chat.getByRole("button", { name: /^Open subagent Review the notes/ });
        const pane = page.locator(".mj_SubChatPane");
        const grip = page.getByRole("separator", { name: "Resize subagent pane" });
        const scroller = chat.locator(".mj_ChatView_messagePanel");
        await opener.waitFor();
        const before = await chat.boundingBox();
        await opener.click();
        await pane.locator(".mj_SubChatPane_title").waitFor();
        // Geometry catches the old split even without relying on a placement attribute.
        const over = await pane.boundingBox();
        near((await chat.boundingBox()).width, before.width, "1050: overlay leaves the chat width alone");
        near(over.x + over.width, before.x + before.width, "1050: overlay aligns with the chat's right edge");
        near(over.y, before.y, "1050: overlay starts at the top of the chat");
        near(over.height, before.height, "1050: overlay covers the full chat height");
        near(over.width, 380, "1050: default width");

        const resize = async (width, mode) => {
            await page.setViewportSize({ width, height });
            await expect(pane).toHaveAttribute("data-mode", mode);
            // Allow resize observers to settle before comparing the painted frame.
            await page.evaluate(async () => {
                for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
            });
        };
        await resize(1440, "beside");
        await expect(grip).toHaveAttribute("aria-valuenow", "380");
        await grip.press("ArrowLeft");
        await expect(grip).toHaveAttribute("aria-valuenow", "390");
        const sibling = pane.getByRole("button", { name: /Run the tests/ });
        await sibling.click();
        await expect(pane.locator(".mj_SubChatPane_title")).toHaveText("Run the tests");

        const scrollBox = await scroller.boundingBox();
        await page.mouse.move(scrollBox.x + scrollBox.width / 2, scrollBox.y + scrollBox.height / 2);
        await page.mouse.wheel(0, -1200);
        await expect
            .poll(() => scroller.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop))
            .toBeGreaterThan(300);
        const reading = await scroller.elementHandle();
        const anchorId = await scroller.evaluate((node) => {
            const top = node.getBoundingClientRect().top + 80;
            return [...node.querySelectorAll("[data-event-id]")]
                .find((row) => row.getBoundingClientRect().top >= top)
                ?.getAttribute("data-event-id");
        });
        assert.ok(anchorId, "found a message in the middle of the visible chat");
        const read = () =>
            scroller.evaluate(
                (node, { original, id }) => {
                    const row = node.querySelector(`[data-event-id="${id}"]`);
                    return {
                        same: node === original,
                        anchor: row ? row.getBoundingClientRect().top - node.getBoundingClientRect().top : null,
                        height: node.clientHeight,
                        remaining: node.scrollHeight - node.clientHeight - node.scrollTop,
                    };
                },
                { original: reading, id: anchorId },
            );
        const initial = await read();
        for (const [width, mode] of [
            [1100, "beside"],
            [1099, "over"],
            [1000, "over"],
            [999, "sheet"],
            [900, "sheet"],
            [1000, "over"],
            [1100, "beside"],
            [1440, "beside"],
        ]) {
            await resize(width, mode);
            const box = await pane.boundingBox();
            const host = await chat.boundingBox();
            await expect(pane.locator(".mj_SubChatPane_title")).toHaveText("Run the tests");
            if (mode === "sheet") {
                await expect(pane).toHaveAttribute("aria-modal", "true");
                await expect(page.locator(".mn_HelperPaneScrim")).toBeVisible();
                assert.ok(box.height >= height - 24, `${width}: reading sheet fills the viewport height`);
                near(box.y + box.height, height, `${width}: sheet reaches the bottom`);
            } else {
                const hostRight = host.x + host.width;
                near(mode === "beside" ? box.x : box.x + box.width, hostRight, `${width}: ${mode} edge`);
                near(box.y, host.y, `${width}: ${mode} top`);
                near(box.height, host.height, `${width}: ${mode} height`);
                const position = await read();
                assert.ok(position.same && position.remaining > 80, `${width}: chat stays open away from the tail`);
                assert.ok(
                    position.anchor !== null && position.anchor >= 0 && position.anchor < position.height,
                    `${width}: reading anchor remains visible at ${position.anchor}px`,
                );
            }
        }
        near((await pane.boundingBox()).width, 390, "saved width after resizing both ways");
        const restored = await read();
        near(restored.anchor, initial.anchor, "chat reading anchor after resizing both ways");
        await pane.locator(".mj_SubChatPane_close").focus();
        await page.keyboard.press("Escape");
        await expect(pane).toHaveCount(0);
        await expect(opener).toBeFocused();

        const file = page.locator(".mn_FilePreview:not(.mn_ItemPreview)");
        await opener.click();
        await pane.getByRole("link", { name: "read the notes" }).click();
        await expect(file.getByText("Check the summary and confirm the dates.")).toBeVisible();
        await expect(pane).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(file).toHaveCount(0);

        await opener.click();
        await pane.getByRole("button", { name: "Preview release-summary.md" }).click();
        await expect(file.locator(".mn_FilePreview_name")).toHaveText("release-summary.md");
        await expect(pane).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(file).toHaveCount(0);

        await page.setViewportSize({ width: 900, height });
        await opener.click();
        await expect(pane).toHaveAttribute("data-mode", "sheet");
        await expect(pane.locator(".mj_SubChatPane_close")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(pane).toHaveCount(0);
        await expect(opener).toBeFocused();

        await opener.click();
        await pane.getByRole("link", { name: /Open the release checklist/ }).click();
        const item = page.locator(".mn_ItemPreview");
        await expect(item.locator(".mn_FilePreview_name")).toHaveText("Verify the release notes");
        await expect(item).toHaveAttribute("data-mode", "sheet");
        await expect(pane).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(item).toHaveCount(0);
        assert.deepEqual(errors, []);
        console.log("Helper placement, resize, focus, and preview handoff checks passed");
    } finally {
        await context.close();
    }
}

async function withHelperPage(viewport, query, check, slow) {
    const { page, context } = await openPage(browser, {
        viewport,
        theme: "light",
        installed: true,
        url: base + "/?screen=chats&look.shell=new&look.chats=new&helperLinks=1&" + query,
        slow,
    });
    try {
        await check(page, page.locator(".mj_SubChatPane"), page.locator(".mj_ChatView_wrapper"));
    } finally {
        await context.close();
    }
}

async function checkOverlayWidth() {
    await withHelperPage({ width: 1440, height: 900 }, "headerHelpers=3", async (page, pane, chat) => {
        await chat.getByRole("button", { name: /^Open subagent Review the notes/ }).click();
        const grip = pane.getByRole("separator");
        await grip.press("Home");
        await expect(grip).toHaveAttribute("aria-valuenow", "520");
        await page.setViewportSize({ width: 1000, height: 900 });
        await expect(pane).toHaveAttribute("data-mode", "over");
        await expect
            .poll(async () => (await pane.boundingBox()).x - (await chat.boundingBox()).x, {
                message: "1000: the saved Helper width must stay inside the chat",
            })
            .toBeGreaterThanOrEqual(-1);
    });
}

async function checkShortWindow() {
    await withHelperPage({ width: 1100, height: 900 }, "headerHelpers=24", async (page, pane, chat) => {
        await chat.getByRole("button", { name: /^Open subagent Review the notes/ }).click();
        const switcher = pane.locator(".mn_HelperSwitch");
        await expect(switcher.getByRole("button")).toHaveCount(24);
        await expect(switcher).toHaveCSS("flex-wrap", "wrap");

        for (const height of [401, 260]) {
            await page.setViewportSize({ width: 1100, height });
            await expect(switcher).toHaveCSS("flex-wrap", "nowrap");
            const run = await chipRun(switcher);
            assert.ok(run.scrollable && run.overflows, `${height}: can scroll to any sibling`);
            const body = pane.locator(".mj_SubChatPane_body");
            await expect.poll(() => body.evaluate((el) => el.clientHeight)).toBeGreaterThan(80);
            const link = body.getByRole("link", { name: "read the notes" });
            await link.scrollIntoViewIfNeeded();
            await expect(link).toBeInViewport();
        }

        await page.setViewportSize({ width: 1100, height: 900 });
        await expect(switcher).toHaveCSS("flex-wrap", "wrap");
    });
}

async function checkPhoneLoading() {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    try {
        await withHelperPage(
            { width: 390, height: 844 },
            "headerHelpers=3&platform=iphone",
            async (_page, pane, chat) => {
                const opener = chat.getByRole("button", { name: /^Open subagent Review the notes/ });
                await opener.press("Enter");
                await expect(pane).toHaveText(/Loading…/);
                await expect(chat).toHaveAttribute("inert", "");
                release();
                await expect(pane).toHaveAttribute("aria-modal", "true");
                await pane.locator(".mj_SubChatPane_close").press("Escape");
                await expect(chat).not.toHaveAttribute("inert");
                await expect(opener).toBeFocused();
            },
            { marker: "Subagent transcript", until: () => held },
        );
    } finally {
        release();
    }
}

async function checkReadingOffset(nearBottom = false) {
    const height = 860;
    await withHelperPage({ width: 1100, height }, "headerHelpers=3&wrappingNotes=1", async (page, pane, chat) => {
        await chat.getByRole("button", { name: /^Open subagent Review the notes/ }).click();
        await expect(pane).toHaveAttribute("data-mode", "beside");
        const scroller = chat.locator(".mj_ChatView_messagePanel");
        await scroller.hover();
        await page.mouse.wheel(0, -4500);
        await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeLessThan(4000);
        if (nearBottom) {
            const row = scroller.locator('[data-event-id="20"]');
            await row.waitFor({ state: "attached" });
            await row.evaluate((el) => {
                const panel = el.closest(".mj_ChatView_messagePanel");
                panel.scrollTop += el.getBoundingClientRect().bottom - panel.getBoundingClientRect().top - 8;
            });
        } else {
            await scroller.evaluate((el) => (el.scrollTop = 2543));
        }
        await page.evaluate(() => new Promise(requestAnimationFrame));
        const read = () =>
            scroller.evaluate((el) => {
                const y = el.getBoundingClientRect().top;
                const row = [...el.querySelectorAll("[data-event-id]")].find(
                    (row) => row.getBoundingClientRect().bottom > y,
                );
                return { id: row.dataset.eventId, offset: row.getBoundingClientRect().top - y };
            });
        const before = await read();
        assert.ok(before.offset < 0, "the reader is partway into a message");
        for (const [width, mode] of [
            [1099, "over"],
            [1000, "over"],
            [999, "sheet"],
            [1000, "over"],
            [1100, "beside"],
        ]) {
            await page.setViewportSize({ width, height });
            await expect(pane).toHaveAttribute("data-mode", mode);
            await page.evaluate(async () => {
                for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
            });
            const after = await read();
            assert.equal(after.id, before.id, `${width}: first visible message`);
            assert.ok(
                nearBottom || Math.abs(after.offset - before.offset) <= 1,
                `${width}: reading offset ${after.offset} vs ${before.offset}`,
            );
        }
    });
}

async function checkShortenedMessage() {
    await checkReadingOffset(true);
}

try {
    for (const check of [
        checkOverlayWidth,
        checkShortWindow,
        checkPhoneLoading,
        checkReadingOffset,
        checkShortenedMessage,
    ]) {
        try {
            await check();
        } catch (error) {
            failures.push(`${check.name}: ${error.message}`);
        }
    }
    await checkPlacement();
    for (const width of [1280, 1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const { page, context, errors } = await openPage(browser, {
                viewport: { width, height: width === 390 ? 844 : 900 },
                theme,
                installed: true,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&helperCard=1&subagents=1&mixedHelpers=1&theme=${theme}&look.shell=new&look.chats=new`,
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
                const count = await page.locator(".mn_ChatRow_subs_button").allTextContents();
                const sidebarCount = width !== 1280 || count.includes("3");
                const stripRun = await chipRun(strip.locator(".mj_SubagentStrip_run"));
                const ring = strip.locator(".mn_HelperGlyph_running svg").first();
                // The fixture freezes all animations for screenshots. Let the app's own motion rules run.
                const freeze = page.locator("head style").first();
                await freeze.evaluate((style) => (style.sheet.disabled = true));
                await expect(ring.locator("path")).toBeVisible();
                await expect(ring).toHaveCSS("animation-name", "none");
                await page.emulateMedia({ reducedMotion: "no-preference" });
                await expect
                    .poll(() =>
                        ring.evaluate((svg) => {
                            const animation = svg.getAnimations()[0];
                            return (
                                animation?.playState === "running" &&
                                animation.effect.getKeyframes().some((frame) => frame.transform)
                            );
                        }),
                    )
                    .toBe(true);
                await page.emulateMedia({ reducedMotion: "reduce" });
                await expect(ring).toHaveCSS("animation-name", "none");
                await expect(ring.locator("path")).toBeVisible();
                await freeze.evaluate((style) => (style.sheet.disabled = false));
                const stripProviders = await providerChips(strip, width === 390);
                await strip.locator(".mj_SubagentPill").filter({ hasText: "Review the notes" }).click();
                const pane = page.locator(".mj_SubChatPane");
                await pane.locator(".mj_SubChatPane_title").waitFor();
                const box = await pane.boundingBox();
                const hasGauge = (await pane.locator("meter").count()) === 1;
                const hasReadOnly = (await pane.locator(".mj_SubChatPane_state").textContent()).includes("Read-only");
                await page.screenshot({ path: path.join(output, `sheet-${width}-${theme}.png`) });
                const switchRun = await chipRun(pane.locator(".mn_HelperSwitch"));
                const switchProviders = await providerChips(pane.locator(".mn_HelperSwitch"), width === 390);
                const closeBox = await pane.locator(".mj_SubChatPane_close").boundingBox();
                const phoneTitle = await pane
                    .locator(".mj_SubChatPane_title")
                    .evaluate((el) => getComputedStyle(el).fontSize + " " + getComputedStyle(el).fontWeight);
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
                    [height === (width === 390 ? 45 : 34), "strip height"],
                    [
                        stripProviders && switchProviders,
                        "provider marks, badge geometry, status names and phone targets",
                    ],
                    [
                        await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth),
                        "no page overflow",
                    ],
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
                                        chip.meta.join(" ") ===
                                            `${status === "running" ? "Codex" : "Sonnet"} ${duration}`,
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
                            ? Math.abs(box.y - 16) <= 1 && Math.abs(box.y + box.height - 844) <= 1
                            : // The side panel width (320 to 520), less what keeps the chat its minimum.
                              box.width >= 320 && box.width <= 390 && box.x > 800,
                        "sheet placement",
                    ],
                    [width !== 390 || phoneTitle === "16px 600", "phone sheet title 16px semibold"],
                    [(await pane.locator(".mn_HelperSwitch button").count()) === 3, "sibling chips"],
                    [sidebarCount, "sidebar count"],
                    [hasGauge && hasReadOnly, "sheet context and read-only"],
                ])
                    if (!condition) failures.push(`${width} ${theme}: ${label}`);
                if (width !== 390) {
                    await pane.locator(".mj_SubChatPane_close").click();
                    await page.getByRole("button", { name: "3 subagents, 1 running" }).click();
                    if (!(await pane.isVisible())) failures.push(`${width} ${theme}: sidebar opens sheet`);
                    if ((await page.locator(".mj_ConversationListItem_sub").count()) !== 0)
                        failures.push(`${width} ${theme}: child rows`);
                    await page.screenshot({ path: path.join(output, `sidebar-${width}-${theme}.png`) });
                } else {
                    if (scrimCovers) {
                        await scrim.click({ position: { x: 10, y: 10 } });
                        if (await pane.isVisible()) failures.push(`${width} ${theme}: scrim dismisses sheet`);
                    }
                    await page.goto(
                        `${base}/?screen=chats&helperCard=1&subagents=1&list=1&theme=${theme}&look.shell=new&look.chats=new`,
                    );
                    const phoneCount = page.locator(".mn_ChatRow_subs_button").first();
                    await phoneCount.waitFor();
                    if ((await phoneCount.textContent()) !== "3")
                        failures.push(`${width} ${theme}: visible phone count`);
                    await page.screenshot({ path: path.join(output, `sidebar-${width}-${theme}.png`) });
                }
                if (errors.length) failures.push(`${width} ${theme}: page errors: ${errors.join("; ")}`);
            } finally {
                await context.close();
            }
        }
    }
    // The real header stack (not CSS order): helpers precede the summary in the
    // new look, without reserving a row when absent. The nudge follows the summary.
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            for (const count of [0, 3, 12]) {
                const { page, context } = await openPage(browser, {
                    viewport: { width, height: 900 },
                    theme,
                    installed: true,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url:
                        base +
                        `/?screen=chats&look.shell=new&look.chats=new&status=1&usage=1&title=short&headerHelpers=${count}&long=1`,
                });
                try {
                    const body = page.locator(".mj_ChatView_body");
                    const strip = body.locator(".mj_SubagentStrip");
                    await body.locator(".mj_PinnedSummary").waitFor();
                    const stack = await body.evaluate((el) =>
                        [...el.children]
                            .filter((child) =>
                                child.matches(".mj_ChatHeader, .mj_SubagentStrip, .mj_PinnedSummary, .mj_CompactNudge"),
                            )
                            .map((child) => {
                                const rect = child.getBoundingClientRect();
                                return { name: child.className.split(" ")[0], top: rect.top, bottom: rect.bottom };
                            }),
                    );
                    const expected = [
                        "mj_ChatHeader",
                        ...(count ? ["mj_SubagentStrip"] : []),
                        "mj_PinnedSummary",
                        "mj_CompactNudge",
                    ];
                    const label = `${width} ${theme} ${count} helpers`;
                    assert.deepEqual(
                        stack.map((block) => block.name),
                        expected,
                        label + " DOM order",
                    );
                    assert.equal(await strip.locator(".mj_SubagentPill").count(), count, label + " chip count");
                    for (let i = 1; i < stack.length; i++) {
                        assert(stack[i].top >= stack[i - 1].bottom - 0.5, label + " visual order");
                    }
                    const summary = body.locator(".mj_PinnedSummary");
                    const above = count ? strip : body.locator(".mj_ChatHeader");
                    const gap =
                        (await summary.boundingBox()).y -
                        (await above.boundingBox()).y -
                        (await above.boundingBox()).height;
                    assert(Math.abs(gap - 8) < 0.5, label + " summary gap");
                    if (count) {
                        assert(Math.abs(stack[1].top - stack[0].bottom) < 0.5, label + " strip touches header");
                    }
                    if (count === 12) {
                        const run = strip.locator(".mj_SubagentStrip_run");
                        const scroll = await run.evaluate((el) => {
                            el.scrollLeft = el.scrollWidth;
                            return { left: el.scrollLeft, max: el.scrollWidth - el.clientWidth };
                        });
                        assert(scroll.left > 0 && scroll.left === scroll.max, label + " scrolls to end");
                    }
                    // Both surfaces stay pinned as the conversation scrolls.
                    const pinned = expected.map((name) => body.locator("." + name));
                    const before = await Promise.all(pinned.map((block) => block.boundingBox()));
                    const panel = body.locator(".mj_ChatView_messagePanel");
                    await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
                    const scrolled = await panel.evaluate((el) => {
                        const start = el.scrollTop;
                        el.scrollTop -= 500;
                        return start !== el.scrollTop;
                    });
                    assert(scrolled, label + " long transcript scrolls");
                    await page.evaluate(async () => {
                        for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
                    });
                    assert.deepEqual(
                        await Promise.all(pinned.map((block) => block.boundingBox())),
                        before,
                        label + " header stack stays pinned",
                    );
                    console.log(label + ": header stack checks passed");
                } finally {
                    await context.close();
                }
            }
        }
        const { page, context } = await openPage(browser, {
            viewport: { width, height: 900 },
            theme: "light",
            url: base + "/?screen=chats&look.shell=current&look.chats=current&status=1&usage=1&headerHelpers=3",
        });
        try {
            await page.locator(".mj_PinnedSummary").waitFor();
            const order = await page
                .locator(".mj_ChatView_body")
                .evaluate((el) =>
                    [...el.children]
                        .filter((child) =>
                            child.matches(".mj_ChatHeader, .mj_SubagentStrip, .mj_PinnedSummary, .mj_CompactNudge"),
                        )
                        .map((child) => child.className.split(" ")[0]),
                );
            assert.deepEqual(order, ["mj_ChatHeader", "mj_CompactNudge", "mj_SubagentStrip", "mj_PinnedSummary"]);
            console.log(`${width} current look: unchanged header stack`);
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
assert.deepEqual(failures, []);
