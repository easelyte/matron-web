/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DESIGN, ensureDesign, openPage, readJson, serve } from "./lib.mjs";

const phase = process.argv[2] ?? "after";
assert.ok(phase === "before" || phase === "after", "Use before or after as the screenshot prefix");
const out = path.resolve(process.env.MATRON_DESIGN_OUT ?? path.join(homedir(), "work/cf/narrow"));
await mkdir(out, { recursive: true });

ensureDesign();
const { clock, selected_id: selectedId } = readJson(`${DESIGN}/fixtures/for-you/state-detail-question.json`);
const title = "Review the sample release checklist and prepare the follow-up for the next planning session";
const { server, base } = await serve();
try {
    const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
    try {
        const url = `${base}/?screen=for-you&state=detail-question&look.for-you=new&look.shell=new&platform=web`;
        const { page, errors } = await openPage(browser, {
            viewport: { width: 960, height: 800 },
            theme: "light",
            now: clock.now,
            url,
        });
        await page.evaluate(() => localStorage.setItem("matron-list-width.for-you", "340"));
        const fixture = readJson(`${DESIGN}/fixtures/for-you/items.json`);
        const question = fixture.items.find(({ id }) => id === selectedId);
        const mission = fixture.missions.find(({ id }) => id === question.mission_id);
        mission.name = title;
        // The chat dedicated to the mission carries the same title in the header.
        question.agent = title;
        question.created_at = new Date(Date.parse(clock.now) - 6 * 60_000).toISOString();
        await page.route("**/design/fixtures/for-you/items.json", (route) => route.fulfill({ json: fixture }));
        await page.goto(url);
        const ready = await page.waitForFunction(() => document.documentElement.dataset.ready);
        assert.equal(await ready.jsonValue(), "1", errors.join(" | "));
        await page.evaluate(() => document.fonts.ready);

        const header = page.locator(".mn_ForYouHost .mj_TrackerDetail_head");
        const tabs = page.getByRole("tablist", { name: "For you lists" });
        const lastTab = tabs.getByRole("tab", { name: /Spare allowance/ });
        const kindWord = header.locator(".mj_TrackerItemHead_kindWord");
        const linkTitle = header.locator(".mn_FyOwnerChat_title");
        const capture = (locator, part) => locator.screenshot({ path: path.join(out, `${phase}-${part}.png`) });
        const checkEllipsis = async () => {
            assert.ok(
                await linkTitle.evaluate(
                    (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis",
                ),
                "The long header title truncates",
            );
        };
        assert.equal(await linkTitle.textContent(), title);
        const headerWidth = (await header.boundingBox()).width;
        const listWidth = (await page.getByRole("region", { name: "For you", exact: true }).boundingBox()).width;
        assert.ok(headerWidth >= 500 && headerWidth <= 540, `Expected a narrow detail pane, got ${headerWidth}px`);
        assert.equal(listWidth, 340);
        await capture(header, "header");
        await capture(tabs, "tabs");

        if (phase === "after") {
            assert.ok(!(await kindWord.isVisible()), "The narrow header hides the kind word");
            await header.getByRole("img", { name: "Question", exact: true }).waitFor();
            await checkEllipsis();
            assert.ok(
                await header.evaluate((el) => {
                    const centers = [...el.children]
                        .filter((child) => child.getClientRects().length)
                        .map((child) => child.getBoundingClientRect())
                        .map(({ top, height }) => top + height / 2);
                    return Math.max(...centers) - Math.min(...centers) < 1;
                }),
                "The header controls share one row",
            );
            assert.equal(await tabs.evaluate((el) => getComputedStyle(el).scrollbarWidth), "thin");
        }

        await lastTab.focus();
        await lastTab.scrollIntoViewIfNeeded();
        const strip = await tabs.boundingBox();
        const last = await lastTab.boundingBox();
        assert.ok(last.x >= strip.x && last.x + last.width <= strip.x + strip.width + 1);
        await capture(tabs, "tabs-end");

        if (phase === "after") {
            await page.setViewportSize({ width: 1120, height: 800 });
            await kindWord.waitFor({ state: "visible" });
            await checkEllipsis();
        }
        console.log(`${phase}: crops of the ${headerWidth}px header and ${listWidth}px list saved to ${out}`);
    } finally {
        await browser.close();
    }
} finally {
    server.close();
}
