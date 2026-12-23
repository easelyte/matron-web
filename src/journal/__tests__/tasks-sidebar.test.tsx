/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The chat's task sidebar in the new tasks look (SH-17), and the file preview over it (SH-16 option C). */

import React, { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { FilePreviewRoot } from "../new/file-preview/FilePreviewRoot";
import { fileChipAttrs, type FileLinkIntercept } from "../new/file-preview/open";
import { previewParts } from "../new/file-preview/parts";
import { PREVIEW_DEFAULT, PREVIEW_MAX } from "../new/file-preview/place";
import { SPLIT_DETAIL_MIN, SPLIT_LIST_MIN } from "../new/shell/split";
import { SHELL_PHONE_MAX, SHELL_STACKED_MAX } from "../new/shell/shell-layout";
import { coverMode, placeTaskSidebar } from "../new/tasks/TaskSidebarPlacement";
import { SIDE_PANEL_MIN, sidePanelMemory } from "../new/side-panel/side-panel";
import { ChatTasksPane } from "../tracker/ChatTasksPane";
import { makeTasksLook, useTasksLook } from "../tasks-look";
import type { ChatTasksState, ClientState, Conversation, TrackerItem } from "../types";
import * as rowModel from "../new/for-you/model";
import { trackerItem, trackerMission } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        root = createRoot(container!);
        root.render(element);
    });
    // The tasks look's chunk, when the switch is on.
    await act(async () => undefined);
    return container;
}

afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
    delete (globalThis as { fetch?: unknown }).fetch;
});

const CONVERSATIONS = [{ id: "c1", title: "Build the site" }] as unknown as Conversation[];
const TASK = trackerItem({ id: "a", num: 11, kind: "task", awaiting: null, rank: 100, title: "Draft the copy" });

function paneClient(): MatronJournalClient & Record<string, jest.Mock> {
    return {
        loadChatTasks: jest.fn().mockResolvedValue(undefined),
        toggleChatTasks: jest.fn(),
        setChatTasksScope: jest.fn(),
        openTrackerItem: jest.fn(),
        postTrackerComment: jest.fn().mockResolvedValue({ ok: true }),
        dismissChatTasksError: jest.fn(),
        readItem: jest.fn(async (num: number) => ({ item: { ...TASK, num }, comments: [] })),
        trackerItemRevision: () => "0:0",
        loadMissions: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockReturnValue(null),
        seen: { setItemOnScreen: jest.fn(), removeItem: jest.fn() },
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [], agents: [] }),
        subscribe: jest.fn().mockReturnValue(() => undefined),
    } as unknown as MatronJournalClient & Record<string, jest.Mock>;
}

function pane(over: Partial<ChatTasksState> = {}): ChatTasksState {
    return { open: true, scope: "c1", items: [TASK], ...over };
}

const row = (element: HTMLElement): HTMLButtonElement =>
    element.querySelector<HTMLButtonElement>('button[aria-label*="number 11,"]')!;

