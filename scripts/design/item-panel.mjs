/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import fs from "node:fs";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const { server, base } = await serve();
const shots = process.env.MATRON_ITEM_PANEL_SHOTS ?? `${OUT}/item-panel`;
fs.mkdirSync(shots, { recursive: true });
let count = 0,
    failures = 0;
function check(label, condition) {
    count++;
    if (!condition) {
        failures++;
        console.error(label);
    }
}
try {
    for (const width of [1440, 1280, 1050, 390]) {
        const phone = width === 390;
        const browser = await (phone ? webkit : chromium).launch();
        try {
            for (const theme of ["light", "dark"]) {
                const label = `${width} ${theme}`;
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: width === 1440 ? 900 : width === 1280 ? 800 : 844 },
                    device: phone ? { hasTouch: true } : undefined,
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&itemPanel=1&look.chats=new&look.shell=new&theme=${theme}`,
                });
                try {
                    const chat = page.locator(".mj_ChatView_wrapper");
                    const scroll = page.locator(".mj_ChatView_messagePanel");
                    const panel = page.locator(".mn_ItemPreview");
                    const first = page.locator('a[href="matron://item/21"]').first();
                    await first.waitFor({ timeout: 5000 });
                    await first.scrollIntoViewIfNeeded();
                    await page.waitForTimeout(350);
                    const url = page.url();
                    const before = await chat.boundingBox();
                    const top = await scroll.evaluate((e) => e.scrollTop);
                    await first.click();
                    await panel.waitFor({ timeout: 5000 });
                    await panel.getByText("Paint the garden gate", { exact: true }).first().waitFor();
                    await page.waitForTimeout(350);
                    const after = await chat.boundingBox();
                    const frame = await panel.boundingBox();
                    check(
                        label + " placement",
                        (await panel.getAttribute("data-mode")) ===
                            (phone ? "sheet" : width === 1050 ? "over" : "squeeze"),
                    );
                    check(label + " same URL", page.url() === url);
                    check(label + " right edge", Math.abs(frame.x + frame.width - width) < 2);
                    check(label + " preview width", phone ? frame.width === width : Math.abs(frame.width - 380) < 1);
                    check(
                        label + " chat width",
                        width >= 1100 ? after.width < before.width : Math.abs(after.width - before.width) < 2,
                    );
                    check(label + " scroll open", Math.abs((await scroll.evaluate((e) => e.scrollTop)) - top) < 2);
                    const computed = (selector, property) =>
                        panel
                            .locator(selector)
                            .first()
                            .evaluate((e, p) => getComputedStyle(e)[p], property);
                    const style = async (selector, property, expected) =>
                        check(
                            label + " " + selector + " " + property,
                            (await computed(selector, property)) === expected,
                        );
                    await style(".mn_FilePreview_header", "padding", phone ? "8px 16px 0px" : "8px 52px 8px 12px");
                    await style(".mn_FilePreview_header", "gap", "10px");
                    await style(".mn_FilePreview_header", "alignItems", "center");
                    await style(".mn_FilePreview_title", "marginTop", "0px");
                    await style(".mj_TrackerDetail_head", "paddingTop", phone ? "0px" : "14px");
                    await style(".mj_TrackerDetail_head", "paddingBottom", "0px");
                    await style(".mj_TrackerMenu_button", "height", phone ? "44px" : "26px");
                    await style(".mn_FilePreview_name", "fontSize", phone ? "16px" : "13px");
                    await style(".mn_FilePreview_name", "fontWeight", "600");
                    await style(".mn_FilePreview_name", "webkitLineClamp", "2");
                    check(
                        label + " title line height",
                        Math.abs(
                            parseFloat(await computed(".mn_FilePreview_name", "lineHeight")) - (phone ? 18 : 18.2),
                        ) < 0.1,
                    );
                    const open = panel.getByRole("button", { name: "Open in For you" });
                    const openBox = await open.boundingBox();
                    check(
                        label + " open button size",
                        Math.abs(openBox.width - (phone ? 44 : 122)) < 1 && openBox.height === (phone ? 44 : 26),
                    );
                    check(label + " open arrow", (await open.locator("span").textContent()).endsWith("↗"));
                    await style(".mn_FilePreview_open svg", "display", phone ? "block" : "none");
                    // The side panel X (new/side-panel/side-panel.pcss): the same round X as every panel.
                    if (!phone)
                        await style(
                            ".mn_FilePreview_close",
                            "backgroundColor",
                            theme === "light" ? "rgb(230, 228, 222)" : "rgb(15, 20, 28)",
                        );
                    await style(
                        ".mn_FilePreview_open",
                        "backgroundColor",
                        theme === "light" ? "rgb(10, 96, 109)" : "rgb(110, 205, 220)",
                    );
                    await style(".mn_FilePreview_open", "borderRadius", "8px");
                    await style(".mn_FilePreview_close", "width", phone ? "44px" : "32px");
                    await style(".mn_FilePreview_close", "height", phone ? "44px" : "32px");
                    await style(".mn_FilePreview_close", "borderRadius", "50%");
                    await style(".mn_FilePreview_close svg", "width", "16px");
                    await style(".mj_TrackerDetail_scroll", "paddingLeft", phone ? "16px" : "20px");
                    await style(".mj_TrackerDetail_scroll", "paddingRight", phone ? "16px" : "20px");
                    await style(".mj_TrackerFields", "gap", "4px 10px");
                    await style(".mj_TrackerFields", "alignItems", "center");
                    check(label + " mission", (await panel.getByText("Mission", { exact: true }).count()) === 1);
                    check(label + " origin", (await panel.getByText("Origin", { exact: true }).count()) === 1);
                    // The owner chat in the header: the facts' link look at meta size, a chat glyph,
                    // the title (cut with an ellipsis, never over the More button), a chevron. On a
                    // phone it takes its own line under the header row.
                    const owner = panel.locator(".mj_TrackerDetail_head button.mn_FyOwnerChat");
                    check(label + " owner chat link", (await owner.count()) === 1);
                    check(
                        label + " owner chat name",
                        (await owner.getAttribute("aria-label")) === "Open the chat Example release",
                    );
                    await style(".mn_FyOwnerChat", "fontSize", "12px");
                    await style(".mn_FyOwnerChat", "fontWeight", "500");
                    await style(".mn_FyOwnerChat_title", "textOverflow", "ellipsis");
                    check(
                        label + " owner chat glyph",
                        (await owner.locator(".mj_TrackerContext_glyph svg").count()) === 1,
                    );
                    check(
                        label + " owner chat chevron",
                        (await owner.locator(".mn_FyOwnerChat_chevron").count()) === 1,
                    );
                    const ownerBox = await owner.boundingBox();
                    const kindBox = await panel.locator(".mj_TrackerItemHead_kind").boundingBox();
                    const moreBox = await panel.locator(".mj_TrackerMenu_button").boundingBox();
                    check(
                        label + " owner chat row",
                        phone
                            ? ownerBox.y >= kindBox.y + kindBox.height - 1
                            : Math.abs(ownerBox.y + ownerBox.height / 2 - (kindBox.y + kindBox.height / 2)) < 2,
                    );
                    check(label + " owner chat clear of More", phone || ownerBox.x + ownerBox.width <= moreBox.x + 0.5);
                    check(
                        label + " owner chat inside panel",
                        ownerBox.x >= frame.x && ownerBox.x + ownerBox.width <= frame.x + frame.width + 0.5,
                    );
                    check(label + " no duplicate title", (await panel.locator(".mj_TrackerItemTitle").count()) === 0);
                    const composer = await panel.locator(".mj_TrackerComposer_row").boundingBox();
                    check(label + " composer height", Math.abs(composer.height - (phone ? 52 : 60)) < 1);
                    check(label + " composer left", Math.abs(composer.x - frame.x - (phone ? 16 : 9)) < 1);
                    check(
                        label + " composer bottom",
                        Math.abs(frame.y + frame.height - composer.y - composer.height - (phone ? 16 : 8)) < 1,
                    );
                    await style(".mj_TrackerComposer_row", "padding", phone ? "4px 10px" : "8px 10px");
                    await style(".mj_TrackerComposer_row", "gap", phone ? "8px" : "6px");
                    await style(".mj_TrackerComposer_row", "borderRadius", "28px");
                    await style(".mj_TrackerComposer_input", "fontSize", phone ? "16px" : "13px");
                    await style(".mj_TrackerComposer_input", "padding", phone ? "12px" : "14px 12px");
                    for (const kind of ["attach", "mic", "send"]) {
                        const size = phone ? "44px" : kind === "send" ? "36px" : "26px";
                        await style(".mj_TrackerComposer_" + kind, "width", size);
                        await style(".mj_TrackerComposer_" + kind, "height", size);
                    }
                    await style(".mj_TrackerComposer_row", "borderTopWidth", "0px");
                    const card = ".mj_TrackerComment_agent:has(> .mj_TrackerActions)";
                    const cardWidth = (await panel.locator(card).boundingBox()).width;
                    const detailWidth =
                        (await panel.locator(".mj_TrackerDetail_scroll").boundingBox()).width - (phone ? 32 : 40);
                    check(
                        label + " quick reply card width",
                        Math.abs(cardWidth - detailWidth * (phone ? 1 : 0.92)) < 1,
                    );
                    await style(card, "borderRadius", "12px");
                    await style(card, "borderLeftWidth", "1px");
                    await style(card + " > .mj_TrackerComment_head", "padding", "4px 9px");
                    check(
                        label + " card header height",
                        Math.abs((await panel.locator(card + " > .mj_TrackerComment_head").boundingBox()).height - 25) <
                            1,
                    );
                    await style(card + " > .mj_TrackerProse", "padding", "8px 10px");
                    await style(card + " > .mj_TrackerProse", "fontSize", phone ? "14px" : "12px");
                    await style(card + " > .mj_TrackerActions", "padding", "6px 10px");
                    await style(card + " > .mj_TrackerActions", "gap", "6px");
                    await style(card + " > .mj_TrackerActions", "borderTopWidth", "1px");
                    await style(card + " .mj_TrackerAction", "height", phone ? "44px" : "32px");
                    const options = panel.locator(card + " .mj_TrackerAction");
                    check(
                        label + " plain quick replies",
                        await options.evaluateAll(
                            (buttons) =>
                                buttons.length === 2 &&
                                buttons.every((button) => {
                                    const style = getComputedStyle(button);
                                    return (
                                        style.color === getComputedStyle(buttons[0]).color && style.boxShadow === "none"
                                    );
                                }),
                        ),
                    );
                    await style(card + " .mj_TrackerAction", "borderRadius", "8px");
                    const panelStyle = await panel.evaluate((e) => ({
                        border: getComputedStyle(e).borderLeftWidth,
                        radius: getComputedStyle(e).borderRadius,
                        grab: getComputedStyle(e, "::before").width,
                        grabHeight: getComputedStyle(e, "::before").height,
                    }));
                    check(label + " panel border", panelStyle.border === (phone ? "0px" : "1px"));
                    if (phone) {
                        check(label + " tall sheet", Math.abs(frame.y - 16) < 1 && Math.abs(frame.height - 828) < 1);
                        check(label + " sheet corner", panelStyle.radius === "16px 16px 0px 0px");
                        check(label + " grabber", panelStyle.grab === "36px" && panelStyle.grabHeight === "5px");
                        const reply = panel.getByPlaceholder("Reply to box-a…", { exact: true });
                        check(
                            label + " reply placeholder ellipsis",
                            await reply.evaluate((e) => {
                                const hint = getComputedStyle(e, "::placeholder");
                                return hint.whiteSpace === "nowrap" && hint.textOverflow === "ellipsis";
                            }),
                        );
                        const scrim = page.locator(".mn_ItemPreview_scrim");
                        check(
                            label + " dim",
                            (await scrim.evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgba(0, 0, 0, 0.4)",
                        );
                        check(
                            label + " chat remains behind scrim",
                            await page.evaluate(() =>
                                document.elementFromPoint(195, 8)?.classList.contains("mn_ItemPreview_scrim"),
                            ),
                        );
                        for (const name of ["Open in For you", "Close item preview"]) {
                            const b = await panel.getByRole("button", { name }).boundingBox();
                            check(label + " touch target " + name, b.width >= 44 && b.height >= 44);
                        }
                    }
                    if (width !== 1050) await page.screenshot({ path: `${shots}/${width}-${theme}.png` });
                    if (phone) {
                        // Dismiss via the backdrop, then reopen with a long fixture title.
                        await page.locator(".mn_ItemPreview_scrim").tap({ position: { x: 195, y: 8 } });
                        await panel.waitFor({ state: "detached" });
                        await page.locator('a[href="matron://item/22"]').first().click();
                        await panel.getByText("Choose a new colour", { exact: false }).first().waitFor();
                        check(
                            label + " two-line title",
                            Math.abs((await panel.locator(".mn_FilePreview_name").boundingBox()).height - 36) < 1,
                        );
                        check(
                            label + " two-line header height",
                            Math.abs(
                                (await panel.locator(".mn_FilePreview_header").boundingBox()).height -
                                    (phone ? 52 : 53.4),
                            ) < 1,
                        );
                        await page.screenshot({ path: `${shots}/${width}-long-title-${theme}.png` });
                    } else if (width !== 1050) {
                        await page.locator('a[href="matron://item/22"]').first().click();
                        await panel.getByText("Choose a new colour", { exact: false }).first().waitFor();
                        check(label + " swapped", (await panel.count()) === 1);
                        check(
                            label + " two-line title",
                            Math.abs((await panel.locator(".mn_FilePreview_name").boundingBox()).height - 36.4) < 1,
                        );
                        check(
                            label + " two-line header height",
                            Math.abs(
                                (await panel.locator(".mn_FilePreview_header").boundingBox()).height -
                                    (phone ? 52 : 53.4),
                            ) < 1,
                        );
                        await page.screenshot({ path: `${shots}/${width}-long-title-${theme}.png` });
                    }
                    await panel.getByRole("button", { name: "Close item preview" }).click();
                    await panel.waitFor({ state: "detached" });
                    await page.waitForTimeout(350);
                    check(label + " chat restored", Math.abs((await chat.boundingBox()).width - before.width) < 2);
                    check(label + " scroll close", Math.abs((await scroll.evaluate((e) => e.scrollTop)) - top) < 2);
                    if (!phone) {
                        await page.locator('[data-file-ref="fixture-wide-timeline.svg"]').click();
                        const file = page.locator(".mn_FilePreview:not(.mn_ItemPreview)");
                        await file.waitFor({ timeout: 5000 });
                        const fileFrame = await file.boundingBox();
                        check(label + " file width unchanged", Math.abs(fileFrame.width - 380) < 1);
                        for (const key of ["y", "height"]) {
                            check(label + " same file frame " + key, Math.abs(fileFrame[key] - frame[key]) < 2);
                        }
                        if (width === 1050) await file.getByRole("button", { name: "Close preview" }).click();
                    }
                    await page.locator('.mj_ReplyCard a[href="matron://item/41"]').click();
                    await panel.getByText("Review the example release", { exact: true }).first().waitFor();
                    check(
                        label + " reply card opened same slot",
                        (await page.locator(".mn_FilePreview").count()) === 1,
                    );
                    await page.keyboard.press("Escape");
                    await panel.waitFor({ state: "detached" });
                    await page.locator('a[href="matron://item/24"]').last().click();
                    await panel.getByRole("button", { name: "Open in For you" }).click();
                    await panel.waitFor({ state: "detached" });
                    check(label + " navigated", (await page.locator(".mn_ForYouHost, .mj_TrackerPane").count()) > 0);
                } catch (error) {
                    check(label + " " + error.message, false);
                } finally {
                    await context.close();
                }
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
console.log(`Item panel: ${count - failures}/${count} passed (${failures} failed)`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
