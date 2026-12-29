/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = ".design-out/people-chat";
fs.mkdirSync(shots, { recursive: true });
const strict = process.argv.includes("--strict");
const states = {
    open: "Only you and Priya can read this chat.",
    phone: "Only you and Sam can read this chat.",
    empty: "No messages yet.",
    invited: "Sam wants to chat with you.",
    waiting: "Waiting for Priya to open the chat.",
    not_delivered: "Priya's Matron can't take people chats yet.",
    undelivered: "Not delivered",
    expired: "This invite has expired.",
    ended: "This chat has ended.",
    cooldown: "You can ask Priya again tomorrow.",
    "switched-off": "People chats are turned off on this Matron.",
    offline: "You’re offline.",
};

async function visit(width, theme, variant, extra = "") {
    return openPage(browser, {
        viewport: { width, height: 900 },
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&look.settings=new&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}&peopleChat=${variant}${extra}`,
    });
}

try {
    for (const width of [1440, 390]) {
        for (const [variant, copy] of Object.entries(states)) {
            const { context, page } = await visit(width, "light", variant);
            try {
                const header = page.getByRole("heading", {
                    name: ["invited", "phone"].includes(variant) ? "Sam" : "Priya",
                    exact: true,
                });
                await header.waitFor();
                const titleBounds = await header.boundingBox();
                const headerBounds = await page.locator(".mj_ChatHeader").boundingBox();
                assert.ok(titleBounds.x - headerBounds.x < 120, `${width} ${variant}: title near leading edge`);
                const chat = page.locator(".mj_ChatView_body");
                assert.ok((await chat.innerText()).includes(copy), variant);
                const composer = chat.getByRole("textbox", { name: /^Message (Sam|Priya)$/ });
                const readOnly = ["expired", "ended", "cooldown", "switched-off", "offline"].includes(variant);
                assert.equal(await composer.isDisabled(), readOnly, variant);
                for (const title of [/attach/i, /record/i])
                    assert.equal(await chat.getByRole("button", { name: title }).count(), 0);
                assert.ok(
                    await chat.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
                    `${width} ${variant}: overflow`,
                );
                await page.screenshot({ path: `${shots}/${variant}-${width}-light.png` });

                if (variant === "open") {
                    assert.match(await chat.innerText(), /Priya's agent/);
                    assert.match(await chat.innerText(), /Opus · your agent/);
                    const summary = chat.locator(".mj_PeopleUpdates summary");
                    assert.equal(await summary.count(), 1);
                    assert.match(await summary.innerText(), /2 updates/);
                    assert.equal(
                        await chat.getByText("Queued messages delivered.", { exact: true }).isVisible(),
                        false,
                    );
                    await summary.focus();
                    await page.keyboard.press("Enter");
                    assert.equal(await chat.getByText("Queued messages delivered.", { exact: true }).isVisible(), true);
                    if (width === 390) assert.ok((await summary.boundingBox()).height >= 44);
                    await composer.fill("/compact");
                    await page.keyboard.press("Control+Shift+k");
                    assert.equal(await page.getByRole("listbox", { name: "Commands" }).count(), 0);
                }
                if (variant === "invited") {
                    const actions = chat.locator(".mj_PeopleBanner");
                    const block = actions.getByRole("button", { name: "Block", exact: true });
                    await block.focus();
                    await page.keyboard.press("Enter");
                    const confirm = page.getByRole("alertdialog", { name: "Block Sam?" });
                    await confirm.waitFor();
                    assert.equal(
                        await confirm
                            .getByRole("button", { name: "Cancel" })
                            .evaluate((node) => node === document.activeElement),
                        true,
                    );
                    await page.keyboard.press("Escape");
                    await confirm.waitFor({ state: "hidden" });
                    assert.equal(await block.evaluate((node) => node === document.activeElement), true);
                    if (width === 390) assert.ok((await block.boundingBox()).height >= 44);
                    const decisions = [];
                    await page.route("**/people-chats/pr_person-chat/answer", async (route) => {
                        assert.equal(route.request().method(), "POST");
                        const { decision } = route.request().postDataJSON();
                        decisions.push(decision);
                        await route.fulfill({
                            json: {
                                people_chat: {
                                    id: "pr_person-chat",
                                    convo_id: "person-chat",
                                    state: decision === "open" ? "open" : "invited",
                                    role: "invitee",
                                    people: [
                                        { name: "Priya", me: true },
                                        { name: "Sam", me: false },
                                    ],
                                    agents: [],
                                    updated_at: 1,
                                    hidden: decision === "not_now",
                                },
                            },
                        });
                    });
                    await actions.getByRole("button", { name: "Not now" }).click();
                    await actions.getByText("You can open the chat with Sam any time.").waitFor();
                    await actions.getByRole("button", { name: "Open chat" }).click();
                    await actions.waitFor({ state: "hidden" });
                    assert.deepEqual(decisions, ["not_now", "open"]);
                }
                if (variant === "not_delivered") {
                    await page.route("**/people-chats/pr_person-chat/retry", async (route) => {
                        assert.equal(route.request().method(), "POST");
                        await route.fulfill({
                            json: {
                                people_chat: {
                                    id: "pr_person-chat",
                                    convo_id: "person-chat",
                                    state: "waiting",
                                    role: "starter",
                                    people: [
                                        { name: "Sam", me: true },
                                        { name: "Priya", me: false },
                                    ],
                                    agents: [],
                                    updated_at: 1,
                                },
                            },
                        });
                    });
                    await chat.getByRole("button", { name: "Retry" }).click();
                    await chat.getByText("Waiting for Priya to open the chat.").waitFor();
                }
            } finally {
                await context.close();
            }
        }
        const { context, page } = await visit(width, "light", "open", "&list=1");
        try {
            const section = page.getByRole("region", { name: "People", exact: true });
            await section.getByRole("button", { name: "Open chat with Priya, People chat, 2 unread" }).waitFor();
            await page.screenshot({ path: `${shots}/list-${width}-light.png` });
        } finally {
            await context.close();
        }
    }

    const { context, page } = await visit(390, "dark", "phone");
    try {
        await page.locator(".mj_PeopleReaders").waitFor();
        await page.screenshot({ path: `${shots}/open-390-dark.png` });
    } finally {
        await context.close();
    }

    const developer = await visit(1440, "light", "open", "&mode=developer");
    try {
        await developer.page.locator(".mj_PeopleUpdates[open]").waitFor();
        assert.equal(await developer.page.getByText("Queued messages delivered.", { exact: true }).isVisible(), true);
    } finally {
        await developer.context.close();
    }

    const legacy = await visit(1440, "light", "absent");
    try {
        await legacy.page.locator(".mj_ChatHeader").waitFor();
        assert.equal(await legacy.page.locator(".mj_PeopleReaders, .mj_PeopleSection_label").count(), 0);
        const resources = await legacy.page.evaluate(() =>
            performance.getEntriesByType("resource").map((entry) => entry.name),
        );
        assert.ok(!resources.some((name) => /people-chat/.test(name)));
    } finally {
        await legacy.context.close();
    }
    console.log(`People chat captures written to ${shots}`);
} catch (error) {
    console.error(error);
    if (strict) process.exitCode = 1;
} finally {
    await browser.close();
    server.close();
}
