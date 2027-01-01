/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Docs page beside its neighbours: its header, search field, tabs and rows stand where Chats
 * has them, and a row's second line is one size and weight. Run after build:design.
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
        check(`${where}: the second line`, await lines(page), {
            types: 1,
            cut: ["mn_ChatRow_mission"],
            overflow: false,
        });
        if (!phone)
            check(
                `${where}: the empty pane's words stand in its middle`,
                await page.evaluate(() => {
                    const [pane, words] = [".mn_DocsDetail", ".mn_DocsDetail .mn_ScreenEmpty"].map((selector) =>
                        document.querySelector(selector).getBoundingClientRect(),
                    );
                    return words.y === pane.y && words.height === pane.height;
                }),
                true,
            );
        if (shots) await page.screenshot({ path: path.join(shots, `docs-${where.replace(" ", "-")}.png`) });
        await page.locator(".mn_DocsList .mn_ChatRow").nth(1).click();
        await page.locator(".mn_DocsPanel_paper h1").waitFor();
        await page.waitForTimeout(300);
        if (shots) await page.screenshot({ path: path.join(shots, `document-${where.replace(" ", "-")}.png`) });
        check(`${where}: the document has its place`, await page.locator(".mn_DocPane").count(), phone ? 0 : 1);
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
    }

await browser.close();
server.close();
for (const failure of failures) console.error(`FAIL: ${failure}`);
console.log(`Docs page: ${passed}/${passed + failures.length} checks passed`);
if (failures.length && process.argv.includes("--strict")) process.exit(1);