describe("a task opened from the sidebar", () => {
    it("waits for the whole skin on cold open and routes a click during a look switch into the detail", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const delayed = makeTasksLook(async () => {
            await gate;
            return import("../new/tasks/skin");
        });
        const skin = jest.spyOn(useTasksLook, "useSkin").mockImplementation(delayed.useSkin);
        try {
            setLook("tasks", "new");
            const client = paneClient();
            const view = <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />;
            const element = await mount(view);
            expect(element.querySelector(".mj_ChatTasks_body [role=status]")?.textContent?.trim()).toBe("Loading…");
            expect(element.querySelector(".mj_TrackerSection, .mj_TrackerItemRow")).toBeNull();

            act(() => setLook("tasks", "current"));
            expect(row(element)).not.toBeNull();
            act(() => setLook("tasks", "new"));
            await act(async () => row(element).click());
            expect(element.querySelector(".mj_ChatTasks [role=status]")?.textContent).toBe("Loading item…");
            expect(client.openTrackerItem).not.toHaveBeenCalled();
            await act(async () => release());
            expect(client.readItem).toHaveBeenCalledWith(11);
            expect(element.querySelector(".mn_TaskDetail .mj_TrackerDetail")).not.toBeNull();
            await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="Back to Tasks"]')!.click());
            expect(element.querySelector(".mj_TrackerSection .mn_FyRow_open")).toBe(document.activeElement);
            expect(element.querySelector(".mj_TrackerItemRow")).toBeNull();
        } finally {
            skin.mockRestore();
        }
    });

    it.each([false, true])("opens in the tracker after a skin failure (clicked while loading: %s)", async (early) => {
        let rejectSkin!: (error: Error) => void;
        const gate = new Promise<never>((_, reject) => {
            rejectSkin = reject;
        });
        const delayed = makeTasksLook<typeof import("../new/tasks/skin")>(() => gate);
        const skin = jest.spyOn(useTasksLook, "useSkin").mockImplementation(delayed.useSkin);
        try {
            if (!early) setLook("tasks", "new");
            const client = paneClient();
            const element = await mount(
                <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />,
            );
            if (early) {
                act(() => setLook("tasks", "new"));
                await act(async () => row(element).click());
                expect(client.openTrackerItem).not.toHaveBeenCalled();
            }
            await act(async () => rejectSkin(new Error("Skin unavailable")));
            if (!early) await act(async () => row(element).click());
            expect(client.openTrackerItem).toHaveBeenCalledTimes(1);
            expect(client.openTrackerItem).toHaveBeenCalledWith(11);
            expect(client.readItem).not.toHaveBeenCalled();
        } finally {
            skin.mockRestore();
        }
    });

    it("opens in the tracker with the tasks look off, as today", async () => {
        const client = paneClient();
        const element = await mount(
            <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />,
        );
        await act(async () => row(element).click());
        expect(client.openTrackerItem).toHaveBeenCalledWith(11);
        expect(client.readItem).not.toHaveBeenCalled();
        expect(element.querySelector(".mj_ChatTasks")!.hasAttribute("data-look")).toBe(false);
    });

    it("keeps open tasks draggable with a keyboard hint and no separate grip", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        client.moveChatTask = jest.fn().mockResolvedValue(undefined);
        const element = await mount(
            <ChatTasksPane
                client={client}
                pane={pane({ items: [TASK, { ...TASK, id: "b", num: 12, rank: 200 }] })}
                convoId="c1"
                conversations={CONVERSATIONS}
            />,
        );
        const button = row(element);
        expect(button.closest("[draggable=true]")?.getAttribute("title")).toBe("Drag to reorder");
        expect(element.querySelector(".mn_TaskGrip")).toBeNull();
        expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toContain("Alt+Down");
        act(() =>
            button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })),
        );
        expect(client.moveChatTask).toHaveBeenCalledWith("a", 1);
    });

    it("opens inside the sidebar with the look on, with ‹ Tasks back to the list and a close", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        const element = await mount(
            <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />,
        );
        const aside = element.querySelector(".mj_ChatTasks")!;
        expect(aside.getAttribute("data-look")).toBe("new");
        await act(async () => row(element).click());
        await act(async () => undefined);
        // For you's selection is not moved: the item is read for the sidebar alone.
        expect(client.openTrackerItem).not.toHaveBeenCalled();
        expect(client.readItem).toHaveBeenCalledWith(11);
        expect(aside.querySelector(".mn_ItemSkin .mj_TrackerDetail")).not.toBeNull();
        expect(aside.querySelector(".mj_ChatTasks_body")).toBeNull();
        const back = aside.querySelector<HTMLButtonElement>('button[aria-label="Back to Tasks"]')!;
        expect(back.textContent).toBe("Tasks");
        expect(document.activeElement).toBe(back);

        await act(async () => aside.querySelector<HTMLButtonElement>(".mj_TrackerDetail_close")!.click());
        expect(client.toggleChatTasks).toHaveBeenCalledWith(false);

        await act(async () => back.click());
        expect(aside.querySelector(".mj_TrackerDetail")).toBeNull();
        expect(row(element)).not.toBeNull();
    });

    it("keeps origin, contributor and item metadata in the row and its accessible name", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        jest.mocked(client.getSnapshot).mockReturnValue({
            ...client.getSnapshot(),
            agents: [{ device_id: 3, name: "box-a", tag_char: "A" }],
            missions: [trackerMission({ num: 5, title: "Release checklist" })],
        });
        const item = trackerItem({
            num: 11,
            origin_convo_id: "c2",
            origin_convo_title: "Sample chat",
            origin_device_id: 3,
            contributor: { name: "alice", via: "agent" },
            mission_num: 5,
            comment_count: 2,
            labels: ["route-elsewhere"],
            body: "Check the sample guide.",
            has_image: true,
        });
        const element = await mount(
            <ChatTasksPane
                client={client}
                pane={pane({ allFor: "c1", scope: "all", items: [item] })}
                convoId="c1"
                conversations={CONVERSATIONS}
            />,
        );
        const button = row(element);
        expect(button.getAttribute("aria-label")).toMatch(
            /Question, number 11, .*Handle elsewhere · from Sample chat, by alice's agent, Needs you, .*box-a, 2 comments, Release checklist/,
        );
        expect(button.querySelector(".mn_FyRow_context")?.textContent).toBe(
            "Handle elsewhere · from Sample chat · by alice's agent",
        );
        expect(button.querySelector(".mn_FyRow_summary")?.textContent).toBe("Check the sample guide.");
        expect(button.querySelector("img, .mj_TrackerItemRow_thumb")).toBeNull();
    });

    it.each(["Approve", "Seen"])("posts %s with a retry key and refreshes the panel", async (label) => {
        setLook("tasks", "new");
        const client = paneClient();
        jest.mocked(client.postTrackerComment).mockResolvedValueOnce({ ok: false, reason: "Try again" });
        const item = trackerItem({
            kind: label === "Seen" ? "notice" : "question",
            labels: label === "Seen" ? [] : ["consent"],
            actions: label === "Seen" ? ["Seen"] : ["Approve", "Decline"],
        });
        const element = await mount(
            <ChatTasksPane client={client} pane={pane({ items: [item] })} convoId="c1" conversations={CONVERSATIONS} />,
        );
        const button = element.querySelector<HTMLButtonElement>(`[aria-label="${label}, number 1"]`)!;
        await act(async () => {
            button.click();
            button.click();
        });
        expect(client.postTrackerComment).toHaveBeenCalledTimes(1);
        expect(element.querySelector('[role="alert"]')?.textContent).toContain("Try again");
        await act(async () => button.click());
        const [first, second] = jest.mocked(client.postTrackerComment).mock.calls;
        expect(first).toEqual([item.id, { action: label, body: label }, expect.any(String)]);
        expect(second).toEqual(first);
        expect(client.loadChatTasks).toHaveBeenCalledTimes(3);
        expect(element.querySelector('[role="alert"]')).toBeNull();
        expect(client.readItem).not.toHaveBeenCalled();
    });

    it.each([
        { label: "Seen", removed: false },
        { label: "Approve", removed: true },
    ])("restores focus after a refused $label (row removed: $removed)", async ({ label, removed }) => {
        setLook("tasks", "new");
        const client = paneClient();
        const item = trackerItem({
            kind: label === "Seen" ? "notice" : "question",
            labels: label === "Seen" ? [] : ["consent"],
            actions: label === "Seen" ? ["Seen"] : ["Approve", "Decline"],
            updated_at: 20,
        });
        const next = trackerItem({ id: "next", num: 2, updated_at: 10 });
        const render = (items: TrackerItem[]): React.ReactElement => (
            <ChatTasksPane client={client} pane={pane({ items })} convoId="c1" conversations={CONVERSATIONS} />
        );
        let refuse!: (result: { ok: false; reason: string }) => void;
        jest.mocked(client.postTrackerComment).mockReturnValueOnce(new Promise((resolve) => (refuse = resolve)));
        const element = await mount(render([item, next]));
        if (removed) {
            jest.mocked(client.loadChatTasks).mockImplementationOnce(async () => root!.render(render([next])));
        }
        const button = element.querySelector<HTMLButtonElement>(`[aria-label="${label}, number 1"]`)!;
        button.focus();
        act(() => button.click());
        expect(button.disabled).toBe(true);
        // Browsers can drop focus when the button is disabled. jsdom leaves it focused.
        document.body.tabIndex = -1;
        document.body.focus();
        document.body.removeAttribute("tabindex");
        expect(document.activeElement).toBe(document.body);

        await act(async () => refuse({ ok: false, reason: "Couldn't answer" }));
        expect(element.querySelector('[role="alert"]')?.textContent).toContain("Couldn't answer");
        expect(document.activeElement).toBe(removed ? element.querySelector('[data-num="2"] .mn_FyRow_open') : button);
    });

    it.each([
        { label: "Seen", following: true, preceding: false },
        { label: "Approve", following: false, preceding: true },
        { label: "Seen", following: false, preceding: false },
    ])(
        "applies $label when refresh fails and moves focus ($following next, $preceding previous)",
        async ({ label, following, preceding }) => {
            setLook("tasks", "new");
            const item = trackerItem({
                kind: label === "Seen" ? "notice" : "question",
                labels: label === "Seen" ? [] : ["consent"],
                actions: label === "Seen" ? ["Seen"] : ["Approve", "Decline"],
                updated_at: 20,
            });
            const items = [
                item,
                ...(following || preceding
                    ? [trackerItem({ id: "next", num: 2, updated_at: following ? 10 : 30 })]
                    : []),
            ];
            const written: TrackerItem = {
                ...item,
                chosen_action: label,
                awaiting: null,
                state: "closed",
                resolution: label === "Seen" ? "done" : "answered",
            };
            const postItemComment = jest.fn().mockResolvedValue({ item: written });
            const list = jest
                .fn()
                .mockImplementationOnce(
                    () =>
                        new Promise<{ items: TrackerItem[] }>((resolve) => {
                            resolveOld = () => resolve({ items });
                        }),
                )
                .mockResolvedValueOnce({ items: [] })
                .mockRejectedValue(new Error("Unavailable"));
            let resolveOld!: () => void;
            const client = new MatronJournalClient();
            const internals = client as unknown as { state: ClientState; api: unknown };
            internals.state = { ...client.getSnapshot(), selectedConversationId: "c1", chatTasks: pane({ items }) };
            internals.api = { items: list, postItemComment };
            function Scene(): React.ReactElement {
                const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
                return (
                    <ChatTasksPane client={client} pane={state.chatTasks!} convoId="c1" conversations={CONVERSATIONS} />
                );
            }
            const element = await mount(<Scene />);
            const button = element.querySelector<HTMLButtonElement>(`[aria-label="${label}, number 1"]`)!;
            button.focus();
            await act(async () => button.click());
            await act(async () => resolveOld());
            expect(postItemComment).toHaveBeenCalledTimes(1);
            expect(element.querySelector(`[aria-label="${label}, number 1"]`)).toBeNull();
            expect(element.querySelector('[aria-label="Done"] [data-num="1"]')).not.toBeNull();
            expect(element.querySelector(".mj_TrackerStaleNotice")?.textContent).toContain("Couldn't refresh");
            expect(document.activeElement).toBe(
                element.querySelector(
                    following
                        ? '[data-num="2"] .mn_FyRow_open'
                        : preceding
                          ? '[aria-label="Needs you"]'
                          : ".mj_ChatTasks",
                ),
            );
        },
    );

    it("names a dismissed notice Closed · Cancelled in its visible and accessible text", async () => {
        setLook("tasks", "new");
        const item = trackerItem({ kind: "notice", state: "closed", awaiting: null, resolution: "cancelled" });
        const element = await mount(
            <ChatTasksPane
                client={paneClient()}
                pane={pane({ items: [item] })}
                convoId="c1"
                conversations={CONVERSATIONS}
            />,
        );
        const done = element.querySelector('[aria-label="Done"] .mn_FyRow_open')!;
        const status = done.querySelector(".mn_FyRow_status")?.textContent;
        expect(status).toBe("Closed · Cancelled");
        expect(done.getAttribute("aria-label")).toContain(status);
    });

    it("does not rebuild row models while dragging across a 500-item list", async () => {
        setLook("tasks", "new");
        const format = jest.spyOn(rowModel, "fromTrackerItem");
        try {
            const items = Array.from({ length: 500 }, (_, rank) => ({
                ...TASK,
                id: `task-${rank}`,
                num: rank + 1,
                rank,
            }));
            const element = await mount(
                <ChatTasksPane
                    client={paneClient()}
                    pane={pane({ items, scope: "all", allFor: "c1" })}
                    convoId="c1"
                    conversations={CONVERSATIONS}
                />,
            );
            const rows = element.querySelectorAll(".mj_ChatTasks_task");
            expect(rows).toHaveLength(500);
            expect(format).toHaveBeenCalledTimes(500);
            format.mockClear();
            const drag = (target: Element, type: string) => {
                const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 1 });
                Object.defineProperty(event, "dataTransfer", {
                    value: { types: ["application/x-matron-task"], setData: () => undefined },
                });
                act(() => target.dispatchEvent(event));
            };
            drag(rows[0], "dragstart");
            drag(rows[200], "dragover");
            expect(rows[201].classList.contains("mj_ChatTasks_task_dropBefore")).toBe(true);
            drag(rows[499], "dragover");
            expect(rows[499].classList.contains("mj_ChatTasks_task_dropAfter")).toBe(true);
            drag(rows[0], "dragend");
            expect(format).not.toHaveBeenCalled();
        } finally {
            format.mockRestore();
        }
    });

    it("opens a keyed approval in the sidebar detail, where Decline and the approval-key sheet are available", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        const item = trackerItem({
            num: 12,
            labels: ["consent"],
            consent: "spawn",
            step_up: true,
            actions: ["Approve", "Decline"],
        });
        jest.mocked(client.readItem).mockResolvedValue({ item, comments: [] });
        const element = await mount(
            <ChatTasksPane client={client} pane={pane({ items: [item] })} convoId="c1" conversations={CONVERSATIONS} />,
        );
        await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="Approve, number 12"]')!.click());
        expect(client.postTrackerComment).not.toHaveBeenCalled();
        const actions = [...element.querySelectorAll<HTMLButtonElement>(".mj_TrackerItemActions button")];
        expect(actions.find((button) => button.textContent === "Decline")?.disabled).toBe(false);
        await act(async () => actions.find((button) => button.textContent === "Approve")!.click());
        expect(document.querySelector('[role="dialog"][aria-label="Approval key"]')).not.toBeNull();
    });

    it.each(["open", "approval"])("returns focus to the %s button that opened the detail", async (opener) => {
        setLook("tasks", "new");
        const client = paneClient();
        const item = trackerItem({
            num: 11,
            labels: ["consent"],
            consent: "spawn",
            step_up: true,
            actions: ["Approve", "Decline"],
        });
        const element = await mount(
            <ChatTasksPane client={client} pane={pane({ items: [item] })} convoId="c1" conversations={CONVERSATIONS} />,
        );
        const button = () =>
            opener === "open"
                ? row(element)
                : element.querySelector<HTMLButtonElement>('[aria-label="Approve, number 11"]')!;
        button().focus();
        await act(async () => button().click());
        const back = element.querySelector<HTMLButtonElement>('[aria-label="Back to Tasks"]')!;
        expect(back).toBe(document.activeElement);
        await act(async () => back.click());
        expect(document.activeElement).toBe(button());
    });

    it("returns focus to the original section when the opener is listed twice", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        const element = await mount(
            <ChatTasksPane
                client={client}
                pane={pane({ items: [{ ...TASK, awaiting: "user" }] })}
                convoId="c1"
                conversations={CONVERSATIONS}
            />,
        );
        expect(element.querySelector('[aria-label="Needs you"] [data-num="11"]')).not.toBeNull();
        const button = () => element.querySelector<HTMLButtonElement>('[aria-label="Tasks"] [data-num="11"] button')!;
        await act(async () => button().click());
        await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="Back to Tasks"]')!.click());
        expect(document.activeElement).toBe(button());
    });

    it("returns focus to the row in Done when Needs you still has other rows", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        const item = trackerItem({
            num: 11,
            labels: ["consent"],
            consent: "spawn",
            step_up: true,
            actions: ["Approve", "Decline"],
        });
        const next = trackerItem({ id: "next", num: 2 });
        const render = (items: TrackerItem[]): React.ReactElement => (
            <ChatTasksPane client={client} pane={pane({ items })} convoId="c1" conversations={CONVERSATIONS} />
        );
        const element = await mount(render([item, next]));
        await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="Approve, number 11"]')!.click());
        const decided: TrackerItem = { ...item, state: "closed", resolution: "answered", chosen_action: "Decline" };
        await act(async () => root!.render(render([decided, next])));
        await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="Back to Tasks"]')!.click());

        expect(element.querySelector('[aria-label="Needs you"] [data-num="2"]')).not.toBeNull();
        const done = element.querySelector('[aria-label="Done"] [data-num="11"] .mn_FyRow_open');
        expect(done).not.toBeNull();
        expect(document.activeElement).toBe(done);
    });

    it("reads the item again when the sidebar's list reloads, and goes back to the list in another chat", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        const render = (state: ChatTasksState, convoId = "c1"): React.ReactElement => (
            <ChatTasksPane client={client} pane={state} convoId={convoId} conversations={CONVERSATIONS} />
        );
        const element = await mount(render(pane()));
        await act(async () => row(element).click());
        expect(client.readItem).toHaveBeenCalledTimes(1);
        await act(async () => root!.render(render(pane({ items: [{ ...TASK, comment_count: 1 }] }))));
        expect(client.readItem).toHaveBeenCalledTimes(2);
        await act(async () => root!.render(render(pane(), "c2")));
        expect(element.querySelector(".mj_TrackerDetail")).toBeNull();
    });
});

