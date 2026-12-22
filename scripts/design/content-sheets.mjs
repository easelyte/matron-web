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

try {
    for (const width of audit ? [1024, 950, 768, 600, 390] : [950, 390]) {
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
                    if (!before && width < 1000 && name === "item") {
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
        } finally {
            await browser.close();
        }
    }
} finally {
    server.close();
}
