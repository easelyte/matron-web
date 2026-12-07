/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/

// Reference: the four system-card surfaces at three viewport widths, both themes.
// Content differs by fixture, so compare chrome, typography, spacing and controls,
// not text-dependent card heights.
import { chromium } from "@playwright/test";
import { openPage, readJson, serve } from "./lib.mjs";
const reference = readJson("design/sharing-reference.json");
const selectors = {
    card: ".mn_SharingCard",
    header: ".mn_SharingHeader",
    headline: ".mn_SharingHeadline",
    body: ".mn_SharingBody",
    fields: ".mn_SharingFields",
    button: ".mn_SharingPrimary, .mn_SharingCard .mj_PromptOption_affirmative",
};
const { base, server } = await serve();
const browser = await chromium.launch();
const failures = [];
let count = 0;
try {
    for (const [key, expected] of Object.entries(reference)) {
        const [width, theme, card] = key.split("-");
        const { page, context, errors, blocked } = await openPage(browser, {
            viewport: { width: Number(width), height: 900 },
            theme,
            now: Date.parse("2026-06-10T10:42:00Z"),
            url: `${base}/?screen=chats&look.chats=new&look.shell=new&theme=${theme}&sharing-card=${card}`,
        });
        try {
            await page.locator(selectors.card).waitFor();
            await page.locator(selectors.button).waitFor();
            count++;
            if ((await page.locator(selectors.card).getAttribute("data-card")) !== expected.kind)
                failures.push(`${key}: wrong system card kind`);
            const gallery = expected.gallery;
            const bounds = await page.locator(selectors.card).evaluate((el) => {
                const r = el.getBoundingClientRect();
                return {
                    width: r.width,
                    paneWidth: el.closest(".mj_ChatView_body").getBoundingClientRect().width,
                    paneLeft: el.closest(".mj_ChatView_body").getBoundingClientRect().left,
                    height: r.height,
                    right: r.right,
                    left: r.left,
                    overflow: el.scrollWidth - el.clientWidth,
                };
            });
            console.log(
                `${key}: prototype gallery ${gallery.width.toFixed(1)}×${gallery.height.toFixed(1)}, timeline ${bounds.width.toFixed(1)}×${bounds.height.toFixed(1)}`,
            );
            count++;
            // The timeline shares the elastic chat frame above 700px of pane width.
            const frame = Math.max(860, Math.min(bounds.paneWidth * 0.78, 1120));
            const gutter = bounds.paneWidth > 700 ? Math.max(14, (bounds.paneWidth - frame) / 2) : 14;
            const expectedWidth = bounds.paneWidth - 2 * gutter;
            if (Math.abs(bounds.width - expectedWidth) > 1)
                failures.push(`${key}: expected card width ${expectedWidth}, got ${bounds.width}`);
            count++;
            if (
                Math.abs(bounds.left - bounds.paneLeft - gutter) > 1 ||
                Math.abs(bounds.paneLeft + bounds.paneWidth - bounds.right - gutter) > 1 ||
                bounds.overflow > 1 ||
                bounds.width > expectedWidth + 1
            )
                failures.push(`${key}: card exceeds the timeline bounds`);
            for (const [part, fields] of Object.entries(expected)) {
                if (part === "gallery" || part === "kind") continue;
                const measured = await page
                    .locator(selectors[part])
                    .first()
                    .evaluate((el) => {
                        const c = getComputedStyle(el);
                        return {
                            font: c.fontSize,
                            weight: c.fontWeight,
                            padding: c.padding,
                            gap: c.gap,
                            radius: c.borderRadius,
                            bg: c.backgroundColor,
                            color: c.color,
                            height: el.getBoundingClientRect().height,
                        };
                    });
                for (const [field, value] of Object.entries(fields)) {
                    count++;
                    if (typeof value === "number" ? Math.abs(measured[field] - value) > 1.1 : measured[field] !== value)
                        failures.push(`${key} ${part}.${field}: expected ${value}, got ${measured[field]}`);
                }
            }
            await page.locator(selectors.button).click();
            await page.locator(selectors.button).waitFor({ state: "hidden" });
            // As in the People harness, signed-in startup probes these two endpoints.
            const unexpected = blocked.filter(
                (url) =>
                    !["GET https://journal.example/notify", "GET https://journal.example/coordinator"].includes(url),
            );
            if (errors.length || unexpected.length)
                failures.push(`${key}: page errors or unexpected requests: ${errors}, ${unexpected}`);
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`Sharing: ${count - failures.length}/${count} measures matched`);
for (const failure of failures) console.error(failure);
if (process.argv.includes("--strict") && failures.length) process.exitCode = 1;
