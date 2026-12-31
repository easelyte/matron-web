/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { applyLabels, withLabels } from "../labels";
import { ChatRow } from "../new/chats/ChatListParts";
import { ChatListWindow, DRAW_ALL_ROWS } from "../new/chats/ChatListWindow";
import type { DayGroup } from "../sidebar-groups";
import type { Conversation } from "../types";

const LABEL_PX = 30;
const ROW_PX = 72;
const NO_PREVIEW_PX = 54;
const SCREEN_PX = 600;
/** The app's own row: its title, and each line below it. */
const TITLE_PX = 36;
const LINE_PX = 18;

const convo = (id: string, over: Partial<Conversation> = {}): Conversation => ({
    id,
    title: `Chat ${id}`,
    session_state: "idle",
    last_seq: 1,
    unread_count: 0,
    snippet: "Restarted nginx",
    created_at: 1,
    last_ts: 1,
    read_up_to_seq: 1,
    agent_device_id: 1,
    ...over,
});
const convos = (count: number, from = 0): Conversation[] =>
    Array.from({ length: count }, (_, index) => convo(`c${from + index}`));

let container: HTMLDivElement;
let scroller: HTMLDivElement;
let root: Root;
let visible: boolean;
let widthPx: number;
let rowPx: number;
let tall: string | undefined;
let resized: (() => void)[];
let rendered: string[];

/** jsdom has no layout: the list's boxes stacked from the DOM itself, as a browser would. */
function boxOf(element: Element): { top: number; height: number } {
    if (!visible) return { top: 0, height: 0 };
    const heightOf = (node: Element): number => {
        if (node.matches("section, [role=list]"))
            return [...node.children].reduce((sum, child) => sum + heightOf(child), 0);
        if (node.matches(".mj_ConversationListGroup_label")) return LABEL_PX;
        if (node.matches("[role=presentation]")) return parseFloat((node as HTMLElement).style.height);
        if (node.querySelector(".mn_ChatRow"))
            return TITLE_PX + LINE_PX * node.querySelectorAll(".mn_ChatRow_meta, .mn_ChatRow_preview").length;
        if (node.matches("[data-short]")) return NO_PREVIEW_PX;
        return rowPx + ((node as HTMLElement).dataset.id === tall ? 8 : 0);
    };
    if (element === scroller) return { top: 0, height: SCREEN_PX };
    let top = -scroller.scrollTop;
    for (let node = element; node !== scroller; node = node.parentElement!) {
        for (let before = node.previousElementSibling; before; before = before.previousElementSibling)
            top += heightOf(before);
    }
    return { top, height: heightOf(element) };
}

function List({ groups }: { groups: DayGroup[] }): React.ReactElement {
    return (
        <ChatListWindow
            groups={groups}
            renderRow={(conversation) => {
                rendered.push(conversation.id);
                return (
                    <div
                        key={conversation.id}
                        className="mj_ConversationListItem_wrapper"
                        role="listitem"
                        data-id={conversation.id}
                        data-short={conversation.snippet ? undefined : ""}
                    >
                        <button type="button">{conversation.title}</button>
                    </div>
                );
            }}
            developerView={false}
            subagents={undefined}
            state={NOTHING_OPEN}
        />
    );
}
const NOTHING_OPEN = {
    journalPins: null,
    agents: [{ device_id: 1, name: "box-a", tag_char: null }],
    coordinatorConvoId: undefined,
    selectedConversationId: undefined,
};

const draw = (...groups: DayGroup[]): Promise<void> => act(async () => root.render(<List groups={groups} />));
const day = (rows: Conversation[], label = "Today"): DayGroup => ({ label, rows });
const ids = (): string[] => [...scroller.querySelectorAll<HTMLElement>("[data-id]")].map((row) => row.dataset.id!);
const row = (id: string): HTMLElement | null => scroller.querySelector(`[data-id="${id}"]`);
const contentHeight = (): number => [...scroller.children].reduce((sum, section) => sum + boxOf(section).height, 0);
/** The rows a reader would see blank: every part of the screen must be a drawn row or a label. */
const blankOnScreen = (): boolean =>
    [...scroller.querySelectorAll("[role=presentation]")].some((gap) => {
        const { top, height } = boxOf(gap);
        return height > 0 && top < SCREEN_PX && top + height > 0;
    });
