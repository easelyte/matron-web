/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const out = path.join(OUT, "message-hover");
fs.mkdirSync(out, { recursive: true });
try {
    const { page, context } = await openPage(browser, {
        viewport: { width: 1440, height: 1000 },
        theme: "light",
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&status=1&richText=1&theme=light`,
    });
    const chip = page.locator(".mj_Markdown .mn_ItemRef").first();
    await chip.waitFor();
    const fill = () => chip.evaluate((el) => getComputedStyle(el).backgroundColor);
    const before = await fill();
    await chip.hover();
    const after = await fill();
    await page.screenshot({ path: path.join(out, "1440-light-chip.png") });
    console.log({ before, after });
    const link = page.locator(".mj_Markdown a[href]:not(.mj_TrackerLink)").first();
    await link.hover();
    const decoration = await link.evaluate((el) => getComputedStyle(el).textDecorationLine);
    await page.screenshot({ path: path.join(out, "1440-light-link.png") });
    assert.equal(decoration, "underline");
    assert.notEqual(before, after);
    const mission = page.locator(".mj_MissionChip_trigger").first();
    await mission.hover();
    assert.equal(await mission.evaluate((el) => getComputedStyle(el).textDecorationLine), "underline");
    await page.goto(
        `${base}/?screen=chats&chat=c-coord&coordinator=1&coordinatorIdentity=1&look.chats=new&look.shell=new&theme=light`,
    );
    for (const kind of ["item", "mission", "convo"]) {
        const ref = page.locator(`.mn_ItemRef[data-kind="${kind}"]`).first();
        await ref.waitFor();
        await page.mouse.move(0, 0);
        const idleFill = await ref.evaluate((el) => getComputedStyle(el).backgroundColor);
        await ref.hover();
        const hoverFill = await ref.evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.notEqual(hoverFill, idleFill, `${kind} reference hover`);
        await page.screenshot({ path: path.join(out, `1440-light-${kind}-ref.png`) });
    }

    await page.goto(`${base}/?screen=chats&look.chats=new&look.shell=new&status=1&theme=light`);
    const bubble = page.locator('[data-event-id="9"] .mj_Markdown');
    const reply = page.getByRole("button", { name: "Reply", exact: true });
    await bubble.hover();
    await reply.waitFor();
    const message = await bubble.boundingBox();
    const button = await reply.boundingBox();
    const gapX = (message.x + message.width + button.x) / 2;
    const buttonY = button.y + button.height / 2;
    assert.ok(gapX < button.x, "Reply is separated from the bubble");
    // The harness disables transitions. The gap must remain usable without any hide delay.
    await page.mouse.move(gapX, buttonY, { steps: 20 });
    assert.equal(
        await reply.evaluate((element, [x, y]) => document.elementFromPoint(x, y) === element, [gapX, buttonY]),
        true,
        "the Reply hit area reaches across the gap",
    );
    await page.mouse.move(button.x + button.width / 2, buttonY, { steps: 10 });
    assert.equal(await reply.evaluate((element) => element.matches(":hover")), true);
    await page.mouse.click(button.x + button.width / 2, buttonY);
    await page.locator(".mj_QuoteTray .mj_QuoteChip").filter({ hasText: "the ring stays still" }).waitFor();

    // Restore the Reply transition alone and check that leaving it dismisses it after a delay.
    await page.evaluate(() => {
        for (const sheet of document.styleSheets) {
            for (const rule of sheet.cssRules) {
                if (
                    rule.style?.getPropertyPriority("caret-color") === "important" &&
                    rule.style.getPropertyPriority("transition") === "important"
                ) {
                    rule.selectorText = "*:not(.mj_QuoteReplyHover), *::before, *::after";
                }
            }
        }
    });
    await bubble.hover();
    await reply.waitFor();
    const hoveredReply = page.locator(".mj_QuoteReplyHover");
    await page.mouse.move(0, 0);
    const hiding = await hoveredReply.evaluate((element) => {
        const style = getComputedStyle(element);
        return { delay: style.transitionDelay, visibility: style.visibility };
    });
    assert.deepEqual(hiding, { delay: "0.175s", visibility: "visible" });
    await hoveredReply.waitFor({ state: "hidden" });
    await context.close();
} finally {
    await browser.close();
    server.close();
}
