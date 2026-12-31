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
    undelivered: "Some messages haven’t reached Priya yet.",
    expired: "This invite has expired.",
    ended: "This chat has ended.",
    cooldown: "You can ask Priya again tomorrow.",
    "switched-off": "People chats are turned off on this Matron.",
    offline: "Offline",
};

const disabledReasons = {
    expired: "Invite expired",
    ended: "Chat ended",
    cooldown: "You can ask again tomorrow",
    "switched-off": "People chats are turned off",
};

function styles(locator, ...properties) {
    return locator.evaluate((node, names) => {
        const style = getComputedStyle(node);
        return names.map((name) => style.getPropertyValue(name).trim());
    }, properties);
}

async function checkHitTarget(locator) {
    assert.equal(
        await locator.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            return [-21.5, 21.5].every((offset) => node.contains(document.elementFromPoint(x, y + offset)));
        }),
        true,
        "44px tap target",
    );
}

async function checkActions(banner, phone, filled) {
    const buttons = await banner.getByRole("button").all();
    const [reference, ...others] = buttons;
    const smallPill = await styles(
        reference,
        "height",
        "--matron-height-pill",
        "font-size",
        "line-height",
        "padding-inline-start",
    );
    assert.equal(smallPill[0], smallPill[1]);
    for (const button of others) {
        assert.deepEqual(
            await styles(button, "height", "--matron-height-pill", "font-size", "line-height", "padding-inline-start"),
            smallPill,
        );
    }
    for (const button of filled ? others : buttons) {
        const [width, border, surface, radius, pillRadius] = await styles(
            button,
            "border-top-width",
            "border-top-color",
            "background-color",
            "border-top-left-radius",
            "--matron-radius-button",
        );
        assert.ok(parseFloat(width) > 0);
        assert.notEqual(border, surface);
        assert.equal(radius, pillRadius);
    }
    const cardEdge = await banner.locator("strong").boundingBox();
    assert.equal((await reference.boundingBox()).x, cardEdge.x);
    if (phone) for (const button of buttons) await checkHitTarget(button);
}