const scrollTo = (top: number): Promise<void> =>
    act(async () => {
        scroller.scrollTop = top;
        scroller.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => requestAnimationFrame(resolve));
    });

beforeEach(() => {
    visible = true;
    widthPx = 390;
    rowPx = ROW_PX;
    tall = undefined;
    resized = [];
    rendered = [];
    container = document.createElement("div");
    scroller = document.createElement("div");
    container.append(scroller);
    document.body.append(container);
    root = createRoot(scroller);
    jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return boxOf(this) as DOMRect;
    });
    Object.defineProperty(scroller, "clientHeight", { get: () => (visible ? SCREEN_PX : 0) });
    Object.defineProperty(scroller, "clientWidth", { get: () => (visible ? widthPx : 0) });
    globalThis.ResizeObserver = class {
        public constructor(callback: ResizeObserverCallback) {
            resized.push(() => callback([], this as unknown as ResizeObserver));
        }
        public observe(): void {}
        public unobserve(): void {}
        public disconnect(): void {}
    };
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

describe("a short list", () => {
    it("draws every row, with nothing added", async () => {
        await draw(day(convos(DRAW_ALL_ROWS)));
        expect(ids()).toHaveLength(DRAW_ALL_ROWS);
        expect(scroller.querySelector("[role=presentation], .mn_ChatListWindow")).toBeNull();
    });

    it("keeps a row's element when the list grows long and shrinks again", async () => {
        await draw(day(convos(DRAW_ALL_ROWS)));
        const first = row("c0");
        await draw(day(convos(500)));
        expect(row("c0")).toBe(first);
        expect(first!.getAttribute("aria-setsize")).toBe("500");
        await draw(day(convos(5)));
        expect(row("c0")).toBe(first);
        expect(first!.getAttribute("aria-setsize")).toBe("5");
    });
});

