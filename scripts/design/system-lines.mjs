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
    for (const coordinator of [false, true]) {
        const { context, page } = await openPage(browser, {
            viewport: { width: 390, height: 844 },
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&commandReply=1&look.chats=new&look.shell=new&mode=quiet&platform=iphone&theme=light${coordinator ? "&coordinator=1" : ""}`,
        });
        try {
            const list = page.locator(".mj_ChatView_messageList");
            const restart = list.locator('[data-event-id="3"] details[data-notice-kind="restart"]');
            const heading = restart.locator("summary");
            await heading.waitFor();
            assert.equal(
                await heading.locator(".mj_SystemNotice_summary").innerText(),
                "Chat restarted · auto permissions",
            );
            assert.doesNotMatch(await list.innerText(), /Restarting this chat|Workdir:/);
            assert.equal(await list.locator('[data-event-id="2"], .mj_QuietFold').count(), 0);
            if (!coordinator) {
                await page.evaluate(() => document.fonts.ready);
                await page.screenshot({ path: `${shots}/command-reply-after.png` });
            }
            await heading.click();
            assert.match(await restart.innerText(), /Workdir: \/example\/demo/);
            console.log("ok command reply stays visible in Quiet", coordinator ? "Coordinator" : "chat");
        } finally {
            await context.close();
        }
    }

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
                        assert.equal(rows, 21); // the unseen nudge is not mounted
                        assert.equal(await list.locator("[data-event-id]").count(), 21);
                        assert.match(text, /Session was idle|auto-resuming/);
                        assert.match(text, /Bash still running/);
                        assert.equal(await list.locator(".mj_SystemGroup,.mj_SystemCard").count(), 0);
                        assert.ok(await list.locator(".mj_PromptCard_spawn").count());
                    } else {
                        assert.doesNotMatch(text, /Routine session-health|auto-resuming|Bash still running|Readiness/);
                        assert.equal(rows, 17); // the unseen nudge is not mounted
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
                            "3 updates",
                            "5 updates",
                            "4 updates",
                        ]);
                        assert.deepEqual(await groups.locator(":scope > summary time").allTextContents(), [
                            "8:12 AM",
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
                        assert.doesNotMatch(expanded, /important things unseen/);
                        assert.match(expanded, /Project renamed · Release ready/);
                        assert.match(expanded, /Project finished/);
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
                            // The consent title names both chats, so it has no computer line, and wraps on a phone.
                            const expected = metrics.menu ? (width === 390 ? 62 : 46) : width === 390 ? 98 : 68.5;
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
                            "alice wants to chat with box-a: Review checklist",
                            "bob · Review release notes",
                            "carol wants to chat with box-a: Review checklist",
                        ]);
                        await page.screenshot({ path: `${shots}/${width}-${theme}.png` });
                        for (const card of await cards.all()) {
                            const menu = card.locator(".mj_SystemCard_menu summary");
                            if (await menu.count()) {
                                await menu.click();
                                if (width === 390) await checkTargets(list);
                                if ((await card.locator(".mj_SystemCard_status").innerText()) === "Started") {
                                    assert.ok(
                                        await card.getByRole("button", { name: "Stop chat", exact: true }).isVisible(),
                                    );
                                    assert.ok(
                                        await card.getByRole("button", { name: "Open", exact: true }).isVisible(),
                                    );
                                }
                                await card.getByText("Show details", { exact: true }).click();
                                assert.ok(await card.locator(".mj_SystemCard_task").isVisible());
                            } else {
                                assert.ok(await card.getByRole("button", { name: "Approve", exact: true }).isVisible());
                                assert.ok(await card.getByRole("button", { name: "Decline", exact: true }).isVisible());
                                await card.getByRole("button", { name: "Show details", exact: true }).click();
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
                assert.match(await group.locator(":scope > summary").innerText(), /2 updates/);
                await group.locator(":scope > summary").click();
                const cards = list.locator(".mj_SystemNotice[data-notice-kind], .mj_TrackerMissionNotice");
                assert.equal(await cards.count(), 2);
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
                // The unseen-updates nudge is left out of the timeline in every mode.
                assert.equal(await list.getByText("1 important thing unseen").count(), 0);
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
