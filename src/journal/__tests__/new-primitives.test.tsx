/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { GALLERY, GalleryStateView } from "../new/primitives/gallery";
import {
    badgeLabel,
    CountBadge,
    placeAt,
    PopoverMenu,
    SearchCapsule,
    Sheet,
    Toast,
} from "../new/primitives/primitives";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(node: React.ReactNode): void {
    act(() => root.render(<div data-look="new">{node}</div>));
}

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

describe("count badge", () => {
    it("hides zero unless asked and caps at 99+", () => {
        expect(badgeLabel(0)).toBeNull();
        expect(badgeLabel(0, true)).toBe("0");
        expect(badgeLabel(13)).toBe("13");
        expect(badgeLabel(99)).toBe("99");
        expect(badgeLabel(100)).toBe("99+");
        expect(badgeLabel(-1)).toBeNull();
    });

    it("renders nothing for zero", () => {
        render(<CountBadge count={0} />);
        expect(container.querySelector(".mn_CountBadge")).toBeNull();
    });
});

describe("search capsule", () => {
    it("clears with the clear button and with Escape", () => {
        const onChange = jest.fn();
        render(<SearchCapsule value="overnight" onChange={onChange} placeholder="Search For you" />);
        const input = container.querySelector("input")!;
        expect(input.getAttribute("aria-label")).toBe("Search For you");
        act(() => container.querySelector<HTMLButtonElement>(".mn_SearchCapsule_clear")!.click());
        expect(onChange).toHaveBeenLastCalledWith("");
        onChange.mockClear();
        act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(onChange).toHaveBeenLastCalledWith("");
    });

    it("shows no clear button while empty", () => {
        render(<SearchCapsule value="" onChange={jest.fn()} />);
        expect(container.querySelector(".mn_SearchCapsule_clear")).toBeNull();
    });
});

