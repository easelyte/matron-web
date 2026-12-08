/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { colours } from "./old-palette.mjs";

test("normalises alternate syntaxes, translucent shadows, stops and SVG fills", () => {
    assert.deepEqual(
        colours(
            "linear-gradient(#262421, rgba(38,36,33,.3), rgb(38 36 33 / 20%), hsl(36 7.04% 13.92%), color(srgb .14902 .14118 .12941), %23262421)",
        ),
        Array(6).fill("38,36,33"),
    );
});

test("rejects new-look CSS, keyframes, shared raw colours and inline TSX, not the old token block", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "palette-test-"));
    try {
        const dir = path.join(root, "src/journal/new");
        fs.mkdirSync(dir, { recursive: true });
        for (const rel of ["src/journal/shell.pcss", "src/journal/new/legacy-palette.pcss"])
            fs.copyFileSync(rel, path.join(root, rel));
        const guard = fileURLToPath(new URL("./no-old-palette.mjs", import.meta.url));
        const run = () => spawnSync(process.execPath, [guard], { cwd: root, encoding: "utf8" });
        assert.equal(run().status, 0);
        for (const [file, source] of [
            ["new/example.pcss", '[data-look="new"] .chip { background: var(--mj-color-bg-subtle-secondary); }'],
            ["new/example.pcss", ".chip { box-shadow: 0 0 1px rgba(18,16,14,.08); }"],
            ["new/example.pcss", "@keyframes pulse { to { background: linear-gradient(#fff, #262421); } }"],
            ["shared.pcss", ".chip { background: color-mix(in srgb, hsl(36 7.04% 13.92%), transparent); }"],
            ["shared.tsx", 'const element = <svg fill="#262421" />;'],
            ["new/example.tsx", 'const style = { background: "var(--mj-color-bg-sidebar)" };'],
            ["new/example.tsx", 'const style = { background: "var(--mn-current-color-bg-sidebar)" };'],
            ["new/example.pcss", ".chip { background: var(--mn-current-color-bg-sidebar); }"],
            ["new/example.tsx", "const style = { background: `rgb(38\n36\n33)` };"],
        ]) {
            const target = path.join(root, "src/journal", file);
            fs.writeFileSync(target, source);
            const result = run();
            assert.equal(result.status, 1, source);
            assert.ok(result.stderr.includes(file), result.stderr);
            fs.rmSync(target);
        }
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
