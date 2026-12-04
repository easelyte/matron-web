/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

import {
    formatShortcut,
    isInstalledWindow,
    matchShellShortcut,
    SHELL_SHORTCUTS,
    type ShellCommand,
    type ShellKey,
    type ShellShortcutHandlers,
    useShellShortcuts,
} from "../new/shell/shell-shortcuts";
import { destinationShortcutLabel } from "../new/shell/rail-shortcuts";
import { ShortcutSheet } from "../new/shell/ShortcutSheet";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAB = { installed: false, mac: true };
const APP = { installed: true, mac: true };

/** A keystroke: `code` follows the key for letters and digits unless given. */
function keys(key: string, mods: Partial<ShellKey> = {}): ShellKey {
    const code = /^[0-9]$/.test(key) ? `Digit${key}` : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : "";
    return { key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods };
}
const cmd = (key: string, shift = false): ShellKey => keys(key, { metaKey: true, shiftKey: shift });
const ctrl = (key: string, shift = false): ShellKey => keys(key, { ctrlKey: true, shiftKey: shift });
/** Option+digit on a Mac types a symbol: e.key is "¡" for 1, but e.code stays Digit1. */
const OPTION_SYMBOL: Record<string, string> = { "1": "¡", "2": "™", "3": "£", "4": "¢", "5": "∞", "6": "§" };
const option = (digit: string): ShellKey =>
    keys(OPTION_SYMBOL[digit] ?? digit, { altKey: true, code: `Digit${digit}` });

describe("matchShellShortcut", () => {
    const DESTINATIONS = ["coordinator", "projects", "forYou", "chats", "memories", "ops"];

    it("maps digits 1 to 6 to the destinations in rail order; 7 to 9 do nothing", () => {
        DESTINATIONS.forEach((destination, index) => {
            const n = index + 1;
            const expected = { kind: "destination", n, destination };
            expect(matchShellShortcut(cmd(String(n)), APP)).toEqual(expected);
            expect(matchShellShortcut(option(String(n)), TAB)).toEqual(expected);
        });
        for (const n of ["7", "8", "9", "0"]) {
            expect(matchShellShortcut(cmd(n), APP)).toBeNull();
            expect(matchShellShortcut(option(n), TAB)).toBeNull();
        }
    });

    it("matches Option+digit by physical key, not by the symbol it types", () => {
        expect(option("1").key).toBe("¡");
        expect(matchShellShortcut(option("1"), TAB)).toEqual({ kind: "destination", n: 1, destination: "coordinator" });
        // The symbol on another key is not a digit.
        expect(matchShellShortcut(keys("¡", { altKey: true, code: "KeyQ" }), TAB)).toBeNull();
    });

    // The full table: [keystroke, command in the installed window, command in a tab].
    const TABLE: ReadonlyArray<[string, ShellKey, ShellCommand["kind"] | null, ShellCommand["kind"] | null]> = [
        ["⌘1", cmd("1"), "destination", null],
        ["⌘5", cmd("5"), "destination", null],
        ["⌥1", option("1"), null, "destination"],
        ["⌘K", cmd("k"), "search", "search"],
        ["⌘J", cmd("j"), "gotoNumber", "gotoNumber"],
        ["⌘F", cmd("f"), "findInChat", "findInChat"],
        ["⇧⌘F", cmd("F", true), "searchAll", "searchAll"],
        ["⌘N", cmd("n"), "newSession", null],
        ["⇧⌘U", cmd("U", true), "jumpToMine", "jumpToMine"],
        ["⌘[", cmd("["), "back", null],
        ["⌘]", cmd("]"), "forward", null],
        ["⌘,", cmd(","), "settings", null],
        ["⇧⌘S", cmd("S", true), null, null],
        ["?", keys("?", { shiftKey: true }), "showShortcuts", "showShortcuts"],
    ];

    it.each(TABLE)("%s: installed window and browser tab", (_name, event, app, tab) => {
        expect(matchShellShortcut(event, APP)?.kind ?? null).toBe(app);
        expect(matchShellShortcut(event, TAB)?.kind ?? null).toBe(tab);
    });

    it("uses Ctrl in place of Cmd off a Mac, and ignores Cmd there", () => {
        const app = { installed: true, mac: false };
        const tab = { installed: false, mac: false };
        expect(matchShellShortcut(ctrl("k"), tab)).toEqual({ kind: "search" });
        expect(matchShellShortcut(ctrl("F", true), tab)).toEqual({ kind: "searchAll" });
        expect(matchShellShortcut(ctrl("2"), app)).toEqual({ kind: "destination", n: 2, destination: "projects" });
        expect(matchShellShortcut(ctrl(","), app)).toEqual({ kind: "settings" });
        expect(matchShellShortcut(cmd("k"), tab)).toBeNull();
        expect(matchShellShortcut(ctrl("k"), TAB)).toBeNull();
        expect(matchShellShortcut(keys("3", { altKey: true }), tab)).toEqual({
            kind: "destination",
            n: 3,
            destination: "forYou",
        });
    });

    it("takes no Cmd/Ctrl+digit, Cmd+N, Cmd+, or Cmd+[ ] in a browser tab", () => {
        for (const mac of [true, false]) {
            const tab = { installed: false, mac };
            const mod = mac ? cmd : ctrl;
            for (const key of ["1", "2", "3", "4", "5", "6", "9", "n", ",", "[", "]"])
                expect(matchShellShortcut(mod(key), tab)).toBeNull();
        }
    });

    it("leaves other modifier mixes alone", () => {
        expect(matchShellShortcut(keys("1", { altKey: true, shiftKey: true }), TAB)).toBeNull();
        expect(matchShellShortcut(keys("1", { altKey: true, metaKey: true }), TAB)).toBeNull();
        expect(matchShellShortcut(keys("k", { metaKey: true, ctrlKey: true }), TAB)).toBeNull();
        expect(matchShellShortcut(keys("?", { metaKey: true, shiftKey: true }), TAB)).toBeNull();
        expect(matchShellShortcut(keys("k"), TAB)).toBeNull();
        expect(matchShellShortcut(keys("1"), TAB)).toBeNull();
    });
});

