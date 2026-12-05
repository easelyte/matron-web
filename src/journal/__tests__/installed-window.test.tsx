/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { INSTALLED_DISPLAY_MODES, isInstalledWindow, useInstalledWindow } from "../new/shell/installed-window";

/** A window whose display mode is `mode` ("browser" in a tab), with `standalone` as iOS sets it. */
function fakeWindow(mode: string, standalone?: boolean): Window {
    return {
        matchMedia: (query: string) => ({ matches: query === `(display-mode: ${mode})`, media: query }),
        navigator: { standalone },
    } as unknown as Window;
}

describe("isInstalledWindow", () => {
    it.each(INSTALLED_DISPLAY_MODES)("is the installed window in display-mode %s", (mode) => {
        expect(isInstalledWindow(fakeWindow(mode))).toBe(true);
    });

    it("covers every mode an installed Chrome app window can report", () => {
        expect([...INSTALLED_DISPLAY_MODES].sort()).toEqual(
            ["fullscreen", "minimal-ui", "standalone", "window-controls-overlay"].sort(),
        );
    });

    it("is a browser tab in display-mode browser", () => {
        expect(isInstalledWindow(fakeWindow("browser"))).toBe(false);
    });

    it("is iOS Safari's home-screen app with navigator.standalone", () => {
        expect(isInstalledWindow(fakeWindow("browser", true))).toBe(true);
    });

    it("is a browser tab without matchMedia", () => {
        expect(isInstalledWindow({ navigator: {} } as unknown as Window)).toBe(false);
    });
});

describe("useInstalledWindow", () => {
    const original = window.matchMedia;
    let mode = "browser";
    const listeners = new Map<string, Set<() => void>>();
    let container: HTMLDivElement;
    let root: Root;
    let seen: boolean[];

    function Probe(): React.ReactElement {
        seen.push(useInstalledWindow());
        return <span />;
    }

    /** The window's display mode changes: every query whose answer flips tells its listeners. */
    const switchTo = (next: string): void => {
        const before = mode;
        mode = next;
        act(() => {
            for (const changed of [before, next]) {
                for (const listener of listeners.get(`(display-mode: ${changed})`) ?? []) listener();
            }
        });
    };

    beforeEach(() => {
        mode = "browser";
        listeners.clear();
        seen = [];
        window.matchMedia = ((query: string) => ({
            media: query,
            get matches() {
                return query === `(display-mode: ${mode})`;
            },
            addEventListener: (_: string, listener: () => void) => {
                if (!listeners.has(query)) listeners.set(query, new Set());
                listeners.get(query)!.add(listener);
            },
            removeEventListener: (_: string, listener: () => void) => listeners.get(query)?.delete(listener),
        })) as unknown as typeof window.matchMedia;
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        window.matchMedia = original;
    });

    it("follows the window into and out of each installed display mode", () => {
        act(() => root.render(<Probe />));
        expect(seen.at(-1)).toBe(false);
        switchTo("standalone");
        expect(seen.at(-1)).toBe(true);
        // Going full screen, or folding the title bar, is still the installed window.
        switchTo("fullscreen");
        expect(seen.at(-1)).toBe(true);
        switchTo("window-controls-overlay");
        expect(seen.at(-1)).toBe(true);
        switchTo("browser");
        expect(seen.at(-1)).toBe(false);
    });

    it("listens to every installed mode's query and stops on unmount", () => {
        act(() => root.render(<Probe />));
        expect([...listeners.keys()].sort()).toEqual(INSTALLED_DISPLAY_MODES.map((m) => `(display-mode: ${m})`).sort());
        act(() => root.unmount());
        root = createRoot(container);
        expect([...listeners.values()].every((set) => set.size === 0)).toBe(true);
    });
});
