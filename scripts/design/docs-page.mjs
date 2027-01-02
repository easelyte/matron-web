/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Docs page beside its neighbours: its header, search field, tabs and rows stand where Chats
 * has them, and a row's second line is one size and weight. Then the table a wide window has while
 * nothing is open, a row's menu, the way to delete a document and Recently deleted, each in the
 * app's text sizes (docs/design-tokens.md). Run after build:design.
 * `--strict` fails on a difference; `--shots <folder>` also takes the pictures.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium, devices } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const shotsArg = process.argv.indexOf("--shots");
const shots = shotsArg === -1 ? undefined : process.argv[shotsArg + 1];
if (shots) fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const LOOKS = ["shell", "chats", "for-you", "settings", "projects", "memories"]
    .map((name) => `look.${name}=new`)
    .join("&");
let passed = 0;
const failures = [];
function check(label, actual, expected) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
    else failures.push(`${label}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

async function open(query, { phone, theme }) {
    const { page, context } = await openPage(browser, {
        viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        device: phone ? devices["iPhone 13"] : { deviceScaleFactor: 2 },
        theme,
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?${query}&${LOOKS}&theme=${theme}${phone ? "&platform=iphone" : ""}`,
    });
    await page.waitForTimeout(300);
    return { page, context };
}

/** Compared by place; those with text of their own by type and colour too. */
const PIECES = {
    title: ".mj_ConversationListTitle",
    new: ".mn_ChatList_new",
    search: ".mj_ConversationSearch_field",
    tab: ".mn_ChatTabs_tab",
    "tab strip": ".mn_ChatTabs",
};
const measure = (page) =>
    page.evaluate((pieces) => {
        const round = (value) => Math.round(value * 10) / 10;
        const seen = (selector) =>
            [...document.querySelectorAll(selector)].find((node) => node.getClientRects().length && node);
        return Object.fromEntries(
            Object.entries(pieces).map(([name, selector]) => {
                const node = seen(selector);
                if (!node) return [name, null];
                const box = node.getBoundingClientRect();
                const style = getComputedStyle(node);
                const type = [style.fontSize, style.fontWeight, style.color];
                return [name, [round(box.y), round(box.height), ...(/^(title|search|tab)$/.test(name) ? type : [])]];
            }),
        );
    }, PIECES);
/** Every kind of text on the rows' second lines, and what a line cuts off. */
const lines = (page) =>
    page.evaluate(() => {
        const rows = [...document.querySelectorAll(".mn_DocsList .mn_ChatRow_meta")];
        const parts = rows.flatMap((row) => [...row.children]);
        const cut = (node) => node.scrollWidth > node.clientWidth;
        return {
            types: [
                ...new Set(
                    parts.map((part) => {
                        const { fontSize, fontWeight, color } = getComputedStyle(part);
                        return `${fontSize} ${fontWeight} ${color}`;
                    }),
                ),
            ].length,
            cut: [...new Set(parts.filter(cut).map((part) => part.className))],
            overflow: rows.some((row) => row.scrollWidth > row.clientWidth + 1),
        };
    });

const LINE = { types: 1, cut: ["mn_ChatRow_mission"], overflow: false };
const TABLE = {
    head: ".mn_DocsTable thead button",
    name: ".mn_DocsTable_name",
    cell: ".mn_DocsTable tbody td",
    link: ".mn_DocsTable_link",
};
/** The sizes and weights of each kind of text. */
const texts = (page, kinds) =>
    page.evaluate(
        (kinds) =>
            Object.fromEntries(
                Object.entries(kinds).map(([name, selector]) => [
                    name,
                    [
                        ...new Set(
                            [...document.querySelectorAll(selector)].map((node) => {
                                const { fontSize, fontWeight } = getComputedStyle(node);
                                return `${fontSize} ${fontWeight}`;
                            }),
                        ),
                    ],
                ]),
            ),
        kinds,
    );
const boxes = (page, selector) =>
    page
        .locator(selector)
        .evaluateAll((all) =>
            all
                .map((node) => node.getBoundingClientRect())
                .map(({ top, height }) => [Math.round(top), Math.round(height)]),
        );
