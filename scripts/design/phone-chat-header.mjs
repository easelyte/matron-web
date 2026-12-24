/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Run after build:design, from the checkout being served. Pass before or after and a shot directory.
// The before checkout needs the same fixtures, but only the after run asserts the new phone layout.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium, webkit } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const [mode = "after", out] = process.argv.slice(2);
assert.ok(["before", "after", "probe"].includes(mode), `Unknown mode: ${mode}`);
if (out) mkdirSync(out, { recursive: true });
const { server, base } = await serve();
const browser = await (process.env.PHONE_HEADER_WEBKIT ? webkit : chromium).launch();
const fixture = "screen=chats&look.chats=new&look.shell=new&status=1&usage=1&header=reference&taskBadge=1&theme=light";
const cases = [
    ["short-box", "short", "long-mission"],
    ["long-box", "short", "long-box"],
    ["no-mission", "long", "no-mission"],
    ["long-title", "long", "long-mission"],
    ["developer", "long", "long-mission", "&mode=developer"],
];

async function open(width, height, query) {
    const result = await openPage(browser, {
        viewport: { width, height },
        now: Date.parse("2026-06-10T10:42:00Z"),
        theme: "light",
        url: `${base}/?${fixture}&${query}`,
    });
    await result.page.locator(".mj_ChatHeader").waitFor();
    await result.page.evaluate(async () => {
        for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
    });
    return result;
}

async function read(header) {
    return header.evaluate((el) => {
        const box = el.querySelector(".mn_ChatMeta_box");
        const boxName = box?.querySelector(".mn_ChatMeta_boxName");
        const mission = el.querySelector(".mj_MissionChip_trigger");
        const name = mission?.querySelector(".mj_MissionChip_name");
        const title = el.querySelector(".mj_ChatHeader_heading");
        const titleText = el.querySelector(".mj_ChatHeader_truncated");
        const model = el.querySelector(".mn_ChatMeta_model");
        const text = document.createRange();
        text.selectNodeContents(titleText);
        const rect = (node) => node?.getBoundingClientRect();
        const drawn = (node) => Boolean(rect(node)?.width && getComputedStyle(node).visibility === "visible");
        return {
            controls: [...el.querySelectorAll(".mj_HeaderControls button")]
                .filter(drawn)
                .map((button) => button.getAttribute("aria-label")),
            box: drawn(box) ? box.title : null,
            boxClipped: boxName ? boxName.scrollWidth > boxName.clientWidth : false,
            mission: drawn(mission) ? mission.getAttribute("aria-label") : null,
            gap: drawn(box) && drawn(mission) ? Math.round((rect(mission).left - rect(box).right) * 100) / 100 : null,
            name: drawn(name)
                ? {
                      text: name.textContent,
                      ellipsis: getComputedStyle(name).textOverflow === "ellipsis",
                      clipped: name.scrollWidth > name.clientWidth,
                  }
                : null,
            titleWidth: rect(title).width,
            titleClipped:
                text.getBoundingClientRect().bottom > rect(title).bottom + 1 || title.scrollWidth > title.clientWidth,
            modelWidth: drawn(model) ? rect(model).width : 0,
        };
    });
}

async function capture(page, header, menu, name, width) {
    if (!out || width === 599) return;
    const rects = await Promise.all([header.boundingBox(), ...(menu ? [menu.boundingBox()] : [])]);
    const top = Math.floor(Math.min(...rects.map(({ y }) => y)));
    const bottom = Math.ceil(Math.max(...rects.map(({ y, height }) => y + height)));
    await page.screenshot({
        path: join(out, `${mode}-${name}-${width}.png`),
        clip: { x: 0, y: top, width, height: bottom - top },
    });
}

try {
    for (const [width, height] of [
        [390, 844],
        [320, 700],
        [599, 844],
    ]) {
        for (const [name, title, labels, extra = ""] of cases) {
            const { page, context } = await open(width, height, `title=${title}&phoneHeader=${labels}${extra}`);
            const header = page.locator(".mj_ChatHeader");
            const overflow = header.getByRole("button", { name: "Conversation actions" });
            const state = await read(header);
            console.log(width, name, JSON.stringify(state));
            if (mode === "before" && width === 599 && name === "long-title") {
                assert.ok(state.gap > 6, `Expected to reproduce the gap, got ${state.gap}px`);
            }
            if (mode === "after") {
                assert.deepEqual(state.controls, ["Search in chat", "Conversation actions"]);
                assert.ok(state.box);
                if (labels !== "long-box") assert.equal(state.boxClipped, false);
                assert.equal(await overflow.locator(".mj_TrackerNeedsYouBadge").textContent(), "1");
                if (name === "no-mission") assert.equal(state.mission, null);
                else {
                    assert.ok(state.mission);
                    assert.ok(Math.abs(state.gap - 6) < 0.1, `Expected a 6px gap, got ${state.gap}`);
                    assert.ok(state.name?.ellipsis);
                    if (labels === "long-mission") assert.ok(state.name.clipped);
                    if (labels === "long-box") assert.equal(state.name.clipped, false);
                }
                if (title === "long" && width < 599) assert.ok(state.titleClipped);
                if (name === "short-box") {
                    await header.getByRole("button", { name: /^Mission 2193/ }).click();
                    const missionMenu = header.getByRole("menu", { name: "Missions" });
                    await missionMenu.waitFor();
                    assert.equal(
                        await missionMenu.evaluate((el) => {
                            const { left, top } = el.getBoundingClientRect();
                            return el.contains(document.elementFromPoint(left + 10, top + 10));
                        }),
                        true,
                    );
                }
            }
            if (name === "no-mission" || name === "long-title") await capture(page, header, null, name, width);
            if (name === "long-title") {
                await overflow.click();
                const menu = page.locator(".mj_ConversationMenu:visible");
                await menu.waitFor();
                const items = (await menu.getByRole("menuitem").allTextContents()).map((item) => item.trim());
                console.log(width, "menu", JSON.stringify(items));
                if (mode === "after")
                    assert.deepEqual(items.slice(0, 3), ["Media", "Session status", "Tasks and decisions1"]);
                await capture(page, header, menu, "menu", width);
            }
            await context.close();
        }
    }
    for (const [width, height, query] of [
        [320, 700, "chat=c-coord&quietreq=menu&mode=quiet"],
        [390, 844, "chat=c-coord&quietreq=menu&mode=quiet"],
        [600, 844, "title=long&phoneHeader=long-mission"],
        [820, 844, "title=long&phoneHeader=long-mission"],
        [1500, 860, "title=long&phoneHeader=long-mission"],
    ]) {
        const { page, context } = await open(width, height, query);
        const state = await read(page.locator(".mj_ChatHeader"));
        const coordinator = query.includes("chat=c-coord");
        console.log(width, coordinator ? "Coordinator" : "wide", JSON.stringify(state));
        if (mode === "after" && coordinator) {
            assert.deepEqual(state.controls, ["Search in chat", "Your requests", "Conversation actions"]);
            if (width === 320) assert.equal(state.titleClipped, true);
        }
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}
