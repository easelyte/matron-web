/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { dismissBootSplash } from "../boot-splash";

const script = readFileSync("src/index.html", "utf8").match(/<script>([\s\S]*?)<\/script>/)![1];

describe("boot splash hand-off", () => {
    const motion = jest.fn();
    const splash = () => document.getElementById("boot-splash");
    beforeEach(() => {
        jest.useFakeTimers();
        window.matchMedia = motion;
        motion.mockReturnValue({ matches: false });
        document.head.innerHTML = '<meta name="theme-color">';
        document.body.innerHTML = '<div id="boot-splash"><span></span></div>';
        window.eval(script);
        jest.advanceTimersToNextFrame();
    });
    afterEach(() => {
        jest.runAllTimers();
        jest.useRealTimers();
        document.documentElement.classList.remove("boot-error");
        document.body.innerHTML = "";
    });

    it("dismisses on the first real screen", () => {
        dismissBootSplash();
        dismissBootSplash();
        jest.advanceTimersByTime(249);
        expect(splash()?.hasAttribute("data-leaving")).toBe(false);
        jest.advanceTimersByTime(1);
        expect(splash()?.hasAttribute("data-leaving")).toBe(true);
        jest.advanceTimersByTime(899);
        expect(splash()).not.toBeNull();
        jest.advanceTimersByTime(1);
        splash()?.dispatchEvent(new Event("transitionend"));
        expect(splash()).toBeNull();
    });

    it("holds only for the remaining time", () => {
        jest.advanceTimersByTime(150);
        dismissBootSplash();
        jest.advanceTimersByTime(99);
        expect(splash()?.hasAttribute("data-leaving")).toBe(false);
        jest.advanceTimersByTime(1);
        expect(splash()?.hasAttribute("data-leaving")).toBe(true);
    });

    it("does not hold after the minimum time", () => {
        jest.advanceTimersByTime(300);
        dismissBootSplash();
        expect(splash()?.hasAttribute("data-leaving")).toBe(true);
    });

    it("removes immediately with reduced motion", () => {
        motion.mockReturnValue({ matches: true });
        dismissBootSplash();
        expect(splash()).toBeNull();
    });

    it("removes immediately on an error during the hold", () => {
        dismissBootSplash();
        window.dispatchEvent(new Event("error"));
        expect(splash()).toBeNull();
    });

    it.each([false, true])("hands off after three seconds (reduced motion: %s)", (reduced) => {
        motion.mockReturnValue({ matches: reduced });
        jest.advanceTimersByTime(2999);
        expect(splash()?.hasAttribute("data-leaving")).toBe(false);
        jest.advanceTimersByTime(1);
        if (!reduced) {
            expect(splash()?.hasAttribute("data-leaving")).toBe(true);
            jest.advanceTimersByTime(900);
            splash()?.dispatchEvent(new Event("transitionend"));
        }
        expect(splash()).toBeNull();
    });

    it.each(["error", "unhandledrejection"])("removes immediately on %s", (type) => {
        window.dispatchEvent(new Event(type));
        expect(splash()).toBeNull();
    });

    it("removes immediately on an initial script load failure", () => {
        const chunk = document.createElement("script");
        document.head.append(chunk);
        chunk.dispatchEvent(new Event("error"));
        expect(splash()).toBeNull();
    });

    it("removes immediately on an error during the fade", () => {
        dismissBootSplash();
        jest.advanceTimersByTime(250);
        window.dispatchEvent(new Event("error"));
        expect(splash()).toBeNull();
    });
});
