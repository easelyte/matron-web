/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { reloadLooks, setLook } from "../look";
import { fixtureScreen, type FixtureItems, type FixtureState } from "../new/for-you/fixtures";
import { ForYouScreen } from "../new/for-you/ForYouScreen";
import { SHELL_RAIL_WIDTH } from "../new/shell/shell-layout";
import { SPLIT_DETAIL_MIN, SPLIT_LIST_MIN, splitListWidth, splitMinimum } from "../new/shell/split";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DIR = "test/fixtures/design/for-you";
const ITEMS: FixtureItems = JSON.parse(readFileSync(`${DIR}/items.json`, "utf8"));
const STATE: FixtureState = JSON.parse(readFileSync(`${DIR}/state-detail-question.json`, "utf8"));
/** The divider's drawn width: a 1 line with 2 of padding each side. */
const DIVIDER = 5;

describe("list and detail split (SH-10)", () => {
    it("keeps the chosen list width while the detail has 416", () => {
        expect(splitListWidth(1216 - DIVIDER, 435)).toBe(435);
    });

    it("narrows the list first, so the detail keeps 416", () => {
        expect(splitListWidth(786 - DIVIDER, 435)).toBe(786 - DIVIDER - SPLIT_DETAIL_MIN);
    });

    it("never takes the list under 280", () => {
        expect(splitListWidth(600, 435)).toBe(SPLIT_LIST_MIN);
        expect(splitMinimum(DIVIDER)).toBe(SPLIT_LIST_MIN + DIVIDER + SPLIT_DETAIL_MIN);
    });
});

describe("new For you split in the new app frame", () => {
    let container: HTMLDivElement;
    let root: Root;
    let screenWidth = 0;
    let rect: jest.SpyInstance;
    const observers: Array<() => void> = [];

    beforeEach(() => {
        // jsdom has no ResizeObserver: a stand-in the test fires when it "resizes" the window.
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
            private readonly callback: () => void;
            public constructor(callback: () => void) {
                this.callback = callback;
            }
            public observe(): void {
                observers.push(this.callback);
            }
            public disconnect(): void {
                observers.splice(observers.indexOf(this.callback), 1);
            }
        };
        setLook("shell", "new");
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
        // jsdom has no layout: the screen is the window less the shell's rail, the divider its line.
        rect = jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
            this: HTMLElement,
        ) {
            const width = this.classList.contains("mn_ForYou")
                ? screenWidth
                : this.classList.contains("mn_FyDivider")
                  ? DIVIDER
                  : 0;
            return { width, height: 0, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0 } as DOMRect;
        });
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        rect.mockRestore();
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        window.localStorage.clear();
        reloadLooks({ fresh: true });
    });

    function render(windowWidth: number): { list: number; detail: number } {
        screenWidth = windowWidth - SHELL_RAIL_WIDTH;
        const screen = fixtureScreen(ITEMS, STATE);
        act(() =>
            root.render(
                <ForYouScreen
                    items={screen.items}
                    now={screen.now}
                    selectedNum={screen.selectedNum}
                    detail={<p>Item</p>}
                    onOpen={jest.fn()}
                    onAnswer={jest.fn()}
                    onMenu={jest.fn()}
                />,
            ),
        );
        const style = container.querySelector<HTMLElement>(".mn_ForYou")!.style;
        const list = Number.parseFloat(style.getPropertyValue("--mn-fy-list-width"));
        return { list, detail: screenWidth - DIVIDER - list };
    }

    it.each([
        [777, "true"],
        [778, null],
    ])("follows the new shell stack line at %ipx", (width, stacked) => {
        container.dataset.shell = "new";
        Object.defineProperty(container, "clientWidth", { value: width });
        render(width);
        expect(container.querySelector(".mn_ForYouHost")!.getAttribute("data-stacked")).toBe(stacked);
    });

    it("at 850 wide, the list gives way so the item keeps 416", () => {
        const { list, detail } = render(850);
        expect(detail).toBeGreaterThanOrEqual(SPLIT_DETAIL_MIN);
        expect(list).toBeGreaterThanOrEqual(SPLIT_LIST_MIN);
        expect(list).toBeLessThan(435);
        const divider = container.querySelector(".mn_FyDivider")!;
        expect(divider.getAttribute("aria-valuenow")).toBe(String(list));
    });

    it("at 1280 wide, the list keeps its 435", () => {
        const { list, detail } = render(1280);
        expect(list).toBe(435);
        expect(detail).toBeGreaterThan(SPLIT_DETAIL_MIN);
    });

    it("remembers a resize, clamps without changing storage, and resets", () => {
        const key = "matron-list-width.for-you";
        render(1280);
        const divider = () => container.querySelector(".mn_FyDivider")!;
        act(() => divider().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        expect(localStorage.getItem(key)).toBe("451");
        act(() => root.unmount());
        root = createRoot(container);
        expect(render(850).list).toBe(850 - SHELL_RAIL_WIDTH - DIVIDER - SPLIT_DETAIL_MIN);
        expect(localStorage.getItem(key)).toBe("451");
        screenWidth = 1280 - SHELL_RAIL_WIDTH;
        act(() => observers.forEach((fire) => fire()));
        expect(divider().getAttribute("aria-valuenow")).toBe("451");
        act(() => divider().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        expect(divider().getAttribute("aria-valuenow")).toBe("435");
        expect(localStorage.getItem(key)).toBeNull();
    });

    it("isolates the preference by signed-in server and user", () => {
        const session = (serverUrl: string, userId: number) =>
            localStorage.setItem(
                "matron_journal_session_v1",
                JSON.stringify({ serverUrl, userId, token: "t", deviceId: 1, username: "u" }),
            );
        const reload = () => {
            act(() => root.unmount());
            root = createRoot(container);
            return render(1280).list;
        };
        session("https://one.example", 1);
        render(1280);
        act(() =>
            container
                .querySelector(".mn_FyDivider")!
                .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
        );
        expect(localStorage.getItem("matron-list-width.for-you:https%3A%2F%2Fone.example:1")).toBe("451");
        session("https://one.example", 2);
        expect(reload()).toBe(435);
        session("https://two.example", 1);
        expect(reload()).toBe(435);
        session("https://one.example", 1);
        expect(reload()).toBe(451);
    });

    it("an arrow key steps from the chosen width, not the squeezed one", () => {
        // Chosen 435; at 850 the list shows narrower so the item keeps 416.
        const squeezed = render(850);
        expect(squeezed.list).toBeLessThan(435);
        const divider = container.querySelector<HTMLElement>(".mn_FyDivider")!;
        act(() => {
            divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
        });
        // Widen the window again: the list comes back to the choice less one step, not to the
        // squeezed width less one step.
        screenWidth = 1280 - SHELL_RAIL_WIDTH;
        act(() => observers.forEach((fire) => fire()));
        const style = container.querySelector<HTMLElement>(".mn_ForYou")!.style;
        expect(Number.parseFloat(style.getPropertyValue("--mn-fy-list-width"))).toBe(435 - 16);
    });
});
