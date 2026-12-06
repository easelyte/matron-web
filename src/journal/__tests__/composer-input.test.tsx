/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";

import {
    autoGrow,
    COMPOSER_MAX_HEIGHT_PX,
    isImeComposing,
    isSendKey,
    isTouchTyping,
    resetTouchTypingForTests,
    useAutoGrow,
    useComposerEnterKeyHint,
} from "../composer-input";

function textareaWith(value: string, scrollHeight: number): HTMLTextAreaElement {
    const node = document.createElement("textarea");
    node.value = value;
    Object.defineProperty(node, "scrollHeight", { configurable: true, get: () => scrollHeight });
    return node;
}

describe("autoGrow", () => {
    it("holds the wrapper's height while it measures, so the layout around it never sees the collapse", () => {
        const holder = document.createElement("div");
        const node = document.createElement("textarea");
        holder.append(node);
        document.body.append(holder);
        node.value = "one\ntwo\nthree";
        Object.defineProperty(node, "offsetHeight", { configurable: true, get: () => 76 });
        Object.defineProperty(holder, "offsetHeight", { configurable: true, get: () => 76 });
        const heldWhileMeasuring: string[] = [];
        Object.defineProperty(node, "scrollHeight", {
            configurable: true,
            get: () => {
                heldWhileMeasuring.push(holder.style.minHeight);
                return 92;
            },
        });
        autoGrow(node);
        expect(heldWhileMeasuring).toEqual(["76px"]);
        expect(node.style.height).toBe("92px");
        // Released afterwards: the wrapper follows the field again.
        expect(holder.style.minHeight).toBe("");
        holder.remove();
    });

    it("sizes to the content, capped at the composer max", () => {
        const node = textareaWith("a\nb\nc", 72);
        autoGrow(node);
        expect(node.style.height).toBe("72px");
        Object.defineProperty(node, "scrollHeight", { configurable: true, get: () => 900 });
        autoGrow(node);
        expect(node.style.height).toBe(`${COMPOSER_MAX_HEIGHT_PX}px`);
    });

    it("leaves an empty box at its natural one-row height", () => {
        const node = textareaWith("", 24);
        node.style.height = "96px";
        autoGrow(node);
        expect(node.style.height).toBe("auto");
    });

    it("does not collapse a box that is not laid out (scrollHeight 0) to zero", () => {
        const node = textareaWith("draft\nkept", 0);
        autoGrow(node);
        expect(node.style.height).toBe("auto");
    });
});

describe("useAutoGrow", () => {
    let root: Root | undefined;
    let container: HTMLDivElement | undefined;
    let observerCallback: ResizeObserverCallback | undefined;
    const original = globalThis.ResizeObserver;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    beforeEach(() => {
        globalThis.ResizeObserver = class {
            public constructor(callback: ResizeObserverCallback) {
                observerCallback = callback;
            }
            public observe(): void {}
            public disconnect(): void {}
            public unobserve(): void {}
        } as unknown as typeof ResizeObserver;
    });

    afterEach(async () => {
        if (root) await act(async () => root?.unmount());
        container?.remove();
        root = undefined;
        observerCallback = undefined;
        globalThis.ResizeObserver = original;
        jest.restoreAllMocks();
    });

    let heightPerLine = 24;
    function Probe({ value }: { value: string }): React.ReactElement {
        const ref = useRef<HTMLTextAreaElement | null>(null);
        const attach = useAutoGrow(ref, value);
        return <textarea ref={attach} rows={1} value={value} readOnly />;
    }

    // Mirrors the composer: the textarea unmounts while a voice note records and a new one mounts after.
    function Swappable({ value, show }: { value: string; show: boolean }): React.ReactElement {
        const ref = useRef<HTMLTextAreaElement | null>(null);
        const attach = useAutoGrow(ref, value);
        return show ? <textarea ref={attach} rows={1} value={value} readOnly /> : <div>recording</div>;
    }

    async function render(value: string): Promise<HTMLTextAreaElement> {
        jest.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(function (
            this: HTMLTextAreaElement,
        ) {
            return this.value ? this.value.split("\n").length * heightPerLine : 0;
        });
        container ??= document.createElement("div");
        document.body.append(container);
        root ??= createRoot(container);
        await act(async () => root!.render(<Probe value={value} />));
        return container.querySelector("textarea")!;
    }

    it("sizes a value that arrives without an input event, on mount and on change", async () => {
        heightPerLine = 24;
        const node = await render("one\ntwo\nthree");
        expect(node.style.height).toBe("72px");
        await render("one");
        expect(node.style.height).toBe("24px");
        await render("");
        expect(node.style.height).toBe("auto");
    });

    it("re-sizes and re-observes a textarea that was unmounted and remounted with the same value", async () => {
        heightPerLine = 24;
        const observed: Element[] = [];
        const disconnected: number[] = [];
        globalThis.ResizeObserver = class {
            public constructor(callback: ResizeObserverCallback) {
                observerCallback = callback;
            }
            public observe(el: Element): void {
                observed.push(el);
            }
            public disconnect(): void {
                disconnected.push(observed.length);
            }
            public unobserve(): void {}
        } as unknown as typeof ResizeObserver;
        jest.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(function (
            this: HTMLTextAreaElement,
        ) {
            return this.value ? this.value.split("\n").length * heightPerLine : 0;
        });
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
        await act(async () => root!.render(<Swappable value={"a\nb\nc"} show />));
        const first = container.querySelector("textarea")!;
        expect(first.style.height).toBe("72px");
        await act(async () => root!.render(<Swappable value={"a\nb\nc"} show={false} />));
        await act(async () => root!.render(<Swappable value={"a\nb\nc"} show />));
        const second = container.querySelector("textarea")!;
        expect(second).not.toBe(first);
        expect(second.style.height).toBe("72px");
        expect(observed[observed.length - 1]).toBe(second);
        expect(disconnected.length).toBeGreaterThan(0);
    });

    it("re-measures when the box's width changes, not on its own height changes", async () => {
        heightPerLine = 24;
        const node = await render("a\nb");
        expect(node.style.height).toBe("48px");
        let width = 300;
        jest.spyOn(node, "clientWidth", "get").mockImplementation(() => width);
        // Width unchanged (0, still hidden): no re-measure, even though the content height moved.
        heightPerLine = 40;
        width = 0;
        await act(async () => observerCallback?.([], {} as ResizeObserver));
        width = 300;
        await act(async () => observerCallback?.([], {} as ResizeObserver));
        expect(node.style.height).toBe("80px");
        heightPerLine = 30;
        await act(async () => observerCallback?.([], {} as ResizeObserver));
        expect(node.style.height).toBe("80px");
    });
});

