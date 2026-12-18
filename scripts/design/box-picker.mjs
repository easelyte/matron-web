/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { ensureDesign, serve, openPage } from "./lib.mjs";
import { compareMeasures, readParts } from "./parts-lib.mjs";

const args = process.argv.slice(2);
const write = args.includes("--write");
const proto = args.includes("--proto") ? args[args.indexOf("--proto") + 1] : null;
if (write && !proto) throw new Error("--write requires --proto");
const referenceFile = "design/box-picker-reference.json";
const reference = write ? {} : JSON.parse(fs.readFileSync(referenceFile, "utf8"));
const readyReference = JSON.parse(fs.readFileSync("design/newsession-reference.json", "utf8"));
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const parts = {
    sheet: { app: ".mn_Ns", proto: ".fw .shin" },
    note: { app: ".mn_Ns_rosterNote", proto: ".bxnote" },
    retry: { app: ".mn_Ns_rosterNote button", proto: ".bxnote button" },
    task: { app: ".mn_Ns_textarea", proto: ".nstask" },
    start: { app: ".mn_Ns_foot button", proto: "[data-a=nsstart]" },
};
const tolerances = {
    sheet: [["width", 1]],
    note: [
        ["height", 2],
        ["paddingLeft", 0],
        ["paddingTop", 0],
        ["fontSize", 0],
        ["colour", "colour"],
        ["columnGap", 0],
    ],
    retry: [
        ["fontSize", 0],
        ["colour", "colour"],
        ["height", 2],
    ],
    task: [
        ["height", 2],
        ["fontSize", 0],
        ["left", 2],
        ["right", 2],
    ],
    start: [
        ["height", 1],
        ["width", 2],
        ["fontSize", 0],
        ["background", "colour"],
        ["colour", "colour"],
    ],
};
const measures = tolerances;
ensureDesign();
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const { server, base } = await serve();
let failures = 0;
try {
    for (const [platform, viewport] of [
        ["web", { width: 1280, height: 860 }],
        ["iphone", { width: 390, height: 844 }],
    ]) {
        const phone = platform === "iphone";
        for (const state of ["loading", "error", "empty"]) {
            const key = platform + "-" + state;
            if (write) {
                const page = await browser.newPage({ viewport });
                try {
                    await page.goto(
                        pathToFileURL(proto).href +
                            "#screen=newsession&dev=" +
                            (phone ? "phone" : "web") +
                            "&theme=light&capfreeze=1&nofit=1&chrome=0&bxs=" +
                            state,
                    );
                    await page.locator(".fw .bxnote").waitFor();
                    reference[key] = await page.evaluate(readParts, {
                        parts,
                        measures,
                        side: "proto",
                        phone,
                        origin: "sheet",
                    });
                    if (shots) await page.screenshot({ path: shots + "/proto-" + key + ".png" });
                } finally {
                    await page.close();
                }
                continue;
            }
            const { context, page, errors, blocked } = await openPage(browser, {
                viewport,
                theme: "light",
                now: "2026-06-10T10:42:00Z",
                url:
                    base +
                    "/?screen=chats&list=1&theme=light&platform=" +
                    platform +
                    "&look.shell=new&look.chats=new&boxPicker=" +
                    state,
            });
            try {
                await page.locator(".mn_ChatList_new").click();
                const note = page.locator(".mn_Ns_rosterNote");
                const label = { loading: "Loading…", error: "Couldn’t reach the box.", empty: "No box connected" }[
                    state
                ];
                await note.filter({ hasText: label }).waitFor();
                // The drawing retains an active Start Here button. Compare its palette and size,
                // but require a genuinely disabled control when the roster is unavailable.
                const start = page.locator(".mn_Ns_foot button");
                if (!(await start.isDisabled())) throw new Error(key + ": Start must be disabled");
                const reading = await page.evaluate(readParts, {
                    parts,
                    measures,
                    side: "app",
                    phone,
                    origin: "sheet",
                });
                // Start session uses the same width whether the roster is available or not. On a
                // phone its label is the 13px body of a sheet (type roles, docs/design-tokens.md).
                const expected = {
                    ...reference[key],
                    start: {
                        ...reference[key].start,
                        width: readyReference[platform + "-light"].start.width,
                        ...(phone ? { fontSize: 13 } : {}),
                    },
                };
                const { rows, missing } = compareMeasures(reading, expected, tolerances);
                for (const row of rows.filter((row) => row.off)) {
                    console.log(key, row.measure, row.app, "expected", row.prototype);
                    failures++;
                }
                for (const part of missing) {
                    console.log(key, "missing", part);
                    failures++;
                }
                if (shots) await page.screenshot({ path: shots + "/app-" + key + ".png" });
                if (state === "error") {
                    await page.locator(".mn_Ns_textarea").fill("Review the notes");
                    await note.getByRole("button", { name: "Retry" }).click();
                    await page.locator(".mn_Ns_folders").waitFor();
                    if (!(await start.isEnabled())) throw new Error(key + ": Retry did not enable Start");
                    if ((await page.locator(".mn_Ns_textarea").inputValue()) !== "Review the notes")
                        throw new Error(key + ": Retry lost the first task");
                }
                // The chat fixture's background notify and coordinator reads are blocked by openPage.
                const unexpected = blocked.filter(
                    (request) => !/^GET https:\/\/journal\.example\/(notify|coordinator)$/.test(request),
                );
                if (errors.length || unexpected.length)
                    throw new Error(
                        key + ": unexpected browser errors or requests: " + [...errors, ...unexpected].join(", "),
                    );
            } finally {
                await context.close();
            }
        }
    }
    if (write) fs.writeFileSync(referenceFile, JSON.stringify(reference, null, 2) + "\n");
    else console.log(failures + " box picker measurements outside tolerance");
    if (failures && args.includes("--strict")) process.exitCode = 1;
} finally {
    await browser.close();
    server.close();
}
