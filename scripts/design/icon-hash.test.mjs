/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePath, iconHash } from "./icon-hash.mjs";

test("normalizes number spelling but retains SVG command case", () => {
    assert.equal(normalizePath("M05.0,2.0l-.50 3"), "M 5 2 l -0.5 3");
    assert.notEqual(normalizePath("M5 2L1 3"), normalizePath("M5 2l1 3"));
});
test("hash compares geometry, preserving shape order", () => {
    const drawing = (d) => [
        ["svg", { viewBox: "0 0 24 24" }],
        ["path", { d }],
    ];
    assert.equal(iconHash(drawing("M5.0,2L1 3")), iconHash(drawing("M5 2 L1,3")));
    assert.notEqual(iconHash(drawing("M5 2L1 3")), iconHash(drawing("M5 2L1 4")));
    assert.equal(iconHash(null), "missing");
    const circle = ["circle", { cx: "1", cy: "2.0", r: "3" }];
    const path = ["path", { d: "M1 2L3 4" }];
    assert.notEqual(iconHash([circle, path]), iconHash([path, circle]));
    assert.equal(iconHash([circle]), iconHash([["circle", { r: "3.0", cy: "2", cx: "1.00" }]]));
});
