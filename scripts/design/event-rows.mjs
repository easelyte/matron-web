/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const baselinePath = new URL("./fixtures/event-rows-old.json", import.meta.url);
const record = process.env.EVENT_ROWS_BASELINE === "write";
const baseline = record ? {} : JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const shots = process.env.EVENT_ROWS_SHOTS;
const now = Date.parse("2026-06-10T10:42:00Z");
let failures = 0;
let checks = 0;

async function tokenColor(locator, token, pseudo = null, property = "color") {
    assert.ok(
        await locator.evaluate(
            (el, { token, pseudo, property }) => {
                const probe = document.createElement("span");
                probe.style.color = `var(${token})`;
                el.append(probe);
                const equal = getComputedStyle(probe).color === getComputedStyle(el, pseudo)[property];
                probe.remove();
                return equal;
            },
            { token, pseudo, property },
        ),
        `${token} on ${await locator.innerText()}`,
    );
}

async function openGroup(group, width, headerText) {
    const head = group.locator(":scope > summary");
    assert.equal(await head.locator(":scope > span").innerText(), headerText);
    assert.equal(await group.getAttribute("open"), null);
    const metrics = await head.evaluate((el) => {
        const c = getComputedStyle(el);
        return [c.fontSize, c.lineHeight, c.gap, c.padding, c.minHeight, getComputedStyle(el, "::before").content];
    });
    assert.deepEqual(metrics, ["12px", "16.8px", "6px", "4px 10px", width === 390 ? "44px" : "28px", '"›"']);
    await tokenColor(head, "--matron-text-secondary");
    await head.click();
    assert.equal(await group.getAttribute("open"), "");
    const guide = group.locator(":scope > ol");
    assert.deepEqual(
        await guide.evaluate((el) => {
            const c = getComputedStyle(el);
            return [c.marginLeft, c.borderLeftWidth, c.borderLeftStyle];
        }),
        ["10px", "1px", "solid"],
    );
    await tokenColor(guide, "--matron-line-default", null, "borderLeftColor");
    for (const row of await guide.locator(":scope > li").all()) {
        assert.equal((await row.boundingBox()).height, 28);
        const label = row.locator(".mj_QuietNotice_text, .mj_SystemNotice_summary").first();
        if (await label.count()) {
            const inset = await label.evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return range.getBoundingClientRect().left - el.closest("li").getBoundingClientRect().left;
            });
            assert.ok(inset >= 7 && inset <= 20, "expanded text starts at the guide inset");
        }
        const time = row.locator("time").first();
        assert.match(await time.innerText(), /^\d{2}:\d{2}$/);
        assert.equal(await time.evaluate((el) => getComputedStyle(el).fontSize), "11px");
        await tokenColor(time, "--matron-text-tertiary");
        const timeRight = (await time.boundingBox()).x + (await time.boundingBox()).width;
        const groupRight = (await group.boundingBox()).x + (await group.boundingBox()).width;
        assert.ok(Math.abs(groupRight - timeRight - 8) < 1, "aligned time column");
    }
    return head;
}