async function visit(width, theme, variant, extra = "") {
    return openPage(browser, {
        viewport: { width, height: 900 },
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.chats=new&look.shell=new&look.settings=new&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}&peopleChat=${variant}${extra}`,
    });
}

/** The journal that takes `to`: what is written goes to the writer's own agent, or to the person picked. */
async function checkRecipient(width) {
    const phone = width === 390;
    const screenshot = (page, name) => page.screenshot({ path: `${shots}/${name}-${width}-light.png` });
    for (const [variant, own, peer] of [
        ["to-sam", "Claude", "Priya"],
        ["to-priya", "your agent", "Sam"],
    ]) {
        const { context, page, errors } = await visit(width, "light", variant);
        try {
            const line = page.locator(".mj_PeopleRecipient");
            const talk = line.getByRole("button", { name: `Talk to ${peer}`, exact: true });
            const send = page.getByRole("button", { name: "Send message" });
            await talk.waitFor();
            assert.match(await line.innerText(), new RegExp(`^To ${own}`));
            await page
                .getByText(`You and ${peer} can read this chat. Your messages go to ${own} unless you tap ${peer}.`)
                .waitFor();
            const field = page.locator(".mj_ComposerInput_input");
            assert.equal(await field.getAttribute("placeholder"), `Message ${own}…`);
            await screenshot(page, variant);

            // Switching moves nothing.
            const before = [await line.boundingBox(), await send.boundingBox()];
            if (phone) {
                const reach = await talk.evaluate((node) => {
                    const rect = node.getBoundingClientRect();
                    const x = rect.left + rect.width / 2;
                    let height = 0;
                    for (let y = rect.top - 60; y < rect.bottom + 60; y++)
                        if (node.contains(document.elementFromPoint(x, y))) height++;
                    return height;
                });
                assert.ok(reach >= 43, `Talk to ${peer}: ${reach}px tap target`);
            }
            await talk.click();
            const back = line.getByRole("button", { name: `Back to ${own}`, exact: true });
            await back.waitFor();
            assert.equal((await line.innerText()).trim(), `To ${peer}`);
            assert.equal(await field.evaluate((node) => node === document.activeElement), true);
            assert.deepEqual([await line.boundingBox(), await send.boundingBox()], before);
            await back.click();
            await talk.waitFor();

            if (variant === "to-priya") {
                await page.getByText("Sam gets a notification", { exact: true }).waitFor();
            } else {
                const fold = page.locator(".mj_SystemGroup", { hasText: "Priya and their agent" });
                const summary = fold.locator("summary");
                assert.equal((await summary.locator("span").innerText()).trim(), "Priya and their agent · 3 messages");
                await page.locator(".mj_SenderName_side", { hasText: "For you" }).waitFor();
                await summary.click();
                const inside = fold.locator(".mj_PeopleMessage");
                await inside.first().waitFor();
                assert.equal(await inside.count(), 3);
                // Opened, its messages are the same rows as the others.
                const outside = page.locator(".mj_ChatView_messageList > .mj_PeopleMessage").first();
                assert.equal((await inside.first().boundingBox()).x, (await outside.boundingBox()).x);
                const look = ["font-size", "line-height", "color", "background-color"];
                assert.deepEqual(
                    await styles(inside.first().locator(".mj_Markdown"), ...look),
                    await styles(outside.locator(".mj_Markdown"), ...look),
                );
                await screenshot(page, "to-fold-open");
                await summary.click();
                await page.getByText("do you like the blue cover?").last().click();
                await back.waitFor();
                assert.equal(await field.evaluate((node) => node === document.activeElement), true);
                await field.fill("Yes, go with the blue one");
                await screenshot(page, "to-reply");
            }
            const chat = page.locator(".mj_ChatView_body");
            assert.ok(await chat.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), `${variant}: overflow`);
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    }
    const sent = await visit(width, "light", "to-sent");
    try {
        await sent.page.getByText("Waiting for Claude…", { exact: true }).waitFor();
        await sent.page.locator('.mj_PeopleMessage[data-self="true"]').getByText("To Priya", { exact: true }).waitFor();
        await screenshot(sent.page, "to-sent");
    } finally {
        await sent.context.close();
    }
    const idle = await visit(width, "light", "to-idle");
    try {
        const { page } = idle;
        await page.locator(".mj_PeopleSubtitle", { hasText: /2 people$/ }).waitFor();
        assert.equal((await page.locator(".mj_PeopleRecipient").innerText()).trim(), "To Priya");
        if (phone) await page.getByRole("button", { name: "Chat details", exact: true }).click();
        const panel = page.locator(".mj_PeoplePanelContent");
        await panel.getByRole("button", { name: "End chat" }).waitFor();
        assert.equal(await panel.locator(".mj_PeoplePanelAgent").count(), 0);
        await screenshot(page, "to-idle");
    } finally {
        await idle.context.close();
    }
    const nobody = await visit(width, "light", "to-nobody");
    try {
        const line = nobody.page.locator(".mj_PeopleRecipient");
        await line.waitFor();
        assert.equal((await line.innerText()).trim(), "To Priya");
        assert.equal(await line.getByRole("button").count(), 0);
    } finally {
        await nobody.context.close();
    }
}

/** The reader's own agent is a session here: what the other person asks of it waits for a yes. */
async function checkSession(width, theme) {
    const phone = width === 390;
    const { context, page, errors } = await visit(width, theme, "session-price-more");
    const shot = (name) => page.screenshot({ path: `${shots}/${name}-${width}-${theme}.png` });
    try {
        const card = page.locator(".mj_PeopleAsk");
        await card.waitFor();
        assert.equal(await card.getByRole("button").count(), 7);
        const chat = page.locator(".mj_ChatView_body");
        assert.ok(await chat.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), "requests: overflow");
        // The line on top is as wide as the messages.
        const column = await page.locator(".mj_DateDivider").boundingBox();
        const readers = await page.locator(".mj_PeopleReaders").boundingBox();
        assert.ok(Math.abs(readers.x - column.x) <= 0.5 && Math.abs(readers.width - column.width) <= 0.5);
        await shot("session-requests");
        const message = page.locator('.mj_PeopleMessage[data-self="false"]', { hasText: "ones from May" });
        await message.locator(".mj_Markdown").click({ button: "right" });
        const menu = page.getByRole("menu");
        await menu.getByRole("menuitem", { name: "Let Claude do this" }).waitFor();
        await shot("session-menu");
        await page.keyboard.press("Escape");
        await card.getByRole("button", { name: "Yes to these 3" }).click();
        await page.locator('html[data-people-request="POST /asks"]').waitFor({ state: "attached" });
        assert.deepEqual(errors, []);
        if (!phone) return;
        await page.locator(".mj_ComposerAttach").click();
        await page.getByRole("menuitem", { name: "Document…" }).click();
        await page.getByRole("dialog").getByText("Budget").waitFor();
        await shot("session-documents");
    } finally {
        await context.close();
    }
}

/** The agent of the chat can be asked right where its document is read, and files that stay behind say so. */
async function checkDocumentAndFiles(width, theme) {
    const shot = (page, name) => page.screenshot({ path: `${shots}/${name}-${width}-${theme}.png` });
    for (const [variant, own] of [
        ["session-doc-priya", "Codex"],
        ["session-doc", "Claude"],
    ]) {
        const { context, page, errors } = await visit(width, theme, variant);
        try {
            await page.locator(".mn_DocCard").click();
            const ask = page.getByRole("textbox", { name: `Ask ${own} to change this…` });
            await ask.waitFor();
            await page.getByText("We open on Monday 15 June").waitFor();
            const box = await page.locator(".mn_DocMessage").boundingBox();
            assert.ok(box.x >= 0 && box.x + box.width <= width, `${variant}: the box is off the screen`);
            await shot(page, `${variant}-window`);
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    }
    const { context, page, errors } = await visit(width, theme, "session-far");
    try {
        await page.getByText("To Priya · Priya got the name, not the file").waitFor();
        await page.getByText("Priya gets the name, not the file.").waitFor();
        await shot(page, "session-far");
        assert.deepEqual(errors, []);
    } finally {
        await context.close();
    }
}

/** What the agent asks and shows is drawn as in any chat, and folded work says what went wrong in it. */
async function checkSessionEvents(width, theme) {
    const scene = async (variant, check) => {
        const { context, page, errors } = await visit(width, theme, variant);
        try {
            await check(page.locator(".mj_ChatView_messageList"), page);
            for (const row of await page.locator(".mj_ChatView_messageList .mj_EventTile").all())
                assert.ok((await row.innerText()).trim(), `${variant}: an empty row`);
            await page.screenshot({ path: `${shots}/${variant}-${width}-${theme}.png` });
            assert.deepEqual(errors, []);
        } finally {
            await context.close();
        }
    };
    for (const [variant, agent, peer] of [
        ["session-woken", "Claude", "Priya"],
        ["session-woken-priya", "Codex", "Sam"],
    ])
        await scene(variant, async (list) => {
            const card = list.locator(".mj_PromptCard");
            await card
                .getByText(`${agent} used private files for this. Change “Launch plan”? ${peer} can see it.`)
                .waitFor();
            assert.deepEqual(await card.getByRole("button").allInnerTexts(), ["Allow", "Deny"]);
            await list.locator(".mj_EventTile_systemNotice", { hasText: "Session was idle" }).waitFor();
            assert.equal(await list.locator(".mj_PeopleMessage").count(), 1);
        });
    await scene("session-refused", async (list) => {
        const headers = list.locator(".mj_TurnCard_metaVisible");
        await headers.nth(1).waitFor();
        assert.deepEqual(await headers.allTextContents(), [
            "2 steps · 1 step refused · Wrote “Launch plan”",
            "Last step failed · Read 1 file",
        ]);
    });
    await scene("session-ended-priya", async (list) => {
        const line = list.getByText("The chat ended, so this is no longer shared.");
        await line.waitFor();
        assert.ok(await line.evaluate((node) => node.scrollWidth <= node.clientWidth), "ended: the line is cut off");
        await list.locator(".mj_SenderName_displayName", { hasText: "Codex" }).waitFor();
    });
}

async function checkNewSurfaces(width) {
    const phone = width === 390;
    const screenshot = (page, name) => page.screenshot({ path: `${shots}/${name}-${width}-light.png` });

    const screen = await visit(width, "light", phone ? "phone" : "open");
    try {
        const { page } = screen;
        const name = phone ? "Sam" : "Priya";
        const agent = phone ? "Claude" : "Opus";
        const details = page.getByRole("button", { name: "Chat details", exact: true });
        await details.waitFor();
        const header = await page.locator(".mj_ChatHeader").boundingBox();
        const trigger = await details.boundingBox();
        assert.ok(trigger.x > header.x + header.width / 2);
        assert.ok(Math.abs(trigger.y + trigger.height / 2 - (header.y + header.height / 2)) <= 10);
        if (phone) {
            assert.equal(await details.locator(".mj_PeoplePortrait").count(), 2);
            await checkHitTarget(details);
            await details.click();
        }
        const panel = page.getByRole(phone ? "dialog" : "complementary", { name: "Chat details" });
        await panel.getByText(`Only ${name} can ask it in.`).waitFor();
        assert.equal(await panel.getByText(/Joins only when you @mention it/).count(), 1);
        assert.equal(await panel.getByRole("button", { name: /Listening|Add one/ }).count(), 0);
        const end = panel.getByRole("button", { name: "End chat" });
        assert.deepEqual(
            await styles(end, "height", "font-size", "border-radius"),
            await styles(panel.getByRole("button", { name: "Block" }), "height", "font-size", "border-radius"),
        );
        if (!phone) {
            const bubble = await page
                .locator('.mj_PeopleMessage[data-self="true"] .mj_EventTile_line')
                .first()
                .boundingBox();
            assert.ok(bubble.x + bubble.width < (await panel.boundingBox()).x);
        }
        await screenshot(page, "panel");
        await page.route("**/convo/activity_test/messages?**", (route) =>
            route.fulfill({
                json: {
                    events: [
                        {
                            seq: 1,
                            ts: Date.parse("2026-06-10T10:42:00Z"),
                            convo_id: "activity_test",
                            sender: "journal",
                            type: "text",
                            payload: { body: `You called ${agent}.` },
                        },
                    ],
                },
            }),
        );
        await panel.getByRole("button", { name: `${agent}'s activity` }).click();
        const activity = page.getByRole("dialog", { name: `${agent}'s activity` });
        await activity.getByText(`You called ${agent}.`).waitFor();
        await screenshot(page, "activity");
        await activity.getByRole("button", { name: "Close" }).click();
        await end.click();
        const confirm = page.getByRole("alertdialog", { name: "End chat?" });
        await confirm.getByText(`This ends the chat for you and ${name}.`).waitFor();
        await screenshot(page, "end-confirm");
        await confirm.getByRole("button", { name: "Cancel" }).click();
        if (phone) await panel.getByRole("button", { name: "Close" }).click();

        const composer = page.getByRole("textbox", { name: `Message ${name}` });
        assert.equal(
            await composer.getAttribute("placeholder"),
            phone ? `Message ${name}` : `Message ${name} · type @ to ask ${agent}`,
        );
        if (phone) {
            assert.ok(
                await composer.evaluate((field) => {
                    const { font, paddingInlineStart, paddingInlineEnd } = getComputedStyle(field);
                    const canvas = document.createElement("canvas").getContext("2d");
                    canvas.font = font;
                    return (
                        canvas.measureText(field.placeholder).width +
                            parseFloat(paddingInlineStart) +
                            parseFloat(paddingInlineEnd) <
                        field.clientWidth
                    );
                }),
            );
        }
        await composer.fill("😀 @");
        const list = page.getByRole("listbox", { name: "Mentions" });
        const rows = list.getByRole("option");
        await rows.first().waitFor();
        assert.deepEqual(await rows.locator(".mj_PeopleIdentity").allTextContents(), [
            `${agent}your agent · answers this message`,
            `${name}'s agentonly ${name} can ask it`,
            `${name}Person`,
        ]);
        assert.equal(await rows.nth(1).getAttribute("aria-disabled"), "true");
        assert.deepEqual(
            await styles(rows.first(), "height", "border-radius"),
            await styles(rows.last(), "height", "border-radius"),
        );
        if (phone) await checkHitTarget(rows.first());
        await screenshot(page, "mention-picker");
        await page.getByRole("combobox", { name: `Message ${name}` }).press("Enter");
        assert.equal(await composer.inputValue(), `😀 @${agent} `);
        assert.equal(await page.locator(".mj_PeopleMention").innerText(), `@${agent}`);
    } finally {
        await screen.context.close();
    }

    const unavailable = await visit(width, "light", "unavailable");
    try {
        const field = unavailable.page.getByRole("textbox", { name: "Message Priya" });
        await field.fill("@");
        const idle = unavailable.page.getByRole("option", { name: /none of your computers can run it/ });
        await idle.waitFor();
        assert.equal(await idle.getAttribute("aria-disabled"), "false");
        assert.ok(await unavailable.page.getByRole("button", { name: "Send message" }).isEnabled());
        await screenshot(unavailable.page, "mention-unavailable");
    } finally {
        await unavailable.context.close();
    }

    for (const variant of ["start", "no-contacts"]) {
        const { context, page } = await visit(width, "light", variant, "&list=1");
        try {
            const rowStyles = ["height", "font-size", "line-height", "padding-inline-start"];
            await page.locator(".mn_ChatRow:not(.mj_PeopleRow)").first().click({ button: "right" });
            const adjacent = await styles(page.getByRole("menuitem").first(), ...rowStyles);
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: "New chat", exact: true }).click();
            const person = page.getByRole("menuitem", { name: "Chat with a person…" });
            await person.waitFor();
            assert.deepEqual(
                await styles(person, "height", "font-size", "line-height", "padding-inline-start"),
                await styles(
                    page.getByRole("menuitem", { name: "Chat with an agent" }),
                    "height",
                    "font-size",
                    "line-height",
                    "padding-inline-start",
                ),
            );
            const menu = page.getByRole("menu", { name: "New chat" });
            const caption = menu.locator(".mn_Menu_caption");
            const [labelSize, tokenSize, casing] = await styles(
                caption,
                "font-size",
                "--matron-type-label",
                "text-transform",
            );
            assert.equal(labelSize, tokenSize);
            assert.equal(casing, "uppercase");
            assert.deepEqual(await styles(person, ...rowStyles), adjacent);
            for (const label of await menu.locator(".mn_Menu_label").all()) {
                const [nowrap] = await styles(label, "white-space");
                assert.equal(nowrap, "nowrap");
                assert.ok(
                    await label.evaluate(
                        (node) =>
                            node.getBoundingClientRect().right <=
                            node.closest('[role="menu"]').getBoundingClientRect().right,
                    ),
                );
            }
            if (variant === "start") await screenshot(page, "new-menu");
            await person.click();
            const picker = page.getByRole("dialog", { name: "Chat with a person" });
            if (variant === "no-contacts") {
                await picker.getByText(/No contacts yet.*Settings/).waitFor();
                await screenshot(page, variant);
                continue;
            }
            await picker.getByRole("button", { name: /Sam/ }).waitFor();
            await screenshot(page, "contact-picker");
            await picker.getByRole("button", { name: /Sam/ }).click();
            const form = page.getByRole("dialog", { name: "Message Sam" });
            await form.getByRole("textbox").fill("Hi Sam, can we compare notes?");
            const attempts = [];
            const retryAt = Date.parse("2026-06-10T10:43:00Z");
            await page.route("**/people-chats", async (route) => {
                if (route.request().method() !== "POST") return route.fulfill({ json: { people_chats: [] } });
                const { local_id, ...payload } = route.request().postDataJSON();
                assert.equal(typeof local_id, "string");
                assert.deepEqual(payload, { contact: "ct_sam", body: "Hi Sam, can we compare notes?" });
                attempts.push(local_id);
                if (attempts.length === 1)
                    return route.fulfill({
                        status: 409,
                        json: {
                            error: "conflict",
                            detail: "cooldown",
                            retry_at: retryAt,
                            message: "You can ask Sam again tomorrow.",
                        },
                    });
                return route.fulfill({
                    status: 201,
                    json: { people_chat: { convo_id: "new_chat" }, first_message: "posted" },
                });
            });
            await screenshot(page, "start-first-message");
            const submit = form.getByRole("button", { name: "Send and open chat" });
            const enabled = await styles(submit, "height", "font-size", "opacity");
            await submit.click();
            await form.getByRole("alert").getByText("You can ask Sam again tomorrow.").waitFor();
            assert.ok(await submit.isDisabled());
            assert.ok(await form.getByRole("textbox").isEditable());
            assert.equal(await form.getByRole("textbox").inputValue(), "Hi Sam, can we compare notes?");
            const disabled = await styles(submit, "height", "font-size", "opacity");
            assert.deepEqual(disabled.slice(0, 2), enabled.slice(0, 2));
            assert.ok(Number(disabled[2]) < Number(enabled[2]));
            await screenshot(page, "start-cooldown");
            await page.clock.setFixedTime(new Date(retryAt + 60_000));
            // Return to the form so the minute clock immediately observes the new time.
            await form.getByRole("button", { name: "Close" }).click();
            await page.getByRole("button", { name: "New chat", exact: true }).click();
            await page.getByRole("menuitem", { name: "Chat with a person…" }).click();
            await picker.getByRole("button", { name: /Sam/ }).click();
            assert.equal(await form.getByRole("textbox").inputValue(), "Hi Sam, can we compare notes?");
            await submit.click();
            await form.waitFor({ state: "hidden" });
            assert.equal(await page.locator("html").getAttribute("data-people-opened"), "new_chat");
            await page.getByRole("button", { name: "New chat", exact: true }).click();
            await page.getByRole("menuitem", { name: "Chat with a person…" }).click();
            await picker.getByRole("button", { name: /Priya/ }).click();
            await page.getByRole("heading", { name: "Priya", exact: true }).waitFor();
            assert.equal(await page.locator("html").getAttribute("data-people-opened"), "person-chat");
            assert.equal(attempts.length, 2);
            assert.equal(attempts[0], attempts[1]);
        } finally {
            await context.close();
        }
    }

    const contacts = await visit(width, "light", "start", "&list=1");
    try {
        const { page } = contacts;
        if (phone) {
            await page.locator('[data-testid="shell-tab-bar"]').getByRole("button", { name: /^More/ }).click();
            await page.locator(".mn_ShellMore_row", { hasText: "Settings" }).click();
        } else {
            await page.locator(".mj_NavRail_settings").click();
        }
        await page.locator('.mn_SetNav_item[data-group="people"]').click();
        const contact = page.getByRole("button", { name: "Message Sam", exact: true });
        await contact.waitFor();
        assert.deepEqual(
            await styles(contact, "height", "font-size", "border-radius"),
            await styles(
                page.getByRole("button", { name: "Message Priya", exact: true }),
                "height",
                "font-size",
                "border-radius",
            ),
        );
        await screenshot(page, "contact-message");
        await contact.click();
        const sam = page.getByRole("dialog", { name: "Message Sam" });
        await sam.getByRole("textbox").waitFor();
        await sam.getByRole("button", { name: "Close" }).click();
        await page.getByRole("button", { name: "Message Priya", exact: true }).click();
        await page.getByRole("dialog", { name: "Message Priya" }).getByRole("button", { name: "Open chat" }).click();
        await page.getByRole("heading", { name: "Priya", exact: true }).waitFor();
        assert.equal(await page.locator("html").getAttribute("data-people-opened"), "person-chat");
    } finally {
        await contacts.context.close();
    }

    if (phone) {
        const failed = await visit(width, "light", "start", "&list=1");
        try {
            const { page } = failed;
            const chunk = "**/people-chat-start.*.js";
            await page.route(chunk, (route) => route.abort());
            await page.getByRole("button", { name: "New chat", exact: true }).click();
            const failure = page.getByRole("alert").filter({ hasText: "Couldn’t load New chat." });
            await failure.waitFor();
            await page.unroute(chunk);
            await failure.getByRole("button", { name: "Try again" }).click();
            await page.getByRole("menuitem", { name: "Chat with a person…" }).waitFor();
        } finally {
            await failed.context.close();
        }
    }

    const cards = await visit(width, "light", "cards");
    try {
        const { page } = cards;
        const request = page.locator(".mj_PeopleAgentCard").filter({ hasText: "last quarter" });
        const ask = request.getByRole("button", { name: "Ask my Coordinator about this" });
        await ask.waitFor();
        assert.equal(await request.locator("a, img").count(), 0);
        assert.match(await request.locator("blockquote").innerText(), /\[Report\]\(https:\/\/example.test\/hidden\)/);
        const seen = page.getByRole("button", { name: "Seen", exact: true });
        assert.deepEqual(
            await styles(ask, "height", "font-size", "border-radius"),
            await styles(seen, "height", "font-size", "border-radius"),
        );
        const chatCards = page.locator(".mj_PeopleAgentCard");
        const firstCard = await chatCards.first().boundingBox();
        const secondCard = await chatCards.last().boundingBox();
        const prior = await page
            .locator(".mj_ChatView_messageList > li:has(.mj_PeopleAgentCard)")
            .first()
            .locator("xpath=./preceding-sibling::li[1]")
            .boundingBox();
        const [margin] = await styles(page.locator(".mj_PeopleMessage").last(), "margin-top");
        assert.ok(Math.abs(firstCard.y - prior.y - prior.height - parseFloat(margin)) <= 1);
        assert.ok(Math.abs(secondCard.y - firstCard.y - firstCard.height - parseFloat(margin)) <= 1);
        await screenshot(page, "chat-cards");
        await ask.click();
        await request.getByText("Asked your Coordinator.").waitFor();
    } finally {
        await cards.context.close();
    }

    const forYou = await visit(width, "light", "cards", "&look.for-you=new");
    try {
        await forYou.page.getByRole("button", { name: "Ask my Coordinator about this", exact: true }).waitFor();
        await forYou.page.getByRole("button", { name: "Dismiss", exact: true }).waitFor();
        await forYou.page.getByText("“Priya confirmed the wording.”", { exact: true }).waitFor();
        await screenshot(forYou.page, "for-you-cards");
    } finally {
        await forYou.context.close();
    }
}

