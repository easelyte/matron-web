/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";
import { DESIGN, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

ensureDesign();
const { clock } = readJson(`${DESIGN}/fixtures/for-you/state-detail-question.json`);
const { server, base } = await serve();
try {
    for (const [platform, width, height] of [
        ["web", 1440, 900],
        ["mac", 1280, 801],
        ["iphone", 390, 845],
    ]) {
        const phone = platform === "iphone";
        const browser = await (phone ? webkit : chromium).launch();
        try {
            const { page } = await openPage(browser, {
                viewport: { width, height },
                device: phone ? { hasTouch: true } : undefined,
                theme: "light",
                now: clock.now,
                url: `${base}/?screen=for-you&state=detail-question&detail-answered=1&look.for-you=new&look.shell=new&platform=${platform}`,
            });
            const detail = page.locator(".mn_ForYouHost .mn_FyDetail");
            await detail.getByText("Closed · Answered", { exact: true }).waitFor();
            const gaps = await detail.evaluate((pane) => {
                const head = pane.querySelector(".mj_TrackerDetail_head");
                const card = pane.querySelector(".mj_TrackerDetail_scroll");
                const title = card.querySelector(".mj_TrackerItemTitle");
                const body = card.querySelector(".mj_TrackerItemBody p");
                // Include the owner-chat line when the phone puts it below the other controls.
                const controls = [...head.children].flatMap((element) => [...element.getClientRects()]);
                const top = Math.min(...controls.map((rect) => rect.top));
                const bottom = Math.max(...controls.map((rect) => rect.bottom));
                const cardTop = card.getBoundingClientRect().top;
                const visible = (text) => {
                    const range = document.createRange();
                    range.selectNodeContents(text);
                    return [...range.getClientRects()].every((rect) => {
                        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                        return rect.top >= cardTop && text.contains(hit);
                    });
                };
                return {
                    above: top - pane.getBoundingClientRect().top,
                    below: cardTop - bottom,
                    border: parseFloat(getComputedStyle(card).borderTopWidth),
                    textVisible: visible(title) && visible(body),
                };
            });
            const label = `${platform} ${width}px`;
            assert.ok(gaps.above > 0 && Math.abs(gaps.above - gaps.below) < 0.5, `${label}: ${JSON.stringify(gaps)}`);
            assert.ok(gaps.border > 0, `${label}: body card has a top border`);
            assert.ok(gaps.textVisible, `${label}: title and first body lines clear the header`);
            console.log(`${label}: ${gaps.above}px above, ${gaps.below}px below`);
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
