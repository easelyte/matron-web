/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { openPage, serve, OUT } from "./lib.mjs";

const referenceFile = "design/tasks-empty-reference.json";
const proto = process.argv.includes("--proto") ? process.argv[process.argv.indexOf("--proto") + 1] : undefined;
const write = process.argv.includes("--write");
if (write && !proto) throw new Error("--write requires --proto <file>");
const reference = write ? {} : JSON.parse(fs.readFileSync(referenceFile, "utf8"));
const shots = process.env.MATRON_TASK_SHOTS ?? path.join(OUT, "tasks-empty");
fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();

function measure(el) {
    const title = el.querySelector("b");
    const hint = el.querySelector("span");
    const css = getComputedStyle(el);
    const typography = (node) => {
        const style = getComputedStyle(node);
        return [parseFloat(style.fontSize), Number(style.fontWeight), ...style.color.match(/\d+/g).map(Number)];
    };
    return {
        paddingTop: parseFloat(css.paddingTop),
        paddingLeft: parseFloat(css.paddingLeft),
        gap: hint.getBoundingClientRect().top - title.getBoundingClientRect().bottom,
        title: typography(title),
        hint: typography(hint),
        titleHeight: title.getBoundingClientRect().height,
    };
}

try {
    for (const [platform, viewport] of Object.entries({
        web: { width: 1280, height: 900 },
        iphone: { width: 390, height: 844 },
    })) {
        if (write) {
            const page = await browser.newPage({ viewport });
            await page.goto(
                `file://${path.resolve(proto)}#screen=convos&dev=${platform === "web" ? "web" : "phone"}&theme=light&capfreeze=1&nofit=1&chrome=0&pane=1&pv=chat`,
            );
            await page.evaluate(() => {
                // Choose an existing chat without tracked items.
                S.chat = CHATS.find((chat) => !ITEMS.some((item) => tsOrigin(item) === chat.id)).id;
                S.pane = true;
                S.pv = "chat";
                render();
            });
            const empty = page.locator(".tsempty").first();
            await empty.waitFor();
            await page.evaluate(() => document.fonts.ready);
            reference[platform] = await empty.evaluate(measure);
            await page.screenshot({ path: path.join(shots, `${platform}-prototype.png`) });
            await page.close();
        }
        for (const state of ["empty", "loading", "failure", "detail-loading", "detail-failure"]) {
            const { page, context, errors } = await openPage(browser, {
                viewport,
                now: Date.parse("2026-06-10T10:42:00Z"),
                theme: "light",
                url: `${base}/?screen=chats&platform=${platform}&look.shell=new&look.chats=new&look.tasks=new&tasks=1&taskState=${state}`,
            });
            await page.locator(".mj_ChatTasks[data-mode]").waitFor();
            if (state.startsWith("detail")) {
                await page.locator(".mj_ChatTasks .mj_TrackerItemRow").first().click();
                await page.locator(".mn_TaskDetail_status").waitFor();
            }
            const empty = page.locator(".mj_ChatTasks .mn_TaskEmpty");
            await empty.waitFor();
            if (state.endsWith("failure")) await empty.getByRole("button", { name: "Retry" }).waitFor();
            assert.equal(await empty.locator("svg").count(), 1);
            assert.equal(
                await empty.locator("b").textContent(),
                {
                    empty: "Nothing tracked yet",
                    loading: "Loading items…",
                    failure: "Couldn't load items",
                    "detail-loading": "Loading item…",
                    "detail-failure": "Couldn't load this item",
                }[state],
            );
            assert.equal(errors.length, 0);
            const actual = await empty.evaluate(measure);
            console.log(platform, state, JSON.stringify(actual));
            await page.screenshot({ path: path.join(shots, `${platform}-${state}.png`) });
            if (process.argv.includes("--strict")) {
                for (const [key, expected] of Object.entries(reference[platform])) {
                    const values = [actual[key]].flat();
                    [expected]
                        .flat()
                        .forEach((value, i) =>
                            assert.ok(
                                Math.abs(values[i] - value) <= 1,
                                `${platform} ${state} ${key}: ${values[i]} vs ${value}`,
                            ),
                        );
                }
            }
            await context.close();
        }
    }
    if (write) fs.writeFileSync(referenceFile, JSON.stringify(reference, null, 4) + "\n");
} finally {
    await browser.close();
    server.close();
}