describe("labels", () => {
    it("render ⌘ ⌥ ⇧ on a Mac and Ctrl Alt Shift elsewhere", () => {
        expect(formatShortcut({ mod: "primary", shift: true, key: "f" }, true)).toBe("⇧⌘F");
        expect(formatShortcut({ mod: "alt", key: "1" }, true)).toBe("⌥1");
        expect(formatShortcut({ mod: "primary", shift: true, key: "f" }, false)).toBe("Ctrl+Shift+F");
        expect(formatShortcut({ mod: "alt", key: "1" }, false)).toBe("Alt+1");
        expect(formatShortcut({ mod: "none", key: "?" }, false)).toBe("?");
        expect(destinationShortcutLabel("forYou", TAB)).toBe("⌥3");
        expect(destinationShortcutLabel("ops", { installed: true, mac: false })).toBe("Ctrl+6");
    });

    it("list only keys the matcher takes in each context", () => {
        for (const mac of [true, false]) {
            for (const row of SHELL_SHORTCUTS) {
                for (const [keysFor, installed] of [
                    [row.app, true],
                    [row.tab, false],
                ] as const) {
                    if (!keysFor) continue;
                    const primary = keysFor.mod === "primary";
                    const event = keys(keysFor.key, {
                        metaKey: primary && mac,
                        ctrlKey: primary && !mac,
                        altKey: keysFor.mod === "alt",
                        shiftKey: keysFor.shift ?? keysFor.key === "?",
                    });
                    expect(`${row.action}: ${String(matchShellShortcut(event, { installed, mac }) !== null)}`).toBe(
                        `${row.action}: true`,
                    );
                }
            }
        }
    });
});

describe("isInstalledWindow", () => {
    const original = window.matchMedia;
    afterEach(() => {
        window.matchMedia = original;
        delete (navigator as Navigator & { standalone?: boolean }).standalone;
    });

    it("reads an installed display mode, or navigator.standalone", () => {
        expect(isInstalledWindow()).toBe(false);
        window.matchMedia = ((query: string) => ({ matches: query === "(display-mode: standalone)" })) as never;
        expect(isInstalledWindow()).toBe(true);
        // A Chrome app window with its title bar folded into the page, or full screen.
        window.matchMedia = ((query: string) => ({
            matches: query === "(display-mode: window-controls-overlay)",
        })) as never;
        expect(isInstalledWindow()).toBe(true);
        window.matchMedia = ((query: string) => ({ matches: query === "(display-mode: fullscreen)" })) as never;
        expect(isInstalledWindow()).toBe(true);
        window.matchMedia = ((query: string) => ({ matches: query === "(display-mode: browser)" })) as never;
        expect(isInstalledWindow()).toBe(false);
        window.matchMedia = (() => ({ matches: false })) as never;
        expect(isInstalledWindow()).toBe(false);
        Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
        expect(isInstalledWindow()).toBe(true);
    });
});

// ── The hook and the sheet ──

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
});

