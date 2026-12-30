/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* global getComputedStyle */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openPage, serve } from "./lib.mjs";

const file = "design/empty-states-reference.json";
const proto = process.argv.includes("--proto") ? process.argv[process.argv.indexOf("--proto") + 1] : undefined;
const write = process.argv.includes("--write");
const strict = process.argv.includes("--strict");
if (write && !proto) throw new Error("--write requires --proto <file>");
const reference = write ? {} : JSON.parse(fs.readFileSync(file, "utf8"));
const shots = process.env.MATRON_EMPTY_SHOTS ?? ".superpowers/shots/empty-states";
fs.mkdirSync(shots, { recursive: true });
const states = [
    "mission-no-milestones",
    "mission-completed",
    "projects-no-projects",
    "projects-filtered-out",
    "memories-first-use",
    "memories-unavailable",
    "memories-empty-preview",
];
const browser = await chromium.launch();
const { server, base } = await serve();
let failures = 0,
    checks = 0;
function measure(el) {
    const icon = el.querySelector("svg");
    const title = el.querySelector(":scope > span");
    const css = getComputedStyle(el);
    const type = getComputedStyle(title);
    const rect = icon.getBoundingClientRect();
    const card = el.closest(".cardx, .mn_Card");
    const head = card?.querySelector(":scope > h4, :scope > .mn_Card_head");
    return {
        ...(card && head
            ? {
                  cardBackground: getComputedStyle(card).backgroundColor,
                  cardHeader: head.innerText.replace(/\s+/g, " ").trim(),
              }
            : {}),
        text: title.textContent,
        icon: [rect.width, rect.height],
        title: [parseFloat(type.fontSize), Number(type.fontWeight), ...type.color.match(/\d+/g).map(Number)],
        gap: title.getBoundingClientRect().top - rect.bottom,
        padding: [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft].map(parseFloat),
        minHeight: parseFloat(css.minHeight),
    };
}
function check(actual, expected, label) {
    checks++;
    const ok = typeof expected === "number" ? Math.abs(actual - expected) <= 1 : actual === expected;
    if (!ok) {
        failures++;
        console.error(label, JSON.stringify(actual), "vs", JSON.stringify(expected));
    }
}
try {
    for (const [platform, viewport] of Object.entries({
        web: { width: 1280, height: 900 },
        iphone: { width: 390, height: 844 },
    })) {
        reference[platform] ??= {};
        for (const state of states) {
            const screen = state.split("-")[0];
            const key = platform + "-" + state;
            if (write && screen !== "mission") {
                const page = await browser.newPage({ viewport });
                await page.goto(
                    `file://${path.resolve(proto)}#empty=${state}&dev=${platform === "web" ? "web" : "phone"}&theme=light&capfreeze=1&nofit=1&chrome=0`,
                );
                await page.locator(".r35b-empty").first().waitFor({ timeout: 5000 });
                await page.evaluate(() => document.fonts.ready);
                reference[platform][state] = await page
                    .locator(".r35b-empty:visible")
                    .evaluateAll((els, source) => els.map(eval("(" + source + ")")), measure.toString());
                await page.screenshot({ path: path.join(shots, key + "-prototype.png") });
                await page.close();
            }
            const { page, context, errors } = await openPage(browser, {
                viewport,
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme: "light",
                url: `${base}/?screen=${screen}&platform=${platform}&empty=${state}&look.shell=new&look.chats=new&look.tasks=new&look.projects=new&look.mission=new&look.memories=new`,
            });
            try {
                if (screen === "mission") {
                    const mission = page.locator('.mn_MissionHost[data-layout="brief"]');
                    const timeline = mission.getByRole("region", { name: "Done so far" });
                    await timeline.waitFor();
                    if (state === "mission-no-milestones") {
                        const empty = timeline.getByText("Nothing done yet.", { exact: true });
                        await empty.waitFor();
                        const type = await empty.evaluate((el) => {
                            const style = getComputedStyle(el);
                            return [parseFloat(style.fontSize), Number(style.fontWeight), parseFloat(style.lineHeight)];
                        });
                        check(type[0], 12, key + " empty font size");
                        check(type[1], 400, key + " empty font weight");
                        check(type[2], 16.8, key + " empty line height");
                        check(await timeline.locator(".mn_DoneRow").count(), 0, key + " timeline rows");
                        check(await timeline.getByRole("alert").count(), 0, key + " timeline errors");
                    } else {
                        check(await mission.locator(".mn_StateTag").innerText(), "Closed", key + " state");
                        check(
                            await mission.locator(".mn_ClosedCard .mn_Prose").innerText(),
                            "Finished.",
                            key + " close summary",
                        );
                        check(await mission.locator(".mn_WaitCard").count(), 0, key + " waiting card");
                        check(await mission.locator(".mn_BriefNow").count(), 0, key + " live activity");
                        check(await mission.locator(".mn_BriefFoot_close").count(), 0, key + " close action");
                        await mission.getByRole("button", { name: "Items 0", exact: true }).click();
                        const board = mission.locator(".mn_Board");
                        await board.waitFor();
                        for (const [index, title] of ["Needs you", "With the agent"].entries()) {
                            const column = board.locator(".mn_BoardColumn").nth(index);
                            check(await column.locator(".mn_Card_title").innerText(), title, key + " column");
                            check(await column.locator(".mn_Empty").innerText(), "Empty", key + " " + title);
                        }
                        await mission.getByRole("tab", { name: "Overview" }).click();
                    }
                    check(errors.length, 0, key + " page errors");
                    await page.screenshot({ path: path.join(shots, key + "-app.png") });
                    continue;
                }
                if (screen === "projects") {
                    if (platform === "iphone") await page.getByRole("button", { name: "Choose a page" }).click();
                    await (platform === "iphone" ? page.locator(".mn_PxSheet") : page.locator(".mn_PxSide"))
                        .getByRole("button", { name: /All projects/ })
                        .first()
                        .click();
                    if (state === "projects-filtered-out") await page.getByPlaceholder("Filter projects").fill("zebra");
                }
                if (state === "memories-empty-preview")
                    await page.getByRole("button", { name: "Preview", exact: true }).click();
                await page
                    .locator(".mn_ScreenEmpty:visible")
                    .first()
                    .waitFor({ timeout: 3000 })
                    .catch(() => {});
                await page.evaluate(() => document.fonts.ready);
                const actual = await page
                    .locator(".mn_ScreenEmpty:visible")
                    .evaluateAll((els, source) => els.map(eval("(" + source + ")")), measure.toString());
                const expected = reference[platform][state];
                if (!expected?.length) throw new Error("Missing prototype empty state in reference");
                for (const item of expected) {
                    const match = actual.find((a) => a.text === item.text);
                    check(!!match, true, key + " text " + item.text);
                    if (!match) continue;
                    for (const [metric, value] of Object.entries(item)) {
                        if (metric === "text") continue;
                        [value]
                            .flat()
                            .forEach((v, i) =>
                                check(
                                    [match[metric]].flat()[i],
                                    v,
                                    key + " " + item.text + " " + metric + "[" + i + "]",
                                ),
                            );
                    }
                }
                if (state === "memories-unavailable")
                    check(await page.getByRole("button", { name: "Retry", exact: true }).count(), 1, key + " Retry");
                check(errors.length, 0, key + " page errors");
                await page.screenshot({ path: path.join(shots, key + "-app.png") });
            } catch (error) {
                failures++;
                console.error(key, error.message);
            } finally {
                await context.close();
            }
        }
    }
    if (write) fs.writeFileSync(file, JSON.stringify(reference, null, 4) + "\n");
} finally {
    await browser.close();
    server.close();
}
console.log(`${failures} failures / ${checks} checks`);
if (strict && failures) process.exitCode = 1;
