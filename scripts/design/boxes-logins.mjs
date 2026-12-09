/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
fs.mkdirSync(".design-shots", { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const now = Date.UTC(2026, 11, 9, 15, 2);
let checked = 0;
try {
    for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
            const { page, context, errors } = await openPage(browser, {
                viewport: { width, height: 900 },
                theme,
                now,
                url: `${base}/?screen=for-you&state=list&view=list&ops=fleet&look.shell=new&theme=${theme}&platform=web`,
            });
            try {
                if (width === 390) {
                    await page.getByRole("button", { name: /^More/ }).click();
                    await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
                } else await page.getByRole("button", { name: "Boxes", exact: true }).click();
                const lines = page.locator(".mn_BxLogin");
                await lines.first().waitFor();
                assert.equal(await lines.count(), 2);
                assert.deepEqual(await lines.allTextContents(), [
                    "Claude login: last OK 3h ago",
                    "Codex login: expired since 14:02",
                ]);
                const colors = await lines.evaluateAll((elements) =>
                    elements.map((element) => {
                        const probe = document.createElement("span");
                        element.append(probe);
                        const color = getComputedStyle(element).color;
                        probe.style.color = "var(--matron-text-tertiary)";
                        const muted = getComputedStyle(probe).color;
                        probe.style.color = "var(--matron-status-failed)";
                        const danger = getComputedStyle(probe).color;
                        probe.remove();
                        return { color, muted, danger };
                    }),
                );
                const boxA = page
                    .locator("[data-box-row]")
                    .filter({ has: page.getByRole("button", { name: "box-a", exact: true }) });
                const boxB = page
                    .locator("[data-box-row]")
                    .filter({ has: page.getByRole("button", { name: "box-b", exact: true }) });
                assert.equal(await boxA.locator(".mn_BxLogin").textContent(), "Claude login: last OK 3h ago");
                assert.equal(await boxB.locator(".mn_BxLogin").textContent(), "Codex login: expired since 14:02");
                if (width === 390) {
                    assert.equal(await lines.last().evaluate((el) => getComputedStyle(el).gridColumn), "1 / -1");
                    assert.equal(await boxB.locator(".mn_BxGrid_key").filter({ hasText: "Codex" }).count(), 0);
                } else {
                    assert.equal(
                        await boxB.locator(".mn_BxAccount").filter({ has: lines.last() }).locator(".mn_BxBar").count(),
                        0,
                    );
                }
                assert.equal(colors[0].color, colors[0].muted);
                assert.equal(colors[1].color, colors[1].danger);
                assert.notEqual(colors[0].color, colors[1].color);
                assert.equal(
                    await page
                        .locator("[data-layout]")
                        .filter({ has: lines.first() })
                        .first()
                        .getAttribute("data-layout"),
                    width === 390 ? "narrow" : "table",
                );
                await page.screenshot({ path: `.design-shots/boxes-logins-${width}-${theme}.png`, fullPage: true });
                await page.getByRole("button", { name: "box-b", exact: true }).click();
                await page.locator("[data-box-detail] .mn_BxLogin").waitFor();
                assert.equal(
                    await page.locator("[data-box-detail] .mn_BxLogin").textContent(),
                    "Codex login: expired since 14:02",
                );
                assert.deepEqual(errors, []);
                checked++;
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`${checked}/4 Boxes login layout/theme checks passed`);
