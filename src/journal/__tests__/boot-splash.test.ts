/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { dismissBootSplash } from "../boot-splash";

describe("boot splash hand-off", () => {
    const motion = jest.fn();
    beforeEach(() => {
        jest.useFakeTimers();
        window.matchMedia = motion;
        motion.mockReturnValue({ matches: false });
        document.body.innerHTML = '<div id="boot-splash"><svg></svg></div>';
    });
    afterEach(() => {
        jest.useRealTimers();
        document.body.innerHTML = "";
    });

    it("starts only once and removes on the opacity transition end", () => {
        const splash = document.getElementById("boot-splash")!;
        dismissBootSplash();
        dismissBootSplash();
        expect(splash.hasAttribute("data-leaving")).toBe(true);
        expect(jest.getTimerCount()).toBe(1);
        const event = Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "opacity" });
        splash.firstElementChild!.dispatchEvent(event);
        expect(splash.isConnected).toBe(true);
        splash.dispatchEvent(event);
        expect(splash.isConnected).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
        dismissBootSplash();
    });

    it("removes immediately for reduced motion", () => {
        motion.mockReturnValue({ matches: true });
        dismissBootSplash();
        expect(document.getElementById("boot-splash")).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
    });

    it("removes even when no transition event arrives", () => {
        dismissBootSplash();
        jest.runAllTimers();
        expect(document.getElementById("boot-splash")).toBeNull();
    });
});
