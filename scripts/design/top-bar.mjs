/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The prototype draws native browser chrome (34 high, with a 1px bottom border).
 * Real browser chrome is outside the document: display-mode emulation cannot measure
 * its geometry or paint. Check the app's inputs to it, and that no duplicate bar
 * takes document space. The installed app's history arrows belong in the page header,
 * whereas the tab's history controls belong to the browser.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";
import { networkProblems, shellUrl } from "./shell.mjs";

const reference = {
    light: { background: "#e6e4de", border: "#d8d1c5" },
    dark: { background: "#0f141c", border: "#2c3646" },
};
const strict = process.argv.includes("--strict");
ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
try {
    for (const width of [1440, 1000]) {
        for (const theme of ["light", "dark"]) {
            for (const mode of ["browser", "standalone", "window-controls-overlay"]) {
                const installed = mode !== "browser";
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: 800 },
                    theme,
                    installed: installed ? mode : false,
                    url: shellUrl(base, "state=list&view=list", theme),
                });
                try {
                    const facts = await page.evaluate(() => {
                        const shell = document.querySelector('[data-shell="new"]');
                        const app = shell.querySelector(":scope > .mj_App");
                        const top = app.getBoundingClientRect().top;
                        const shown = (el) => el.getBoundingClientRect().height > 0;
                        return {
                            themeColor: document.querySelector('meta[name="theme-color"]')?.content,
                            borderToken: getComputedStyle(shell).getPropertyValue("--matron-line-default").trim(),
                            top,
                            bars: [...shell.children]
                                .filter((el) => el !== app && shown(el) && !el.matches(".mj_ScreenReaderOnly"))
                                .map((el) => el.className),
                            // Without the For you count in front.
                            title: document.title.replace(/^\(\d+\) /, ""),
                            history: [...shell.querySelectorAll(".mn_ShellHistory_button")].filter(shown).map((el) => ({
                                name: el.getAttribute("aria-label"),
                                width: el.offsetWidth,
                                height: el.offsetHeight,
                            })),
                        };
                    });
                    const label = `${width} ${theme} ${mode}`;
                    try {
                        assert.equal(facts.themeColor, reference[theme].background, "native theme-color");
                        assert.equal(facts.borderToken, reference[theme].border, "design border token");
                        assert.equal(facts.top, 0, "no fake browser chrome above the app");
                        assert.deepEqual(facts.bars, [], "no duplicate chrome controls");
                        assert.equal(facts.title, installed ? "Matron" : "For you — Matron");
                        assert.deepEqual(
                            facts.history,
                            installed
                                ? [
                                      { name: "Back", width: 28, height: 28 },
                                      { name: "Forward", width: 28, height: 28 },
                                  ]
                                : [],
                        );
                        assert.deepEqual(networkProblems(errors, blocked), []);
                        console.log("ok", label, JSON.stringify(facts));
                    } catch (error) {
                        failures++;
                        console.error("FAIL", label, error.message, JSON.stringify(facts));
                    }
                } finally {
                    await context.close();
                }
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (strict && failures) process.exitCode = 1;
