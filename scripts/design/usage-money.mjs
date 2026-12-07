/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Usage overview: responsive filters, estimates, old journal and date picker. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";
import { networkProblems } from "./shell.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = path.join(OUT, "usage-money");
await mkdir(shots, { recursive: true });
const failures = [];
let passed = 0;
try {
    for (const width of [1440, 390])
        for (const theme of ["light", "dark"])
            for (const old of [false, true]) {
                const label = `${width} ${theme} ${old ? "old" : "new"}`;
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: width === 390 ? 844 : 900 },
                    now: Date.parse("2026-12-06T12:00:00Z"),
                    theme,
                    url: `${base}/?screen=for-you&state=list&view=list&ops=fleet&look.shell=new&look.for-you=new&look.boxes=new&theme=${theme}&usageTokens=${old ? "old" : "new"}`,
                });
                const check = async (name, fn) => {
                    try {
                        await fn();
                        passed++;
                    } catch (e) {
                        failures.push(label + " " + name + ": " + e.message);
                    }
                };
                try {
                    if (width === 390) {
                        await page
                            .locator('[data-testid="shell-tab-bar"]')
                            .getByRole("button", { name: /^More/ })
                            .click();
                        await page.locator(".mn_ShellMore_row", { hasText: "Boxes" }).first().click();
                    } else {
                        await page.getByRole("button", { name: "Boxes", exact: true }).first().click({ timeout: 4000 });
                    }
                    await page.locator(".mn_BoxesHost").waitFor({ timeout: 5000 });
                    await page.locator(".mn_BxTab", { hasText: "Usage" }).click();
                    const controls = page.locator(".mn_Ucontrols");
                    await controls.waitFor({ timeout: 3000 });
                    await page.locator(".mn_Urow").first().waitFor({ timeout: 3000 });
                    await check("filters", async () => {
                        for (const group of ["Time range", "Group by"]) {
                            const buttons = controls.getByRole("group", { name: group }).getByRole("button");
                            assert.equal(await buttons.count(), group === "Time range" ? 4 : 3);
                            const boxes = await Promise.all((await buttons.all()).map((b) => b.boundingBox()));
                            assert.ok(boxes.every((b) => Math.abs(b.y - boxes[0].y) < 1));
                            if (width === 390) assert.ok(boxes.every((b) => b.width >= 44 && b.height >= 44));
                        }
                        const time = await controls.getByRole("group", { name: "Time range" }).boundingBox();
                        const group = await controls.getByRole("group", { name: "Group by" }).boundingBox();
                        if (width === 1440) assert.ok(Math.abs(time.y - group.y) < 1, "wide controls share a row");
                        else assert.ok(group.y >= time.y + time.height, "phone controls stack without wrapping");
                    });
                    await check("fallback and money", async () => {
                        for (const name of ["Month", "Custom", "By account"])
                            assert.equal(await controls.getByRole("button", { name, exact: true }).isDisabled(), old);
                        if (old) {
                            assert.equal(await page.locator(".mn_Umoney,.mn_Utotal,.mn_Uestimate").count(), 0);
                            assert.match(await page.locator(".mn_Uoverview").innerText(), /Needs a newer journal/);
                        } else {
                            const total = page.locator(".mn_Utotal");
                            assert.match(await total.innerText(), /≈ \$[\d,.]+ at API prices · .*Estimate/s);
                            assert.ok(
                                (await total.boundingBox()).y >=
                                    (await controls.boundingBox()).y + (await controls.boundingBox()).height,
                            );
                            const unpriced = page.locator(".mn_Urow", { hasText: "gpt-5" }).locator(".mn_Umoney");
                            assert.equal(await unpriced.innerText(), "");
                            const values = await page.locator(".mn_Umoney").evaluateAll((els) =>
                                els.map((el) => ({
                                    right: el.getBoundingClientRect().right,
                                    align: getComputedStyle(el).textAlign,
                                })),
                            );
                            assert.ok(
                                values.every((v) => v.align === "right" && Math.abs(v.right - values[0].right) < 1),
                            );
                        }
                    });
                    await page.screenshot({ path: path.join(shots, `${width}-${theme}-${old ? "old" : "new"}.png`) });
                    if (!old)
                        await check("custom range", async () => {
                            await controls.getByRole("button", { name: "Custom" }).click();
                            const dialog = page.getByRole("dialog", { name: "Custom range" });
                            const box = await dialog.boundingBox();
                            if (width === 390) assert.ok(Math.abs(box.y + box.height - 844) <= 1 && box.width === 390);
                            else assert.ok(box.width < 400 && box.y > 0 && box.y + box.height < 900);
                            if (width === 390)
                                for (const control of await dialog.locator("button,input").all()) {
                                    const b = await control.boundingBox();
                                    assert.ok(b.height >= 44 && b.width >= 44);
                                }
                            await page.screenshot({ path: path.join(shots, `${width}-${theme}-custom.png`) });
                            await dialog.getByRole("button", { name: "Cancel" }).click();
                            assert.equal(await dialog.count(), 0);
                            await controls.getByRole("button", { name: "Custom" }).click();
                            await dialog.getByLabel("From").fill("2026-12-01");
                            await dialog.getByLabel("To").fill("2026-12-02");
                            await dialog.getByRole("button", { name: "Apply" }).click();
                            await page.waitForFunction(() =>
                                document.querySelector(".mn_Utotal")?.textContent?.includes("Dec 1 – Dec 2"),
                            );
                            assert.equal(
                                await controls.getByRole("button", { name: "Custom" }).getAttribute("aria-pressed"),
                                "true",
                            );
                        });
                    await check("page health", async () => {
                        assert.deepEqual(networkProblems(errors, blocked), []);
                    });
                } catch (e) {
                    failures.push(label + " screen: " + e.message);
                } finally {
                    await context.close();
                }
            }
} finally {
    await browser.close();
    server.close();
}
console.log(`usage-money: ${passed} passed, ${failures.length} failed`);
for (const failure of failures) console.error(failure);
if (failures.length && process.argv.includes("--strict")) process.exitCode = 1;
