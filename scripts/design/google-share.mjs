/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Walks through sharing a document as a Google Doc and takes a picture of each step.
 * node scripts/design/google-share.mjs [out dir] [--only=form,send] [--on=iphone,mac]
 * Needs the harness build (pnpm build:design).
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium, devices, expect } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const args = process.argv.slice(2);
const option = (name) =>
    args
        .find((arg) => arg.startsWith(`--${name}=`))
        ?.slice(name.length + 3)
        .split(",");
const output = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? path.join(OUT, "google-share"));
await fs.mkdir(output, { recursive: true });

const now = Date.parse("2026-06-10T10:42:00Z");
const phone = (width) => ({ viewport: { width, height: 844 }, device: devices["iPhone 13"] });
const mac = { viewport: { width: 1440, height: 900 } };
const surfaces = {
    iphone: { ...phone(390), theme: "light" },
    mac: { ...mac, theme: "light" },
    "iphone-360": { ...phone(360), theme: "light" },
    "iphone-dark": { ...phone(390), theme: "dark" },
    "mac-dark": { ...mac, theme: "dark" },
};

const button = (scope, name, exact = true) => scope.getByRole("button", { name, exact });
const dialog = (page) => page.getByRole("dialog").last();
/** A sheet on a phone, a panel beside the document on a computer. */
const feedback = (page) => page.locator(".mn_Google_chatReview, .mn_Google_phoneReview");
const line = (page) => page.locator(".mn_Google_row");
const menu = async (page, name) => {
    await button(line(page), "More Google sharing options").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
};
const openShare = async (page) => {
    await button(page, "Share").click();
    await button(dialog(page), "Google Docs").click();
    await expect(dialog(page).locator(".mn_Google_fields")).toBeVisible();
};
const fill = async (page) => {
    await openShare(page);
    await dialog(page).getByRole("textbox", { name: "Email address" }).first().fill("maya@bloom.example ");
    await expect(button(dialog(page), "Create and share")).toBeEnabled();
};
const share = async (page) => {
    await fill(page);
    await button(dialog(page), "Create and share").click();
    await expect(dialog(page)).toContainText(/Google Doc from .?Studio/u, { timeout: 15_000 });
};
/** From here on, writes to an address that ends like this get no answer. */
const lose = (page, end) =>
    page.evaluate((end) => {
        const { fetch } = window;
        window.fetch = async (input, init) => {
            if ((init?.method ?? "GET") !== "GET" && String(input).endsWith(end))
                throw new TypeError("Failed to fetch");
            return fetch(input, init);
        };
    }, end);
const review = (page) =>
    line(page)
        .getByRole("button", { name: /^(Review|Send)$/ })
        .click();
const says = (text) => (page) => expect(line(page)).toContainText(text);

