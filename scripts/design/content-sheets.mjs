/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";
import { openPhone } from "./phone.mjs";

const { server, base } = await serve();
const shots = process.env.SHEET_SHOTS;
const before = process.argv.includes("--before");
const audit = process.argv.includes("--audit");
const mode = before ? "before" : "after";
if (shots) mkdirSync(shots, { recursive: true });

const cases = {
    item: {
        query: "screen=chats&itemPanel=1",
        open: (page) => page.locator('a[href="matron://item/21"]').first().click(),
        surface: ".mn_ItemPreview",
        title: ".mn_FilePreview_name",
        body: ".mj_TrackerDetail_scroll",
        composer: ".mj_TrackerComposer",
    },
    summary: {
        query: "screen=chats&usage=1",
        open: (page) => page.locator(".mj_PinnedSummary_bar").click(),
        surface: ".mj_PinnedSummary",
        body: ".mj_PinnedSummary_scroll",
    },
    subagent: {
        query: "screen=chats&subchat=1",
        surface: ".mj_SubChatPane",
        title: ".mj_SubChatPane_title",
        body: ".mj_SubChatPane_body",
    },
    tasks: {
        query: "screen=chats&status=1&taskList=1",
        open: async (page, phone) => {
            if (phone) {
                await page.getByRole("button", { name: "Conversation actions" }).click();
                await page.getByRole("menuitem", { name: /^Tasks and decisions/ }).click();
            } else await page.locator(".mj_ChatTasksToggle").click();
        },
        surface: ".mj_ChatTasks[data-mode]",
        title: ".mj_ChatTasks_title",
        body: ".mj_ChatTasks_body",
    },
    mission: {
        query: "screen=mission",
        surface: ".mn_MissionHost",
    },
};
const looks = "look.shell=new&look.chats=new&look.tasks=new&look.for-you=new&look.projects=new&look.mission=new";

async function checkModal(page, panel) {
    assert.equal(await panel.getAttribute("aria-modal"), "true");
    const controls = panel.locator(
        "button:enabled:visible, a[href]:visible, textarea:enabled:visible, [tabindex='0']:visible",
    );
    await controls.last().focus();
    await page.keyboard.press("Tab");
    assert.ok(await controls.first().evaluate((node) => node === document.activeElement), "Tab wraps in the sheet");
    await page.keyboard.press("Shift+Tab");
    assert.ok(
        await controls.last().evaluate((node) => node === document.activeElement),
        "Shift+Tab wraps in the sheet",
    );
}

async function checkKeyboard(page, panel) {
    const input = panel.locator(".mj_TrackerComposer_input");
    const footer = panel.locator(".mj_TrackerComposer");
    const body = panel.locator(".mj_TrackerDetail_scroll");
    await footer
        .locator(".mj_TrackerComposer_file")
        .first()
        .setInputFiles(
            Array.from({ length: 10 }, (_, i) => ({
                name: `Attachment ${i + 1} with a long name.txt`,
                mimeType: "text/plain",
                buffer: Buffer.from("Fixture attachment"),
            })),
        );
    const tray = footer.locator(".mj_TrackerComposer_tray");
    assert.ok(await tray.evaluate((node) => node.scrollWidth > node.clientWidth), "attachments scroll in one row");
    await input.fill(Array.from({ length: 30 }, (_, i) => `Draft line ${i + 1}`).join("\n"));
    await page.evaluate(() => {
        Object.defineProperties(window.visualViewport, {
            height: { configurable: true, value: 320 },
            offsetTop: { configurable: true, value: 70 },
        });
        window.visualViewport.dispatchEvent(new Event("resize"));
    });
    try {
        const bounds = await panel.boundingBox();
        assert.equal(Math.round(bounds.y), 86, "sheet follows the panned viewport");
        assert.equal(Math.round(bounds.y + bounds.height), 390, "sheet ends at the visual viewport");
        assert.equal(await panel.evaluate((node) => getComputedStyle(node).paddingBottom), "0px");
        const bar = await footer.boundingBox();
        const thread = await body.boundingBox();
        assert.ok(bar.y + bar.height <= 390 && bar.y >= 86, "long draft and send stay above the keyboard");
        assert.ok(thread.height > 0 && thread.y + thread.height <= bar.y, "thread still has room to scroll");
        assert.ok(
            await input.evaluate((node) => node.scrollHeight > node.clientHeight),
            "long draft scrolls in the field",
        );
        await page.evaluate(() => {
            Object.defineProperty(window.visualViewport, "offsetTop", { configurable: true, value: 90 });
            window.visualViewport.dispatchEvent(new Event("scroll"));
        });
        const panned = await panel.boundingBox();
        assert.equal(Math.round(panned.y + panned.height), 410, "viewport scroll updates the sheet without a resize");
    } finally {
        await page.evaluate(() => {
            delete window.visualViewport.height;
            delete window.visualViewport.offsetTop;
            window.visualViewport.dispatchEvent(new Event("resize"));
        });
    }
}