function Bound({ handlers, installed }: { handlers: ShellShortcutHandlers; installed: boolean }): null {
    useShellShortcuts(handlers, { installed, mac: true });
    return null;
}

function bind(installed: boolean): { calls: string[] } {
    const calls: string[] = [];
    const handlers: ShellShortcutHandlers = {
        destination: (destination, n) => calls.push(`destination:${destination}:${n}`),
        search: () => calls.push("search"),
        newSession: () => calls.push("newSession"),
        settings: () => calls.push("settings"),
        jumpToMine: () => calls.push("jumpToMine"),
        showShortcuts: () => calls.push("showShortcuts"),
    };
    act(() => root.render(<Bound handlers={handlers} installed={installed} />));
    return { calls };
}

function press(target: EventTarget, init: KeyboardEventInit & { keyCode?: number }): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    if (init.keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: init.keyCode });
    act(() => {
        target.dispatchEvent(event);
    });
    return event;
}

const OPTION_1 = { key: "¡", code: "Digit1", altKey: true };

describe("useShellShortcuts", () => {
    it("fires Option+1 in a tab and takes the key", () => {
        const { calls } = bind(false);
        const event = press(document.body, OPTION_1);
        expect(calls).toEqual(["destination:coordinator:1"]);
        expect(event.defaultPrevented).toBe(true);
    });

    it("leaves Cmd+digit, Cmd+N and Cmd+, to the browser in a tab", () => {
        const { calls } = bind(false);
        for (const key of ["1", "n", ","]) {
            const event = press(document.body, { key, code: key === "1" ? "Digit1" : "", metaKey: true });
            expect(event.defaultPrevented).toBe(false);
        }
        expect(calls).toEqual([]);
    });

    it("takes the full table in the installed window", () => {
        const { calls } = bind(true);
        press(document.body, { key: "4", code: "Digit4", metaKey: true });
        press(document.body, { key: "n", code: "KeyN", metaKey: true });
        press(document.body, { key: ",", code: "Comma", metaKey: true });
        expect(calls).toEqual(["destination:chats:4", "newSession", "settings"]);
    });

    it("leaves a command with no handler to the browser", () => {
        bind(true);
        const event = press(document.body, { key: "f", code: "KeyF", metaKey: true });
        expect(event.defaultPrevented).toBe(false);
    });

    it.each([
        ["an input", () => document.createElement("input")],
        ["a textarea", () => document.createElement("textarea")],
        [
            "a contenteditable",
            () => {
                const div = document.createElement("div");
                div.setAttribute("contenteditable", "true");
                const span = document.createElement("span");
                div.append(span);
                return span;
            },
        ],
    ])("does nothing for Option+digit or ? in %s, but fires ⌘K", (_name, make) => {
        const { calls } = bind(false);
        const field = make();
        document.body.append(field.parentElement ?? field);
        const option = press(field, OPTION_1);
        const question = press(field, { key: "?", shiftKey: true });
        expect(option.defaultPrevented).toBe(false);
        expect(question.defaultPrevented).toBe(false);
        press(field, { key: "k", code: "KeyK", metaKey: true });
        expect(calls).toEqual(["search"]);
    });

    it("fires ? outside a text field", () => {
        const { calls } = bind(false);
        press(document.body, { key: "?", code: "Slash", shiftKey: true });
        expect(calls).toEqual(["showShortcuts"]);
    });

    it("does nothing while a modal dialog is open", () => {
        const { calls } = bind(true);
        const dialog = document.createElement("div");
        dialog.setAttribute("aria-modal", "true");
        document.body.append(dialog);
        press(document.body, OPTION_1);
        press(document.body, { key: "k", code: "KeyK", metaKey: true });
        press(document.body, { key: "?", shiftKey: true });
        expect(calls).toEqual([]);
    });

    it("acts once on a held key, but still takes the repeats", () => {
        const { calls } = bind(false);
        press(document.body, OPTION_1);
        const repeat = press(document.body, { ...OPTION_1, repeat: true });
        expect(repeat.defaultPrevented).toBe(true);
        expect(calls).toEqual(["destination:coordinator:1"]);
    });

    it("does nothing during IME composition", () => {
        const { calls } = bind(false);
        press(document.body, { key: "k", code: "KeyK", metaKey: true, isComposing: true });
        press(document.body, { key: "Process", code: "KeyK", metaKey: true, keyCode: 229 });
        expect(calls).toEqual([]);
    });

    it("does nothing when disabled", () => {
        const calls: string[] = [];
        function Disabled(): null {
            useShellShortcuts({ search: () => calls.push("search") }, { enabled: false, mac: true });
            return null;
        }
        act(() => root.render(<Disabled />));
        press(document.body, { key: "k", code: "KeyK", metaKey: true });
        expect(calls).toEqual([]);
    });
});

