/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Gallery shots: one PNG per component state, light and dark, plus the whole gallery page.
 * Overlay states (sheet, menu, toast) draw into the page body, so each is opened alone.
 *
 *   node scripts/design/gallery.mjs [--look current|new]
 *
 * Output: .design-out/<look>/gallery/<component>--<state>--<theme>.png and gallery--<theme>.png
 */

import fs from "node:fs";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { OUT, ensureDesign, openPage, serve } from "./lib.mjs";

import { BOX_NOTES_CASES, boxNotesParams, showBoxNotes } from "./phone.mjs";

const argv = process.argv.slice(2);
const i = argv.indexOf("--look");
const look = i >= 0 ? argv[i + 1] : "current";
const VIEWPORT = { width: 1280, height: 801 };
const slug = (s) =>
    s
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase();

ensureDesign();
const dir = path.join(OUT, look, "gallery");
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
let shots = 0;
try {
    for (const theme of ["light", "dark"]) {
        const url = `${base}/?gallery=1&theme=${theme}&look=${look}`;
        const { context, page } = await openPage(browser, { viewport: VIEWPORT, theme, url });
        let overlays = [];
        try {
            await page.screenshot({
                path: path.join(dir, `gallery--${theme}.png`),
                fullPage: true,
                animations: "disabled",
            });
            const states = await page.$$eval("[data-component] [data-state]", (els) =>
                els.map((el) => ({
                    component: el.closest("[data-component]").dataset.component,
                    state: el.dataset.state,
                    overlay: el.querySelector("[data-overlay]")?.dataset.overlay ?? null,
                })),
            );
            overlays = states.filter((s) => s.overlay);
            for (const s of states.filter((x) => !x.overlay)) {
                const el = page.locator(`[data-component="${s.component}"] [data-state="${s.state}"]`).first();
                await el.screenshot({
                    path: path.join(dir, `${slug(s.component)}--${slug(s.state)}--${theme}.png`),
                    animations: "disabled",
                });
                shots++;
            }
            if (look === "new") {
                const banner = page.getByRole("heading", { name: "Set up an approval key" });
                await expect(banner).toHaveCount(0);
                const visible = ["eligible", "expired", "empty", "no-2fa", "revoked-only"];
                const hidden = [
                    "snoozed",
                    "keyed",
                    "disabled",
                    "unknown",
                    "detached",
                    "malformed",
                    "404",
                    "401",
                    "423",
                    "offline",
                ];
                for (const mode of [...visible, ...hidden]) {
                    await page.goto(`${base}/?gallery&theme=${theme}&approval-setup=${mode}`);
                    await page.locator('html[data-ready="1"]').waitFor({ state: "attached" });
                    await expect(banner).toHaveCount(visible.includes(mode) ? 1 : 0);
                    await expect(
                        page.getByText("Turn on two-factor sign-in with an authenticator app before setting up a key."),
                    ).toHaveCount(mode === "no-2fa" ? 1 : 0);
                    if (mode === "eligible") {
                        await page.getByRole("button", { name: "Not Now", exact: true }).press("Enter");
                        await expect(banner).toHaveCount(0);
                        await expect(page.getByRole("tab", { name: /Needs you/, selected: true })).toBeFocused();
                    }
                }
            }
        } finally {
            await context.close();
        }
        if (look === "new") {
            for (const name of Object.keys(BOX_NOTES_CASES)) {
                for (const [platform, viewport] of Object.entries({
                    desktop: VIEWPORT,
                    phone: { width: 390, height: 844 },
                })) {
                    const { context, page } = await openPage(browser, {
                        viewport,
                        theme,
                        now: "2026-06-10T10:42:00Z",
                        url: `${base}/?${boxNotesParams(name)}&theme=${theme}`,
                    });
                    try {
                        await showBoxNotes(page, name);
                        await page.screenshot({
                            path: path.join(dir, `${name}--${platform}--${theme}.png`),
                            animations: "disabled",
                        });
                        shots++;
                    } finally {
                        await context.close();
                    }
                }
            }
        }
        for (const s of overlays) {
            const { context, page } = await openPage(browser, {
                viewport: VIEWPORT,
                theme,
                url: `${url}&overlay=${encodeURIComponent(s.overlay)}`,
            });
            try {
                await page.screenshot({
                    path: path.join(dir, `${slug(s.component)}--${slug(s.state)}--${theme}.png`),
                    animations: "disabled",
                    caret: "hide",
                });
                shots++;
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`${shots} gallery shots in ${path.relative(process.cwd(), dir)}`);
