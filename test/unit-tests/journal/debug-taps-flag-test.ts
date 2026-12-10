/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { debugTapsEnabled } from "../../../src/journal/debug-taps-flag";

describe("debug taps opt-in", () => {
    beforeEach(() => localStorage.clear());

    it("defaults to off and only accepts the exact enabled value", () => {
        expect(debugTapsEnabled("", localStorage)).toBe(false);
        expect(debugTapsEnabled("?debugTaps=0", localStorage)).toBe(false);
        localStorage.setItem("matron.debugTaps", "true");
        expect(debugTapsEnabled("", localStorage)).toBe(false);
    });

    it("persists a URL opt-in for subsequent visits", () => {
        expect(debugTapsEnabled("?debugTaps=1", localStorage)).toBe(true);
        expect(localStorage.getItem("matron.debugTaps")).toBe("1");
        expect(debugTapsEnabled("", localStorage)).toBe(true);
    });

    it("allows an explicit opt-in without working storage", () => {
        const storage = {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            },
        };
        expect(debugTapsEnabled("", storage)).toBe(false);
        expect(debugTapsEnabled("?debugTaps=1", storage)).toBe(true);
    });
});
