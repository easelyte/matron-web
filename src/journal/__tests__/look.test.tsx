/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

import * as sharedLook from "../look";

type LookModule = typeof import("../look");

function freshModule(): LookModule {
    let mod!: LookModule;
    jest.isolateModules(() => {
        mod = require("../look") as LookModule;
    });
    return mod;
}

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setUrl(search: string): void {
    window.history.replaceState(null, "", `/${search}`);
}

describe("per-screen look switch", () => {
    beforeEach(() => {
        window.localStorage.clear();
        setUrl("");
    });

    it("defaults every screen to the current look", () => {
        const look = freshModule();
        for (const screen of look.LOOK_SCREENS) expect(look.getLook(screen)).toBe("current");
    });

    describe("production default and migration", () => {
        const originalEnv = process.env.NODE_ENV;

        beforeEach(() => {
            process.env.NODE_ENV = "production";
        });

        afterEach(() => {
            process.env.NODE_ENV = originalEnv;
        });

        it("defaults every screen to new and migrates only old choices once", () => {
            const marker = "matron-look.default-v2";
            for (const screen of sharedLook.LOOK_SCREENS) {
                localStorage.setItem(sharedLook.lookStorageKey(screen), "current");
            }
            localStorage.setItem("matron-look.signin", "new");
            localStorage.setItem("matron-look.unknown", "current");
            setUrl("?look.shell=current");
            const look = freshModule();
            expect(look.DEFAULT_LOOK).toBe("new");
            for (const screen of look.LOOK_SCREENS) {
                expect(look.getLook(screen)).toBe(screen === "shell" ? "current" : "new");
                expect(localStorage.getItem(look.lookStorageKey(screen))).toBe(screen === "signin" ? "new" : null);
            }
            expect(localStorage.getItem("matron-look.unknown")).toBe("current");
            expect(localStorage.getItem(marker)).toBe("1");

            setUrl("");
            look.setAllLooks("current");
            const next = freshModule();
            for (const screen of next.LOOK_SCREENS) {
                expect(next.getLook(screen)).toBe("current");
                expect(localStorage.getItem(next.lookStorageKey(screen))).toBe("current");
            }
            next.setAllLooks("new");
            const final = freshModule();
            for (const screen of final.LOOK_SCREENS) {
                expect(final.getLook(screen)).toBe("new");
                expect(localStorage.getItem(final.lookStorageKey(screen))).toBeNull();
            }
        });

        it("uses the new default when storage is unavailable", () => {
            const spy = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
                throw new Error("storage blocked");
            });
            try {
                const look = freshModule();
                expect(look.getLook("shell")).toBe("new");
            } finally {
                spy.mockRestore();
            }
        });
    });

    it("changes all screens atomically, including URL overrides", () => {
        setUrl("?look.shell=new&look.signin=current");
        const look = freshModule();
        const listener = jest.fn(() => {
            for (const screen of look.LOOK_SCREENS) expect(look.getLook(screen)).toBe("new");
        });
        const unsubscribe = look.subscribeLooks(listener);
        look.setAllLooks("new");
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        look.reloadLooks();
        for (const screen of look.LOOK_SCREENS) expect(look.getLook(screen)).toBe("new");
    });

    it("reads a saved choice per screen", () => {
        window.localStorage.setItem("matron-look.for-you", "new");
        expect(freshModule().getLook("for-you")).toBe("new");
    });

    it("ignores an unknown saved value", () => {
        window.localStorage.setItem("matron-look.for-you", "shiny");
        expect(freshModule().getLook("for-you")).toBe("current");
    });

    it("saves the new look and clears storage when set back to current", () => {
        const look = freshModule();
        look.setLook("for-you", "new");
        expect(window.localStorage.getItem("matron-look.for-you")).toBe("new");
        expect(look.getLook("for-you")).toBe("new");
        look.setLook("for-you", "current");
        expect(window.localStorage.getItem("matron-look.for-you")).toBeNull();
        expect(look.getLook("for-you")).toBe("current");
    });

    it("lets a URL parameter override the saved choice without saving it", () => {
        window.localStorage.setItem("matron-look.for-you", "new");
        setUrl("?look.for-you=current");
        expect(freshModule().getLook("for-you")).toBe("current");
        expect(window.localStorage.getItem("matron-look.for-you")).toBe("new");

        window.localStorage.clear();
        setUrl("?look.for-you=new&look.unknown=new");
        expect(freshModule().getLook("for-you")).toBe("new");
        expect(window.localStorage.getItem("matron-look.for-you")).toBeNull();
    });

    it("notifies subscribers only when a look changes", () => {
        const look = freshModule();
        const listener = jest.fn();
        const unsubscribe = look.subscribeLooks(listener);
        look.setLook("for-you", "current");
        expect(listener).not.toHaveBeenCalled();
        look.setLook("for-you", "new");
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        look.setLook("for-you", "current");
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("follows a change made in another tab", () => {
        const look = freshModule();
        window.localStorage.setItem("matron-look.for-you", "new");
        window.dispatchEvent(new StorageEvent("storage", { key: "matron-look.for-you", newValue: "new" }));
        expect(look.getLook("for-you")).toBe("new");
    });

    it("keeps a saved choice over the URL override after a change in another tab", () => {
        setUrl("?look.for-you=new");
        const look = freshModule();
        expect(look.getLook("for-you")).toBe("new");
        look.setLook("for-you", "current");
        window.dispatchEvent(new StorageEvent("storage", { key: "matron-look.other", newValue: "x" }));
        expect(look.getLook("for-you")).toBe("current");
    });

    it("marks a screen root with data-look and re-renders when the look changes", () => {
        // The module React renders against, not an isolated copy (that would load a second React).
        const look = sharedLook;
        look.reloadLooks();
        function Screen(): React.JSX.Element {
            return <section {...look.lookAttribute(look.useLook("for-you"))} />;
        }
        const container = document.createElement("div");
        const root = createRoot(container);
        act(() => root.render(<Screen />));
        expect(container.querySelector("section")!.dataset.look).toBe("current");
        act(() => look.setLook("for-you", "new"));
        expect(container.querySelector("section")!.dataset.look).toBe("new");
        act(() => root.unmount());
    });
});