const heights = async (page, selector) => [...new Set((await boxes(page, selector)).map(([, height]) => height))];
const tops = async (page, selector) => new Set((await boxes(page, selector)).map(([top]) => top)).size;
const rowOf = (page, title) =>
    page
        .locator(".mn_DocsPage :is(.mn_ChatRow_titleLabel, .mn_DocsTable_name)")
        .filter({ hasText: RegExp(`^${title}$`) });

/** From a row's menu to Recently deleted and back into the list. */
async function deleting({ phone, theme, where }) {
    const { page, context } = await open("screen=docs", { phone, theme });
    const shoot = async (name) => {
        await page.waitForTimeout(300);
        if (shots) await page.screenshot({ path: path.join(shots, `${name}-${where.replace(" ", "-")}.png`) });
    };
    const ask = async (title) => {
        const box = await rowOf(page, title).boundingBox();
        const [x, y] = [box.x + 20, box.y + box.height / 2];
        if (phone) {
            const touch = await context.newCDPSession(page);
            await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
            await page.getByRole("menu").waitFor();
            await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } else await page.mouse.click(x, y, { button: "right" });
        await page.getByRole("menu").waitFor();
        await shoot("menu");
        check(`${where}: what ${title}'s menu has`, await page.getByRole("menuitem").allInnerTexts(), [
            "Open chat",
            "Open mission",
            "Open project",
            "Delete…",
        ]);
        await page.getByRole("menuitem", { name: "Delete…" }).click();
        await page.getByRole("dialog").waitFor();
    };
    const words = () => page.getByRole("dialog").locator(".mn_SheetText").innerText();
    await ask("Invitations");
    await shoot("google-first");
    check(
        `${where}: a document that is in Google Docs`,
        await words(),
        "Priya can still open “Invitations” in Google Docs. Stop sharing it there, then you can delete it here.",
    );
    await page.getByRole("button", { name: "Stop sharing" }).click();
    await page.getByRole("dialog", { name: "Delete document?" }).waitFor();
    check(
        `${where}: and once that has stopped`,
        await words(),
        "Priya can’t open “Invitations” any more. The Google copy stays in your Google Drive. You can restore the document for 30 days.",
    );
    await page.getByRole("button", { name: "Cancel" }).click();
    await ask("Opening day");
    await shoot("delete");
    check(
        `${where}: what goes with it`,
        await words(),
        "Sam can’t open “Opening day” any more. You can restore the document for 30 days. Comments don’t come back.",
    );
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    check(`${where}: it left the list`, await rowOf(page, "Opening day").count(), 0);
    await page.getByRole("button", { name: "Recently deleted (4)" }).click();
    await page.locator(".mn_DocsTrash").waitFor();
    await shoot("recently-deleted");
    const row = phone ? ".mn_DocsTrash_row" : ".mn_DocsTrash tbody tr";
    check(`${where}: Recently deleted's rows`, await heights(page, row), [phone ? 54 : 39]);
    check(
        `${where}: Recently deleted's text`,
        await texts(page, {
            title: ".mn_DocsTrash h1",
            note: ".mn_DocsTrash_note",
            name: ".mn_DocsTrash :is(.mn_ChatRow_titleLabel, tbody th)",
            about: ".mn_DocsTrash :is(.mn_ChatRow_box, tbody td)",
        }),
        {
            title: [phone ? "15px 600" : "20px 600"],
            note: ["12px 400"],
            name: [phone ? "15px 600" : "13px 600"],
            about: [phone ? "12px 500" : "12px 400"],
        },
    );
    await page.getByRole("button", { name: "Restore Opening day" }).click();
    await page.getByRole("button", { name: "Restore Opening day" }).waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Back to Docs" }).click();
    check(`${where}: it is back in the list`, await rowOf(page, "Opening day").count(), 1);

    // Deleted elsewhere while it is open: what says so starts where the words above it do.
    await rowOf(page, "Opening day").click();
    await page.locator(".mn_DocsPanel_paper h1").waitFor();
    const start = (selector) =>
        page
            .locator(selector)
            .first()
            .evaluate((node) => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return Math.round(range.getBoundingClientRect().left);
            });
    const bar = phone ? undefined : await start(".mn_DocShare_words");
    await page.evaluate(() => {
        const save = window.fetch;
        window.fetch = (input, init) =>
            init?.method === "PUT"
                ? Promise.resolve(Response.json({ error: "not_found" }, { status: 404 }))
                : save(input, init);
    });
    await page.getByRole("textbox", { name: "Title" }).fill("Opening day, in June");
    await page.waitForTimeout(1500);
    await page.evaluate(() => fetch("https://journal.example/docs/opening-day", { method: "DELETE" }));
    const said = page.locator(".mn_DocShare_state");
    await said.nth(1).waitFor();
    await shoot("ended");
    check(
        `${where}: a document that is gone`,
        await start(".mn_DocShare_state"),
        bar ?? (await start(".mn_Sheet_title")),
    );
    const [first, second] = await said.evaluateAll((all) =>
        all.map((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const [line] = range.getClientRects();
            return [line.top, line.bottom];
        }),
    );
    check(`${where}: its lines follow each other`, second[0] - first[1] < 12, true);
    await context.close();
}

