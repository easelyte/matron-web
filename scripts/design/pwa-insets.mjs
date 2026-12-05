/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { webkit, devices } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";

// This is the installed page's native chrome contract; the harness cannot
// render the actual iOS status bar. Verify the real entry document too.
const entry = fs.readFileSync("src/index.html", "utf8");
assert.match(entry, /name="apple-mobile-web-app-status-bar-style" content="black-translucent"/);
assert.match(entry, /viewport-fit=cover/);

const shots = process.argv[2];
if (shots) fs.mkdirSync(shots, { recursive: true });
ensureDesign();
const { server, base } = await serve();
const browser = await webkit.launch();
const context = await browser.newContext({
    ...devices["iPhone 15"],
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    reducedMotion: "reduce",
});
await context.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
});
// WebKit desktop cannot override its native env() values. Substitute only those
// expressions in the served CSS, before parsing, preserving the entire cascade.
await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === "/") {
        const response = await route.fetch();
        const body = (await response.text()).replace(
            'content="width=device-width, initial-scale=1"',
            'content="width=device-width, initial-scale=1, viewport-fit=cover"',
        );
        return route.fulfill({ response, body });
    }
    if (!url.pathname.endsWith(".css")) return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(
        /env\(safe-area-inset-(top|right|bottom|left)(?:\s*,[^)]*)?\)/g,
        (_, side) => ({ top: "59px", bottom: "34px", left: "0px", right: "0px" })[side],
    );
    return route.fulfill({ response, body });
});
const problems = [];
try {
    for (const [name, params] of [
        ["coordinator", "coordinator=1"],
        ["chats", "list=1"],
        ["chat", ""],
    ]) {
        const page = await context.newPage();
        await page.goto(`${base}/?screen=chats&${params}&theme=dark&platform=web&look.shell=new&look.chats=new`);
        await page.waitForFunction(() => document.documentElement.dataset.ready);
        await page
            .locator(name === "chats" ? ".mj_ConversationListHeader" : ".mj_ComposerInput_input")
            .first()
            .waitFor();
        await page.evaluate(() => document.fonts.ready);
        const facts = await page.evaluate(() => {
            const box = (selector) =>
                [...document.querySelectorAll(selector)].find((el) => el.getBoundingClientRect().height);
            const rect = (el) => el?.getBoundingClientRect();
            const bar = rect(box(".mn_ShellTabBar"));
            const composer = rect(box(".mj_Composer_wrapper"));
            const field = box("textarea.mj_ComposerInput_input");
            const titleNode = box(".mj_ChatHeader_heading, .mj_ConversationListTitle");
            const title = rect(titleNode);
            const search = rect(box(".mn_ShellSearch"));
            const frame = document.querySelector(".mj_App_wrapper");
            const css = field && getComputedStyle(field);
            const placeholder = field && getComputedStyle(field, "::placeholder");
            return {
                bottom: bar && innerHeight - bar.bottom,
                searchBottom: search && innerHeight - search.bottom,
                gap: bar && composer && bar.top - composer.bottom,
                titleTop: title?.top,
                titleVisible:
                    title &&
                    [title.top + 1, title.bottom - 1].every((y) =>
                        titleNode.contains(document.elementFromPoint(title.left + title.width / 2, y)),
                    ),
                frameTop: rect(frame)?.top,
                framePadding: getComputedStyle(frame).paddingTop,
                documentBand: getComputedStyle(document.documentElement).backgroundColor,
                band: getComputedStyle(frame).backgroundColor,
                theme: document.querySelector('meta[name="theme-color"]').content,
                font: css?.fontSize,
                line: css?.lineHeight,
                placeholderLine: placeholder?.lineHeight,
                above: css && parseFloat(css.paddingTop),
                below: css && rect(field).height - parseFloat(css.paddingTop) - parseFloat(css.lineHeight),
            };
        });
        console.log(name, facts);
        if (shots) await page.screenshot({ path: path.join(shots, name + ".png") });
        const check = (fn) => {
            try {
                fn();
            } catch (error) {
                problems.push(name + ": " + error.message);
            }
        };
        if (name !== "chat") {
            check(() => assert.equal(facts.bottom, 42, "tab bottom"));
            check(() => assert.equal(facts.searchBottom, 42, "search bottom"));
        } else check(() => assert.equal(facts.bottom, undefined, "no tabs on pushed chat"));
        if (name === "coordinator") check(() => assert.equal(facts.gap, 18, "composer gap"));
        check(() => assert.ok(facts.titleTop >= 59 && facts.titleVisible, "title clears status bar"));
        if (name !== "chats") {
            check(() => assert.equal(facts.font, "16px"));
            check(() => assert.equal(facts.placeholderLine, facts.line));
            check(() => assert.ok(Math.abs(facts.above - facts.below) <= 1, "centred placeholder line"));
            const field = page.locator("textarea.mj_ComposerInput_input:visible");
            await field.fill("Message");
            const imbalance = await field.evaluate((el) => {
                const css = getComputedStyle(el);
                return Math.abs(
                    el.getBoundingClientRect().height - parseFloat(css.lineHeight) - 2 * parseFloat(css.paddingTop),
                );
            });
            check(() => assert.ok(imbalance <= 1, "centred typed line"));
        }
        check(() => assert.equal(facts.band, "rgb(20, 26, 36)"));
        check(() => assert.equal(facts.documentBand, facts.band));
        check(() => assert.equal(facts.theme, "#141a24"));
        check(() => assert.equal(facts.framePadding, "59px"));
        await page.close();
    }
} finally {
    await browser.close();
    server.close();
}
if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
}