/** A window `width` wide, as matchMedia answers max-width queries. */
function windowWidth(width: number): void {
    window.innerWidth = width;
    Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: (query: string) => {
            const max = /max-width:\s*(\d+)px/.exec(query);
            return {
                matches: max ? width <= Number(max[1]) : false,
                media: query,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            };
        },
    });
}

describe("where the sidebar goes by window width", () => {
    const initialWidth = window.innerWidth;
    afterEach(() => {
        delete (window as { matchMedia?: unknown }).matchMedia;
        window.innerWidth = initialWidth;
    });

    it.each([
        [390, "sheet"],
        [599, "sheet"],
        [600, "cover"],
        [777, "cover"],
        [778, "cover"],
        [900, "cover"],
        [999, "cover"],
        [1000, "over"],
        [1050, "over"],
        [1099, "over"],
        [1100, "beside"],
        [1440, "beside"],
    ])("uses the specified mode at %ipx", (width, mode) => {
        setLook("shell", "new");
        windowWidth(width);
        expect(placeTaskSidebar(width, 1000, SPLIT_DETAIL_MIN).mode).toBe(mode);
    });

    it("narrows the beside sidebar to 320, then lies over the chat rather than squeeze it", () => {
        expect(placeTaskSidebar(1200, SPLIT_DETAIL_MIN + PREVIEW_DEFAULT, SPLIT_DETAIL_MIN)).toEqual({
            mode: "beside",
            width: PREVIEW_DEFAULT,
        });
        expect(placeTaskSidebar(1100, SPLIT_DETAIL_MIN + SIDE_PANEL_MIN, SPLIT_DETAIL_MIN)).toEqual({
            mode: "beside",
            width: SIDE_PANEL_MIN,
        });
        expect(placeTaskSidebar(1100, SPLIT_DETAIL_MIN + SPLIT_LIST_MIN, SPLIT_DETAIL_MIN)).toEqual({
            mode: "over",
            width: PREVIEW_DEFAULT,
        });
    });
});

