/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Self-test of the design harness: each check must fail on a value made wrong on purpose.
 * A check that passes a wrong value is broken, and this script exits non-zero.
 *
 *   node scripts/design/self-test.mjs     (after `pnpm build:design` and a shoot)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { fingerprint, parseGeneratedCss, same } from "./fingerprint.mjs";
import { DESIGN, OUT, ensureDesign, readJson } from "./lib.mjs";
import { MAX_STEP, maxStep } from "./same-pixels.mjs";
import { checkNames } from "./sheet.mjs";
import { checkRows } from "./shoot.mjs";

let failures = 0;
function expect(name, cond, detail = "") {
    console.log(`${cond ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
    if (!cond) failures++;
}

ensureDesign();

// 1. Comparison primitives.
expect("colour compare rejects a one-step change", !same("colour", "rgb(10, 96, 109)", "#0a606e"));
expect("colour compare accepts hex against rgb", same("colour", "rgb(10, 96, 109)", "#0a606d"));
expect("length compare rejects 1px off", !same("length", "15px", "16px"));
expect("weight compare is exact", !same("weight", "600", "700"));
const css = parseGeneratedCss(fs.readFileSync(path.join(DESIGN, "generated", "css", "matron-tokens.css"), "utf8"));
expect(
    "generated css parses light and dark",
    css.light["--matron-surface-page"] &&
        css.dark["--matron-surface-page"] &&
        css.light["--matron-surface-page"] !== css.dark["--matron-surface-page"],
);

// 2. The fingerprint passes as built, and fails a wrong value in the current look.
const clean = await fingerprint({ look: "current", quiet: true });
expect("fingerprint (current) passes as built", clean.ok, clean.problems.join("; "));
const wrong = await fingerprint({
    look: "current",
    quiet: true,
    inject: ".mj_TrackerItemRow_title{font-size:17px!important}",
});
expect(
    "fingerprint (current) fails a wrong row-title size",
    !wrong.ok && wrong.problems.some((p) => p.includes("type.row-title")),
    wrong.problems.join("; "),
);
const wrongColour = await fingerprint({
    look: "current",
    quiet: true,
    inject: ".mj_TrackerNeedsYouBadge{background-color:#123456!important}",
});
expect(
    "fingerprint (current) fails a wrong badge colour",
    !wrongColour.ok && wrongColour.problems.some((p) => p.includes("badge.needs-you")),
    wrongColour.problems.join("; "),
);

// 3. The new look's token variables must equal the generated file: a wrong one fails.
const rightVar = await fingerprint({
    look: "new",
    quiet: true,
    inject: `:root{--matron-space-1:${css.light["--matron-space-1"]}}`,
});
expect("fingerprint (new) passes a token variable with the generated value", rightVar.ok, rightVar.problems.join("; "));
const wrongVar = await fingerprint({ look: "new", quiet: true, inject: ":root{--matron-space-1:3px}" });
expect(
    "fingerprint (new) fails a token variable that differs from the generated file",
    !wrongVar.ok && wrongVar.problems.some((p) => p.includes("--matron-space-1")),
    wrongVar.problems.join("; "),
);

// 3b. The new look as built matches the generated tokens, and a wrong row-title size fails.
const newClean = await fingerprint({ look: "new", quiet: true });
expect("fingerprint (new) passes as built", newClean.ok, newClean.problems.join("; "));
const newWrong = await fingerprint({ look: "new", quiet: true, inject: ".mn_FyRow_title{font-size:17px!important}" });
expect(
    "fingerprint (new) fails a wrong row-title size",
    !newWrong.ok && newWrong.problems.some((p) => p.includes("type.row-title")),
    newWrong.problems.join("; "),
);

// 4. The row check fails a title the page does not show, and rows out of order.
expect("row check fails a missing title", checkRows([{ id: 1, title: "Not on the page" }], ["A", "B"]).length === 1);
expect(
    "row check fails rows out of order",
    checkRows(
        [
            { id: 1, title: "B" },
            { id: 2, title: "A" },
        ],
        ["A", "B"],
    ).length === 1,
);
expect(
    "row check passes the right rows",
    checkRows(
        [
            { id: 1, title: "A" },
            { id: 2, title: "B" },
        ],
        ["A", "x", "B"],
    ).length === 0,
);

// 5. The contact-sheet feed fails a misnamed or missized screenshot.
const frames = readJson(path.join(DESIGN, "frames", "frames.json")).frames;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "design-self-test-"));
try {
    const blank = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: "#808080" } }).png();
    await blank(1280, 801).toFile(path.join(tmp, "list--web--light.png"));
    expect(
        "names check passes a frame-named, frame-sized shot",
        (await checkNames(tmp, "for-you", frames)).length === 0,
    );
    await blank(1280, 801).toFile(path.join(tmp, "list--web--lite.png"));
    await blank(390, 800).toFile(path.join(tmp, "list--iphone--light.png"));
    const problems = await checkNames(tmp, "for-you", frames);
    expect(
        "names check fails a misnamed shot",
        problems.some((p) => p.startsWith("list--web--lite.png")),
        problems.join("; "),
    );
    expect(
        "names check fails a missized shot",
        problems.some((p) => p.startsWith("list--iphone--light.png")),
        problems.join("; "),
    );
    // The determinism check: a one-step anti-aliasing change passes, a bigger change fails.
    const grey = (v) => sharp({ create: { width: 4, height: 4, channels: 3, background: { r: v, g: v, b: v } } }).png();
    await grey(128).toFile(path.join(tmp, "a.png"));
    await grey(129).toFile(path.join(tmp, "b.png"));
    await grey(128 + MAX_STEP + 1).toFile(path.join(tmp, "c.png"));
    expect(
        "determinism check passes a one-step change",
        (await maxStep(path.join(tmp, "a.png"), path.join(tmp, "b.png"))) <= MAX_STEP,
    );
    expect(
        "determinism check fails a bigger change",
        (await maxStep(path.join(tmp, "a.png"), path.join(tmp, "c.png"))) > MAX_STEP,
    );
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

// 6. The real shots, when present, are all frame-named.
// 7. The fidelity comparison fails a measure made wrong on purpose.
const fid = path.join(OUT, "new", "fidelity", "web--light.json");
if (fs.existsSync(fid)) {
    const { execFileSync } = await import("node:child_process");
    const compare = (file) => {
        try {
            return execFileSync(
                "python3",
                [path.join(DESIGN, "tools", "fidelity", "compare.py"), file, "--platform", "web"],
                { encoding: "utf8" },
            );
        } catch (err) {
            return String(err.stdout);
        }
    };
    const offCount = (report) => Number(/(\d+) off/.exec(report)?.[1] ?? NaN);
    const measured = readJson(fid);
    const wrongFile = path.join(os.tmpdir(), `design-fidelity-${process.pid}.json`);
    fs.writeFileSync(wrongFile, JSON.stringify({ ...measured, "FY-6": { ...measured["FY-6"], "title.size": 17 } }));
    const before = offCount(compare(fid));
    const after = offCount(compare(wrongFile));
    fs.rmSync(wrongFile, { force: true });
    expect("fidelity compare fails a wrong title size", after === before + 1, `${before} off before, ${after} after`);
}

for (const look of ["current", "new"]) {
    const shots = path.join(OUT, look, "for-you");
    if (!fs.existsSync(shots)) continue;
    const problems = await checkNames(shots, "for-you", frames);
    expect(`harness shots (${look}) match frame names and sizes`, problems.length === 0, problems.join("; "));
}

console.log(failures ? `${failures} self-test failure(s)` : "self-test: every check caught its wrong value");
if (failures) process.exitCode = 1;
