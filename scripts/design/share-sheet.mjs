/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/

// Chrome measurements from the live r35l sharing study, 1440 web / 390 phone,
// nofit=1, chrome=0, both themes. Web keeps the 16px title on the phone too;
// the prototype's 17px is the native iOS navigation title. Project grants
// aren't supported yet: use the same picker for hand-over only.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { OUT, openPage, serve } from "./lib.mjs";

const { base, server } = await serve();
const browser = await chromium.launch();
const failures = [];
const shots = path.join(OUT, "share-sheet");
fs.mkdirSync(shots, { recursive: true });
const states = ["mission", "project", "session", "shared", "remove", "sent", "reshare"];
async function geometry(page, selector, expected) {
    const actual = await page
        .locator(selector)
        .first()
        .evaluate((el) => {
            const c = getComputedStyle(el),
                r = el.getBoundingClientRect();
            return {
                width: r.width,
                height: r.height,
                position: c.position,
                color: c.color,
                transform: c.textTransform,
                tracking: c.letterSpacing,
                direction: c.flexDirection,
                padding: c.padding,
                radius: c.borderRadius,
                font: c.fontSize,
                weight: c.fontWeight,
                align: c.textAlign,
                gap: c.gap,
            };
        });
    for (const [key, value] of Object.entries(expected)) {
        if (typeof value === "number")
            assert.ok(Math.abs(actual[key] - value) <= 1, `${selector} ${key}: ${actual[key]} != ${value}`);
        else assert.equal(actual[key], value, `${selector} ${key}`);
    }
}
try {
    for (const width of [1440, 390])
        for (const theme of ["light", "dark"])
            for (const state of states) {
                const phone = width === 390;
                const screen = state === "session" ? "chats" : state === "project" ? "project" : "mission";
                const fixture = ["shared", "remove"].includes(state)
                    ? "shared"
                    : state === "reshare"
                      ? "remote"
                      : "empty";
                const { page, context, errors, blocked } = await openPage(browser, {
                    viewport: { width, height: 900 },
                    theme,
                    now: Date.parse("2026-06-10T10:42:00Z"),
                    url: `${base}/?screen=${screen}&look.shell=new&look.chats=new&look.mission=new&look.projects=new&theme=${theme}&share-fixture=${fixture}`,
                });
                page.setDefaultTimeout(8000);
                const key = `${state}-${width}-${theme}`;
                try {
                    if (screen === "mission") await page.getByRole("button", { name: "About", exact: true }).click();
                    const section = page.locator(".mn_SharedList");
                    const sheet = page.locator(".mn_ShareSheet");
                    if (state === "session") {
                        await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
                        await page.getByRole("menuitem", { name: "Share", exact: true }).click();
                    } else if (state === "remove") {
                        await section.getByRole("button", { name: "More for alice" }).click();
                        await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
                        assert.equal(await sheet.locator("h2").innerText(), "Stop sharing with alice?");
                        assert.ok((await sheet.innerText()).includes("They lose access now."));
                    } else if (state !== "shared" && state !== "reshare") {
                        if (state === "project") await page.getByRole("button", { name: "About", exact: true }).click();
                        await section
                            .getByRole("button", {
                                name: state === "project" ? "Transfer ownership" : "Share",
                                exact: true,
                            })
                            .click();
                    }
                    if (["mission", "session", "project", "sent"].includes(state)) {
                        const contact = sheet.locator(".mn_SharePerson").first();
                        await contact.waitFor();
                        // The address previously used .833333em (10.8333px web,
                        // 12.5px phone); the approved snap puts it on label/meta.
                        await geometry(page, ".mn_SharePersonText small", { font: phone ? "12px" : "11px" });
                        assert.equal(await sheet.locator(".mn_SharePrimary").isDisabled(), true);
                        await contact.click();
                        assert.equal(await sheet.locator(".mn_SharePrimary").isDisabled(), state === "project");
                        assert.equal(
                            await sheet.locator("h2").innerText(),
                            state === "project"
                                ? "Transfer ownership"
                                : state === "session"
                                  ? "Share session"
                                  : "Share mission",
                        );
                        await geometry(page, ".mn_ShareScrim", { width, height: 900, position: "fixed" });
                        await geometry(page, ".mn_ShareSheet", {
                            width: phone ? 390 : 520,
                            radius: phone ? "16px 16px 0px 0px" : "12px",
                        });
                        await geometry(page, ".mn_ShareHead h2", {
                            font: "16px",
                            weight: "600",
                            height: 22,
                            align: phone ? "center" : "start",
                        });
                        await geometry(page, ".mn_ShareClose", {
                            width: phone ? 44 : 32,
                            height: phone ? 44 : 32,
                            radius: "50%",
                        });
                        await geometry(page, ".mn_ShareContent", {
                            padding: phone ? "16px 16px 8px" : "12px 12px 8px",
                            gap: "6px",
                        });
                        await geometry(page, ".mn_SharePerson", {
                            height: phone ? 48.5 : 44,
                            width: phone ? 358 : 496,
                            padding: "4px 0px",
                            gap: "6px",
                        });
                        await geometry(page, ".mn_ShareAvatar", { width: 32, height: 32, radius: "50%" });
                        await geometry(page, ".mn_ShareContent .mn_SearchCapsule_box", {
                            width: phone ? 358 : 496,
                            height: phone ? 44 : 40,
                            radius: "11px",
                        });
                        await geometry(page, ".mn_SharePrimary", {
                            height: phone ? 44 : 26,
                            radius: "8px",
                            font: phone ? "13px" : "12px",
                            weight: "500",
                            ...(phone ? { width: 346 } : {}),
                        });
                        if (state === "mission" || state === "sent") {
                            await geometry(page, ".mn_ShareSegment", {
                                height: phone ? 50 : 30,
                                width: phone ? 358 : 496,
                                radius: phone ? "999px" : "7px",
                            });
                            await geometry(page, '.mn_ShareSegment button[aria-pressed="true"]', {
                                color: phone
                                    ? theme === "light"
                                        ? "rgb(27, 24, 21)"
                                        : "rgb(230, 234, 241)"
                                    : theme === "light"
                                      ? "rgb(255, 255, 255)"
                                      : "rgb(22, 24, 26)",
                            });
                            await geometry(page, ".mn_ShareSegment button", {
                                height: phone ? 44 : 26,
                                width: phone ? 176 : 246,
                                font: "12px",
                                weight: "600",
                                radius: phone ? "22px" : "5px",
                            });
                        } else {
                            assert.equal(await sheet.locator(".mn_ShareSegment").count(), 0);
                            if (state === "session") {
                                assert.equal(
                                    await sheet.locator(".mn_ShareSessionLine").innerText(),
                                    "Their agents can ask to talk to this session",
                                );
                                await geometry(page, ".mn_ShareSessionLine", { font: "13px", height: 16.8 });
                            } else assert.equal(await sheet.locator("textarea[required]").count(), 1);
                        }
                        if (state === "sent") {
                            await sheet.getByRole("button", { name: "Share", exact: true }).click();
                            await sheet.waitFor({ state: "hidden" });
                            await section.getByText("Viewer · Pending", { exact: true }).waitFor();
                        }
                    }
                    if (["shared", "sent", "remove"].includes(state)) {
                        await section.getByRole("heading", { name: "Shared with", exact: true }).waitFor();
                        await geometry(page, ".mn_SharedList", { padding: "0px", radius: "0px" });
                        await geometry(page, ".mn_SharedList h4", {
                            font: "15px",
                            weight: "600",
                            transform: "none",
                            tracking: "normal",
                        });
                        await geometry(page, ".mn_ShareRow", {
                            height: phone ? 57 : 48.578,
                            padding: phone ? "6px 16px" : "6px 12px",
                            gap: "6px",
                        });
                        await geometry(page, ".mn_ShareRow small", { font: "11px" });
                        assert.deepEqual(
                            await section.locator(".mn_ShareRow small").allTextContents(),
                            state === "sent"
                                ? ["Viewer · Pending"]
                                : ["Viewer · Active", "Editor · Pending", "Viewer · Active; Editor requested"],
                        );
                        if (state !== "remove") await section.scrollIntoViewIfNeeded();
                    }
                    if (state === "reshare") {
                        // A contact on another journal is lowered by removing and sharing again, not a bare error.
                        await section.getByRole("button", { name: "More for bob" }).click();
                        await page.getByRole("menuitemradio", { name: "Viewer", exact: true }).click();
                        const note = section.locator(".mn_ShareReshare");
                        assert.equal(
                            (await note.innerText()).replace(/\s+/g, " ").trim(),
                            "To make them a Viewer, remove them and share again as Viewer. Remove",
                        );
                        assert.equal(await section.locator("[role=alert]").count(), 0);
                        assert.deepEqual(await section.locator(".mn_ShareRow small").allTextContents(), [
                            "Editor · Active",
                        ]);
                        await page.screenshot({ path: path.join(shots, key + "-line.png"), animations: "disabled" });
                        await note.getByRole("button", { name: "Remove", exact: true }).click();
                        assert.equal(await sheet.locator("h2").innerText(), "Stop sharing with bob?");
                    }
                    if (state === "remove") {
                        await geometry(page, ".mn_ShareSheet", {
                            width: phone ? 390 : 520,
                            radius: phone ? "16px 16px 0px 0px" : "12px",
                        });
                        await geometry(page, ".mn_ShareContent", { padding: "14px 16px 18px" });
                        await geometry(page, ".mn_ShareFoot", {
                            direction: "row",
                            padding: phone ? "6px 22px" : "6px 12px",
                        });
                    }
                    if (phone && (await sheet.count())) {
                        const sizes = await sheet
                            .locator('button, input:not([type="search"]), .mn_SearchCapsule_box')
                            .evaluateAll((elements) =>
                                elements.map((el) => {
                                    const r = el.getBoundingClientRect();
                                    return [r.width, r.height];
                                }),
                            );
                        assert.ok(
                            sizes.every(([w, h]) => w >= 44 && h >= 44),
                            "phone hit target under 44px",
                        );
                    }
                    await page.screenshot({ path: path.join(shots, key + ".png"), animations: "disabled" });
                    if (state === "mission" || state === "session") {
                        await sheet.locator(".mn_SharePrimary").focus();
                        await page.keyboard.press("Tab");
                        assert.equal(
                            await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
                            "Close",
                        );
                        await page.keyboard.press("Shift+Tab");
                        assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Share");
                        await page.keyboard.press("Escape");
                        await sheet.waitFor({ state: "hidden" });
                        assert.equal(
                            await page.evaluate(
                                () =>
                                    document.activeElement?.getAttribute("aria-label") ||
                                    document.activeElement?.textContent,
                            ),
                            state === "session" ? "Conversation actions" : "Share",
                        );
                    }
                    if (state === "shared") {
                        const trigger = section.getByRole("button", { name: "More for alice" });
                        await trigger.focus();
                        await page.keyboard.press("Enter");
                        await page.getByRole("menu").waitFor();
                        await page.keyboard.press("ArrowDown");
                        assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Editor");
                        await page.keyboard.press("Escape");
                        assert.equal(
                            await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
                            "More for alice",
                        );
                    }

                    assert.deepEqual(errors, []);
                    assert.deepEqual(
                        blocked.filter(
                            (url) =>
                                ![
                                    "GET https://journal.example/notify",
                                    "GET https://journal.example/coordinator",
                                ].includes(url),
                        ),
                        [],
                    );
                    console.log("PASS", key);
                } catch (e) {
                    failures.push(`${key}: ${e.message}`);
                    console.error("FAIL", failures.at(-1));
                } finally {
                    await context.close();
                }
            }
    // Delay the roster until after placement. Use a real row and pointer near the
    // bottom, where adding two actions used to put Archive below the viewport.
    for (const width of [1440, 390]) {
        const { context, page, errors } = await openPage(browser, {
            viewport: { width, height: 900 },
            theme: "light",
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&look.shell=new&look.chats=new&list=1&share-fixture=empty&defer-share-roster=1`,
        });
        page.setDefaultTimeout(8000);
        const key = `delayed-roster-${width}`;
        try {
            await page.locator(".mn_ChatRow").first().waitFor();
            // The lowest point that hits a chat row, clear of the phone's bottom tab bar.
            const point = await page.evaluate(() => {
                const list = document.querySelector(".mn_ChatRow").getBoundingClientRect();
                const x = list.x + list.width / 2;
                for (let y = window.innerHeight - 1; y > 0; y--)
                    if (document.elementFromPoint(x, y)?.closest(".mn_ChatRow")) return { x, y };
                return null;
            });
            assert.ok(point, "a chat row must be reachable");
            assert.ok(point.y > 800 && point.y < 900, "row must be near the bottom of the viewport");
            await page.mouse.click(point.x, point.y, { button: "right" });
            const menu = page.locator(".mj_ConversationMenu");
            const archive = menu.getByRole("menuitem", { name: "Archive", exact: true });
            await archive.waitFor();
            assert.equal(await menu.getByRole("menuitem", { name: "Share", exact: true }).count(), 0);
            await archive.focus();
            await page.evaluate(() => window.dispatchEvent(new Event("fixture-share-roster")));
            await menu.getByRole("menuitem", { name: "Shared with", exact: true }).waitFor();
            assert.equal(await archive.evaluate((el) => el === document.activeElement), true, "focus must not jump");
            const bounds = await menu.boundingBox();
            assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 900, JSON.stringify(bounds));
            const hit = await archive.evaluate((el) => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            });
            assert.equal(hit, true, "Archive must be pointer-reachable without scrolling");
            const a = await archive.boundingBox();
            await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
            await menu.waitFor({ state: "hidden" });
            assert.deepEqual(errors, []);
            console.log("PASS", key);
        } catch (e) {
            failures.push(`${key}: ${e.message}`);
            console.error("FAIL", failures.at(-1));
        } finally {
            await context.close();
        }
    }

    // The info sheet remounts after the picker and removal confirmation.
    const { context, page, errors } = await openPage(browser, {
        viewport: { width: 1440, height: 900 },
        theme: "light",
        now: Date.parse("2026-06-10T10:42:00Z"),
        url: `${base}/?screen=chats&look.shell=new&look.chats=new&share-fixture=empty`,
    });
    page.setDefaultTimeout(8000);
    try {
        await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Share", exact: true }).click();
        await page.locator(".mn_SharePerson").first().click();
        await page.locator(".mn_SharePrimary").click();
        const info = page.getByRole("dialog", { name: "Session info" });
        const share = info.getByRole("button", { name: "Share", exact: true });
        const more = info.getByRole("button", { name: "More for alice" });
        await share.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("dialog", { name: "Share session" }).waitFor();
        await page.keyboard.press("Escape");
        await info.waitFor();
        assert.equal(await share.evaluate((el) => el === document.activeElement), true);
        async function removeMenu() {
            await more.focus();
            await page.keyboard.press("Enter");
            await page.getByRole("menuitem", { name: "Remove", exact: true }).waitFor();
            await page.keyboard.press("Enter");
            await page.getByRole("dialog", { name: "Stop sharing with alice?" }).waitFor();
        }
        await removeMenu();
        await page.getByRole("button", { name: "Cancel", exact: true }).focus();
        await page.keyboard.press("Enter");
        await info.waitFor();
        assert.equal(await more.evaluate((el) => el === document.activeElement), true);
        await removeMenu();
        await page.getByRole("button", { name: "Stop sharing", exact: true }).focus();
        await page.keyboard.press("Enter");
        await info.getByText("Not shared", { exact: true }).waitFor();
        assert.equal(await share.evaluate((el) => el === document.activeElement), true);
        assert.deepEqual(errors, []);
        console.log("PASS session-info-return-focus");
    } catch (e) {
        failures.push(`session-info-return-focus: ${e.message}`);
        console.error("FAIL", failures.at(-1));
    } finally {
        await context.close();
    }
    const projectPage = await openPage(browser, {
        viewport: { width: 390, height: 844 },
        theme: "light",
        url: `${base}/?screen=project&look.projects=new&project-sharing=shared&long-share-name=1`,
    });
    try {
        const { page } = projectPage;
        await page.getByRole("button", { name: "Shared with Sam", exact: true }).click();
        const more = page.getByRole("button", { name: `More for ${"Sam".repeat(75)}` });
        await more.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("menuitem", { name: "Stop sharing", exact: true }).click();
        const heading = page.getByRole("heading", { name: /^Stop sharing with Sam/ });
        const wraps = await heading.evaluate((el) => {
            const close = el.nextElementSibling;
            return (
                el.scrollWidth <= el.clientWidth &&
                el.getBoundingClientRect().right <= close.getBoundingClientRect().left
            );
        });
        assert.equal(wraps, true, "The title wraps clear of the close button");
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        assert.equal(await more.evaluate((el) => el === document.activeElement), true);
        assert.deepEqual(projectPage.errors, []);
        console.log("PASS project-stop-focus-and-title");
    } catch (e) {
        failures.push(`project-stop-focus-and-title: ${e.message}`);
        console.error("FAIL", failures.at(-1));
    } finally {
        await projectPage.context.close();
    }
} finally {
    await browser.close();
    server.close();
}
if (failures.length) {
    console.error(`${failures.length} sharing design states failed`);
    process.exitCode = 1;
}
