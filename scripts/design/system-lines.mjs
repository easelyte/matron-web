/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const shots = ".design-out/system-lines";
fs.mkdirSync(shots, { recursive: true });
let failures = 0;
async function checkTargets(scope) {
    for (const target of await scope
        .locator(".mj_SystemGroup > summary, .mj_SystemCard button, .mj_SystemCard summary")
        .all()) {
        if (!(await target.isVisible())) continue;
        const box = await target.boundingBox();
        assert.ok(
            box.height >= 44 && box.width >= 44,
            `44px target: ${await target.innerText()} is ${box.width}×${box.height}`,
        );
    }
}
try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const platform = width === 390 ? "iphone" : "web";
            for (const look of ["current", "new"]) {
                const { context, page } = await openPage(browser, {
                    viewport: { width, height: 900 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=chats&systemDay=1&look.chats=${look}&look.shell=${look}&platform=${platform}&theme=${theme}`,
                });
                try {
                    const list = page.locator(".mj_ChatView_messageList");
                    await list.waitFor();
                    const text = await list.innerText();
                    const rows = await list.locator("[data-event-id]").count();
                    console.log(
                        width,
                        theme,
                        look,
                        "events mounted",
                        rows,
                        "height",
                        await list.evaluate((el) => el.scrollHeight),
                    );
                    if (look === "current") {
                        assert.equal(rows, 22);
                        assert.equal(await list.locator("[data-event-id]").count(), 22);
                        assert.match(text, /Session was idle|auto-resuming/);
                        assert.match(text, /Bash still running/);
                        assert.equal(await list.locator(".mj_SystemGroup,.mj_SystemCard").count(), 0);
                        assert.ok(await list.locator(".mj_PromptCard_spawn").count());
                    } else {
                        assert.doesNotMatch(text, /Routine session-health|auto-resuming|Bash still running|Readiness/);
                        assert.equal(rows, 18);
                        for (const seq of [1, 9, 10, 13])
                            assert.equal(
                                await list.locator(`[data-event-id="${seq}"]`).count(),
                                0,
                                `superseded event ${seq}`,
                            );
                        const sequence = await list
                            .locator(":scope > [data-event-id], :scope > .mj_SystemGroupRow")
                            .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-event-id") ?? "group"));
                        assert.deepEqual(sequence, ["group", "6", "7", "8", "group", "17", "18", "group"]);
                        const groups = list.locator(".mj_SystemGroup");
                        assert.equal(await groups.count(), 3);
                        assert.deepEqual(await groups.locator(":scope > summary > span").allTextContents(), [
                            "4 updates",
                            "5 updates",
                            "4 updates",
                        ]);
                        assert.deepEqual(await groups.locator(":scope > summary time").allTextContents(), [
                            "8:15 AM",
                            "9:05 AM",
                            "4:42 PM",
                        ]);
                        assert.doesNotMatch(text, /Queued messages delivered/);
                        for (const group of await groups.all()) {
                            const summary = group.locator(":scope > summary");
                            const summaryHeight = (await summary.boundingBox()).height;
                            assert.ok(Math.abs(summaryHeight - (width === 390 ? 44 : 28)) <= 1);
                            const closedHeight = await group.evaluate((el) => el.getBoundingClientRect().height);
                            await summary.click();
                            assert.ok((await group.evaluate((el) => el.getBoundingClientRect().height)) > closedHeight);
                        }
                        const expanded = await list.innerText();
                        assert.match(expanded, /Running a command · 10 min/);
                        assert.match(expanded, /19 important things unseen/);
                        assert.match(expanded, /Renamed mission #12 · Release ready/);
                        assert.match(expanded, /Closed mission #12/);
                        assert.match(expanded, /Queued messages delivered/);
                        assert.match(expanded, /Release checklist/);
                        assert.match(expanded, /Ran scheduled task · Daily briefing/);
                        for (const group of await groups.all()) await group.locator(":scope > summary").click();
                        const cards = list.locator(".mj_SystemCard");
                        assert.equal(await cards.count(), 3);
                        for (const card of await cards.all()) {
                            const metrics = await card.evaluate((el) => ({
                                height: el.getBoundingClientRect().height,
                                menu: !!el.querySelector(".mj_SystemCard_menu"),
                                gap: parseFloat(getComputedStyle(el.querySelector(".mj_SystemCard_top")).gap),
                                title: parseFloat(getComputedStyle(el.querySelector(".mj_SystemCard_desc b")).fontSize),
                            }));
                            // Approved compact card and the consent variant's separate action row.
                            const expected = (metrics.menu ? 46 : 81) + (width === 390 ? 16 : 0);
                            assert.ok(Math.abs(metrics.height - expected) <= 1, JSON.stringify(metrics));
                            assert.equal(metrics.gap, 8);
                            assert.equal(metrics.title, 13);
                        }
                        assert.deepEqual(await cards.locator(".mj_SystemCard_status").allTextContents(), [
                            "Asked",
                            "Started",
                            "Asked",
                        ]);
                        assert.deepEqual(await cards.locator(".mj_SystemCard_desc b").allTextContents(), [
                            "alice · Agent chat · Review checklist",
                            "bob · Review release notes",
                            "carol · Agent chat · Review checklist",
                        ]);
                        await page.screenshot({ path: `${shots}/${width}-${theme}.png` });
                        for (const card of await cards.all()) {
                            const menu = card.locator(".mj_SystemCard_menu summary");
                            if (await menu.count()) {
                                await menu.click();
                                if (width === 390) await checkTargets(list);
                                if ((await card.locator(".mj_SystemCard_status").innerText()) === "Started") {
                                    assert.ok(
                                        await card
                                            .getByRole("button", { name: "Stop session", exact: true })
                                            .isVisible(),
                                    );
                                    assert.ok(
                                        await card.getByRole("button", { name: "Open", exact: true }).isVisible(),
                                    );
                                }
                                await card.getByText("Show task", { exact: true }).click();
                                assert.ok(await card.locator(".mj_SystemCard_task").isVisible());
                            } else {
                                assert.ok(await card.getByRole("button", { name: "Approve", exact: true }).isVisible());
                                assert.ok(await card.getByRole("button", { name: "Decline", exact: true }).isVisible());
                                await card.getByRole("button", { name: "Show task", exact: true }).click();
                                assert.ok(await card.locator(".mj_SystemCard_task").isVisible());
                            }
                        }
                        if (width === 390) await checkTargets(list);
                        await page.screenshot({ path: `${shots}/${width}-${theme}-expanded.png` });
                    }
                } catch (error) {
                    console.error(width, theme, look, error.message);
                    failures++;
                } finally {
                    await context.close();
                }
            }
        }
    }
    // Coordinator notices now use the same quiet disclosure run as other chats.
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            const { context, page } = await openPage(browser, {
                viewport: { width, height: 900 },
                theme,
                now: Date.parse("2026-06-10T10:42:00Z"),
                url: `${base}/?screen=chats&chat=c-coord&coordinator=1&coordinatorIdentity=1&look.chats=new&look.shell=new&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}`,
            });
            try {
                const list = page.locator(".mj_ChatView_messageList");
                const group = list.locator(".mj_SystemGroup");
                assert.equal(await group.count(), 1);
                assert.match(await group.locator(":scope > summary").innerText(), /3 updates/);
                await group.locator(":scope > summary").click();
                const cards = list.locator(".mj_SystemNotice[data-notice-kind], .mj_TrackerMissionNotice");
                assert.equal(await cards.count(), 3);
                assert.equal(await list.locator(".mj_SystemCard").count(), 1);
                assert.ok(await list.getByText("Build box requested an agent chat · #4134").isVisible());
                for (const card of await cards.all()) {
                    const metrics = await card.evaluate((el) => {
                        const style = getComputedStyle(el);
                        return {
                            border: style.borderTopWidth,
                            radius: parseFloat(style.borderTopLeftRadius),
                            padding: parseFloat(style.paddingTop),
                            background: style.backgroundColor,
                        };
                    });
                    assert.equal(metrics.border, "0px");
                    assert.equal(metrics.background, "rgba(0, 0, 0, 0)", JSON.stringify(metrics));
                }
                await list.getByText("1 important thing unseen").click();
                assert.ok(await list.getByText("A chat is waiting for your review.").isVisible());
                assert.equal(await list.locator(".mn_ItemRef").count(), 4);
                await list.getByText("Build box requested an agent chat · #4134").click();
                await page.screenshot({ path: `${shots}/coordinator-${width}-${theme}.png` });
                console.log("ok Coordinator event rows", width, theme);
            } catch (error) {
                console.error("Coordinator event rows", width, theme, error.message);
                failures++;
            } finally {
                await context.close();
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
if (failures) process.exitCode = 1;