describe("ShortcutSheet", () => {
    function Host({ mac }: { mac: boolean }): React.ReactElement {
        const [open, setOpen] = useState(false);
        useShellShortcuts({ showShortcuts: () => setOpen(true) }, { installed: false, mac });
        return (
            <>
                <button type="button" id="opener">
                    Open
                </button>
                {open && <ShortcutSheet mac={mac} onClose={() => setOpen(false)} />}
            </>
        );
    }

    const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("[role='dialog']");

    it("lists every shortcut in an App window and a Browser tab column", () => {
        act(() => root.render(<ShortcutSheet mac onClose={() => {}} />));
        const sheet = dialog()!;
        expect(sheet.getAttribute("aria-modal")).toBe("true");
        expect(sheet.getAttribute("data-look")).toBe("new");
        const heads = [...sheet.querySelectorAll("thead th")].map((th) => th.textContent);
        expect(heads).toEqual(["Action", "App window", "Browser tab"]);
        const rows = [...sheet.querySelectorAll("tbody tr")].map((tr) =>
            [...tr.children].map((cell) => cell.textContent),
        );
        expect(rows).toHaveLength(SHELL_SHORTCUTS.length);
        expect(rows).toContainEqual(["Coordinator", "⌘1", "⌥1"]);
        expect(rows).toContainEqual(["Boxes", "⌘6", "⌥6"]);
        expect(rows).toContainEqual(["Search all chats", "⇧⌘F", "⇧⌘F"]);
        expect(rows).toContainEqual(["New session", "⌘N", "—"]);
        expect(rows).toContainEqual(["Settings", "⌘,", "—"]);
        expect(rows).toContainEqual(["Back", "⌘[", "—"]);
        expect(sheet.textContent).toContain("New session: use the New session button in a browser tab.");
        expect(sheet.textContent).toContain("On Linux, Chrome and Firefox switch tabs with Alt+1 to 8");
    });

    it("shows Ctrl, Alt and Shift off a Mac", () => {
        act(() => root.render(<ShortcutSheet mac={false} onClose={() => {}} />));
        const rows = [...dialog()!.querySelectorAll("tbody tr")].map((tr) =>
            [...tr.children].map((cell) => cell.textContent),
        );
        expect(rows).toContainEqual(["For you", "Ctrl+3", "Alt+3"]);
        expect(rows).toContainEqual(["Jump to my last message", "Ctrl+Shift+U", "Ctrl+Shift+U"]);
    });

    it("opens on ?, traps focus, closes on Esc and returns focus to the opener", () => {
        act(() => root.render(<Host mac />));
        const opener = document.getElementById("opener")!;
        opener.focus();
        press(opener, { key: "?", code: "Slash", shiftKey: true });
        const sheet = dialog()!;
        expect(sheet).not.toBeNull();
        expect(sheet.contains(document.activeElement)).toBe(true);
        // Tab from the only control stays inside.
        press(document.activeElement!, { key: "Tab" });
        expect(sheet.contains(document.activeElement)).toBe(true);
        // ? again while it is open does nothing (the dialog owns the keyboard).
        press(document.activeElement!, { key: "?", shiftKey: true });
        expect(document.querySelectorAll("[role='dialog']")).toHaveLength(1);
        press(document.activeElement!, { key: "Escape" });
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(opener);
    });

    it("closes on Esc after a click on its text moved focus to the body, and keeps Esc from the app", () => {
        const behind: string[] = [];
        const onAppKey = (event: KeyboardEvent): void => {
            behind.push(event.key);
        };
        document.addEventListener("keydown", onAppKey);
        try {
            act(() => root.render(<Host mac />));
            press(document.body, { key: "?", shiftKey: true });
            const title = dialog()!.querySelector("h2")!;
            title.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            (document.activeElement as HTMLElement).blur();
            expect(document.activeElement).toBe(document.body);
            behind.length = 0;
            press(document.body, { key: "Escape" });
            expect(dialog()).toBeNull();
            expect(behind).toEqual([]);
        } finally {
            document.removeEventListener("keydown", onAppKey);
        }
    });

    it("closes from the close button", () => {
        act(() => root.render(<Host mac={false} />));
        press(document.body, { key: "?", shiftKey: true });
        act(() => dialog()!.querySelector<HTMLButtonElement>("button[aria-label='Close']")!.click());
        expect(dialog()).toBeNull();
    });
});