describe("popover menu", () => {
    const items = () => [
        { label: "Mark done", onSelect: jest.fn() },
        { label: "Copy link", onSelect: jest.fn() },
        { label: "Dismiss", destructive: true, onSelect: jest.fn() },
    ];

    it("focuses the first item, moves with Tab and arrows, closes on Escape", () => {
        const onClose = jest.fn();
        render(<PopoverMenu at={{ x: 10, y: 10 }} items={items()} onClose={onClose} />);
        const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
        expect(menu.dataset.look).toBe("new");
        expect(menu.classList.contains("mn_Menu_glass")).toBe(false);
        const buttons = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        expect(document.activeElement).toBe(buttons[0]);
        act(() => {
            menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        });
        expect(document.activeElement).toBe(buttons[1]);
        act(() => {
            menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
            menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
        });
        expect(document.activeElement).toBe(buttons[2]);
        expect(buttons[2].className).toContain("mn_Menu_item_destructive");
        act(() => {
            menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(onClose).toHaveBeenCalled();
    });

    it("opts into glass without changing its actions or separators", () => {
        const list = items().map((item, index) => ({ ...item, separated: index === 2 }));
        render(<PopoverMenu variant="glass" at={{ x: 10, y: 10 }} items={list} onClose={jest.fn()} />);
        const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
        expect(menu.classList.contains("mn_Menu_glass")).toBe(true);
        expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
        act(() => menu.querySelectorAll<HTMLElement>('[role="menuitem"]')[2].click());
        expect(list[2].onSelect).toHaveBeenCalled();
    });

    it("runs an item and closes, and closes on a press outside", () => {
        const list = items();
        const onClose = jest.fn();
        render(<PopoverMenu at={{ x: 10, y: 10 }} items={list} onClose={onClose} />);
        act(() => document.querySelectorAll<HTMLElement>('[role="menuitem"]')[1].click());
        expect(list[1].onSelect).toHaveBeenCalled();
        expect(onClose).toHaveBeenCalledTimes(1);
        act(() => {
            document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        });
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("keeps the menu inside the viewport", () => {
        const viewport = { width: 400, height: 300 };
        const size = { width: 200, height: 150 };
        expect(placeAt({ x: 50, y: 50 }, size, viewport, 8)).toEqual({ left: 50, top: 50 });
        expect(placeAt({ x: 390, y: 50 }, size, viewport, 8)).toEqual({ left: 192, top: 50 });
        expect(placeAt({ x: 50, y: 280 }, size, viewport, 8)).toEqual({ left: 50, top: 130 });
    });
});

describe("sheet", () => {
    it("is a labelled modal in the new look that closes on Escape and on the scrim", () => {
        const onClose = jest.fn();
        render(
            <Sheet title="Model and effort" onClose={onClose}>
                Body
            </Sheet>,
        );
        const scrim = document.querySelector<HTMLElement>('[role="dialog"]')!;
        expect(scrim.dataset.look).toBe("new");
        expect(scrim.getAttribute("aria-modal")).toBe("true");
        expect(document.getElementById(scrim.getAttribute("aria-labelledby")!)!.textContent).toBe("Model and effort");
        act(() => {
            scrim.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        act(() => {
            scrim.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});

describe("toast", () => {
    it("announces as status, or as alert when failed, and starts no timer", () => {
        jest.useFakeTimers();
        try {
            render(<Toast tone="done">Marked done</Toast>);
            expect(document.querySelector('[role="status"]')!.textContent).toContain("Marked done");
            expect(jest.getTimerCount()).toBe(0);
            render(<Toast tone="failed">Could not reach the server</Toast>);
            expect(document.querySelector('[role="alert"]')).not.toBeNull();
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });
});

describe("gallery", () => {
    it("has an entry for every primitive the For you screen uses", () => {
        const ids = GALLERY.map((entry) => entry.id);
        for (const id of [
            "count-badge",
            "row-button",
            "status-pill",
            "kind-glyph",
            "box-chip",
            "search-field",
            "glass",
            "sheet",
            "row-menu",
            "toast",
        ]) {
            expect(ids).toContain(id);
        }
        expect(new Set(ids).size).toBe(ids.length);
    });

    it("renders every state", () => {
        for (const entry of GALLERY) {
            for (const state of entry.states) {
                render(<GalleryStateView state={state} />);
                const rendered = container.innerHTML + document.body.innerHTML;
                expect(rendered.length).toBeGreaterThan(0);
                act(() => root.render(null));
            }
        }
    });
});

describe("new-look styles", () => {
    const SHEETS = [
        "src/journal/new/primitives/primitives.pcss",
        "src/journal/new/primitives/gallery.pcss",
        "src/journal/new/for-you/for-you.pcss",
        "src/journal/new/for-you/item-detail.pcss",
        "src/journal/new/shell/shortcut-sheet.pcss",
        "src/journal/new/memories/memories.pcss",
        "src/journal/new/search/search.pcss",
        "src/journal/new/newsession/newsession.pcss",
        "src/journal/new/signin/signin.pcss",
        "src/journal/new/signin/signin-frame.pcss",
        "src/journal/new/coordinator/coordinator-sheets.pcss",
    ];
    // Comments and @container / @media conditions out (neither condition can read a custom property).
    const css = (path: string): string =>
        readFileSync(path, "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/@container[^{]*\{/g, "@container {")
            .replace(/@media[^{]*\{/g, "@media {");

    // The rail lives on data-shell, while screens and portals have data-look.
    // Only the shared typography custom properties may be declared on both.
    const typeBlock = /\[data-shell="new"\],\s*\[data-look="new"\]\s*\{([^}]+)\}/;
    it("shares only typography tokens with the new frame", () => {
        const block = css(SHEETS[0]).match(typeBlock);
        expect(block).not.toBeNull();
        for (const declaration of block![1]
            .split(";")
            .map((s) => s.trim())
            .filter(Boolean)) {
            expect(declaration).toMatch(/^--(?:mn-pending-weight-regular|mn-line-[\w-]+):/);
        }
    });

    it("scope every rule under the new look", () => {
        for (const path of SHEETS) {
            // An @font-face cannot be scoped; it declares a family only new-look rules name.
            const rules = css(path)
                .replace(typeBlock, "")
                .replace(/@font-face\s*\{[^}]*\}/g, "");
            for (const rule of rules.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
                for (const selector of rule[1].split(/,(?![^()]*\))/))
                    expect(`${path}: ${selector.trim()}`).toContain('[data-look="new"]');
            }
        }
    });

    it("define every pending token as a value, never as a reference to itself", () => {
        // A custom property that refers to itself is invalid at computed-value time, so every
        // rule that reads it falls back (disabled controls rendered at full opacity).
        const decls = [...css(SHEETS[0]).matchAll(/(--mn-pending-[\w-]+)\s*:\s*([^;]+);/g)];
        expect(decls.length).toBeGreaterThan(0);
        for (const [, name, value] of decls) expect(`${name}: ${value}`).not.toContain(`var(${name})`);
    });

    it("dim disabled controls below full opacity", () => {
        const match = css("src/design/matron-tokens.css").match(/--matron-opacity-disabled-ratio\s*:\s*([^;]+);/);
        expect(css(SHEETS[0])).toMatch(/opacity:\s*var\(--matron-opacity-disabled-ratio\);/);
        const opacity = Number(match?.[1].trim());
        expect(opacity).toBeGreaterThan(0);
        expect(opacity).toBeLessThan(1);
    });

    it("use tokens only: no literal lengths or colours outside the pending-token block", () => {
        for (const path of SHEETS) {
            const body = css(path)
                .replace(typeBlock, "")
                .replace(/^\[data-look="new"\][^{]*\{[^}]*--mn-pending-[^}]*\}/m, "");
            expect(body).not.toMatch(/(?<![\w-])\d*\.?\d+(?:px|rem|em|ms|s)\b/);
            expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/);
        }
    });
});
