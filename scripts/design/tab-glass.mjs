/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium, expect, webkit } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";
import { openPhone, PAGES, expectedTabBottom } from "./phone.mjs";

const TAB_HEIGHT = 62;
const lists = {
    chats: [".mj_ConversationList", ".mj_ConversationListItem_wrapper", 10],
    "for-you": [".mn_FyList", ".mn_FyRow", 10],
    // A short viewport makes the four real More rows overflow.
    more: [".mn_ShellMore_rows", ".mn_ShellMore_row", 2],
    // The composer adds 62px of height and an 8px gap above the bar.
    coordinator: [".mj_ChatView_messagePanel", ".mj_ChatView_messageList > li:not(.mj_TimelineSpacer)", 80],
};
const host = ".mn_ShellTabBarHost";
const composer = ".mj_Composer_wrapper";
const now = "2026-06-10T10:42:00Z";

async function glass(page) {
    return page.locator(host).evaluate((el) => {
        const nav = el.querySelector(".mn_ShellTabBar");
        const search = el.querySelector(".mn_ShellSearch");
        const layers = [];
        for (const node of [el, ...el.querySelectorAll("*")]) {
            for (const pseudo of [null, "::before", "::after"]) {
                const css = getComputedStyle(node, pseudo);
                if (css.display === "none" || (pseudo && css.content === "none")) continue;
                const filter = css.backdropFilter || css.webkitBackdropFilter;
                if (filter && filter !== "none") layers.push([node === el && pseudo === "::before", filter]);
            }
        }
        const rect = el.getBoundingClientRect();
        return {
            layers,
            height: rect.height,
            bottom: innerHeight - rect.bottom,
            searchSize: [search.offsetWidth, search.offsetHeight],
            gap: search.getBoundingClientRect().left - nav.getBoundingClientRect().right,
            mask: getComputedStyle(el, "::before").maskImage,
            tint: getComputedStyle(el, "::before").backgroundColor,
            fills: [nav, search].map((node) => getComputedStyle(node).backgroundColor),
        };
    });
}

