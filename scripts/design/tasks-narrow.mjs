/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const shots = path.join(OUT, "tasks-narrow");
fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const near = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);

try {
    for (const theme of ["light", "dark"]) {
        for (const [width, mode] of [
            [390, "sheet"],
            [900, "cover"],
            [1000, "over"],
            [1050, "over"],
            // Beside the chat only where 320 leaves the chat its 416 (one rule for the side panels).
            [1100, "over"],
            [1280, "beside"],
        ]) {
            const { page, context, errors, blocked } = await openPage(browser, {
                viewport: { width, height: 900 },
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme,
                url: `${base}/?screen=chats&look.shell=new&look.chats=new&look.tasks=new&status=1&taskList=1&theme=${theme}`,
            });
            assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
            const chat = page.locator(".mj_ChatView_wrapper");
            const toggle = chat.locator(".mj_ChatTasksToggle");
            const overflow = chat.getByRole("button", { name: "Conversation actions", exact: true });
            const openTasks = async () => {
                if (mode === "sheet") {
                    await overflow.click();
                    await page.getByRole("menuitem", { name: /^Tasks and decisions/ }).click();
                } else {
                    await toggle.click();
                }
            };
            const pane = page.locator(".mj_ChatTasks");
            const back = pane.getByRole("button", { name: "Back to chat", exact: true });
            await (mode === "sheet" ? overflow : toggle).waitFor();
            const before = await chat.boundingBox();
            await openTasks();
            await pane.locator(".mn_FyRow_open").first().waitFor();
            await page.locator(".mj_ChatTasks[data-mode]").waitFor();
            const actual = await pane.getAttribute("data-mode");
            const panel = await pane.boundingBox();
            const host = await chat.boundingBox();
            console.log(theme, width, actual, JSON.stringify({ before, panel, host }));
            assert.equal(actual, mode, `${theme} ${width}: tasks placement`);
            const task = pane.getByRole("region", { name: "Tasks", exact: true }).locator("[data-task-id]").first();
            assert.equal(await task.getAttribute("draggable"), "true");
            assert.equal(await task.locator(".mn_TaskGrip").count(), 0, "no grip in the task margin");
            const taskRow = task.locator(".mn_FyRow_open");
            assert.match(await taskRow.getAttribute("aria-describedby"), /.+/);
            if (mode === "beside") {
                assert.equal(await taskRow.evaluate((node) => getComputedStyle(node).cursor), "grab");
                const title = taskRow.locator(".mn_FyRow_title");
                const { x, y, height } = await title.boundingBox();
                await title.hover({ position: { x: 36, y: height / 2 } });
                assert.equal(await task.locator(".mn_TaskGrip").count(), 0, "no grip on hover");
                const second = await pane.locator(".mj_ChatTasks_task").nth(1).boundingBox();
                await page.mouse.down();
                await page.mouse.move(x + 45, second.y + second.height - 3, { steps: 10 });
                assert.equal(await task.evaluate((el) => el.classList.contains("mj_ChatTasks_task_dragging")), true);
                assert.equal(await pane.locator(".mj_ChatTasks_task_dropAfter").count(), 1);
                await page.mouse.up();
                await title.hover({ position: { x: 8, y: height / 2 } });
                const selectedTitle = await title.boundingBox();
                await page.keyboard.down("Alt");
                await page.mouse.down();
                await page.mouse.move(selectedTitle.x + 98, selectedTitle.y + height / 2, { steps: 10 });
                await page.mouse.up();
                await page.keyboard.up("Alt");
                assert.match(await page.evaluate(() => getSelection().toString()), /\S/);
                assert.equal(await pane.locator(".mn_TaskDetail").count(), 0, "selecting text leaves the list open");
                await page.evaluate(() => getSelection().removeAllRanges());
            }
            if (mode === "sheet") {
                near(panel.x, 0, "sheet left edge");
                near(panel.y, 16, "sheet peek without safe-area insets");
                near(panel.width, width, "sheet width");
                near(panel.height, 884, "sheet reaches the bottom");
                assert.equal(await back.isVisible(), false, "sheet keeps its close button");
                assert.equal(await pane.getByRole("button", { name: "Close tasks and decisions" }).isVisible(), true);
                const style = await pane.evaluate((node) => {
                    const sheet = getComputedStyle(node);
                    const grabber = getComputedStyle(node, "::before");
                    return {
                        position: sheet.position,
                        radius: sheet.borderTopLeftRadius,
                        shadow: sheet.boxShadow,
                        grabberWidth: grabber.width,
                        grabberHeight: grabber.height,
                        grabberContent: grabber.content,
                    };
                });
                assert.equal(style.position, "fixed");
                assert.ok(parseFloat(style.radius) > 0, "sheet rounded top");
                assert.notEqual(style.shadow, "none", "sheet shadow");
                assert.notEqual(style.grabberContent, "none");
                assert.equal(style.grabberWidth, "36px");
                assert.equal(style.grabberHeight, "5px");

                const title = await pane.locator(".mj_ChatTasks_title").evaluate((node) => {
                    const css = getComputedStyle(node);
                    return [css.fontSize, css.fontWeight, css.lineHeight];
                });
                assert.deepEqual(title, ["16px", "600", "18px"], "same title typography as the chat header");
                const scope = pane.getByRole("tablist", { name: "Items to show" });
                const track = await scope.evaluate((node) => {
                    const css = getComputedStyle(node);
                    return [css.backgroundColor, css.padding];
                });
                assert.notEqual(track[0], "rgba(0, 0, 0, 0)", "visible scope track");
                assert.equal(track[1], "3px", "inset selected tab");
                const thisChat = await scope.getByRole("tab", { name: "This chat" }).boundingBox();
                const all = await scope.getByRole("tab", { name: "All" }).boundingBox();
                near(thisChat.width, all.width, "equal segment widths");
                near(thisChat.height, 44, "scope tap height");

                const needsYou = pane.getByRole("region", { name: "Needs you" });
                const tasks = pane.getByRole("region", { name: "Tasks", exact: true });
                const kindX = async (section) => (await section.locator(".mn_KindGlyph").first().boundingBox()).x;
                near(await kindX(needsYou), await kindX(tasks), "kind icons share the same gutter");
                const row = tasks.locator(".mn_FyRow_open").first();
                await row.hover();
                const highlight = await row.boundingBox();
                near(highlight.x, panel.x + 4, "highlight left inset");
                near(highlight.x + highlight.width, panel.x + panel.width - 4, "highlight right inset");
                assert.notEqual(
                    await row.evaluate((node) => getComputedStyle(node).backgroundColor),
                    "rgba(0, 0, 0, 0)",
                );
                await page.mouse.move(0, 0);
                assert.equal(await pane.getByRole("region", { name: "Done" }).count(), 0, "empty Done is omitted");
            } else {
                near(panel.x + panel.width, before.x + before.width, "right edge");
                near(panel.height, before.height, "height");
            }
            if (mode === "cover") {
                assert.equal(await chat.isVisible(), false, "chat must not be visible");
                near(panel.x, before.x, "pane starts at chat edge");
                near(panel.width, before.width, "full chat pane width");
                assert.equal(await back.isVisible(), true);
                assert.equal(await back.locator("svg").count(), 1);
                const button = await back.boundingBox();
                near(button.width, 44, "back touch target width");
                near(button.height, 44, "back touch target height");
                assert.ok(button.x - panel.x < 24 && button.y - panel.y < 24, "back at top left");
            } else if (mode !== "sheet") {
                assert.equal(await chat.isVisible(), true);
                assert.equal(await back.isVisible(), false);
                if (mode === "over") {
                    near(host.width, before.width, "chat not squeezed");
                    assert.ok(panel.x > host.x && panel.x < host.x + host.width, "panel overlaps chat");
                } else {
                    near(host.x + host.width, panel.x, "panel beside chat");
                    assert.ok(host.width >= 415, "chat keeps its minimum width");
                }
            }
            await page.screenshot({ path: path.join(shots, `${width}-${theme}-list.png`) });
            const firstRow = pane.locator(".mn_FyRow_open").first();
            await firstRow.click();
            await pane.locator(".mn_TaskDetail .mj_TrackerDetail").waitFor();
            assert.equal(await pane.getAttribute("data-mode"), mode, "detail keeps placement");
            if (mode !== "sheet") assert.equal(await chat.isVisible(), mode !== "cover");
            else {
                const thread = await pane.locator(".mj_TrackerDetail_scroll").boundingBox();
                const composer = await pane.locator(".mj_TrackerComposer").boundingBox();
                assert.ok(thread.y + thread.height <= composer.y + 1, "task thread ends above its reply bar");
            }
            await page.screenshot({ path: path.join(shots, `${width}-${theme}-detail.png`) });
            if (mode === "cover") {
                await back.waitFor();
                const detailBack = await back.boundingBox();
                near(detailBack.width, 44, "detail back touch target width");
                near(detailBack.height, 44, "detail back touch target height");
                assert.ok(detailBack.x - panel.x < 24 && detailBack.y - panel.y < 24, "detail back at top left");
                assert.equal(await back.locator("svg").count(), 1);
                await back.click();
                await pane.waitFor({ state: "detached" });
                await toggle.waitFor();
                await openTasks();
                await back.click();
                await pane.waitFor({ state: "detached" });
                await openTasks();
                await back.waitFor();
                await back.press("Escape");
                await pane.waitFor({ state: "detached" });
                await toggle.waitFor();
            } else if (mode === "sheet") {
                const toList = pane.getByRole("button", { name: "Back to Tasks" });
                near((await toList.boundingBox()).height, 44, "sheet detail back touch target");
                await toList.click();
                await expect(firstRow).toBeFocused();
                assert.equal(await pane.getAttribute("data-mode"), "sheet");
                await pane.getByRole("button", { name: "Close tasks and decisions" }).click();
                await pane.waitFor({ state: "detached" });
                await openTasks();
                await pane.getByRole("button", { name: "Close tasks and decisions" }).press("Escape");
                await pane.waitFor({ state: "detached" });
            } else {
                const toList = pane.getByRole("button", { name: "Back to Tasks" });
                await toList.click();
                await expect(firstRow).toBeFocused();
                await pane.getByRole("button", { name: "Close tasks and decisions" }).click();
                await pane.waitFor({ state: "detached" });
                // Esc closes the sidebar too (one rule for the side panels).
                await openTasks();
                await pane.getByRole("button", { name: "Close tasks and decisions" }).press("Escape");
                await pane.waitFor({ state: "detached" });
            }
            assert.equal(await chat.isVisible(), true, "back/close restores chat");
            assert.deepEqual(errors, []);
            assert.deepEqual(
                blocked.filter(
                    (request) =>
                        !["GET https://journal.example/notify", "GET https://journal.example/coordinator"].includes(
                            request,
                        ),
                ),
                [],
            );
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
