/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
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
            [900, "cover"],
            [1000, "over"],
            [1050, "over"],
            [1100, "beside"],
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
            const pane = page.locator(".mj_ChatTasks");
            const back = pane.getByRole("button", { name: "Back to chat", exact: true });
            await toggle.waitFor();
            const before = await chat.boundingBox();
            await toggle.click();
            await pane.locator(".mj_TrackerItemRow").first().waitFor();
            await page.locator(".mj_ChatTasks[data-mode]").waitFor();
            const actual = await pane.getAttribute("data-mode");
            const panel = await pane.boundingBox();
            const host = await chat.boundingBox();
            console.log(theme, width, actual, JSON.stringify({ before, panel, host }));
            assert.equal(actual, mode, `${theme} ${width}: tasks placement`);
            near(panel.x + panel.width, before.x + before.width, "right edge");
            near(panel.height, before.height, "height");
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
            } else {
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
            await pane.locator(".mj_TrackerItemRow").first().click();
            await pane.locator(".mn_TaskDetail .mj_TrackerDetail").waitFor();
            assert.equal(await pane.getAttribute("data-mode"), mode, "detail keeps placement");
            assert.equal(await chat.isVisible(), mode !== "cover");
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
                await toggle.click();
                await back.click();
                await pane.waitFor({ state: "detached" });
                await toggle.click();
                await back.waitFor();
                await back.press("Escape");
                await pane.waitFor({ state: "detached" });
                await toggle.waitFor();
            } else {
                const toList = pane.getByRole("button", { name: "Back to Tasks" });
                await toList.press("Escape");
                assert.equal(await pane.isVisible(), true, "Escape leaves the sidebar open");
                await toList.click();
                await pane.getByRole("button", { name: "Close tasks and decisions" }).click();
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