/** Each picture: the fixture it starts from, then how to get there. */
const shots = {
    form: [
        "form",
        async (page) => {
            await fill(page);
            await page.evaluate(() => document.activeElement.blur());
        },
    ],
    // A journal that can make more than a Doc.
    formats: [
        "form",
        async (page) => {
            await page.evaluate(() => {
                window.googleFixture.state.formats = ["doc", "sheet", "slides"];
                window.googleFixture.changed();
            });
            await shots.form[1](page);
            await expect(button(dialog(page), "Slides")).toBeVisible();
        },
    ],
    // Two companies: the owner says which one shares it.
    companies: [
        "companies",
        async (page) => {
            await openShare(page);
            await expect(button(dialog(page), "Choose a Google account")).toBeVisible();
            await expect(button(dialog(page), "Create and share")).toBeDisabled();
        },
    ],
    connect: ["connect", openShare],
    done: ["form", share],
    added: [
        "form",
        async (page) => {
            await share(page);
            const sheet = dialog(page);
            await sheet
                .getByRole("button", { name: /^Can comment/ })
                .last()
                .click();
            await page.getByRole("menuitemradio", { name: "Can view" }).click();
            await sheet.getByRole("textbox", { name: "Add another person" }).fill("leo@bloom.example");
            await button(sheet, "Share").click();
            await expect(sheet.getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
        },
    ],
    ask: [
        "ask",
        async (page) => {
            const ask = page.getByRole("listitem").filter({ hasText: "as a Google Doc?" });
            await expect(ask).toContainText(/From .?Studio.? · Maya can comment/u);
            await expect(button(ask, "Decline")).toBeVisible();
        },
    ],
    // The account the question names was disconnected. Another one doesn't take its place.
    "ask-gone": [
        "ask",
        async (page) => {
            await page.evaluate(() => {
                const { accounts } = window.googleFixture.state;
                accounts.push({ ...accounts[0], id: "acct_2", company: "Personal", email: "alex@example.com" });
                accounts[0].state = "disconnected";
            });
            const ask = page.getByRole("listitem").filter({ hasText: "as a Google Doc?" });
            await button(ask, "Share…").click();
            await expect(dialog(page)).toContainText("isn’t connected any more");
        },
    ],
    card: ["card", (page) => expect(page.getByText("New feedback on Spring launch proposal")).toBeVisible()],
    "v-same": ["v-same", says("Maya has the latest version")],
    "v-ahead": ["v-ahead", says(/Your text .+, .?Maya.?’s copy /u)],
    "v-feedback": ["v-feedback", says("Maya: 2 comments, 1 edit")],
    "v-both": ["v-both", says("Maya replied, look at that first")],
    "v-agreed": ["v-agreed", says(/Agreed .+ · PDF saved/)],
    menu: [
        "v-ahead",
        async (page) => {
            await button(line(page), "More Google sharing options").click();
            await expect(page.getByRole("menuitem", { name: "Stop sharing" })).toBeVisible();
        },
    ],
    // Everything has been looked at, and an edit keeps the Google Doc from being the draft.
    "menu-seen": [
        "v-feedback",
        async (page) => {
            await page.evaluate(() => {
                const { state, changed } = window.googleFixture;
                state.points = state.points.map((point) => ({ ...point, state: "seen" }));
                state.shown = state.revision;
                changed();
            });
            await says("Maya has the latest version")(page);
            await button(line(page), "More Google sharing options").click();
            await expect(page.getByRole("menuitem", { name: "See feedback" })).toBeVisible();
            await expect(page.getByRole("menuitem", { name: "Send again" })).toBeVisible();
            await expect(page.getByText("The Google Doc isn’t the same as your text. Send it first.")).toBeVisible();
        },
    ],
    review: [
        "v-both",
        async (page) => {
            await review(page);
            await expect(button(feedback(page), "Ask agent to work these in")).toBeVisible();
            await expect(feedback(page).getByText("in Google Docs", { exact: false })).toHaveCount(3);
        },
    ],
    // Suggestions still wait in Google: nothing to use directly, and one change with no words.
    "review-suggested": [
        "v-suggested",
        async (page) => {
            await review(page);
            await expect(feedback(page).getByText("May include suggested text")).toBeVisible();
            await expect(feedback(page).getByRole("link", { name: "Open in Google Docs" })).toBeVisible();
            await expect(button(feedback(page), "Use it")).toHaveCount(0);
        },
    ],
    "review-lost": [
        "v-both",
        async (page) => {
            await review(page);
            await lose(page, "/use");
            await button(feedback(page), "Use it").first().click();
            await expect(feedback(page)).toContainText("No answer yet to “Use it”.");
        },
    ],
    "review-draft": [
        "draft",
        async (page) => {
            await review(page);
            await expect(button(feedback(page), "Send with 1 reply")).toBeVisible();
        },
    ],
    send: [
        "v-ahead",
        async (page) => {
            await button(line(page), "Send").click();
            await expect(button(dialog(page), "Send")).toBeEnabled();
        },
    ],
    // No answer: the window keeps what was sent, and only that can go out again.
    "send-lost": [
        "v-ahead",
        async (page) => {
            await shots.send[1](page);
            await lose(page, "/send");
            await button(dialog(page), "Send").click();
            await expect(button(dialog(page), "Retry")).toBeEnabled();
        },
    ],
    "send-draft": [
        "draft",
        async (page) => {
            await review(page);
            await button(feedback(page), "Send with 1 reply").click();
            await expect(dialog(page)).toContainText("Yes, posters are included from the medium package.");
            await expect(button(dialog(page), "Send with 1 reply")).toBeEnabled();
        },
    ],
    "v-same-after": [
        "draft",
        async (page) => {
            await shots["send-draft"][1](page);
            await button(dialog(page), "Send with 1 reply").click();
            await expect(line(page)).toContainText("Maya has the latest version", { timeout: 20_000 });
            await expect(page.getByRole("dialog")).toHaveCount(0);
        },
    ],
    agree: [
        "v-sent",
        async (page) => {
            await menu(page, "Mark as agreed");
            await expect(dialog(page).getByRole("checkbox")).toBeChecked();
            await expect(button(dialog(page), "Mark as agreed")).toBeEnabled();
        },
    ],
    history: [
        "v-agreed",
        async (page) => {
            await page.locator(".mn_Google_version").click();
            await expect(dialog(page)).toContainText("Agreed with Maya");
        },
    ],
    stop: ["v-same", (page) => menu(page, "Stop sharing")],
    older: [
        "v-ahead",
        async (page) => {
            await page.evaluate(() => {
                const { state, changed } = window.googleFixture;
                state.older = [{ ...state.file, file_id: "g_0", copied_version: 1 }];
                changed();
            });
            await menu(page, "Change who can open it");
            await expect(dialog(page)).toContainText("Maya can still open an earlier Google Doc from ");
        },
    ],
    // Maya typed during the send, and changed things that can't be compared or held hidden characters.
    moved: [
        "v-sent",
        async (page) => {
            await page.evaluate(() => {
                const { state, point, changed } = window.googleFixture;
                const edit = { kind: "edit", author_label: "Edited in Google Docs", thread_id: null };
                state.points = [
                    point("moved", 5, {
                        ...edit,
                        text: "Another change.",
                        old_text: null,
                        new_text: null,
                        google_url: "https://docs.google.com/document/d/g_1/edit",
                    }),
                    point("hidden", 3, { ...edit, old_text: "2 March", new_text: "9 March", hidden_removed: true }),
                ];
                Object.assign(state, { moved: true, shown: null });
                changed();
            });
            await says("Maya typed while the last version was being sent")(page);
            await button(line(page), "Review").click();
            await expect(feedback(page)).toContainText("mark it as seen");
        },
    ],
    // The document changed on another device while Stop was being confirmed.
    changed: [
        "v-same",
        async (page) => {
            await menu(page, "Stop sharing");
            await page.evaluate(() => {
                const { state, changed } = window.googleFixture;
                state.file = { ...state.file, people: [{ email: "leo@bloom.example", role: "commenter" }] };
                changed();
            });
            await expect(page.getByText("The document changed, so nothing was done.", { exact: false })).toBeVisible();
            await expect(page.getByRole("dialog")).toHaveCount(0);
        },
    ],
    unknown: [
        "v-ahead",
        async (page) => {
            await page.evaluate(() => {
                window.googleFixture.state.endings.send_version = {
                    state: "claimed",
                    error: { code: "outcome_unknown", retry_after_ms: null, email: null },
                };
            });
            await button(line(page), "Send").click();
            await button(dialog(page), "Send").click();
            await expect(page.getByText("Google may have saved the change.", { exact: false })).toBeVisible({
                timeout: 20_000,
            });
        },
    ],
};

const only = option("only") ?? Object.keys(shots);
const on = option("on") ?? Object.keys(surfaces);
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
try {
    for (const surface of on)
        for (const name of only) {
            const [mode, steps] = shots[name];
            const { theme, ...options } = surfaces[surface];
            const { context, page, errors, blocked } = await openPage(browser, {
                ...options,
                theme,
                now,
                url: `${base}/?screen=chats&look.shell=new&look.chats=new&look.for-you=new&look.settings=new&theme=${theme}&docs-share=google-${mode}`,
            });
            page.setDefaultTimeout(8_000);
            try {
                if (mode !== "ask" && mode !== "card") {
                    await page.locator(".mn_DocCard").click();
                    await expect(page.getByRole("heading", { name: "Packages", exact: true })).toBeVisible();
                }
                await steps(page);
                // Nothing may push a window or the page sideways.
                const wide = await page.evaluate(() =>
                    [document.documentElement, ...document.querySelectorAll(".mn_Sheet_body, .mn_Google_row")]
                        .filter((el) => el.scrollWidth > el.clientWidth + 1)
                        .map((el) => `${el.className || el.tagName}: ${el.scrollWidth} > ${el.clientWidth}`),
                );
                assert.deepEqual(wide, []);
                assert.deepEqual(errors, []);
                assert.deepEqual(blocked, []);
            } catch (error) {
                failures.push(`${name} on ${surface}: ${error.message.split("\n").slice(0, 6).join(" ")}`);
            }
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: path.join(output, `${name}-${surface}.png`),
                scale: "css",
                animations: "disabled",
                caret: "hide",
            });
            await context.close();
        }
} finally {
    await browser.close();
    server.close();
}
for (const failure of failures) console.error(failure);
console.log(`${only.length * on.length - failures.length} of ${only.length * on.length} pictures taken in ${output}`);
process.exitCode = failures.length ? 1 : 0;
