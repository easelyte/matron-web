/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The list column's width in the new frame: the prototype's 435 with nothing stored, narrowed so
 * the detail keeps 416, never under 280 (SH-10); the current frame keeps its own rule.
 */

import { clampLeftPanelWidth, initialLeftPanelWidth } from "../components";
import { SHELL_RAIL_WIDTH } from "../new/shell/shell-layout";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const windowWidth = (width: number): void => {
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
};

afterEach(() => {
    localStorage.clear();
    delete (document.documentElement as { clientWidth?: number }).clientWidth;
});

describe("the new frame's list width", () => {
    it("is 435 at 1280 and up with nothing stored", () => {
        for (const width of [1440, 1280, 1000]) {
            windowWidth(width);
            expect(initialLeftPanelWidth(true)).toBe(435);
        }
    });

    it("gives way so the detail keeps 416, down to 280", () => {
        windowWidth(900);
        expect(initialLeftPanelWidth(true)).toBe(900 - SHELL_RAIL_WIDTH - 416);
        windowWidth(800);
        expect(initialLeftPanelWidth(true)).toBe(800 - SHELL_RAIL_WIDTH - 416);
        expect(clampLeftPanelWidth(435, 500, true)).toBe(280);
    });

    it("keeps a stored width, clamped the same way", () => {
        localStorage.setItem("matron_sidebar_width", "300");
        windowWidth(1280);
        expect(initialLeftPanelWidth(true)).toBe(300);
        localStorage.setItem("matron_sidebar_width", "900");
        expect(initialLeftPanelWidth(true)).toBe(1280 - SHELL_RAIL_WIDTH - 416);
    });

    it("leaves the current frame's default and half-the-room cap alone", () => {
        windowWidth(1280);
        expect(initialLeftPanelWidth(false)).toBe(350);
        expect(clampLeftPanelWidth(900, 1000)).toBe(500);
    });
});
