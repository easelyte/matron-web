/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * "Go to chat" in a For you row's menu: right after "Open in detail", in the right-click menu and
 * in the long-press menu. It opens the item's owner chat as the item
 * header does, and is left out when that chat cannot be opened here.
 */

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { fixtureTrackerItem, type FixtureItems } from "../new/for-you/fixtures";
import { TrackerPane } from "../tracker/TrackerPane";
import type { AgentRosterEntry, ClientState, Conversation, TrackerItem } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ITEMS: FixtureItems = JSON.parse(readFileSync("test/fixtures/design/for-you/items.json", "utf8"));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    setLook("for-you", "new");
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
    jest.useRealTimers();
});

const owner = { id: "convo-owner", title: "Offline sync plan", device_id: 4 } as unknown as Conversation;
const roster = [{ device_id: 4, name: "build-1" }] as unknown as AgentRosterEntry[];

const fixture = (fields: Partial<TrackerItem> = {}): TrackerItem => ({
    ...fixtureTrackerItem(ITEMS, 106)!.item,
    origin_convo_id: "convo-owner",
    origin_device_id: 4,
    ...fields,
});

function render(item: TrackerItem, extra: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        inboxItems: [item],
        missions: [],
        trackerView: { view: "inbox", selectedItemId: null },
        conversations: [owner],
        agents: roster,
        ...extra,
    } as ClientState;
    jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
    jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
    jest.spyOn(client, "loadItem").mockResolvedValue(undefined as never);
    jest.spyOn(client, "readItem").mockResolvedValue(undefined as never);
    act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
    return client;
}

const row = (): HTMLElement => container.querySelector<HTMLElement>(".mn_FyRow")!;
const menu = (): HTMLElement | null => document.querySelector<HTMLElement>('.mn_Menu[role="menu"]');
const labels = (): string[] =>
    [...document.querySelectorAll<HTMLElement>('.mn_Menu [role="menuitem"]')].map((item) => item.textContent ?? "");

function rightClick(): void {
    act(() => {
        row().dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }),
        );
    });
}

function pointer(type: string, pointerType: string, x = 40, y = 20): void {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    Object.defineProperty(event, "pointerId", { value: 1 });
    act(() => {
        row().querySelector(".mn_FyRow_open")!.dispatchEvent(event);
    });
}

describe("Go to chat in the right-click menu", () => {
    it("sits right after Open in detail", () => {
        render(fixture());
        rightClick();
        expect(labels()).toEqual(["Mark done", "Open in detail", "Go to chat", "Copy link", "Dismiss"]);
    });

    it("opens the item's owner chat, as the item header does", () => {
        const client = render(fixture());
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const close = jest.spyOn(client, "closeTrackerView");
        rightClick();
        const go = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
            (item) => item.textContent === "Go to chat",
        )!;
        act(() => go.click());
        expect(close).toHaveBeenCalled();
        expect(select).toHaveBeenCalledWith("convo-owner");
        expect(menu()).toBeNull();
    });

    it("is left out when the chat is gone or not this account's", () => {
        render(fixture({ origin_convo_title: "Old sync plan" }), { conversations: [] });
        rightClick();
        expect(labels()).toEqual(["Mark done", "Open in detail", "Copy link", "Dismiss"]);
    });

    it("is left out for an item shared with or granted to you (no origin)", () => {
        render(fixture({ origin_convo_id: "" }));
        rightClick();
        expect(labels()).not.toContain("Go to chat");
    });

    it("adds nothing to the row itself", () => {
        render(fixture());
        expect(row().textContent).not.toContain("Offline sync plan");
    });
});

describe("Go to chat in the long-press menu", () => {
    it("opens the row menu after a 500 ms touch hold", () => {
        jest.useFakeTimers();
        const client = render(fixture());
        const open = jest.spyOn(client, "openTrackerItem").mockImplementation(() => undefined);
        pointer("pointerdown", "touch");
        act(() => jest.advanceTimersByTime(499));
        expect(menu()).toBeNull();
        act(() => jest.advanceTimersByTime(1));
        expect(labels()).toEqual(["Mark done", "Open in detail", "Go to chat", "Copy link", "Dismiss"]);
        // The tap that ends the press does not open the item as well.
        pointer("pointerup", "touch");
        act(() => row().querySelector<HTMLButtonElement>(".mn_FyRow_open")!.click());
        expect(open).not.toHaveBeenCalled();
        expect(menu()).not.toBeNull();
    });

    it("ignores the touch browser's own contextmenu while the press is held", () => {
        jest.useFakeTimers();
        render(fixture());
        pointer("pointerdown", "touch");
        rightClick();
        expect(menu()).toBeNull();
        act(() => jest.advanceTimersByTime(500));
        expect(labels()).toContain("Go to chat");
    });

    it("opens nothing for a mouse hold, a moved touch, or a short tap", () => {
        jest.useFakeTimers();
        const client = render(fixture());
        const open = jest.spyOn(client, "openTrackerItem").mockImplementation(() => undefined);
        pointer("pointerdown", "mouse");
        act(() => jest.advanceTimersByTime(600));
        expect(menu()).toBeNull();
        pointer("pointerdown", "touch");
        pointer("pointermove", "touch", 40, 60);
        act(() => jest.advanceTimersByTime(600));
        expect(menu()).toBeNull();
        pointer("pointerup", "touch");
        pointer("pointerdown", "touch");
        act(() => jest.advanceTimersByTime(200));
        pointer("pointerup", "touch");
        act(() => row().querySelector<HTMLButtonElement>(".mn_FyRow_open")!.click());
        expect(menu()).toBeNull();
        expect(open).toHaveBeenCalledWith(106);
    });

    it("has no Go to chat when the chat is gone", () => {
        jest.useFakeTimers();
        render(fixture(), { conversations: [] });
        pointer("pointerdown", "touch");
        act(() => jest.advanceTimersByTime(500));
        expect(labels()).toEqual(["Mark done", "Open in detail", "Copy link", "Dismiss"]);
    });
});