describe("a long list", () => {
    it("draws the rows near the screen and stands in for the rest at their exact height", async () => {
        await draw(day(convos(400)), day(convos(800, 400), "Yesterday"));
        expect(ids().length).toBeLessThan(40);
        expect(ids()[0]).toBe("c0");
        expect(blankOnScreen()).toBe(false);
        expect(contentHeight()).toBe(2 * LABEL_PX + 1200 * ROW_PX);
        expect(scroller.querySelectorAll("section")).toHaveLength(2);
    });

    it("counts rows of each kind at their own height", async () => {
        const rows = convos(300).map((entry, index) => (index % 3 ? entry : { ...entry, snippet: "" }));
        await draw(day(rows));
        expect(contentHeight()).toBe(LABEL_PX + 200 * ROW_PX + 100 * NO_PREVIEW_PX);
        // Also when the first one of a kind is far down the list.
        const last = convos(300);
        last[299] = { ...last[299], id: "late", snippet: "", agent_device_id: null };
        await draw(day(last));
        expect(contentHeight()).toBe(LABEL_PX + 299 * ROW_PX + NO_PREVIEW_PX);
        expect(row("late")).toBeNull();
    });

    it("never shows a blank stretch, wherever it is scrolled to", async () => {
        await draw(day(convos(400)), day(convos(800, 400), "Yesterday"));
        const end = contentHeight() - SCREEN_PX;
        for (const top of [500, 5_000, 28_700, 60_000, end, 12_345, 0]) {
            await scrollTo(top);
            expect(blankOnScreen()).toBe(false);
            expect(ids().length).toBeLessThan(50);
        }
        await scrollTo(end);
        expect(ids().at(-1)).toBe("c1199");
    });

    it("keeps the drawn rows' elements while it scrolls", async () => {
        await draw(day(convos(400)));
        const element = row("c10");
        await scrollTo(1_600);
        expect(ids()[0]).not.toBe("c0");
        expect(row("c10")).toBe(element);
    });

    it("draws nothing new for a scroll of a few pixels", async () => {
        await draw(day(convos(400)));
        await scrollTo(3_000);
        rendered = [];
        await scrollTo(3_010);
        expect(rendered).toEqual([]);
    });

    it("tells assistive tech each row's place in its group", async () => {
        await draw(day(convos(100)), day(convos(300, 100), "Yesterday"));
        await scrollTo(20_000);
        const some = scroller.querySelector<HTMLElement>("section:nth-of-type(2) [data-id]")!;
        expect(some.getAttribute("aria-setsize")).toBe("300");
        expect(some.getAttribute("aria-posinset")).toBe(String(Number(some.dataset.id!.slice(1)) - 100 + 1));
    });

    it("keeps the focused row and its neighbours when they scroll away", async () => {
        await draw(day(convos(400)));
        const button = row("c3")!.querySelector("button")!;
        await act(async () => button.focus());
        await scrollTo(20_000);
        expect(document.activeElement).toBe(button);
        expect(ids().slice(0, 3)).toEqual(["c2", "c3", "c4"]);
        expect(blankOnScreen()).toBe(false);
        expect(contentHeight()).toBe(LABEL_PX + 400 * ROW_PX);
        // Even when it moves to another place in the list meanwhile.
        const moved = convos(400);
        moved.splice(200, 0, ...moved.splice(3, 1));
        await draw(day(moved));
        expect(document.activeElement).toBe(button);
    });

    it("keeps the row a press or an open menu belongs to", async () => {
        await draw(day(convos(400)));
        const pressed = row("c5")!;
        await act(async () => {
            pressed.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        });
        await scrollTo(20_000);
        expect(pressed.isConnected).toBe(true);
        await draw(day([...convos(20, 1000), ...convos(400)]));
        expect(pressed.isConnected).toBe(true);
    });

    it("follows a chat that jumps to the top", async () => {
        await draw(day(convos(400)));
        const rows = convos(400);
        const [last] = rows.splice(399, 1);
        await draw(day([last, ...rows]));
        expect(ids()[0]).toBe("c399");
        expect(blankOnScreen()).toBe(false);
    });

    it("draws the right rows when a search or another tab leaves a shorter list", async () => {
        await draw(day(convos(1200)));
        await scrollTo(60_000);
        // The browser clamps the scroll position to the shorter list.
        scroller.scrollTop = LABEL_PX + 80 * ROW_PX - SCREEN_PX;
        await draw(day(convos(80, 5_000)));
        expect(ids().at(-1)).toBe("c5079");
        expect(blankOnScreen()).toBe(false);
        scroller.scrollTop = 0;
        await draw(day(convos(5, 7_000)));
        rendered = [];
        await draw(...Array.from({ length: 30 }, (_, index) => day(convos(40, index * 40), `Day ${index}`)));
        expect(new Set(rendered).size).toBeLessThan(40);
        expect(ids()[0]).toBe("c0");
        expect(blankOnScreen()).toBe(false);
    });

    it("follows the day groups as they change", async () => {
        await draw(day(convos(400)));
        await scrollTo(9_000);
        await draw(day(convos(100)), day(convos(300, 100), "Yesterday"));
        expect(blankOnScreen()).toBe(false);
        // Rows out of time order give the same day twice.
        await draw(day(convos(100)), day(convos(100, 100), "Yesterday"), day(convos(200, 200)));
        await scrollTo(20_000);
        expect(blankOnScreen()).toBe(false);
    });

    it("keeps the height of a row that is taller than others like it", async () => {
        const rows = convos(400);
        rows[2] = { ...rows[2], title: "tall" };
        tall = "c2";
        await draw(day(rows));
        await scrollTo(10_000);
        expect(row("c2")).toBeNull();
        expect(contentHeight()).toBe(LABEL_PX + 400 * ROW_PX + 8);
    });

    it("counts the lines the row itself draws, when a name of the user's adds or takes away one", async () => {
        const actions = {} as React.ComponentProps<typeof ChatRow>["actions"];
        // The same objects each time, so only a chat's own change is seen.
        const state = { ...NOTHING_OPEN, agents: [] };
        const show = (rows: Conversation[]): Promise<void> =>
            act(async () =>
                root.render(
                    <ChatListWindow
                        groups={[day(rows)]}
                        renderRow={(conversation) => (
                            <ChatRow
                                key={conversation.id}
                                conversation={conversation}
                                pinned={false}
                                selected={false}
                                unread={false}
                                overrideUnread={false}
                                menuOpen={false}
                                needsYou={0}
                                isNew={false}
                                timestamp="now"
                                subagentCount={0}
                                runningSubagents={0}
                                unreadCount={0}
                                quiet={false}
                                preview={conversation.snippet}
                                agents={state.agents}
                                actions={actions}
                            />
                        )}
                        developerView={false}
                        subagents={undefined}
                        state={state}
                    />,
                ),
            );
        const name = (rows: Conversation[], convo_id: string, label: string, emoji = ""): Conversation[] =>
            withLabels(rows, applyLabels(new Map(), { changes: [{ convo_id, label, emoji }], at: 1 })!.labels);
        const plain = LABEL_PX + 300 * (TITLE_PX + LINE_PX);
        const rows = convos(300).map((entry) => ({ ...entry, agent_device_id: null }));
        // Far below the screen: one on a mission of the same name, one whose topic is not its title.
        rows[200] = { ...rows[200], mission_num: 4 };
        rows[250] = { ...rows[250], auto_title: "The topic" };
        const unnamed = withLabels(rows, new Map());
        await show(unnamed);
        expect(contentHeight()).toBe(plain + LINE_PX);
        // The mission gets a line of its own once the chat has another name.
        await show(name(unnamed, "c200", "Desk"));
        expect(contentHeight()).toBe(plain + 2 * LINE_PX);
        // The agent's title needs no line beside the user's name.
        await show(name(unnamed, "c250", "Desk"));
        expect(contentHeight()).toBe(plain);
        await show(name(unnamed, "c250", "", "🛟"));
        expect(contentHeight()).toBe(plain + LINE_PX);
        await scrollTo(250 * (TITLE_PX + LINE_PX));
        expect(scroller.querySelector(".mn_ChatRow_glyph")?.textContent).toBe("🛟");
        expect(blankOnScreen()).toBe(false);
        expect(contentHeight()).toBe(plain + LINE_PX);
    });

    it("measures again when a resize brings another text size", async () => {
        await draw(day(convos(400)));
        rowPx = 90;
        widthPx = 690;
        await act(async () => resized.forEach((notify) => notify()));
        expect(contentHeight()).toBe(LABEL_PX + 400 * 90);
    });

    // The browser reports a size once when it starts watching. A redraw then would draw whatever
    // else the page has waiting too, in the middle of the browser's own round of size reports.
    it.each<[string, () => Promise<void>]>([
        ["a long list whose size is what it was", () => draw(day(convos(400)))],
        [
            "a list that draws every row",
            async () => {
                await draw(day(convos(DRAW_ALL_ROWS)));
                widthPx = 690;
            },
        ],
        [
            "a hidden list",
            async () => {
                await draw(day(convos(400)));
                visible = false;
            },
        ],
    ])("draws nothing for a size report of %s", async (_name, show) => {
        await show();
        rendered = [];
        await act(async () => resized.forEach((notify) => notify()));
        expect(rendered).toEqual([]);
    });
});

describe("a hidden list", () => {
    it("draws no more than a row to measure until it is shown", async () => {
        visible = false;
        await draw(day(convos(400)));
        expect(ids()).toEqual(["c0"]);
        visible = true;
        await act(async () => resized.forEach((notify) => notify()));
        expect(ids()[0]).toBe("c0");
        expect(blankOnScreen()).toBe(false);
        expect(contentHeight()).toBe(LABEL_PX + 400 * ROW_PX);
    });

    it("keeps its rows and its height while hidden", async () => {
        await draw(day(convos(400)));
        await scrollTo(10_000);
        const before = ids();
        const gaps = (): string[] =>
            [...scroller.querySelectorAll<HTMLElement>("[role=presentation]")].map((gap) => gap.style.height);
        const heights = gaps();
        visible = false;
        await act(async () => resized.forEach((notify) => notify()));
        await draw(day(convos(400)));
        expect(ids()).toEqual(before);
        expect(gaps()).toEqual(heights);
    });
});