describe("send key", () => {
    function key(init: {
        key: string;
        shiftKey?: boolean;
        keyCode?: number;
        isComposing?: boolean;
    }): React.KeyboardEvent {
        return {
            key: init.key,
            shiftKey: init.shiftKey ?? false,
            keyCode: init.keyCode ?? 0,
            nativeEvent: { isComposing: init.isComposing ?? false },
        } as unknown as React.KeyboardEvent;
    }

    it("sends on Enter, not on Shift+Enter", () => {
        expect(isSendKey(key({ key: "Enter" }))).toBe(true);
        expect(isSendKey(key({ key: "Enter", shiftKey: true }))).toBe(false);
        expect(isSendKey(key({ key: "a" }))).toBe(false);
    });

    describe("on a touch device", () => {
        const original = window.matchMedia;
        /** `queries` lists the media queries that match. */
        const pointers = (queries: string[]): void => {
            window.matchMedia = ((query: string) => ({
                matches: queries.includes(query),
                media: query,
                addEventListener: () => {},
                removeEventListener: () => {},
            })) as unknown as typeof window.matchMedia;
        };
        afterEach(() => {
            window.matchMedia = original;
            resetTouchTypingForTests();
        });

        it("Return inserts a new line on an on-screen keyboard; the Send button sends", () => {
            pointers(["(pointer: coarse)"]);
            expect(isTouchTyping()).toBe(true);
            expect(isSendKey(key({ key: "Enter" }))).toBe(false);
        });

        it("Return sends again once a hardware keyboard shows itself", () => {
            pointers(["(pointer: coarse)"]);
            expect(isSendKey(key({ key: "Enter" }))).toBe(false);
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
            expect(isSendKey(key({ key: "Enter" }))).toBe(true);
        });

        it("a tablet with a trackpad or mouse keeps Enter to send", () => {
            pointers(["(pointer: coarse)", "(any-pointer: fine)"]);
            expect(isSendKey(key({ key: "Enter" }))).toBe(true);
        });

        it("hints the Return key as enter on touch, send elsewhere", async () => {
            function Field(): React.ReactElement {
                return <textarea enterKeyHint={useComposerEnterKeyHint()} />;
            }
            const container = document.createElement("div");
            document.body.append(container);
            const root = createRoot(container);
            pointers(["(pointer: coarse)"]);
            await act(async () => root.render(<Field />));
            expect(container.querySelector("textarea")!.getAttribute("enterkeyhint")).toBe("enter");
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
            });
            expect(container.querySelector("textarea")!.getAttribute("enterkeyhint")).toBe("send");
            await act(async () => root.unmount());
            container.remove();
        });
    });

    it("does not send while an IME composition is in flight", () => {
        expect(isImeComposing(key({ key: "Enter", isComposing: true }))).toBe(true);
        expect(isImeComposing(key({ key: "Enter", keyCode: 229 }))).toBe(true);
        expect(isSendKey(key({ key: "Enter", isComposing: true }))).toBe(false);
        expect(isSendKey(key({ key: "Enter", keyCode: 229 }))).toBe(false);
    });
});
