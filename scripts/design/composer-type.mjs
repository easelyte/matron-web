/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Compare every new-look message/reply field and its placeholder with the main chat.
 * Run after pnpm build:design; --strict fails if any view differs.
 * Optional --shots <directory> writes fixture-only crops of the empty and filled fields.
 * Results (including failures) go to .design-out/composer-type/results.json.
 */

import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { OUT, ensureDesign, openPage, serve } from "./lib.mjs";
import { openPhone } from "./phone.mjs";
import { EXPECTED_BLOCKED } from "./shell.mjs";

const argv = process.argv.slice(2);
const shots = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : undefined;
const LOOKS = "look.chats=new&look.shell=new&look.for-you=new&look.tasks=new";
const CHATS_NOW = Date.parse("2026-06-10T10:42:00Z");
const FOR_YOU_NOW = Date.parse("2026-12-03T09:41:00Z");
const CHAT = {
    field: ".mj_ChatView_body .mj_ComposerInput_input",
    crop: ".mj_Composer_wrapper",
};

const VIEWS = {
    chat: { query: "screen=chats", ...CHAT },
    coordinator: { query: "screen=chats&coordinator=1", ...CHAT },
    room: { query: "screen=chats&chat=r-1", ...CHAT },
    "for-you": {
        query: "screen=for-you&state=detail-question",
        now: FOR_YOU_NOW,
        field: ".mn_FyDetail .mj_TrackerComposer_input",
        crop: ".mj_TrackerComposer_row",
    },
    tasks: {
        query: "screen=chats&tasks=1",
        open: (page) => page.locator(".mj_ChatTasks").getByText("Which limit").first().click(),
        field: ".mj_ChatTasks .mj_TrackerComposer_input",
        crop: ".mj_TrackerComposer_row",
    },
    "inline-reply": {
        query: "screen=chats&replyCards=actions",
        open: (page) => page.locator(".mj_ReplyCard").getByRole("button", { name: "Reply", exact: true }).click(),
        field: ".mj_ReplyCard_form input",
        crop: ".mj_ReplyCard_form",
    },
};

// Proposal v3 desktop .comp2/.comp3: 13px/16px, 400, normal tracking.
// The phone browser prototype uses 15px/21px (and installed chat 16px/24px).
// The inline reply prototype is 13px/18.2px and 16px/22.4px; standardise its leading too.
// Preserve the app's existing 16px/20px browser phone field to prevent iOS focus
// zoom and keep its centred line. The app uses its own platform UI font stack
// rather than the prototype's embedded Inter alias.
const FONT_FAMILY =
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, "Helvetica Neue", "Segoe UI", Roboto, sans-serif';
function reference(width, installed) {
    return {
        fontSize: width === 390 ? "16px" : "13px",
        lineHeight: installed ? "24px" : width === 390 ? "20px" : "16px",
        fontWeight: "400",
        letterSpacing: "normal",
        fontFamily: FONT_FAMILY,
    };
}

function readType(el) {
    const read = (pseudo) => {
        const css = getComputedStyle(el, pseudo);
        return {
            fontSize: css.fontSize,
            lineHeight: css.lineHeight,
            fontWeight: css.fontWeight,
            letterSpacing: css.letterSpacing,
            fontFamily: css.fontFamily,
        };
    };
    return { field: read(null), placeholder: read("::placeholder") };
}

async function measure(browser, view, width, theme, installed) {
    const spec = VIEWS[view];
    const now = spec.now ?? CHATS_NOW;
    const viewport = { width, height: 900 };
    const opened = installed
        ? await openPhone(
              browser,
              base,
              { params: `${spec.query}&${LOOKS}`, go: spec.open, wait: spec.field },
              { size: viewport, theme, now, standalone: true },
          )
        : await openPage(browser, {
              viewport,
              now,
              theme,
              url: `${base}/?${spec.query}&platform=${width === 390 ? "iphone" : "web"}&theme=${theme}&${LOOKS}`,
          });
    const { context, errors, blocked = [] } = opened;
    const page = opened.page ?? opened.tab;
    try {
        if (!installed && spec.open) await spec.open(page);
        if (installed && !(await page.locator("[data-phone-home-screen]").count())) {
            throw new Error("Installed phone frame not found");
        }
        const field = page.locator(spec.field).filter({ visible: true });
        await field.waitFor();
        const type = await field.evaluate(readType);
        if (shots) {
            const crop = field.locator(
                `xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' ${spec.crop.slice(1)} ')][1]`,
            );
            const name = path.join(shots, `${view}-${width}-${theme}${installed ? "-installed" : ""}`);
            await crop.screenshot({ path: `${name}-placeholder.png` });
            await field.fill("A fixture reply.");
            await crop.screenshot({ path: `${name}-typed.png` });
        }
        const unexpected = blocked.filter((request) => !EXPECTED_BLOCKED.has(request));
        if (errors.length || unexpected.length) throw new Error([...errors, ...unexpected].join("; "));
        return type;
    } finally {
        await context.close();
    }
}

ensureDesign();
if (shots) fs.mkdirSync(shots, { recursive: true });
const { server, base } = await serve();
const browser = await chromium.launch();
const results = [];
let failures = 0;
try {
    for (const [width, installed] of [
        [1440, false],
        [390, false],
        [390, true],
    ]) {
        for (const theme of ["light", "dark"]) {
            let main;
            for (const view of Object.keys(VIEWS)) {
                const got = await measure(browser, view, width, theme, installed);
                if (view === "chat") main = got;
                const want = reference(width, installed);
                const mismatches = [];
                for (const part of ["field", "placeholder"]) {
                    for (const [property, expected] of Object.entries(want)) {
                        // Chromium reports normal line-height on native input placeholders even
                        // with explicit/inherited leading. Textarea placeholders use the field's
                        // line-height. The inline reply is an input; check that native exception.
                        const nativeLine =
                            view === "inline-reply" && part === "placeholder" && property === "lineHeight";
                        const target = nativeLine ? "normal" : expected;
                        const mainValue = nativeLine ? "normal" : main[part][property];
                        const actual = got[part][property];
                        if (actual !== target || actual !== mainValue) {
                            mismatches.push(`${part}.${property}: ${actual}, want ${target} (main ${mainValue})`);
                        }
                    }
                }
                if (mismatches.length) failures++;
                results.push({ view, width, theme, installed, got, mismatches });
                console.log(
                    `${mismatches.length ? "off" : "ok "} ${view.padEnd(12)} ${width} ${theme}${installed ? " installed" : ""}: ` +
                        (mismatches.join("; ") || `${got.field.fontSize}/${got.field.lineHeight}`),
                );
            }
        }
    }
    const dir = path.join(OUT, "composer-type");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(results, null, 2) + "\n");
} finally {
    await browser.close();
    server.close();
}
console.log(`${results.length - failures}/${results.length} composer cases passed; ${failures} off`);
if (failures && argv.includes("--strict")) process.exit(1);