try {
    for (const width of [1440, 390]) {
        let enabledComposer;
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
                if (variant === "offline") {
                    await chat.getByText("Offline", { exact: true }).waitFor();
                    assert.ok(await chat.getByRole("button", { name: "Send message" }).isDisabled());
                }
                assert.ok((await chat.innerText()).includes(copy), variant);
                const composer = chat.getByRole("textbox", { name: /^Message (Sam|Priya)$/ });
                const reason = disabledReasons[variant];
                const send = chat.getByRole("button", { name: "Send message" });
                const frame = chat.locator(".mj_Composer_wrapper");
                const frameFill = await frame.evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
                const fieldSize = await styles(composer, "min-height", "font-size", "line-height");
                const sendSize = await styles(send, "width", "height");
                const [sendOpacity] = await styles(send, "opacity");
                assert.equal(await composer.isDisabled(), !!reason, variant);
                if (variant === "open") enabledComposer = { frameFill, fieldSize, sendSize, sendOpacity };
                if (reason) {
                    assert.equal(await composer.getAttribute("placeholder"), reason);
                    assert.ok(await send.isDisabled());
                    assert.notEqual(frameFill, enabledComposer.frameFill);
                    assert.ok(Number(sendOpacity) < Number(enabledComposer.sendOpacity));
                    assert.deepEqual(fieldSize, enabledComposer.fieldSize);
                    assert.deepEqual(sendSize, enabledComposer.sendSize);
                }
                for (const title of [/attach/i, /record/i])
                    assert.equal(await chat.getByRole("button", { name: title }).count(), 0);
                assert.ok(
                    await chat.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
                    `${width} ${variant}: overflow`,
                );
                await page.screenshot({ path: `${shots}/${variant}-${width}-light.png` });

                if (variant === "open") {
                    assert.match(await chat.innerText(), /Priya's agent/);
                    const own = chat.locator('.mj_PeopleMessage[data-self="true"] .mj_Markdown').first();
                    const other = chat.locator('.mj_PeopleMessage[data-self="false"] .mj_Markdown').first();
                    assert.deepEqual(
                        await styles(own, "font-size", "line-height"),
                        await styles(other, "font-size", "line-height"),
                    );
                    assert.equal(await chat.locator(".mj_SenderName_side").innerText(), "your agent");
                    assert.equal(await chat.locator(".mj_SenderName_detail").innerText(), "harbor.test");
                    const summary = chat.locator(".mj_SystemGroup summary");
                    assert.equal(await summary.count(), 1);
                    assert.match(await summary.innerText(), /2 updates/);
                    assert.equal(
                        await chat.getByText("Queued messages delivered.", { exact: true }).isVisible(),
                        false,
                    );
                    await summary.focus();
                    await page.keyboard.press("Enter");
                    assert.equal(await chat.getByText("Queued messages delivered.", { exact: true }).isVisible(), true);
                    await composer.fill("/compact");
                    await page.keyboard.press("Control+Shift+k");
                    assert.equal(await page.getByRole("listbox", { name: "Commands" }).count(), 0);
                    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
                    await chat.locator("button.mj_ComposerSend:disabled").waitFor();
                    assert.equal(await composer.isDisabled(), false);
                    assert.equal(await chat.getByText("Offline", { exact: true }).count(), 0);
                    assert.equal(await composer.inputValue(), "/compact");
                    await page.evaluate(() => window.dispatchEvent(new Event("online")));
                    await chat.locator("button.mj_ComposerSend:not(:disabled)").waitFor();
                    assert.equal(await composer.inputValue(), "/compact");
                    assert.equal(await send.isDisabled(), false);
                }
                if (variant === "invited") {
                    const actions = chat.locator(".mj_PeopleBanner");
                    await checkActions(actions, width === 390, true);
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
                if (variant === "undelivered" || variant === "not_delivered") {
                    await checkActions(chat.locator(".mj_PeopleBanner"), width === 390, false);
                }
                if (variant === "not_delivered") {
                    let retried = false;
                    await page.route("**/people-chats/pr_person-chat/retry", async (route) => {
                        assert.equal(route.request().method(), "POST");
                        const state = retried ? "waiting" : "not_delivered";
                        retried = true;
                        await route.fulfill({
                            json: {
                                people_chat: {
                                    id: "pr_person-chat",
                                    convo_id: "person-chat",
                                    state,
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
                    await chat.getByText(/^Still not delivered/).waitFor();
                    await chat.getByRole("button", { name: "Retry" }).click();
                    await chat.getByText("Waiting for Priya to open the chat.").waitFor();
                }
            } finally {
                await context.close();
            }
        }
        await checkRecipient(width);
        await checkSession(width, width === 390 ? "dark" : "light");
        await checkDocumentAndFiles(width, width === 390 ? "light" : "dark");
        await checkSessionEvents(width, "light");
        await checkNewSurfaces(width);
        const { context, page } = await visit(width, "light", "open", "&list=1");
        try {
            const section = page.getByRole("region", { name: "People", exact: true });
            const row = section.getByRole("button", { name: "Open chat with Priya, People chat, 2 unread" });
            await row.waitFor();
            const regular = page
                .locator(".mn_ChatRow:not(.mj_PeopleRow):has(.mn_ChatRow_meta):has(.mn_ChatRow_unreadCount)")
                .first();
            for (const part of ["title", "meta", "preview", "time", "unreadCount"]) {
                const props = ["font-size", "font-weight", "line-height", "color"];
                if (part === "unreadCount") props.push("background-color");
                const selector = `.mn_ChatRow_${part}`;
                assert.deepEqual(
                    await styles(row.locator(selector), ...props),
                    await styles(regular.locator(selector), ...props),
                    part,
                );
            }
            assert.deepEqual(
                await styles(row.locator(".mn_ChatRow_text"), "row-gap"),
                await styles(regular.locator(".mn_ChatRow_text"), "row-gap"),
            );
            assert.deepEqual(
                await styles(row.locator(".mn_ChatRow_side"), "row-gap"),
                await styles(regular.locator(".mn_ChatRow_side"), "row-gap"),
            );
            const time = await row.locator(".mn_ChatRow_time").boundingBox();
            const count = await row.locator(".mn_ChatRow_unreadCount").boundingBox();
            assert.ok(time.y + time.height <= count.y);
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
        await developer.page.locator(".mj_SystemGroup[open]").waitFor();
        assert.equal(await developer.page.getByText("Queued messages delivered.", { exact: true }).isVisible(), true);
    } finally {
        await developer.context.close();
    }

    const dates = await visit(390, "light", "dates");
    try {
        const transcript = dates.page.locator(".mj_ChatView_messageList");
        await transcript.locator(".mj_SystemGroup").first().waitFor();
        assert.equal(await transcript.locator(".mj_DateDivider").count(), 2);
        assert.equal(await transcript.locator(".mj_SystemGroup").count(), 2);
        assert.equal(
            await transcript.locator("[data-event-id='3'] time").getAttribute("datetime"),
            "2026-06-09T10:42:00.000Z",
        );
    } finally {
        await dates.context.close();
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