async function auditPhone(browser, name, fixture, standalone) {
    const insets = standalone ? { top: 59, right: 12, bottom: 34, left: 6 } : { top: 0, right: 0, bottom: 0, left: 0 };
    const {
        tab: page,
        context,
        errors,
    } = await openPhone(
        browser,
        base,
        { params: `${fixture.query}&${looks}`, wait: "body" },
        {
            size: { width: 390, height: 844 },
            theme: "dark",
            standalone,
            insets,
            device: devices["iPhone 13"],
        },
    );
    try {
        await page.evaluate(() => (document.documentElement.dir = "rtl"));
        await fixture.open?.(page, true);
        const panel = page.locator(fixture.surface);
        const body = panel.locator(fixture.body);
        await body.waitFor();
        assert.deepEqual(
            await panel.evaluate((node) => {
                const { top } = node.getBoundingClientRect();
                const css = getComputedStyle(node);
                return [top, css.paddingRight, css.paddingBottom, css.paddingLeft, css.direction];
            }),
            [insets.top + 16, `${insets.right}px`, `${insets.bottom}px`, `${insets.left}px`, "rtl"],
        );
        assert.equal(await body.evaluate((node) => getComputedStyle(node).overscrollBehaviorY), "contain");
        await checkModal(page, panel);
        if (name === "item") {
            assert.equal(
                await panel
                    .getByRole("button", { name: /Copy comment/ })
                    .first()
                    .evaluate((node) => getComputedStyle(node).opacity),
                "1",
                "copy action stays visible on touch",
            );
        }
        if (name === "tasks") {
            await panel.locator(".mj_TrackerItemRow").first().click();
            await panel.locator(".mj_TrackerDetail_scroll").waitFor();
        }
        if (name !== "subagent") {
            await checkKeyboard(page, panel);
            assert.equal(Math.round((await panel.boundingBox()).y), insets.top + 16, "sheet restores its safe top");
        }
        const scrim = page.locator(
            { item: ".mn_ItemPreview_scrim", subagent: ".mn_HelperPaneScrim", tasks: ".mn_ChatTasksScrim" }[name],
        );
        const peekY = insets.top + 7;
        assert.ok(
            await scrim.evaluate((node, y) => document.elementFromPoint(innerWidth / 2, y) === node, peekY),
            "scrim owns the peek",
        );
        await page.mouse.click(195, peekY);
        await panel.waitFor({ state: "detached" });
        if (name === "tasks") {
            const trigger = page.getByRole("button", { name: "Conversation actions" });
            await trigger.evaluate((node) => {
                if (document.activeElement !== node) throw new Error("Tasks did not restore focus to its trigger");
            });
        }
        assert.deepEqual(errors, []);
    } finally {
        await context.close();
    }
}

