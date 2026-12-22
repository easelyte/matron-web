/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Run after build:design. Pass --shots DIRECTORY to save the captures.
// --before captures from a fork/main build with the same rowStudy fixture applied.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const args = process.argv.slice(2);
const before = args.includes("--before");
const output = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : undefined;
const list = ".mj_ConversationListPanel";
const row = ".mn_ChatRow";
const title = ".mn_ChatRow_title";
const now = Date.parse("2026-06-10T10:42:00Z");
const topic = "Run mission_get on #6481 and report back";
const { server, base } = await serve();
const browser = await chromium.launch();

function open(phone, query, theme = "light") {
    return openPage(browser, {
        viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
        device: { isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 3 : 1 },
        theme,
        installed: phone,
        now,
        url: `${base}/?screen=chats&platform=${phone ? "iphone" : "web"}&theme=${theme}&look.shell=new&look.chats=new&${query}`,
    });
}

async function shot(page, name, clip) {
    if (!output) return;
    await fs.mkdir(output, { recursive: true });
    const png = await page.screenshot({
        path: path.join(output, `${before ? "before" : "after"}-${name}.png`),
        clip,
        scale: "device",
    });
    const { width, height } = clip ?? page.viewportSize();
    const dpr = await page.evaluate(() => devicePixelRatio);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width * dpr, height * dpr]);
}

async function checkAlignment(page, { rtl = false, expectClipped = false } = {}) {
    let clipped = false;
    for (const chat of await page.locator(row).all()) {
        await chat.scrollIntoViewIfNeeded();
        const layout = await chat.evaluate((el, rtl) => {
            const part = (name) => el.querySelector(".mn_ChatRow_" + name);
            const start = (node) => node.getBoundingClientRect()[rtl ? "right" : "left"];
            const heading = part("title");
            const label = part("titleLabel");
            const glyph = heading.firstElementChild === label ? null : heading.firstElementChild;
            const end = label.previousElementSibling?.getBoundingClientRect()[rtl ? "left" : "right"];
            const css = getComputedStyle(label);
            return {
                label: label.textContent,
                titleStart: start(glyph ?? label),
                rowStart: start(el) + (rtl ? -1 : 1) * parseFloat(getComputedStyle(el).paddingInlineStart),
                metaStart: part("meta") ? start(part("meta").firstElementChild) : null,
                previewStart: part("preview") ? start(part("preview")) : null,
                glyphGap: glyph ? Math.abs(start(label) - end) : null,
                titleHeight: label.getBoundingClientRect().height,
                lineHeight: parseFloat(css.lineHeight),
                ellipsis: [css.whiteSpace, css.overflowX, css.textOverflow],
                previewAlignment: part("preview") ? getComputedStyle(part("preview")).textAlign : null,
                clipped: label.scrollWidth > label.clientWidth,
            };
        }, rtl);
        assert.ok(!layout.label.includes("🐣"), layout.label);
        if (rtl && layout.previewAlignment !== null) assert.equal(layout.previewAlignment, "start", layout.label);
        assert.deepEqual(layout.ellipsis, ["nowrap", "hidden", "ellipsis"], layout.label);
        assert.ok(Math.abs(layout.titleHeight - layout.lineHeight) <= 1, layout.label);
        for (const start of [layout.rowStart, layout.metaStart, layout.previewStart]) {
            if (start !== null) assert.ok(Math.abs(layout.titleStart - start) <= 1, layout.label);
        }
        if (layout.glyphGap !== null) assert.equal(layout.glyphGap, 6, layout.label);
        clipped ||= layout.clipped;
    }
    if (expectClipped) assert.ok(clipped, "long title is clipped");
}

try {
    for (const phone of [false, true]) {
        const { page, context, errors } = await open(phone, `rowStudy=1${phone ? "&list=1" : ""}`);
        await page.locator(row).first().waitFor();
        assert.equal(await page.locator(row).count(), 8);
        const box = await page.locator(list).boundingBox();
        const clip = phone
            ? undefined
            : {
                  x: Math.round(box.x),
                  y: Math.round(box.y),
                  width: Math.round(box.width),
                  height: 800 - Math.round(box.y),
              };
        await shot(page, phone ? "phone" : "desktop", clip);
        if (!before) {
            assert.equal(await page.locator(row + " .mn_ChatAvatar").count(), 0);
            const coordinator = page.locator(row).filter({ has: page.getByText("Coordinator", { exact: true }) });
            assert.deepEqual(await coordinator.locator(".mn_ChatRow_meta > *").allTextContents(), [
                "",
                "Claude",
                "·",
                "fantin",
            ]);
            assert.deepEqual((await page.locator(".mn_ChatRow_agent").allTextContents()).sort(), ["Claude", "Codex"]);
            await page.getByRole("button", { name: /Open chat Run mission_get.*Codex/ }).waitFor();
            assert.equal(await page.locator(".mn_ChatRow_mission:visible").count(), 7);
            assert.equal(await page.locator(title).filter({ hasText: topic }).count(), 1);
            await checkAlignment(page, { expectClipped: phone });
            // The fixture disables all animations for screenshots. Restore them for this check.
            await page.evaluate(() => {
                for (const style of document.querySelectorAll("head > style")) {
                    for (const rule of style.sheet.cssRules) {
                        if (rule.style?.getPropertyPriority("animation") === "important") {
                            rule.style.removeProperty("animation");
                        }
                    }
                }
            });
            const running = page.locator(".mn_ChatRow_state_running").first();
            assert.equal(await running.evaluate((el) => getComputedStyle(el).animationName), "none");
            await page.emulateMedia({ reducedMotion: "no-preference" });
            assert.equal(await running.evaluate((el) => getComputedStyle(el).animationName), "mn_ChatRowPulse");
        }
        assert.deepEqual(errors, []);
        await context.close();
    }

    const { page, context, errors } = await open(true, "rowStudy=1&chat=row-ops");
    const header = page.locator(".mj_ChatHeader");
    await header.locator(".mj_MissionChip_trigger").waitFor();
    assert.equal(await header.locator(".mj_ChatHeader_heading").textContent(), before ? "Ops" : topic);
    const bounds = await header.boundingBox();
    await shot(page, "header", { x: 0, y: 0, width: 390, height: Math.ceil(bounds.y + bounds.height) });
    assert.deepEqual(errors, []);
    await context.close();

    if (!before) {
        const dark = await open(false, "chat=c-desk", "dark");
        await dark.page.locator(row).first().waitFor();
        await dark.page.evaluate(() => (document.documentElement.dir = "rtl"));
        const pinned = dark.page.locator('section[aria-label="Pinned"] ' + row);
        assert.ok(await pinned.count());
        assert.equal(await pinned.locator(".mn_ChatRow_glyph:visible").count(), await pinned.count());
        await checkAlignment(dark.page, { rtl: true });
        await dark.page.locator('.mn_ChatTabs_tab[data-tab="rooms"]').click();
        const room = dark.page.locator(row).first();
        assert.ok(await room.locator(title + " > .mn_ChatRow_state").isVisible());
        assert.equal(await room.locator(".mn_ChatRow_meta").count(), 0);
        await checkAlignment(dark.page, { rtl: true });
        assert.deepEqual(dark.errors, []);
        await dark.context.close();
    }
    console.log(before ? "Captured fork/main chat rows and header" : "Chat row study checks passed");
} finally {
    await browser.close();
    server.close();
}