describe("the resizable Tasks sidebar", () => {
    const kept = (): number | undefined => sidePanelMemory.get("c1")?.width;
    let room: number;
    let rect: jest.SpyInstance;
    const initialWidth = window.innerWidth;

    beforeEach(() => {
        setLook("tasks", "new");
        room = 1000;
        window.innerWidth = 1200;
        rect = jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
            this: HTMLElement,
        ) {
            const width = this.classList.contains("mj_App") ? room : 0;
            return { width, right: width, left: 0 } as DOMRect;
        });
    });

    afterEach(() => {
        rect.mockRestore();
        window.innerWidth = initialWidth;
    });

    const scene = () => (
        <div className="mj_App">
            <div className="mj_ChatView_wrapper" />
            <ChatTasksPane client={paneClient()} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />
        </div>
    );
    const sidebar = () => container!.querySelector<HTMLElement>(".mj_ChatTasks")!;
    const grip = () => sidebar().querySelector<HTMLElement>('[role="separator"]')!;
    const arrow = (key: string) =>
        act(() => grip().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    const pointer = (type: string, clientX: number) =>
        act(() => grip().dispatchEvent(new MouseEvent(type, { clientX, button: 0, bubbles: true })));
    async function resizeRoom(width: number): Promise<void> {
        room = width;
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });
    }

    it("drags left to widen, remembers on remount, supports arrows and double-click reset", async () => {
        await mount(scene());
        expect(sidebar().style.width).toBe(`${PREVIEW_DEFAULT}px`);
        expect(grip().getAttribute("aria-valuemin")).toBe(String(SIDE_PANEL_MIN));
        expect(grip().getAttribute("aria-valuemax")).toBe(String(PREVIEW_MAX));
        pointer("pointerdown", 600);
        pointer("pointermove", 550);
        pointer("pointerup", 550);
        expect(sidebar().style.width).toBe("430px");
        expect(kept()).toBe(430);
        await act(async () => root!.render(null));
        await act(async () => root!.render(scene()));
        expect(sidebar().style.width).toBe("430px");
        arrow("ArrowRight");
        expect(grip().getAttribute("aria-valuenow")).toBe("420");
        arrow("ArrowLeft");
        expect(sidebar().style.width).toBe("430px");
        act(() => grip().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        expect(sidebar().style.width).toBe(`${PREVIEW_DEFAULT}px`);
        expect(kept()).toBe(PREVIEW_DEFAULT);
    });

    it("clamps to the available room without losing the saved choice, and removes the grip when overlaid", async () => {
        await mount(scene());
        arrow("Home");
        expect(sidebar().style.width).toBe(`${PREVIEW_MAX}px`);
        await resizeRoom(750);
        expect(sidebar().style.width).toBe("334px");
        expect(grip().getAttribute("aria-valuemax")).toBe("334");
        expect(kept()).toBe(PREVIEW_MAX);
        window.innerWidth = 1050;
        await resizeRoom(690);
        expect(sidebar().dataset.mode).toBe("over");
        expect(grip()).toBeNull();
        window.innerWidth = 1200;
        await resizeRoom(1000);
        expect(sidebar().style.width).toBe(`${PREVIEW_MAX}px`);
        pointer("pointerdown", 600);
        pointer("pointermove", 2000);
        pointer("pointerup", 2000);
        expect(sidebar().style.width).toBe(`${SIDE_PANEL_MIN}px`);
        arrow("ArrowRight");
        expect(grip().getAttribute("aria-valuenow")).toBe(String(SIDE_PANEL_MIN));
        await resizeRoom(750);
        arrow("Home");
        arrow("ArrowLeft");
        expect(sidebar().style.width).toBe("334px");
        expect(kept()).toBe(334);
    });
});

