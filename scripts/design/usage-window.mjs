/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

ensureDesign();
const { server, base } = await serve();
const browser = await chromium.launch();
const failures = [];
let checked = 0;
const check = (name, pass) => {
    checked++;
    if (!pass) failures.push(name);
};
try {
    for (const theme of ["light", "dark"]) {
        const { page, context } = await openPage(browser, {
            viewport: { width: 1440, height: 900 },
            now: Date.UTC(2027, 1, 2, 12),
            theme,
            url: `${base}/?screen=for-you&state=list&view=list&ops=usage-window&look.shell=new&theme=${theme}`,
        });
        try {
            await page.getByRole("button", { name: "Boxes", exact: true }).click();
            const accounts = page.locator(".mn_BxAccount");
            await accounts.first().waitFor();
            check(`${theme}: two account headings`, (await accounts.count()) === 2);
            const values = await accounts.locator(".mn_BxMeter_pct").allTextContents();
            check(`${theme}: both boxes show new 0% window`, values.length === 2 && values.every((v) => v === "0%"));
            const headings = await accounts.locator(".mn_BxAccount_reset").allTextContents();
            check(
                `${theme}: both boxes count the days to the reset`,
                headings.length === 2 && headings.every((h) => /resets in \d days?$/.test(h)),
            );
            await page.getByRole("tab", { name: /^Usage( history)?$/ }).click();
            const row = page.locator(".mn_UoWeekRow").first();
            await row.waitFor();
            const columns = row.locator(".mn_UoWeekColumn");
            const labels = await columns.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
            const early = row.getByRole("img", { name: /^Ended early/ });
            check(
                `${theme}: early end has its own slot`,
                labels.length === 14 &&
                    labels.some((label) => label.startsWith("Ended early 2/2: 4% unused")) &&
                    labels.some((label) => label.includes("40% unused")) &&
                    labels.at(-1).startsWith("Week in progress: 0% used"),
            );
            check(
                `${theme}: visible early-end label`,
                (await row.locator(".mn_UoWeekPeriod small").allTextContents()).some((label) =>
                    label.includes("Ended early"),
                ),
            );
            check(
                `${theme}: early-end tooltip`,
                (await early.count()) === 1 && (await early.getAttribute("title")).includes("Ended early"),
            );
            check(
                `${theme}: full-week average only`,
                (await row.locator("header").innerText()).includes("Average waste 40%"),
            );
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
for (const failure of failures) console.error("FAIL", failure);
console.log(`${checked - failures.length}/${checked} usage window checks passed`);
assert.equal(failures.length, 0, "Usage window checks");
