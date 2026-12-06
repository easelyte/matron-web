/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
/*
 * Run after pnpm build:design. --strict gates the same sheet parts at web/phone sizes.
 * --proto <file> --reference-only refreshes the numeric reference and prototype shots.
 * App and prototype screenshots stay in the ignored .superpowers/shots directory.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

const args = process.argv.slice(2);
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : null;
const referenceFile = "design/confirm-sheets-reference.json";
const reference = proto ? {} : JSON.parse(fs.readFileSync(referenceFile, "utf8"));
const cases = [
    ["rename", "project", "Rename…"],
    ["closeproj", "project", "Close project…"],
    ["merge", "project", "Merge into…"],
    ["closemission", "mission", "Close mission…"],
    ["moveproj", "mission", "Move to project…"],
    ["memory", "for-you&state=list&view=list&memories=demo", null],
    ["browsertools", "chats&browser-confirm=1", "Enable browser tools…"],
];
const looks = "shell projects mission memories chats for-you"
    .split(" ")
    .map((k) => "look." + k + "=new")
    .join("&");
const shots = ".superpowers/shots";
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ args: ["--no-sandbox"] });
if (!args.includes("--reference-only")) ensureDesign();
const { server, base } = await serve();
let failures = 0;
async function screenshot(page, name) {
    const path = shots + "/" + name + ".png";
    try {
        await page.screenshot({ path });
    } catch {
        await page.screenshot({ path });
    }
}
async function measure(locator) {
    return locator.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const parent = el.parentElement.getBoundingClientRect();
        const header = el.querySelector(".mn_Sheet_header, .srow");
        const title = el.querySelector(".mn_Sheet_title, .srow > b");
        const button = el.querySelector(".mn_Sheet_footer button, .b");
        const field = el.querySelector("input, textarea");
        const size = (node) => (node ? Math.round(node.getBoundingClientRect().height) : 0);
        const font = (node) => (node ? Math.round(parseFloat(getComputedStyle(node).fontSize)) : 0);
        return {
            titleFont: font(title),
            headerHeight: size(header),
            buttonFont: font(button),
            buttonHeight: size(button),
            fieldWidth: field ? Math.round(field.getBoundingClientRect().width) : 0,
            width: Math.round(b.width),
            center: Math.round(b.x + b.width / 2 - parent.x - parent.width / 2),
            anchor: Math.round(parent.bottom - b.bottom),
            verticalCenter: Math.round(b.y + b.height / 2 - parent.y - parent.height / 2),
        };
    });
}
try {
    for (const [platform, viewport] of Object.entries({
        web: { width: 1280, height: 860 },
        iphone: { width: 390, height: 844 },
    })) {
        for (const [kind, screen, label] of cases) {
            const key = platform + "-" + kind;
            console.log(key);
            if (proto) {
                const page = await browser.newPage({ viewport });
                const hash =
                    "#screen=" +
                    (kind === "memory" ? "memories" : kind === "browsertools" ? "convos" : screen) +
                    "&dev=" +
                    (platform === "web" ? "web&mw=1280" : "phone") +
                    "&theme=light&capfreeze=1&nofit=1&chrome=0";
                await page.goto(pathToFileURL(proto).href + hash, { waitUntil: "domcontentloaded", timeout: 120_000 });
                await page.evaluate((kind) => {
                    if (kind === "memory") S.memDel = 0;
                    else if (kind === "browsertools") S.dlg = { kind, id: S.chat };
                    else H.dlgopen([kind]);
                    render();
                }, kind);
                const sheet = page.locator(".ovl .shin").first();
                await sheet.waitFor();
                reference[key] = await measure(sheet);
                await screenshot(page, "proto-" + key);
                await page.close();
                if (args.includes("--reference-only")) continue;
            }
            const { page, context } = await openPage(browser, {
                viewport,
                now: "2026-06-10T10:42:00Z",
                theme: "light",
                url: base + "/?screen=" + screen + "&platform=" + platform + "&" + looks,
            });
            await page.waitForTimeout(700);
            if (kind === "memory") {
                if (platform === "iphone") {
                    await page.getByRole("button", { name: /^More/ }).click();
                    await page.locator(".mn_ShellMore_row", { hasText: "Memories" }).first().click();
                } else {
                    await page
                        .getByRole("button", { name: /Memories/ })
                        .first()
                        .click();
                }
                await page.locator(".mn_MemRow").first().click();
                await page
                    .locator(".mn_MemView")
                    .getByRole("button", { name: "Delete", exact: true })
                    .filter({ visible: true })
                    .first()
                    .click();
            } else {
                const trigger = page.getByRole("button", {
                    name:
                        kind === "browsertools"
                            ? "Conversation actions"
                            : screen === "project"
                              ? "Project actions"
                              : "Mission actions",
                });
                const item = page.getByRole("menuitem", { name: label, exact: true });
                for (let attempt = 0; attempt < 3; attempt++) {
                    try {
                        if (!(await item.isVisible())) await trigger.click();
                        await item.waitFor({ timeout: 3000 });
                        await item.press("Enter");
                        await page.locator(".mn_Sheet_confirm .mn_Sheet").waitFor({ timeout: 3000 });
                        await page.waitForTimeout(200);
                        if (await page.locator(".mn_Sheet_confirm .mn_Sheet").isVisible()) break;
                    } catch (error) {
                        if (attempt === 2) throw error;
                    }
                }
            }
            const sheet = page.locator(".mn_Sheet_confirm .mn_Sheet");
            await sheet.waitFor();
            const actual = await measure(sheet);
            const expected = { ...reference[key], titleFont: platform === "iphone" ? 20 : 16 };
            const fields = platform === "web" ? ["width", "center", "verticalCenter"] : ["width", "center", "anchor"];
            const tolerances = { titleFont: 2, buttonFont: 2, buttonHeight: 6, headerHeight: 3, fieldWidth: 3 };
            for (const field of Object.keys(tolerances)) {
                // The optional project summary and the app's second merge step are app extras.
                if (expected[field]) fields.push(field);
            }
            for (const field of fields) {
                if (Math.abs(actual[field] - expected[field]) > (tolerances[field] ?? 2)) {
                    failures++;
                    console.error(key, field, actual[field], "expected", expected[field]);
                }
            }
            await screenshot(page, "app-" + key);
            if (kind === "merge") {
                await sheet.locator(".mn_Choice").first().press("Enter");
                await sheet.getByRole("button", { name: "Merge", exact: true }).waitFor();
                await screenshot(page, "app-" + key + "-confirm");
            }
            await context.close();
        }
    }
    if (proto) fs.writeFileSync(referenceFile, JSON.stringify(reference, null, 2) + "\n");
} finally {
    await browser.close();
    server.close();
}
if (args.includes("--strict") && failures) process.exitCode = 1;