try {
    for (const width of audit ? [1440, 1000, 999, 950, 768, 600, 390] : [950, 390]) {
        const phone = width === 390;
        const browser = await (phone ? webkit : chromium).launch();
        try {
            for (const [name, fixture] of Object.entries(cases)) {
                const viewport = { width, height: phone ? 844 : 800 };
                const params = `${fixture.query}&${looks}`;
                const theme = "light";
                const now = "2026-06-10T10:42:00Z";
                const insets = { top: 0, bottom: 34, left: 0, right: 0 };
                const session = phone
                    ? await openPhone(
                          browser,
                          base,
                          { params, wait: "body" },
                          {
                              size: viewport,
                              theme,
                              now,
                              standalone: true,
                              insets,
                              device: devices["iPhone 13"],
                              deviceScaleFactor: 3,
                          },
                      )
                    : await openPage(browser, {
                          viewport,
                          device: { deviceScaleFactor: 2 },
                          theme,
                          now,
                          url: `${base}/?${params}&theme=${theme}`,
                      });
                const { context, errors } = session;
                const page = session.page ?? session.tab;
                page.setDefaultTimeout(5000);
                try {
                    const chatComposer = page.locator(".mj_ChatView .mj_Composer_wrapper").last();
                    const reference = name === "item" ? await chatComposer.boundingBox() : null;
                    await fixture.open?.(page, phone);
                    const panel = page.locator(fixture.surface);
                    await panel.waitFor();
                    if (fixture.body) await panel.locator(fixture.body).waitFor();
                    if (fixture.composer) await panel.locator(fixture.composer).waitFor();
                    if (fixture.title) await panel.locator(fixture.title).waitFor();
                    if (name === "subagent") await panel.getByText("Review complete.", { exact: true }).waitFor();
                    const metrics = await panel.evaluate(
                        (node, fixture) => {
                            const rect = node.getBoundingClientRect();
                            const css = getComputedStyle(node);
                            const body = fixture.body && node.querySelector(fixture.body);
                            const composer = fixture.composer && node.querySelector(fixture.composer);
                            return {
                                position: css.position,
                                top: rect.top,
                                height: rect.height,
                                maxHeight: css.maxHeight,
                                mode: node.dataset.mode,
                                bodyBottom: body?.getBoundingClientRect().bottom,
                                composerTop: composer?.getBoundingClientRect().top,
                                composerPosition: composer && getComputedStyle(composer).position,
                                bottomPadding: parseFloat(css.paddingBottom),
                                bodyMaxHeight: body && getComputedStyle(body).maxHeight,
                            };
                        },
                        { body: fixture.body, composer: fixture.composer },
                    );
                    console.log(mode, width, name, JSON.stringify(metrics));
                    if (shots && [390, 950].includes(width)) {
                        await page.screenshot({ path: join(shots, `${name}-${width}-${mode}.png`) });
                    }

                    if (
                        !before &&
                        width < 1000 &&
                        (name === "item" || name === "subagent" || (name === "tasks" && phone))
                    ) {
                        // Resolve the actual safe area and spacing token through CSS for the current browser.
                        const topInset = await panel.evaluate((node) => {
                            const probe = document.createElement("span");
                            probe.style.paddingTop = "calc(env(safe-area-inset-top, 0px) + var(--matron-space-7))";
                            node.append(probe);
                            const inset = parseFloat(getComputedStyle(probe).paddingTop);
                            probe.remove();
                            return inset;
                        });
                        assert.ok(
                            Math.abs(metrics.top - (topInset + (phone ? insets.top : 0))) <= 1,
                            `${width} ${name} top inset`,
                        );
                        assert.equal(metrics.bottomPadding, phone ? insets.bottom : 0, `${width} ${name} safe bottom`);
                        assert.ok(Math.abs(metrics.top + metrics.height - page.viewportSize().height) <= 1);
                        const expectedTitle = await panel.evaluate(
                            (node, phone) =>
                                getComputedStyle(node)
                                    .getPropertyValue(phone ? "--matron-type-bar" : "--matron-type-row-title")
                                    .trim(),
                            phone,
                        );
                        assert.equal(
                            await panel.locator(fixture.title).evaluate((title) => getComputedStyle(title).fontSize),
                            expectedTitle,
                        );
                    }
                    if (!before && width >= 1000) {
                        if (name === "item" || name === "tasks") {
                            assert.equal(
                                metrics.mode,
                                width === 1000 ? "over" : name === "item" ? "squeeze" : "beside",
                            );
                            assert.notEqual(metrics.position, "fixed");
                        }
                        if (name === "subagent" && width === 1440) {
                            assert.notEqual(metrics.position, "fixed");
                            await page.getByRole("separator", { name: "Resize subagent pane" }).waitFor();
                        }
                    }
                    if (!before && width === 1440 && ["item", "subagent", "tasks"].includes(name)) {
                        await page.evaluate(() => (document.documentElement.dir = "rtl"));
                        await page.waitForFunction((selector) => {
                            const pane = document.querySelector(selector);
                            const app = pane.closest(".mj_App").getBoundingClientRect();
                            return Math.abs(pane.getBoundingClientRect().left - app.left) <= 1;
                        }, fixture.surface);
                        const grip = page.getByRole("separator", {
                            name: {
                                item: "Resize the item preview",
                                subagent: "Resize subagent pane",
                                tasks: "Resize Tasks sidebar",
                            }[name],
                        });
                        await grip.press("End");
                        const narrower = Number(await grip.getAttribute("aria-valuenow"));
                        await grip.press("ArrowRight");
                        assert.ok(
                            Number(await grip.getAttribute("aria-valuenow")) > narrower,
                            "RTL grip widens to the right",
                        );
                    }
                    if (!before && width < 1000 && name === "item") {
                        if (audit && width === 950) {
                            const copy = panel.getByRole("button", { name: "Copy comment" }).first();
                            await copy.focus();
                            assert.equal(await copy.evaluate((node) => getComputedStyle(node).opacity), "1");
                        }
                        assert.ok(reference, "chat composer reference is visible");
                        const row = await panel.locator(".mj_TrackerComposer_row").boundingBox();
                        assert.ok(
                            Math.abs(row.height - reference.height) <= 1,
                            `${width} composer height ${row.height} vs ${reference.height}`,
                        );
                        assert.equal(metrics.composerPosition, "relative");
                        assert.ok(metrics.bodyBottom <= metrics.composerTop, "body ends above the composer");
                        const body = panel.locator(fixture.body);
                        const footer = panel.locator(fixture.composer);
                        await footer.locator("textarea").fill("First line\nSecond line\nThird line");
                        assert.ok(
                            (await panel.locator(".mj_TrackerComposer_row").boundingBox()).height > row.height,
                            "draft grows",
                        );
                        await body.evaluate((node) => {
                            const tail = document.createElement("div");
                            tail.style.flex = "none";
                            tail.style.marginTop = "1000px";
                            tail.dataset.testTail = "";
                            tail.textContent = "Last line";
                            node.append(tail);
                            node.scrollTop = node.scrollHeight;
                        });
                        const thread = await body.boundingBox();
                        const bar = await footer.boundingBox();
                        const tail = await body.locator("[data-test-tail]").boundingBox();
                        assert.ok(thread.y + thread.height <= bar.y, "expanded composer reserves its space");
                        assert.ok(
                            tail.y >= thread.y && tail.y + tail.height <= thread.y + thread.height + 1,
                            "last line is visible",
                        );
                    }
                    assert.deepEqual(errors, []);
                } finally {
                    await context.close();
                }
            }
            if (audit && phone && !before) {
                for (const name of ["item", "subagent", "tasks"]) {
                    await auditPhone(browser, name, cases[name], true);
                }
                await auditPhone(browser, "item", cases.item, false);
            }
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