for (const phone of [false, true])
    for (const theme of ["light", "dark"]) {
        const where = `${phone ? "phone" : "wide"} ${theme}`;
        const chats = await open("screen=chats&list=1", { phone, theme });
        const wanted = await measure(chats.page);
        await chats.context.close();
        const { page, context } = await open("screen=docs", { phone, theme });
        const actual = await measure(page);
        for (const name of Object.keys(PIECES)) check(`${where}: ${name} as on Chats`, actual[name], wanted[name]);
        check(
            `${where}: no empty capsule in the header`,
            await page.locator(".mn_DocsList .mj_ConversationListHeaderActions:empty").isVisible(),
            false,
        );
        if (shots) await page.screenshot({ path: path.join(shots, `docs-${where.replace(" ", "-")}.png`) });
        if (!phone) {
            check(`${where}: the table's text`, await texts(page, TABLE), {
                head: ["11px 600"],
                name: ["13px 600"],
                cell: ["12px 400"],
                link: ["12px 400"],
            });
            check(`${where}: rows of one height`, await heights(page, ".mn_DocsTable tbody tr"), [39]);
            check(
                `${where}: the table has the whole page`,
                await page.evaluate(() => {
                    const [list, whole] = [".mn_DocsTable", ".mn_DocsPage"].map(
                        (selector) => document.querySelector(selector).getBoundingClientRect().width,
                    );
                    return list === whole;
                }),
                true,
            );
            // A link in a row goes where it says, and leaves the document closed.
            await page.locator(".mn_DocsTable_link", { hasText: "Opening plans" }).click();
            check(
                `${where}: the chat's link opens the chat`,
                [
                    await page.evaluate(() => document.documentElement.dataset.openedChat),
                    await page.locator(".mn_DocPane").count(),
                ],
                ["chat-launch", 0],
            );
        }
        await rowOf(page, "Opening day").click();
        await page.locator(".mn_DocsPanel_paper h1").waitFor();
        await page.waitForTimeout(300);
        check(`${where}: where the document belongs, in one line`, await texts(page, { link: ".mn_DocOrigin_link" }), {
            link: ["12px 400"],
        });
        check(`${where}: those on one height`, await tops(page, ".mn_DocOrigin_link"), 1);
        if (shots) await page.screenshot({ path: path.join(shots, `document-${where.replace(" ", "-")}.png`) });
        check(`${where}: the document has its place`, await page.locator(".mn_DocPane").count(), phone ? 0 : 1);
        if (!phone) check(`${where}: the second line`, await lines(page), LINE);
        // On the narrowest phones too, all of the open document's actions stand in one row.
        if (phone) await page.setViewportSize({ width: 360, height: 780 });
        const row = page.locator(".mn_DocShare_bar > button").filter({ visible: true });
        const middles = await row.evaluateAll((all) =>
            all.map((node) => node.getBoundingClientRect()).map(({ top, bottom }) => Math.round((top + bottom) / 2)),
        );
        check(`${where}: one row of actions`, new Set(middles).size, 1);
        const words = await row.allInnerTexts();
        check(`${where}: their order`, words.slice(-3, -1), ["Download", "Delete"]);
        const bold = await page
            .locator(".mn_DocShare_from strong")
            .first()
            .evaluate((node) => getComputedStyle(node).fontWeight);
        check(`${where}: a bold name`, bold, "700");
        await context.close();
        await deleting({ phone, theme, where });
    }

await browser.close();
server.close();
for (const failure of failures) console.error(`FAIL: ${failure}`);
console.log(`Docs page: ${passed}/${passed + failures.length} checks passed`);
if (failures.length && process.argv.includes("--strict")) process.exit(1);