describe("a file tapped in the sidebar (one panel at a time)", () => {
    async function scene(): Promise<{
        rerender: (tasks: boolean) => Promise<void>;
        chip: HTMLButtonElement;
        toggle: jest.Mock;
        closeOthers: jest.Mock;
    }> {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, text: async () => "x" }) as Response,
        );
        const client = {
            mediaUrl: jest.fn(async (id: string) => `blob:test/${id}`),
            filesApi: () => undefined,
            isMediaExpired: () => false,
        } as unknown as MatronJournalClient;
        const rowRef = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const intercept: { current?: FileLinkIntercept } = {};
        const toggle = jest.fn();
        const closeOthers = jest.fn();
        function Scene({ tasks }: { tasks: boolean }): React.ReactElement {
            return (
                <div ref={rowRef}>
                    <button type="button" className="mj_ChatTasksToggle" onClick={toggle}>
                        Tasks and decisions
                    </button>
                    <div ref={host} />
                    {tasks ? (
                        <aside className="mj_ChatTasks">
                            <button type="button" {...fileChipAttrs("zz1", "notes.md", "text/markdown", 12)}>
                                notes.md
                            </button>
                            <textarea aria-label="Reply" />
                        </aside>
                    ) : null}
                    <FilePreviewRoot
                        client={client}
                        parts={previewParts}
                        row={rowRef}
                        host={host}
                        split={false}
                        intercept={intercept as { current: FileLinkIntercept | undefined }}
                        othersOpen={false}
                        closeOthers={closeOthers}
                        viewKey="a"
                        tasks={tasks}
                    />
                </div>
            );
        }
        const element = await mount(<Scene tasks />);
        return {
            chip: element.querySelector<HTMLButtonElement>("[data-file-ref]")!,
            toggle,
            closeOthers,
            rerender: async (tasks) => act(async () => root!.render(<Scene tasks={tasks} />)),
        };
    }

    it("takes a file in the sidebar in its place, with no way back to a sidebar underneath", async () => {
        const { chip, closeOthers } = await scene();
        await act(async () => chip.click());
        const panel = document.querySelector("aside.mn_FilePreview")!;
        expect(panel).not.toBeNull();
        expect(closeOthers).toHaveBeenCalledTimes(1);
        expect(panel.querySelector('button[aria-label="Back to Tasks and decisions"]')).toBeNull();
    });

    it("covers the sidebar instead of closing it, so an unsent reply survives, and shows it again on close", async () => {
        const { chip, closeOthers } = await scene();
        const tasks = document.querySelector<HTMLElement>("aside.mj_ChatTasks")!;
        const reply = tasks.querySelector("textarea")!;
        reply.value = "Half a reply";
        await act(async () => chip.click());
        // The other panels close; the sidebar stays mounted, hidden and out of reach.
        expect(closeOthers).toHaveBeenCalledWith(true);
        expect(document.querySelector("aside.mj_ChatTasks")).toBe(tasks);
        expect(tasks.inert).toBe(true);
        expect(tasks.style.display).toBe("none");
        await act(async () => document.querySelector<HTMLButtonElement>(".mn_FilePreview_close")!.click());
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
        expect(tasks.inert).toBe(false);
        expect(tasks.style.display).toBe("");
        expect(reply.value).toBe("Half a reply");
    });

    it("leaves the header's tasks button to the sidebar", async () => {
        const { chip, toggle } = await scene();
        await act(async () => chip.click());
        const button = document.querySelector<HTMLButtonElement>(".mj_ChatTasksToggle")!;
        await act(async () => button.click());
        expect(toggle).toHaveBeenCalledTimes(1);
    });

    it("closes when the sidebar opens while it shows", async () => {
        const { chip, rerender } = await scene();
        await act(async () => chip.click());
        await rerender(false);
        // The sidebar closed for it: the preview stays.
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
        await rerender(true);
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });
});

