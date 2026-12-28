/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";
import { DESIGN, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

async function checkSpawn(browser, platform, width, height, theme) {
    const { page, context } = await openPage(browser, {
        viewport: { width, height },
        device: platform === "iphone" ? { hasTouch: true } : undefined,
        theme,
        now: clock.now,
        url: `${base}/?screen=for-you&state=detail-question&detail-spawn=auto-approved&look.for-you=new&look.shell=new&platform=${platform}&theme=${theme}`,
    });
    try {
        const card = page.locator(".mn_FyDetail .mj_PromptCard_spawn");
        await card.locator(".mj_CoordinatorBadge_stopButton").waitFor();
        const { edges, gap } = await card.evaluate((root) => {
            const rect = (selector) => root.querySelector(selector).getBoundingClientRect();
            const stop = rect(".mj_CoordinatorBadge_stopButton");
            const status = rect(".mj_PromptResolved");
            const edges = [
                ...Array.from(root.querySelectorAll(".mj_SpawnDetail_label"))
                    .filter((label) => label.getClientRects().length)
                    .map((label) => label.getBoundingClientRect().left),
                rect(".mj_SpawnTask").left,
                rect(".mj_CoordinatorBadge_line").left,
                stop.left,
                rect(".mj_Answered").left,
            ];
            return { edges, gap: status.top - stop.bottom };
        });
        const label = `${width} ${theme} auto-approved spawn`;
        assert.ok(Math.max(...edges) - Math.min(...edges) <= 0.5, `${label}: left edges ${edges}, stop gap ${gap}`);
        assert.ok(gap > 0, `${label}: Stop chat needs space above the divider`);
        // The icon and dot can supply a flex baseline of their own. Compare the first line of text.
        const offsets = await page.locator(".mn_FyDetail .mj_TrackerFields_row").evaluateAll((rows) => {
            const bottom = (cell) => {
                const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode();
                const range = document.createRange();
                range.selectNodeContents(text);
                return range.getClientRects()[0].bottom;
            };
            return rows.map((row) => bottom(row.querySelector("dt")) - bottom(row.querySelector("dd")));
        });
        assert.ok(
            offsets.length >= 2 && offsets.every((offset) => Math.abs(offset) <= 0.5),
            `${label}: field offsets ${offsets}`,
        );
        console.log(`${label}: left ${edges[0]}, stop gap ${gap}`);
    } finally {
        await context.close();
    }
}

ensureDesign();
const { clock, selected_id: number } = readJson(`${DESIGN}/fixtures/for-you/state-detail-question.json`);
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
            if (width === 1280 || phone) {
                for (const theme of ["light", "dark"]) await checkSpawn(browser, platform, width, height, theme);
            }
            for (const entry of ["long", "permalink"]) {
                const { page, context } = await openPage(browser, {
                    viewport: { width, height },
                    device: phone ? { hasTouch: true } : undefined,
                    theme: "light",
                    now: clock.now,
                    url: `${base}/?screen=for-you&state=detail-question&detail-question-body=${entry}&look.for-you=new&look.shell=new&platform=${platform}`,
                });
                const detail = page.locator(".mn_ForYouHost .mn_FyDetail .mj_TrackerDetail");
                await detail.getByText("Closed · Answered", { exact: true }).waitFor();
                if (entry === "permalink")
                    assert.match(new URL(page.url()).pathname, new RegExp(`/u/[^/]+/${number}$`));
                const label = `${platform} ${width}px ${entry === "long" ? "For you" : "permalink"}`;
                const initial = await detail.evaluate((pane) => {
                    const head = pane.querySelector(".mj_TrackerDetail_head");
                    const scroll = pane.querySelector(".mj_TrackerDetail_scroll");
                    const title = scroll.querySelector(".mj_TrackerItemTitle");
                    const body = scroll.querySelector(".mj_TrackerItemBody");
                    // Include the owner-chat line when the phone places it below the other controls.
                    const controls = [...head.children].flatMap((element) => [...element.getClientRects()]);
                    const top = Math.min(...controls.map((rect) => rect.top));
                    const bottom = Math.max(...controls.map((rect) => rect.bottom));
                    const firstLinesVisible = [title, body.querySelector("p")].every((element) => {
                        const range = document.createRange();
                        range.selectNodeContents(element);
                        return [...range.getClientRects()].every((rect) => {
                            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                            return element.contains(hit);
                        });
                    });
                    const header = head.getBoundingClientRect();
                    return {
                        above: top - header.top,
                        below: title.getBoundingClientRect().top - bottom,
                        toBody: body.getBoundingClientRect().top - bottom,
                        headTop: header.top,
                        headBottom: header.bottom,
                        firstLinesVisible,
                        scrollTop: scroll.scrollTop,
                    };
                });
                assert.ok(
                    initial.above > 0 && Math.abs(initial.above - initial.below) < 0.5,
                    `${label}: ${JSON.stringify(initial)}`,
                );
                assert.ok(
                    initial.firstLinesVisible && initial.scrollTop === 0,
                    `${label}: first lines visible at the top`,
                );

                const scrolled = await detail.evaluate((pane) => {
                    const head = pane.querySelector(".mj_TrackerDetail_head");
                    const scroll = pane.querySelector(".mj_TrackerDetail_scroll");
                    const body = scroll.querySelector(".mj_TrackerItemBody");
                    scroll.scrollTop = 120;
                    const header = head.getBoundingClientRect();
                    const viewport = scroll.getBoundingClientRect();
                    const opening = body.getBoundingClientRect();
                    const x = opening.left + opening.width / 2;
                    const contentBehindHeader = Array.from({ length: Math.floor(header.height) }, (_, i) =>
                        document.elementsFromPoint(x, header.top + i).some((element) => scroll.contains(element)),
                    ).some(Boolean);
                    return {
                        scrollTop: scroll.scrollTop,
                        headTop: header.top,
                        headBottom: header.bottom,
                        clipTop: viewport.top + scroll.clientTop,
                        overflow: getComputedStyle(scroll).overflowY,
                        contentBehindHeader,
                    };
                });
                assert.equal(scrolled.scrollTop, 120, `${label}: the long question scrolls`);
                assert.equal(scrolled.headTop, initial.headTop, `${label}: header stays above the scroll viewport`);
                assert.ok(
                    scrolled.overflow === "auto" && scrolled.clipTop >= scrolled.headBottom,
                    `${label}: clip below the header`,
                );
                assert.ok(!scrolled.contentBehindHeader, `${label}: scrolled content is clipped`);
                console.log(
                    `${label}: ${initial.above}px above, ${initial.below}px to title, ${initial.toBody}px to opening message; clipped at 120px`,
                );
                await context.close();
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