async function checkList(page, name, [selector, row, clearanceAboveBar], tabBottom, label) {
    const list = page.locator(selector + ":visible");
    const geometry = () =>
        list.evaluate(
            (el, { row, host, composer }) => {
                const last = el.querySelectorAll(row);
                const item = last[last.length - 1]?.getBoundingClientRect();
                const bar = document.querySelector(host).getBoundingClientRect();
                const input = el.closest("[data-coordinator]")?.querySelector(composer)?.getBoundingClientRect();
                return {
                    scroll: el.scrollTop,
                    range: el.scrollHeight - el.clientHeight,
                    viewport: el.getBoundingClientRect().bottom,
                    padding: parseFloat(getComputedStyle(input ? el.firstElementChild : el).paddingBottom),
                    firstVisible: item?.top >= el.getBoundingClientRect().top,
                    rowBottom: item?.bottom,
                    barTop: bar.top,
                    barBottom: bar.bottom,
                    clearance: input?.top ?? bar.top,
                    composerGap: input && bar.top - input.bottom,
                };
            },
            { row, host, composer },
        );
    const scrollTo = (top) =>
        list.evaluate((el, target) => {
            el.scrollTop = target ?? el.scrollHeight;
            return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, top);
    await expect.poll(async () => (await geometry()).range, { message: `${label}: scroll range` }).toBeGreaterThan(0);
    const scrollToEnd = () =>
        expect
            .poll(
                async () => {
                    await scrollTo();
                    const { range, scroll, firstVisible, rowBottom, clearance } = await geometry();
                    return {
                        remaining: Math.round(range - scroll),
                        firstVisible,
                        overlap: Math.max(0, rowBottom - clearance),
                    };
                },
                { message: `${label}: last row clears the floating controls at the end` },
            )
            .toEqual({ remaining: 0, firstVisible: true, overlap: 0 });
    await scrollToEnd();
    const end = await geometry();
    assert.equal(end.padding, tabBottom + TAB_HEIGHT + clearanceAboveBar, `${label}: scroll clearance`);
    assert.ok(end.viewport > end.barBottom, `${label}: the scroll viewport extends below the floating bar`);
    await expect
        .poll(
            async () => {
                // Chats can lay out more content-visibility rows after a scroll. Recompute the
                // target from the live row position if that changes the scroll range.
                const { scroll, rowBottom, barTop, barBottom } = await geometry();
                const offset = (barTop + barBottom) / 2 - rowBottom;
                await scrollTo(Math.max(0, scroll - offset));
                const under = await geometry();
                return {
                    moved: under.scroll < under.range,
                    underBar: under.rowBottom > under.barTop && under.rowBottom < under.barBottom,
                    insideViewport: under.rowBottom < under.viewport,
                };
            },
            { message: `${label}: the last row scrolls behind the capsule` },
        )
        .toEqual({ moved: true, underBar: true, insideViewport: true });
    await scrollToEnd();
    if (name === "coordinator") {
        const rest = await geometry();
        assert.equal(rest.composerGap, 8, `${label}: composer clears the capsule`);
        const input = page.locator(composer + " textarea");
        await input.fill("First line\nSecond line\nThird line");
        await expect
            .poll(
                async () => {
                    const grown = await geometry();
                    return (
                        grown.composerGap === 8 &&
                        grown.clearance < rest.clearance &&
                        grown.rowBottom <= grown.clearance
                    );
                },
                { message: `${label}: the last row clears the expanded composer` },
            )
            .toBe(true);
        await input.fill("");
        await input.blur();
    }
}

ensureDesign();
const { server, base } = await serve();
try {
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch();
        try {
            for (const standalone of [true, false]) {
                const insets = { top: 0, bottom: standalone ? 34 : 0, left: 0, right: 0 };
                const tabBottom = expectedTabBottom(insets.bottom);
                for (const [name, list] of Object.entries(lists)) {
                    const page =
                        name === "coordinator"
                            ? {
                                  ...PAGES.coordinator,
                                  params: PAGES.coordinator.params + "&long=1",
                                  go: async (tab) => {
                                      await tab.getByRole("button", { name: "Conversation actions" }).click();
                                      await tab.getByRole("menuitemradio", { name: "Everything" }).click();
                                  },
                              }
                            : PAGES[name];
                    const { context, tab, errors } = await openPhone(browser, base, page, {
                        size: { width: 393, height: name === "more" ? 350 : 798 },
                        now,
                        standalone,
                        theme: standalone ? "dark" : "light",
                        insets,
                    });
                    try {
                        const label = `${engine.name()} ${standalone ? "standalone" : "web"} ${name}`;
                        await checkList(tab, name, list, tabBottom, label);
                        const facts = await glass(tab);
                        assert.deepEqual(facts.layers, [[true, "blur(24px) saturate(1.8)"]]);
                        assert.deepEqual([facts.height, facts.bottom, facts.gap], [TAB_HEIGHT, tabBottom, 8]);
                        assert.deepEqual(facts.searchSize, [62, 62]);
                        assert.notEqual(facts.mask, "none");
                        assert.match(facts.tint, standalone ? /\/ 0\.46\)$/ : /\/ 0\.5\)$/);
                        assert.deepEqual(errors, []);
                        if (engine === chromium && name === "chats") {
                            const cdp = await context.newCDPSession(tab);
                            await cdp.send("Emulation.setEmulatedMedia", {
                                features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
                            });
                            assert.ok(
                                await tab.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches),
                            );
                            const reduced = await glass(tab);
                            assert.deepEqual(reduced.layers, []);
                            assert.ok(
                                reduced.fills.every((fill) => /^rgb\(/.test(fill)),
                                "both controls are opaque",
                            );
                        }
                        console.log(`${label} passed`);
                    } finally {
                        await context.close();
                    }
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
