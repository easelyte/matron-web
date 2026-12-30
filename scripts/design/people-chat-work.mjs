/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* A people chat linked to a mission: header, work lines, cards, tiles, details and the sheets. */

import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = ".design-out/people-chat-work";
fs.mkdirSync(shots, { recursive: true });
const strict = process.argv.includes("--strict");

const lists = {
    link: null,
    missions: [
        { mission_id: "ms_reels", num: 4, title: "Reels", shared_by: "me" },
        { mission_id: "ms_covers", num: 9, title: "Covers", shared_by: "peer" },
    ],
    work_chats: [
        { convo_id: "work-chat", title: "Reels edit", box: "laptop", can_report: true, on_mission: true },
        { convo_id: "old-chat", title: "Song ideas", box: "desk", can_report: false, on_mission: false },
    ],
};

async function visit(width, theme, variant, { missions = lists.missions, status = 200 } = {}) {
    const calls = [];
    const view = await openPage(browser, {
        viewport: { width, height: width === 390 ? 844 : 900 },
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&look.settings=new&look.projects=new&look.tasks=new&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}&peopleChat=${variant}`,
        device: { deviceScaleFactor: 2 },
        prepare: (page) =>
            page.route("**/people-chats/**", async (route) => {
                const request = route.request();
                calls.push([request.method(), new URL(request.url()).pathname, request.postDataJSON()]);
                if (request.method() === "GET") return route.fulfill({ json: { ...lists, missions } });
                if (status !== 200) return route.fulfill({ status, json: { error: "conflict", detail: "not_shared" } });
                return route.fulfill({ json: { seq: 90 } });
            }),
    });
    return { ...view, calls };
}

/** How high the finger can miss and still press it. */
async function reach(locator) {
    await locator.scrollIntoViewIfNeeded();
    return locator.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        let height = 0;
        for (let y = rect.top - 40; y < rect.bottom + 40; y++) {
            const hit = document.elementFromPoint(x, y);
            if (hit && node.contains(hit)) height++;
        }
        return height;
    });
}

async function checkTargets(page, scope) {
    for (const button of await page.locator(scope).getByRole("button").all()) {
        // The sheets' own close button is every sheet's.
        if ((await button.getAttribute("aria-label")) === "Close") continue;
        const height = await reach(button);
        assert.ok(height >= 43, `${await button.innerText()}: ${height}px tap target`);
    }
}

async function inside(page) {
    const wide = await page.locator(".mj_ChatView_body").evaluate((node) => node.scrollWidth - node.clientWidth);
    assert.ok(wide <= 1, `${wide}px too wide`);
}

async function run(width, theme) {
    const phone = width === 390;
    const shot = (page, name) => page.screenshot({ path: `${shots}/${name}-${width}-${theme}.png` });
    const scene = async (variant, check, options) => {
        const { context, page, errors, calls } = await visit(width, theme, variant, options);
        try {
            await page.locator(".mj_PeopleRecipient").waitFor();
            await check(page, calls);
            await inside(page);
            assert.deepEqual(errors, [], variant);
        } catch (error) {
            await shot(page, `failed-${variant}`);
            throw new Error(`${variant} at ${width}`, { cause: error });
        } finally {
            await context.close();
        }
    };
    const details = async (page) => {
        if (phone) await page.getByRole("button", { name: "Chat details", exact: true }).click();
        const linked = page.locator(".mj_PeopleLinked, section[aria-label=Mission]");
        await linked.waitFor();
        return linked;
    };
    const subtitle = (page) => page.locator(".mj_PeopleSubtitle").innerText();

    await scene("link-ask", async (page, calls) => {
        const card = page.locator(".mj_PeopleAgentCard");
        await card.getByText("Let Codex do work from this chat?").waitFor();
        await card.getByRole("button", { name: "Yes", exact: true }).waitFor();
        assert.equal(await subtitle(page), "Reels");
        assert.equal(await page.locator(".mj_SendingLabel").count(), 0);
        if (phone) await checkTargets(page, ".mj_PeopleAgentCard");
        await shot(page, "ask");
        await card.getByRole("button", { name: "Change work chat" }).click();
        const sheet = page.getByRole("dialog");
        await sheet.getByRole("button", { name: /^Song ideas/ }).waitFor();
        assert.equal(await sheet.getByRole("button", { name: /^Song ideas/ }).isDisabled(), true);
        await shot(page, "pick-work-chat");
        if (phone) await checkTargets(page, "[role=dialog]:not([aria-hidden])");
        await sheet.getByRole("button", { name: /^New work chat/ }).click();
        await sheet.waitFor({ state: "detached" });
        assert.deepEqual(calls.at(-1), ["PUT", "/people-chats/pr_person-chat/work-chat", { new: true }]);
        await card.getByRole("button", { name: "Yes", exact: true }).click();
        assert.equal(await page.locator("html").getAttribute("data-people-card-action"), "Yes");
    });
    await scene("link-words", async (page) => {
        await page.locator("blockquote", { hasText: "The second one feels long to me" }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Change work chat" }).count(), 0);
        await shot(page, "words");
    });
    await scene("link-busy", async (page) => {
        await page.getByTestId("timeline").getByText("Codex is on it: Reel 2", { exact: true }).waitFor();
        await shot(page, "busy");
    });
    await scene("link-sign-in", async (page) => {
        await page.locator(".mj_PeopleLine", { hasText: "Codex needs to sign in again on your computer." }).waitFor();
        assert.equal(await page.locator(".mj_PeopleFold, .mj_SendingLabel").count(), 0);
        await shot(page, "sign-in");
    });
    await scene("link-done", async (page, calls) => {
        const answer = page.locator(".mj_PeopleMessage", { hasText: "Only you see this" });
        await answer.getByText("Reel 2 is 22 seconds now. I cut the opening.").waitFor();
        assert.equal(await page.getByTestId("timeline").getByText("Codex is on it").count(), 0);
        assert.equal(await page.getByTestId("timeline").getByText("Codex finished").count(), 0);
        await answer.getByText("On Reel 2. Sam can open it.").waitFor();
        await answer.locator(".mn_MediaPlay").waitFor();
        if (phone) await checkTargets(page, ".mj_PeopleAnswer");
        await shot(page, "done");
        await answer.getByRole("button", { name: /^reel-2-v3/ }).click();
        await page.waitForFunction(() => document.documentElement.dataset.peopleItem === "12");
        await answer.getByRole("button", { name: "Show Sam" }).click();
        await answer.getByText("Shown to Sam", { exact: true }).waitFor();
        assert.deepEqual(calls.at(-1), ["POST", "/people-chats/pr_person-chat/work/cw_1/show", { seq: 4 }]);
        await shot(page, "shown");
    });
    await scene(
        "link-done",
        async (page) => {
            await page.getByRole("button", { name: "Show Sam" }).click();
            await page.getByTestId("timeline").getByText("You and Sam don't share this mission any more.").waitFor();
            await page.getByRole("button", { name: "Show Sam" }).waitFor();
            await shot(page, "show-refused");
        },
        { status: 409 },
    );
    await scene("link-states", async (page) => {
        await page.getByTestId("timeline").getByText("Codex has a question: Reel 2").waitFor();
        await page.getByTestId("timeline").getByText("The song file is missing.").waitFor();
        if (phone) await checkTargets(page, ".mj_PeopleLine");
        await shot(page, "states");
        await page.getByRole("button", { name: "Open work chat" }).click();
        assert.equal(await page.locator("html").getAttribute("data-people-opened"), "work-chat");
    });
    await scene(phone ? "link-sam" : "link-mac", async (page) => {
        const line = page.locator(".mj_PeopleLine", { hasText: "Priya's Codex finished: Reel 2" });
        await line.getByText("New file", { exact: true }).waitFor();
        assert.equal(await page.locator(".mj_PeopleFold").count(), 0);
        if (phone) await checkTargets(page, ".mj_PeopleLine");
        await shot(page, "sam");
        const linked = await details(page);
        await linked.getByText("Reel 2 · New file").waitFor();
        await linked.getByText("Shared by Priya").waitFor();
        await linked.getByText("Claude works in: Reels plan").waitFor();
        if (phone) await checkTargets(page, ".mj_PeopleLinked");
        await shot(page, "details");
        await linked.getByRole("button", { name: "Unlink" }).click();
        await page.getByRole("alertdialog").getByText("Unlink Reels?").waitFor();
        await shot(page, "unlink");
        await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
        if (phone) await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
        await line.getByRole("button", { name: /^Reel 2/ }).click();
        await page.locator(".mn_SharedItem").getByText("Cut it for the small screen.").waitFor();
        await shot(page, "item");
        await page.getByRole("button", { name: "Back to Chat" }).click();
        await line.waitFor();
    });
    await scene("link-none", async (page, calls) => {
        assert.match(await subtitle(page), /^People chat/);
        const linked = await details(page);
        await shot(page, "not-linked");
        await linked.getByRole("button", { name: "Link to a mission" }).click();
        await page
            .getByRole("dialog")
            .getByRole("button", { name: /^Covers/ })
            .waitFor();
        await shot(page, "pick-mission");
        await page
            .getByRole("dialog")
            .getByRole("button", { name: /^Covers/ })
            .click();
        await page.waitForTimeout(100);
        assert.deepEqual(calls.at(-1), ["PUT", "/people-chats/pr_person-chat/link", { mission_id: "ms_covers" }]);
    });
    await scene(
        "link-none",
        async (page) => {
            await (await details(page)).getByRole("button", { name: "Link to a mission" }).click();
            await page.getByText("You don’t share a mission with Sam yet.").waitFor();
            await shot(page, "no-missions");
        },
        { missions: [] },
    );
    // The journal does not offer it: nothing of it shows, and no card either.
    await scene("link-off", async (page) => {
        assert.match(await subtitle(page), /^People chat/);
        assert.equal(await page.locator(".mj_PeopleAgentCard, .mj_PeopleLink").count(), 0);
        await shot(page, "off");
    });
}

try {
    for (const width of [390, 1440]) for (const theme of ["light", "dark"]) await run(width, theme);
    console.log(`People chat work captures written to ${shots}`);
} catch (error) {
    console.error(error);
    if (strict) process.exitCode = 1;
} finally {
    await browser.close();
    server.close();
}
