/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Error surfaces at the prototype's three widths and both themes. Reference is numeric only.
 * The update toast deliberately uses the live glass toast rather than the prototype's separate
 * banner. For the project card the content stretches to its host; only its internal metrics gate.
 */
import { chromium } from "@playwright/test";
import { readJson, serve, openPage } from "./lib.mjs";

const reference = readJson("design/errors-reference.json");
const { server, base } = await serve();
const browser = await chromium.launch();
let failures = 0;
let checks = 0;
function compare(label, actual, expected, tolerance = 0) {
    checks++;
    if (typeof expected === "number" ? Math.abs(actual - expected) > tolerance : actual !== expected) {
        console.error(`${label}: expected ${expected} ±${tolerance}, got ${actual}`);
        failures++;
    }
}
try {
    for (const [key, ref] of Object.entries(reference)) {
        const [widthText, theme, mode] = key.split("-");
        const width = Number(widthText);
        const { page, context, errors } = await openPage(browser, {
            viewport: { width, height: width === 390 ? 844 : 900 },
            theme,
            url: `${base}/?errors=${mode}&theme=${theme}&look=new&look.shell=new&look.for-you=new&look.projects=new&screen=${mode === "project" ? "project" : "for-you"}&state=detail-question`,
        });
        try {
            const selector =
                mode === "approve" ? ".mn_ApprovalSheet" : mode === "chunk" ? ".mn_Toast" : ".mn_ErrorContent";
            const surface = page.locator(selector);
            // The project error sits inline in the scrollable summary.
            if (mode === "project") {
                await surface.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
            }
            const actual = await surface.evaluate((el) => {
                const box = el.getBoundingClientRect();
                const css = getComputedStyle(el);
                const button = el.querySelector("button");
                const heading = el.querySelector("strong,h2,.mn_Toast_text");
                const elements = {};
                if (el.classList.contains("mn_ErrorContent")) {
                    for (const [name, selector] of Object.entries({
                        icon: "svg",
                        title: "strong",
                        text: "span",
                        button: "button",
                    })) {
                        const rect = el.querySelector(selector).getBoundingClientRect();
                        elements[name] = { y: rect.y - box.y, height: rect.height };
                    }
                }
                return {
                    elements,
                    width: Math.round(box.width),
                    height: Math.round(box.height),
                    gap: parseFloat(css.gap),
                    padding: parseFloat(css.paddingTop),
                    titleFont: parseFloat(getComputedStyle(heading).fontSize),
                    buttonHeight: Math.round(button.getBoundingClientRect().height),
                    color: css.color,
                    background: css.backgroundColor,
                    buttons: Array.from(el.querySelectorAll("button"), (b) => b.textContent.trim()),
                    inViewport: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
                };
            });
            compare(key + " viewport", actual.inViewport, true);
            compare(key + " errors", errors.length, 0);
            if (mode === "chunk") {
                compare(key + " gap", actual.gap, ref.gap);
                compare(key + " reload only", actual.buttons.join(","), "Reload");
                // Existing live toast: its glass, alignment and action metrics are gated by toasts.mjs.
                compare(key + " title size", actual.titleFont, 13);
            } else if (ref) {
                for (const metric of ["gap", "padding", "titleFont"])
                    compare(
                        key + " " + metric,
                        actual[metric],
                        mode === "approve" && metric === "titleFont" ? (width < 600 ? 20 : 16) : ref[metric],
                    );
                compare(key + " colour", actual.color, ref.color);
                compare(key + " button height", actual.buttonHeight, ref.buttonHeight, 2);
                if (mode === "approve") {
                    compare(key + " width", actual.width, ref.width, 2);
                    compare(key + " background", actual.background, ref.background);
                } else {
                    compare(key + " height", actual.height, ref.height, 1);
                    for (const [name, metrics] of Object.entries(ref.elements)) {
                        for (const metric of ["y", "height"])
                            compare(key + " " + name + " " + metric, actual.elements[name][metric], metrics[metric], 1);
                    }
                }
            }
            if (mode !== "chunk") {
                await surface
                    .getByRole("button", { name: mode === "approve" ? "Back" : mode === "page" ? "Reload" : "Retry" })
                    .click();
                if (mode === "inline" || mode === "project") await surface.waitFor({ state: "detached" });
                else await page.getByText("Recovered", { exact: true }).waitFor();
            }
            console.log(key, JSON.stringify(actual));
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
    server.close();
}
console.log(`${checks} checks, ${failures} differences`);
if (failures && process.argv.includes("--strict")) process.exitCode = 1;
