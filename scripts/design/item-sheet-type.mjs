/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
try {
    const browser = await chromium.launch();
    try {
        for (const width of [390, 950, 1440]) {
            const phone = width === 390;
            const sheet = width !== 1440;
            for (const theme of ["light", "dark"]) {
                const label = `${width} ${theme}`;
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: width === 1440 ? 900 : 844 },
                    device: phone ? { hasTouch: true } : undefined,
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&itemPanel=1&look.chats=new&look.shell=new&theme=${theme}`,
                });
                try {
                    const panel = page.locator(".mn_ItemPreview");
                    await page.locator('a[href="matron://item/21"]').first().click();
                    await panel.getByText("Paint the garden gate", { exact: true }).first().waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    assert.equal(await panel.getAttribute("data-mode"), sheet ? "sheet" : "squeeze", label);
                    const style = async (selector, expected, pseudo = null) => {
                        const elements = panel.locator(selector);
                        assert.ok((await elements.count()) > 0, `${label} missing ${selector}`);
                        for (const element of await elements.all()) {
                            const actual = await element.evaluate(
                                (e, { keys, pseudo }) =>
                                    Object.fromEntries(keys.map((key) => [key, getComputedStyle(e, pseudo)[key]])),
                                { keys: Object.keys(expected), pseudo },
                            );
                            assert.deepEqual(actual, expected, `${label} ${selector}${pseudo ?? ""}`);
                        }
                    };
                    const type = (fontSize, lineHeight) => ({ fontSize, lineHeight });
                    await style(".mn_FilePreview_name", {
                        ...type(phone ? "16px" : sheet ? "15px" : "13px", phone ? "18px" : sheet ? "16.5px" : "18.2px"),
                        fontWeight: "600",
                        webkitLineClamp: "2",
                        webkitBoxOrient: "vertical",
                        overflow: "hidden",
                    });
                    for (const selector of [
                        ".mj_TrackerItemHead_kind",
                        ".mj_TrackerItemHead_kindWord",
                        ".mj_TrackerItemHead_age",
                        // The owner chat link is header meta, like the age beside it.
                        ".mj_TrackerDetail_head .mn_FyOwnerChat",
                    ]) {
                        await style(selector, type("12px", phone ? "16px" : "16.8px"));
                    }
                    await style(".mj_TrackerStatusPill", type("12px", "12px"));
                    await style(".mj_TrackerFields dt", { fontSize: "11px", textTransform: "uppercase" });
                    assert.deepEqual(await panel.locator(".mj_TrackerFields dt").allTextContents(), [
                        "Mission",
                        "Origin",
                    ]);
                    for (const selector of [
                        ".mj_TrackerProse",
                        ".mj_TrackerAction",
                        ".mj_TrackerFields dd",
                        // The facts' links only: the header's owner chat reuses the class at meta size.
                        ".mj_TrackerFields .mj_TrackerFields_link",
                    ]) {
                        await style(selector, type(phone ? "14px" : "12px", phone ? "20px" : "16.8px"));
                    }
                    await style(".mj_TrackerComposer_input", type(phone ? "16px" : "13px", phone ? "20px" : "16px"));
                    await style(
                        ".mj_TrackerComposer_input",
                        {
                            fontSize: phone ? "16px" : "13px",
                            color:
                                theme === "light"
                                    ? "rgb(92, 87, 79)"
                                    : phone
                                      ? "rgb(173, 182, 195)"
                                      : "rgb(175, 184, 198)",
                        },
                        "::placeholder",
                    );
                    if (sheet) {
                        assert.equal((await panel.boundingBox()).y, 16, `${label} sheet peek`);
                        await style(".mj_TrackerFields", { marginTop: "0px" });
                    }
                    const title = panel.locator(".mn_FilePreview_name");
                    // The meta line's top is its tallest part, the status pill.
                    const kind = panel.locator(".mj_TrackerStatusPill");
                    const gap = async () => {
                        const a = await title.boundingBox();
                        const b = await kind.boundingBox();
                        return b.y - a.y - a.height;
                    };
                    const expectedGap = phone ? 6 : sheet ? 23.75 : 29.15625;
                    assert.ok(
                        Math.abs((await gap()) - expectedGap) < 0.5,
                        `${label} title-to-meta gap: ${await gap()}`,
                    );
                    if (phone) {
                        await style(
                            ".mj_TrackerComposer_input",
                            { whiteSpace: "nowrap", overflow: "hidden" },
                            "::placeholder",
                        );
                        await style(".mj_TrackerComposer_input", { textOverflow: "ellipsis" });
                        const reply = panel.getByPlaceholder("Reply to box-a…", { exact: true });
                        const height = (await reply.boundingBox()).height;
                        const longHint = "Reply to the example garden planning and review assistant…";
                        await reply.evaluate((e, hint) => (e.placeholder = hint), longHint);
                        const longReply = panel.getByPlaceholder(longHint, { exact: true });
                        assert.equal(
                            (await longReply.boundingBox()).height,
                            height,
                            `${label} long hint fits one line`,
                        );
                        await longReply.fill("First line\nSecond line\nThird line");
                        assert.ok((await longReply.boundingBox()).height > height, `${label} draft can grow`);

                        await title.evaluate((e) => {
                            e.textContent = "A deliberately long item title ".repeat(20);
                        });
                        assert.equal((await title.boundingBox()).height, 36, `${label} two-line clamp`);
                        assert.ok(Math.abs((await gap()) - 6) < 0.5, `${label} two-line title-to-meta gap`);
                    }
                    console.log(`${label}: typography passed`);
                } finally {
                    await context.close();
                }
            }
        }
    } finally {
        await browser.close();
    }
} finally {
    server.close();
}
