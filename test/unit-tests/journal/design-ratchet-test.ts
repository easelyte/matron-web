/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";

import { compare, countScript, countStyle, scan } from "../../../scripts/design/ratchet-lib.js";

describe("hard-coded value ratchet", () => {
    it("finds no new hard-coded colour or spacing values against the baseline", () => {
        const baseline = JSON.parse(readFileSync("scripts/design/ratchet-baseline.json", "utf8"));
        expect(compare(scan(), baseline)).toEqual([]);
    });

    it("counts colour literals in declarations but not in token definitions", () => {
        const css = `
            :root { --mj-x: #fff; --mj-y: rgb(0 0 0 / 50%); }
            .a { color: #123456; background: rgba(0, 0, 0, 0.5); border: 1px solid hsl(10 20% 30%); }
            .b { color: var(--mj-x); }
            /* .c { color: #abcdef; } */
        `;
        expect(countStyle(css).colour).toBe(3);
    });

    it("counts non-zero spacing lengths in margin, padding, gap and inset only", () => {
        const css = `
            .a { margin: 0 4px; padding-inline: 1rem 0.5em; gap: 6px; inset: 0; }
            .b { width: 40px; font-size: 13px; border-radius: 8px; padding: var(--mj-space-2); }
            .c { margin-top: -2px; row-gap: 0px; }
        `;
        expect(countStyle(css).spacing).toBe(5);
    });

    it("counts colour strings in scripts", () => {
        expect(countScript(`const a = "#ff0000"; const b = 'rgb(1, 2, 3)'; const c = "var(--x)";`).colour).toBe(2);
    });

    it("fails a rise and a fall, so the baseline keeps up", () => {
        const baseline = { "a.pcss": { colour: 2, spacing: 3 } };
        expect(compare({ "a.pcss": { colour: 2, spacing: 3 } }, baseline)).toEqual([]);
        expect(compare({ "a.pcss": { colour: 3, spacing: 3 } }, baseline)[0]).toMatch(/1 new hard-coded colour/);
        expect(compare({ "a.pcss": { colour: 2, spacing: 1 } }, baseline)[0]).toMatch(/ratchet:update/);
        expect(compare({ "new.pcss": { colour: 1, spacing: 0 } }, {})[0]).toMatch(/new\.pcss: 1 new hard-coded colour/);
    });
});