try {
    for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
            for (const room of [false, true]) {
                for (const work of [false, true]) {
                    for (const variant of ["1", "expanded", "live", "failed", "steps"]) {
                        if (work && variant === "steps") continue;
                        for (const look of ["current", "new"]) {
                            if (look === "current" && variant !== "1") continue;
                            if (process.env.EVENT_ROWS_OLD_ONLY && look !== "current") continue;
                            const label = [width, theme, room, work, variant, look].join("-");
                            const { page, context, errors, blocked } = await openPage(browser, {
                                viewport: { width, height: 900 },
                                theme,
                                now,
                                url: `${base}/?screen=chats&eventRows=${variant}&look.chats=${look}&look.shell=${look}&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}${room ? "&eventRoom=1" : ""}${work ? "&eventWork=1" : ""}`,
                            });
                            const shot = shots && !room && !work && theme === "light";
                            try {
                                const list = page.locator(".mj_ChatView_messageList");
                                await list.waitFor();
                                const groups = list.locator(".mj_SystemGroup");
                                if (look === "current") {
                                    // The timeline's Tab stop (QuoteReply.tsx) lands on the newest message once
                                    // its chunk loads: hash the rows with it, not racing it.
                                    await list
                                        .locator('[data-event-id][tabindex="0"]')
                                        .first()
                                        .waitFor({ state: "attached" });
                                    const dom = await list.evaluate((el) => [
                                        el.innerHTML.replaceAll(location.origin, ""),
                                        el.innerText,
                                    ]);
                                    const digest = createHash("sha256").update(JSON.stringify(dom)).digest("hex");
                                    if (record) baseline[label] = digest;
                                    else assert.equal(digest, baseline[label], "old look DOM and text");
                                } else if (variant === "1") {
                                    assert.equal(await groups.count(), 1);
                                    const group = groups.first();
                                    const head = await openGroup(group, width, "3 updates");
                                    assert.equal(await head.locator("time").innerText(), "10:26");
                                    assert.deepEqual(
                                        await group.locator(".mj_SystemNotice_summary").allTextContents(),
                                        [
                                            "Idle 51 min · asked to refresh",
                                            "Compacted the conversation",
                                            "Sent 1 queued message",
                                        ],
                                    );
                                    assert.deepEqual(await group.locator("ol time").allTextContents(), [
                                        "10:24",
                                        "10:25",
                                        "10:26",
                                    ]);
                                    await head.click();
                                    assert.equal(await group.getAttribute("open"), null);
                                } else if (variant === "failed") {
                                    assert.equal(await groups.count(), 3);
                                    const heads = groups.locator(":scope > summary > span");
                                    assert.deepEqual(await heads.allTextContents(), [
                                        "3 updates · Running a command · 2 min",
                                        "2 updates · 1 failed",
                                        "2 updates · 1 failed",
                                    ]);
                                    const group = groups.last();
                                    await openGroup(group, width, "2 updates · 1 failed");
                                    await tokenColor(
                                        group.locator(":scope > summary .mj_QuietLine_failed"),
                                        "--matron-status-failed",
                                    );
                                    const failed = group.locator(".mj_SystemNotice.mj_QuietLine_failed");
                                    assert.equal(await failed.locator(".mj_SystemNotice_icon").innerText(), "!");
                                    await tokenColor(failed.locator(".mj_SystemNotice_icon"), "--matron-status-failed");
                                    await tokenColor(
                                        failed.locator(".mj_SystemNotice_summary"),
                                        "--matron-text-secondary",
                                    );
                                    assert.deepEqual(
                                        await group.locator(".mj_SystemNotice_summary").allTextContents(),
                                        ["Command failed · retried", "Sent 1 queued message"],
                                    );
                                    if (shot && width === 1440)
                                        await page.screenshot({ path: `${shots}/after-failed-mac.png` });
                                } else if (variant === "steps") {
                                    assert.ok(
                                        await groups
                                            .locator(".mj_SystemNotice_summary")
                                            .filter({ hasText: "Ran 4 steps · 2 min" })
                                            .count(),
                                        "steps-only card folds",
                                    );
                                    await groups.evaluateAll((gs) => gs.forEach((g) => (g.open = true)));
                                    assert.ok(
                                        await groups
                                            .locator(".mj_SystemNotice_summary")
                                            .filter({ hasText: "Ran 4 steps · 2 min" })
                                            .isVisible(),
                                    );
                                } else {
                                    assert.equal(await groups.count(), 1);
                                    const group = groups.first();
                                    const running = variant === "live" ? "Reading index.js" : "Running the tests";
                                    const head = await openGroup(group, width, `4 updates · ${running} · 6 min`);
                                    await tokenColor(head, "--matron-status-working", "::after", "backgroundColor");
                                    assert.deepEqual(
                                        await group
                                            .locator(".mj_SystemNotice_summary, .mj_QuietNotice_text")
                                            .allTextContents(),
                                        [
                                            "Checked session health ×2",
                                            "Project renamed · Release review",
                                            `${running} · 6 min`,
                                            "Ran 4 steps · 2 min",
                                        ],
                                    );
                                    if (shot && variant === "expanded")
                                        await page.screenshot({
                                            path: `${shots}/after-${width === 390 ? "iphone" : "mac"}.png`,
                                        });
                                    if (variant === "live") {
                                        await page.clock.setFixedTime(new Date(now + 60_000));
                                        await head
                                            .getByText("4 updates · Reading index.js · 7 min", { exact: true })
                                            .waitFor();
                                        assert.ok(
                                            await group
                                                .getByText("Reading index.js · 7 min", { exact: true })
                                                .isVisible(),
                                        );
                                        await page.evaluate(() =>
                                            window.dispatchEvent(new Event("fixture-event-finished")),
                                        );
                                        await head.getByText("4 updates", { exact: true }).waitFor();
                                        assert.equal(await group.getAttribute("open"), "");
                                        assert.equal(await head.getAttribute("data-running"), null);
                                    }
                                }
                                if (look === "new" && ["1", "expanded"].includes(variant)) {
                                    for (const text of [
                                        "Updated a memory · Release checklist",
                                        "Review the release?",
                                        "Message not sent · try again",
                                    ]) {
                                        assert.ok(await list.getByText(text, { exact: true }).isVisible());
                                        assert.equal(await groups.getByText(text, { exact: true }).count(), 0);
                                    }
                                    await tokenColor(
                                        list.getByText("Message not sent · try again", { exact: true }),
                                        "--matron-status-failed",
                                    );
                                }
                                if (look === "new")
                                    assert.doesNotMatch(await list.innerText(), /\d+ (?:h|min)(?: \d+ min)? \d+ s\b/);
                                assert.deepEqual(errors, []);
                                assert.ok(
                                    blocked.every((request) =>
                                        /^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request),
                                    ),
                                );
                                checks++;
                            } catch (error) {
                                if (shot && look === "new" && variant === "expanded" && process.env.EVENT_ROWS_BEFORE)
                                    await page.screenshot({
                                        path: `${shots}/before-${width === 390 ? "iphone" : "mac"}.png`,
                                    });
                                console.error(label, error.message);
                                failures++;
                            } finally {
                                await context.close();
                            }
                        }
                    }
                }
            }
        }
    }
} finally {
    if (record) fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 4) + "\n");
    await browser.close();
    server.close();
}
console.log(`${checks} passed, ${failures} failed`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
