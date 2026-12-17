/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { webkit, devices } from "@playwright/test";
import { ensureDesign, serve } from "./lib.mjs";
import { expectedTabBottom } from "./phone.mjs";

// This is the installed page's native chrome contract; the harness cannot
// render the actual iOS status bar. Verify the real entry document too.
const entry = fs.readFileSync("src/index.html", "utf8");
assert.match(entry, /name="apple-mobile-web-app-status-bar-style" content="default"/);
assert.match(entry, /viewport-fit=cover/);

// Default status chrome is browser-owned: the web viewport starts below its
// 54px band. Use a 798px page viewport and add 54 to page-relative coordinates;
// the top env inset is zero, while the bottom 34px remains inside the page.
const screenHeight = 852;
const statusHeight = 54;
const insets = { top: 0, bottom: 34, left: 0, right: 0 };
const tabBottom = expectedTabBottom(insets.bottom);
const tabHeight = 62;
const shots = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
if (shots) fs.mkdirSync(shots, { recursive: true });
ensureDesign();
const { server, base } = await serve();
const browser = await webkit.launch();
const context = await browser.newContext({
    ...devices["iPhone 15"],
    viewport: { width: 393, height: screenHeight - statusHeight },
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
        const body = (await response.text())
            .replace(
                /content="width=device-width,\s*initial-scale=1"/,
                'content="width=device-width, initial-scale=1, viewport-fit=cover"',
            )
            .replace(
                /<meta name=(?:"theme-color"|theme-color)/,
                '<meta name="apple-mobile-web-app-status-bar-style" content="default" /><meta name="theme-color"',
            );
        return route.fulfill({ response, body });
    }
    if (!url.pathname.endsWith(".css")) return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(
        /env\(safe-area-inset-(top|right|bottom|left)(?:\s*,[^)]*)?\)/g,
        (_, side) => `${insets[side]}px`,
    );
    return route.fulfill({ response, body });
});
const problems = [];
try {
    for (const theme of ["light", "dark"])
        for (const [name, params] of [
            ["coordinator", "coordinator=1"],
            ["chats", "list=1"],
            ["chat", ""],
        ]) {
            const page = await context.newPage();
            await page.goto(
                `${base}/?screen=chats&${params}&theme=${theme}&platform=web&look.shell=new&look.chats=new`,
            );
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
                const edge = box(".mn_ShellStatusEdge");
                const edgeStyle = edge && getComputedStyle(edge);
                const css = field && getComputedStyle(field);
                const placeholder = field && getComputedStyle(field, "::placeholder");
                return {
                    headerTop: rect(box(".mj_ChatHeader, .mj_ConversationListHeader"))?.top,
                    tabHeight: bar?.height,
                    tabColor: bar && getComputedStyle(box(".mn_ShellTabBarHost"), "::before").backgroundColor,
                    composerHeight: composer?.height,
                    fieldHeight: rect(field)?.height,
                    composerPaddingTop: composer && getComputedStyle(box(".mj_Composer_wrapper")).paddingTop,
                    composerPaddingBottom: composer && getComputedStyle(box(".mj_Composer_wrapper")).paddingBottom,
                    status: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]').content,
                    bottom: bar && innerHeight - bar.bottom,
                    searchBottom: search && innerHeight - search.bottom,
                    composerBottom: composer && innerHeight - composer.bottom,
                    titleTop: title?.top,
                    titleLineHeight: titleNode && getComputedStyle(titleNode).lineHeight,
                    titleTextLineHeight:
                        titleNode?.querySelector(".mj_ChatHeader_truncated") &&
                        getComputedStyle(titleNode.querySelector(".mj_ChatHeader_truncated")).lineHeight,
                    headerHeight: rect(box(".mj_ChatHeader"))?.height,
                    titleVisible:
                        title &&
                        [title.top + 1, title.bottom - 1].every((y) =>
                            titleNode.contains(document.elementFromPoint(title.left + title.width / 2, y)),
                        ),
                    statusEdge: edge && {
                        top: rect(edge).top,
                        width: rect(edge).width,
                        height: rect(edge).height,
                        position: edgeStyle.position,
                        color: edgeStyle.backgroundColor,
                        clip: edgeStyle.backgroundClip,
                    },
                    frameTop: rect(frame)?.top,
                    framePadding: getComputedStyle(frame).paddingTop,
                    documentBand: getComputedStyle(document.documentElement).backgroundColor,
                    band: getComputedStyle(frame).backgroundColor,
                    theme: document.querySelector('meta[name="theme-color"]').content,
                    font: css?.fontSize,
                    line: css?.lineHeight,
                    placeholderLine: placeholder?.lineHeight,
                    placeholderFont: placeholder?.fontSize,
                    above: css && parseFloat(css.paddingTop),
                    below: css && rect(field).height - parseFloat(css.paddingTop) - parseFloat(css.lineHeight),
                };
            });
            console.log(theme, name, {
                ...facts,
                screenHeaderTop: facts.headerTop + statusHeight,
                screenTabEnd: facts.bottom === undefined ? undefined : screenHeight - facts.bottom,
            });
            const color = theme === "dark" ? "#141a24" : "#f7f5f0";
            const rgb = theme === "dark" ? "rgb(20, 26, 36)" : "rgb(247, 245, 240)";
            if (shots) {
                // Show the simulated native band without drawing fake OS clock/icons.
                await sharp(await page.screenshot())
                    .extend({ top: statusHeight, bottom: 0, left: 0, right: 0, background: facts.theme })
                    .png()
                    .toFile(path.join(shots, name + "-" + theme + ".png"));
            }
            const check = (fn) => {
                try {
                    fn();
                } catch (error) {
                    problems.push(theme + " " + name + ": " + error.message);
                }
            };
            if (name !== "chat") {
                check(() => assert.equal(facts.bottom, tabBottom, "tab bottom"));
                check(() => assert.equal(facts.searchBottom, tabBottom, "search bottom"));
                check(() => assert.equal(facts.tabHeight, tabHeight, "tab height"));
                check(() =>
                    assert.match(
                        facts.tabColor,
                        /\/ 0\.\d+\)|rgba\(/,
                        "tab bar is translucent glass, not a flat strip",
                    ),
                );
            } else {
                check(() => assert.equal(facts.tabHeight, undefined, "tabs hidden on chat"));
                check(() => assert.equal(facts.searchBottom, undefined, "search hidden on chat"));
            }
            check(() => assert.equal(facts.headerTop + statusHeight, 54, "header starts below band"));
            check(() => assert.ok(facts.titleTop >= 0 && facts.titleVisible, "title visible below status bar"));
            check(() => assert.equal(facts.status, "default"));
            if (name !== "chats") {
                check(() => assert.equal(facts.titleLineHeight, "18px", "whole-pixel title line"));
                check(() => assert.equal(facts.titleTextLineHeight, facts.titleLineHeight, "text inherits line box"));
                check(() => assert.ok(Number.isInteger(facts.headerHeight), "whole-pixel header height"));
                check(() =>
                    assert.equal(
                        facts.composerBottom,
                        name === "coordinator" ? tabBottom + tabHeight + 8 : 16,
                        "composer clearance at the bottom of the viewport",
                    ),
                );
                check(() => assert.equal(facts.composerHeight, name === "coordinator" ? 62 : 60, "composer height"));
                check(() => assert.equal(facts.fieldHeight, 44, "field height"));
                check(() => assert.equal(facts.composerPaddingTop, "8px"));
                check(() => assert.equal(facts.composerPaddingBottom, "8px"));
                check(() => assert.equal(facts.line, "24px"));
                check(() => assert.equal(facts.font, "16px"));
                check(() => assert.equal(facts.placeholderFont, "16px"));
                check(() => assert.equal(facts.placeholderLine, facts.line));
                check(() => assert.equal(facts.above, facts.below, "centred placeholder line"));
                const field = page.locator("textarea.mj_ComposerInput_input:visible");
                await field.fill("Message");
                const imbalance = await field.evaluate((el) => {
                    const css = getComputedStyle(el);
                    return Math.abs(
                        el.getBoundingClientRect().height - parseFloat(css.lineHeight) - 2 * parseFloat(css.paddingTop),
                    );
                });
                check(() => assert.equal(imbalance, 0, "centred typed line"));
            }
            check(() => assert.equal(facts.band, rgb));
            check(() => assert.equal(facts.documentBand, facts.band));
            check(() => assert.equal(facts.theme, color));
            check(() => assert.equal(facts.framePadding, "0px"));
            // A zero env() inset still needs a nonempty native top-edge colour sample.
            check(() =>
                assert.deepEqual(
                    facts.statusEdge,
                    {
                        top: 0,
                        width: 393,
                        height: 12,
                        position: "fixed",
                        color: rgb,
                        clip: "text",
                    },
                    "native top-edge sample with browser-owned status band",
                ),
            );
            if (name !== "chats") {
                await page.evaluate(() => {
                    const viewport = window.visualViewport;
                    const originalHeight = viewport.height;
                    Object.defineProperty(viewport, "height", { configurable: true, value: originalHeight - 300 });
                    viewport.dispatchEvent(new Event("resize"));
                });
                const keyboardGap = await page
                    .locator(".mj_Composer_wrapper:visible")
                    .evaluate((el) => window.visualViewport.height - el.getBoundingClientRect().bottom);
                check(() => assert.equal(keyboardGap, 8, "composer clearance above keyboard"));
                const hidden = await page.locator(".mn_ShellTabBar").isHidden();
                check(() => assert.ok(hidden, "tabs hide for keyboard"));
                await page.evaluate(() => {
                    delete window.visualViewport.height;
                    window.visualViewport.dispatchEvent(new Event("resize"));
                });
                const visible = await page.locator(".mn_ShellTabBar").isVisible();
                check(() =>
                    assert.equal(
                        visible,
                        name === "coordinator",
                        "tabs restore on the Coordinator after keyboard close",
                    ),
                );
                console.log(theme, name, { keyboardGap, tabsHidden: hidden, tabsVisibleAfterKeyboard: visible });
            }
            if (name === "chats") {
                await page.evaluate(() => {
                    const viewport = window.visualViewport;
                    Object.defineProperty(viewport, "height", { configurable: true, value: viewport.height - 300 });
                    viewport.dispatchEvent(new Event("resize"));
                });
                const hidden = await page.locator(".mn_ShellTabBar").isHidden();
                check(() => assert.ok(hidden, "list tabs hide for keyboard"));
                await page.evaluate(() => {
                    delete window.visualViewport.height;
                    window.visualViewport.dispatchEvent(new Event("resize"));
                });
                const restored = await page.locator(".mn_ShellTabBar").isVisible();
                check(() => assert.ok(restored, "list tabs return after keyboard"));
            }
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
