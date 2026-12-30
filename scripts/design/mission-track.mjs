/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { chromium } from "@playwright/test";
import { ensureDesign, openPage, serve } from "./lib.mjs";

export function problems({ phone, steps, overflow, oneLine, ellipsis, above, below, hairline }) {
    const done = phone
        ? ["7 done"]
        : ["4 earlier", "Started recording", "Trace shows 12 wakeups a minute", "Poll backoff merged to main"];
    const expected = [
        ...done,
        "Now",
        "Your call",
        ...(phone
            ? ["8 more"]
            : [
                  "Verify reconnects after a long pause",
                  "Compare foreground and background traces",
                  "Check network usage",
                  "5 more",
              ]),
        "end",
    ];
    const findings = [];
    if (JSON.stringify(steps) !== JSON.stringify(expected))
        findings.push("steps are missing, out of order or folded incorrectly");
    if (overflow || !oneLine) findings.push("the track must fit on one line");
    if (!ellipsis) findings.push("labels must ellipsize in the 12px meta role");
    if ([above, below, hairline].some((gap) => Math.abs(gap - 12) > 0.5)) {
        findings.push("the track needs 12px above, below and between its labels and hairline");
    }
    return findings;
}

export async function measure(page, phone) {
    return page.locator(".mn_Track").evaluate((track, phone) => {
        const rect = track.getBoundingClientRect();
        const steps = [...track.children].filter((step) => step.checkVisibility());
        const labels = steps.flatMap((step) => [...step.querySelectorAll(".mn_TrackTitle, .mn_TrackNote")]);
        const tops = steps.map((step) => step.getBoundingClientRect().top);
        const border = parseFloat(getComputedStyle(track).borderBottomWidth);
        return {
            phone,
            steps: steps.map((step) => {
                if (step.dataset.step === "end") return "end";
                if (["now", "waiting"].includes(step.dataset.step))
                    return step.querySelector(".mn_TrackNote").textContent;
                const title = step.querySelector(".mn_TrackTitle");
                return [...title.childNodes]
                    .filter((n) => n.nodeType === Node.TEXT_NODE)
                    .map((n) => n.textContent)
                    .join("");
            }),
            overflow:
                track.scrollWidth > track.clientWidth + 1 ||
                track.parentElement.scrollWidth > track.parentElement.clientWidth + 1,
            oneLine: tops.every((top) => Math.abs(top - tops[0]) < 0.5),
            ellipsis:
                labels.length > 0 &&
                labels.some((label) => label.scrollWidth > label.clientWidth) &&
                labels.every((label) => {
                    const css = getComputedStyle(label);
                    return (
                        css.fontSize === "12px" &&
                        css.whiteSpace === "nowrap" &&
                        css.overflowX === "hidden" &&
                        css.textOverflow === "ellipsis"
                    );
                }),
            above: rect.top - track.previousElementSibling.getBoundingClientRect().bottom,
            below: track.nextElementSibling.getBoundingClientRect().top - rect.bottom,
            hairline:
                border > 0
                    ? rect.bottom - border - Math.max(...labels.map((el) => el.getBoundingClientRect().bottom))
                    : 0,
        };
    }, phone);
}

async function main() {
    ensureDesign();
    const { server, base } = await serve();
    const browser = await chromium.launch();
    let found = 0;
    try {
        for (const [width, height] of [
            [390, 844],
            [1440, 900],
        ]) {
            for (const theme of ["light", "dark"]) {
                const phone = width === 390;
                const url = `${base}/?screen=mission&look.mission=new&look.shell=new&look.projects=new&platform=${phone ? "iphone" : "web"}&theme=${theme}`;
                const { page, context, errors } = await openPage(browser, {
                    url: url + "&track=8&facts=agent",
                    viewport: { width, height },
                    theme,
                    now: "2026-06-10T10:42:00Z",
                });
                try {
                    const track = page.getByRole("list", { name: "Mission steps" });
                    await track.waitFor();
                    await page.evaluate(() => document.fonts.ready);
                    const findings = problems(await measure(page, phone));
                    const flag = track.locator('[data-step="end"] .mn_TrackNote');
                    if ((await flag.textContent()) !== "Due Jun 12")
                        findings.push("the flag needs the mission due date");
                    for (const [query, expected] of [
                        ["", 0],
                        ["&track=1&empty=mission-completed", 0],
                        ["&track=1&trackNoWait=1", 1],
                    ]) {
                        await page.goto(url + query);
                        await page.locator(".mn_BriefLead").waitFor();
                        if ((await track.count()) !== expected)
                            findings.push(`unexpected track visibility for ${query}`);
                        if (await track.locator('[data-step="waiting"]').count()) findings.push("unexpected Your call");
                    }
                    findings.push(...errors);
                    found += findings.length;
                    console.log(`${findings.length ? "FAIL" : "ok  "} ${width} ${theme}`);
                    for (const reason of findings) console.log(`       ${reason}`);
                } finally {
                    await context.close();
                }
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    console.log(`Mission track: ${found} findings`);
    if (process.argv.includes("--strict") && found) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
