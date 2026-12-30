/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Strict check: on Boxes → Now, each account's reset shows once, on its heading ("CLAUDE ·
// resets in 4 days", the reset in plain case and weight), and not again under each meter.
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
        const name = `1440/${theme}`;
        const { page, context } = await openPage(browser, {
            viewport: { width: 1440, height: 900 },
            theme,
            url: `${base}/?screen=for-you&state=list&view=list&ops=fleet&look.shell=new&theme=${theme}`,
        });
        try {
            await page.getByRole("button", { name: "Boxes", exact: true }).click();
            await page.locator(".mn_BxAccount").first().waitFor();
            check(`${name} only real boxes`, (await page.locator(".mn_Boxes_count").textContent()) === "3 boxes");
            check(
                `${name} no scripts or unreported agents`,
                !(await page.locator(".mn_Boxes").innerText()).match(/box-c scripts|box-d unreported/),
            );
            check(
                `${name} no outer box tabs, refresh or health cards`,
                (await page
                    .locator('[aria-label="Box"], .mj_BoxesPage_top button:has-text("Refresh"), [data-spec^="ops."]')
                    .count()) === 0,
            );
            const m = await page.evaluate(() =>
                [...document.querySelectorAll(".mn_BxAccount:has(.mn_BxBar)")].map((account) => {
                    const reset = account.querySelector(".mn_BxAccount_label .mn_BxAccount_reset");
                    const style = reset && getComputedStyle(reset);
                    return {
                        heading: account.querySelector(".mn_BxAccount_label")?.textContent ?? "",
                        plain: !!style && style.textTransform === "none" && style.fontWeight === "400",
                        meterResets: [...account.querySelectorAll(".mn_BxMeters_note")].filter((note) =>
                            note.textContent.startsWith("resets"),
                        ).length,
                    };
                }),
            );
            check(`${name} accounts shown`, m.length >= 2);
            for (const [i, a] of m.entries()) {
                check(`${name} account ${i} reset on heading`, / · resets \S/.test(a.heading));
                check(`${name} account ${i} reset in plain case and weight`, a.plain);
                check(`${name} account ${i} no reset under the meters`, a.meterResets === 0);
            }
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}

for (const failure of failures) console.error("FAIL", failure);
console.log(`${checked - failures.length}/${checked} Boxes reset checks passed`);
assert.equal(failures.length, 0, "Boxes reset checks");