describe("the full-width task pane", () => {
    const initialWidth = window.innerWidth;
    afterEach(() => {
        window.innerWidth = initialWidth;
    });

    it("replaces the chat at narrow widths and returns directly to it from list and item", async () => {
        setLook("tasks", "new");
        setLook("shell", "new");
        window.innerWidth = 900;
        const client = paneClient();
        const element = await mount(
            <div className="mj_App">
                <div className="mj_ChatView_wrapper" />
                <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />
            </div>,
        );
        const aside = element.querySelector<HTMLElement>(".mj_ChatTasks")!;
        const back = () => aside.querySelector<HTMLButtonElement>('[aria-label="Back to chat"]')!;
        expect(aside.dataset.mode).toBe("cover");
        expect(aside.querySelector('[role="separator"]')).toBeNull();
        await act(async () => back().click());
        expect(client.toggleChatTasks).toHaveBeenCalledWith(false);
        aside.querySelector<HTMLElement>(".mj_ChatTasks_body")!.scrollTop = 200;
        await act(async () => row(element).click());
        await act(async () => undefined);
        expect(aside.dataset.mode).toBe("cover");
        expect(aside.querySelector<HTMLElement>(".mj_TrackerDetail_scroll")!.scrollTop).toBe(0);
        jest.mocked(client.toggleChatTasks).mockClear();
        await act(async () => back().click());
        expect(client.toggleChatTasks).toHaveBeenCalledWith(false);
        jest.mocked(client.toggleChatTasks).mockClear();
        await act(async () => back().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(client.toggleChatTasks).toHaveBeenCalledWith(false);
    });
});

describe("the tasks sheet at the phone step", () => {
    const initialWidth = window.innerWidth;
    afterEach(() => {
        delete (window as { matchMedia?: unknown }).matchMedia;
        window.innerWidth = initialWidth;
    });

    it("is a sheet at the new frame's phone step, and covers the chat between it and the stacked step", () => {
        setLook("shell", "new");
        windowWidth(SHELL_PHONE_MAX);
        expect(coverMode()).toBe("sheet");
        windowWidth(SHELL_PHONE_MAX + 1);
        expect(coverMode()).toBe("cover");
        windowWidth(SHELL_STACKED_MAX);
        expect(coverMode()).toBe("cover");
    });

    it("is a sheet wherever the current frame's panes cover the chat (its phone layout)", () => {
        windowWidth(SHELL_PHONE_MAX + 1);
        expect(coverMode()).toBe("sheet");
        expect(placeTaskSidebar(999, 1000, SPLIT_DETAIL_MIN).mode).toBe("sheet");
    });

    it("marks the sidebar as the sheet, and an opened task starts at its top", async () => {
        setLook("tasks", "new");
        setLook("shell", "new");
        windowWidth(SHELL_PHONE_MAX);
        const client = paneClient();
        const element = await mount(
            <div className="mj_App">
                <div className="mj_ChatView_wrapper" />
                <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />
            </div>,
        );
        const aside = element.querySelector<HTMLElement>(".mj_ChatTasks")!;
        expect(aside.dataset.mode).toBe("sheet");
        expect(aside.style.width).toBe("");
        expect(aside.querySelector('[aria-label="Close tasks and decisions"]')).not.toBeNull();
        expect(aside.querySelector('[role="separator"]')).toBeNull();
        aside.querySelector<HTMLElement>(".mj_ChatTasks_body")!.scrollTop = 200;
        await act(async () => row(element).click());
        await act(async () => undefined);
        expect(aside.dataset.mode).toBe("sheet");
        expect(aside.querySelector<HTMLElement>(".mj_TrackerDetail_scroll")!.scrollTop).toBe(0);
        const back = aside.querySelector<HTMLButtonElement>('[aria-label="Back to Tasks"]')!;
        expect(back).not.toBeNull();
        await act(async () => back.click());
        expect(client.toggleChatTasks).not.toHaveBeenCalled();
        expect(row(element)).not.toBeNull();
        await act(async () => aside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(client.toggleChatTasks).toHaveBeenCalledWith(false);
    });
});

describe("new Tasks empty treatment", () => {
    it.each(["loading", "failure", "empty"])("renders the %s list with the new treatment", async (state) => {
        setLook("tasks", "new");
        const client = paneClient();
        const element = await mount(
            <ChatTasksPane
                client={client}
                pane={pane({
                    items: state === "empty" ? [] : undefined,
                    error: state === "failure" ? "Unavailable" : undefined,
                })}
                convoId="c1"
                conversations={CONVERSATIONS}
            />,
        );
        const status = element.querySelector(".mn_TaskEmpty")!;
        expect(status.querySelector("svg")).not.toBeNull();
        expect(status.querySelector("b")!.textContent).toBe(
            state === "empty" ? "Nothing tracked yet" : state === "failure" ? "Couldn't load items" : "Loading items…",
        );
        expect(status.querySelector("span")!.textContent).toBeTruthy();
        expect(element.querySelector(".mj_TrackerEmpty")).toBeNull();
        if (state === "failure") {
            await act(async () => status.querySelector("button")!.click());
            expect(client.loadChatTasks).toHaveBeenCalledTimes(2);
        }
    });

    it("keeps the old list treatment when the look is off", async () => {
        const element = await mount(
            <ChatTasksPane
                client={paneClient()}
                pane={pane({ items: undefined, error: "Unavailable" })}
                convoId="c1"
                conversations={CONVERSATIONS}
            />,
        );
        expect(element.querySelector(".mn_TaskEmpty")).toBeNull();
        expect(element.querySelector(".mj_TrackerEmpty button")!.textContent).toBe("Try again");
    });

    it("shows loading, failure and retry in item detail", async () => {
        setLook("tasks", "new");
        const client = paneClient();
        let reject!: () => void;
        jest.mocked(client.readItem).mockImplementationOnce(
            () =>
                new Promise((_resolve, fail) => {
                    reject = () => fail(new Error("Unavailable"));
                }),
        );
        const element = await mount(
            <ChatTasksPane client={client} pane={pane()} convoId="c1" conversations={CONVERSATIONS} />,
        );
        await act(async () => row(element).click());
        expect(element.querySelector(".mn_TaskEmpty b")!.textContent).toBe("Loading item…");
        await act(async () => reject());
        expect(element.querySelector(".mn_TaskEmpty b")!.textContent).toBe("Couldn't load this item");
        await act(async () => element.querySelector<HTMLButtonElement>(".mn_TaskEmpty button")!.click());
        expect(client.readItem).toHaveBeenCalledTimes(2);
        expect(element.querySelector(".mj_TrackerDetail")).not.toBeNull();
    });
});
