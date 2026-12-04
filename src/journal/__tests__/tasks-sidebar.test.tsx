/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The chat's task sidebar in the new tasks look (SH-17), and the file preview over it (SH-16 option C). */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { FilePreviewRoot } from "../new/file-preview/FilePreviewRoot";
import { fileChipAttrs, type FileLinkIntercept } from "../new/file-preview/open";
import { previewParts } from "../new/file-preview/parts";
import { OVERLAY_BELOW, PREVIEW_DEFAULT, PREVIEW_MIN } from "../new/file-preview/place";
import { SPLIT_DETAIL_MIN } from "../new/shell/split";
import { SHELL_PHONE_MAX, SHELL_STACKED_MAX } from "../new/shell/shell-layout";
import { coverMode, placeTaskSidebar } from "../new/tasks/TaskSidebarPlacement";
import { ChatTasksPane } from "../tracker/ChatTasksPane";
import type { ChatTasksState, Conversation } from "../types";
import { trackerItem } from "./tracker-fixtures";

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
        readItem: jest.fn(async (num: number) => ({ item: { ...TASK, num }, comments: [] })),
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
    element.querySelector<HTMLButtonElement>('.mj_TrackerItemRow[aria-label*="number 11,"]')!;

describe("a task opened from the sidebar", () => {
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

describe("where the sidebar goes (the side panel rule shared with the file preview)", () => {
    it("sits beside the chat only where the chat keeps its minimum", () => {
        const wide = SPLIT_DETAIL_MIN + PREVIEW_DEFAULT;
        expect(placeTaskSidebar(OVERLAY_BELOW + 300, wide, SPLIT_DETAIL_MIN)).toEqual({
            mode: "beside",
            width: PREVIEW_DEFAULT,
        });
        // Narrower, the sidebar narrows to its minimum before anything squeezes the chat.
        expect(placeTaskSidebar(OVERLAY_BELOW + 200, SPLIT_DETAIL_MIN + PREVIEW_MIN, SPLIT_DETAIL_MIN)).toEqual({
            mode: "beside",
            width: PREVIEW_MIN,
        });
    });

    it("lies over the chat's right edge where the chat would go under its minimum", () => {
        expect(placeTaskSidebar(OVERLAY_BELOW + 200, SPLIT_DETAIL_MIN + PREVIEW_MIN - 1, SPLIT_DETAIL_MIN).mode).toBe(
            "over",
        );
        expect(placeTaskSidebar(OVERLAY_BELOW - 1, 4000, SPLIT_DETAIL_MIN).mode).toBe("over");
    });
});

describe("a file preview over the sidebar (option C)", () => {
    async function scene(): Promise<{
        rerender: (tasks: boolean) => Promise<void>;
        chip: HTMLButtonElement;
        toggle: jest.Mock;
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
                        closeOthers={() => undefined}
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
            rerender: async (tasks) => act(async () => root!.render(<Scene tasks={tasks} />)),
        };
    }

    it("takes a file in the sidebar, and ‹ Tasks closes it", async () => {
        const { chip } = await scene();
        await act(async () => chip.click());
        const panel = document.querySelector("aside.mn_FilePreview")!;
        expect(panel).not.toBeNull();
        const back = panel.querySelector<HTMLButtonElement>('button[aria-label="Back to Tasks and decisions"]')!;
        expect(back.textContent).toBe("Tasks");
        await act(async () => back.click());
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });

    it("gives the sidebar back on the header's tasks button, which closes the sidebar only on a second press", async () => {
        const { chip, toggle } = await scene();
        await act(async () => chip.click());
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
        const button = document.querySelector<HTMLButtonElement>(".mj_ChatTasksToggle")!;
        await act(async () => button.click());
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
        expect(toggle).not.toHaveBeenCalled();
        await act(async () => button.click());
        expect(toggle).toHaveBeenCalledTimes(1);
    });

    it("closes when the sidebar opens while it shows, and has no ‹ Tasks without the sidebar", async () => {
        const { chip, rerender } = await scene();
        await act(async () => chip.click());
        await rerender(false);
        // The sidebar closed under it: the preview stays, without the way back.
        const panel = document.querySelector("aside.mn_FilePreview");
        expect(panel).not.toBeNull();
        expect(panel!.querySelector(".mn_FilePreview_tasks")).toBeNull();
        await rerender(true);
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
    });
});

describe("the tasks sheet at the phone step", () => {
    /** A window `width` wide, as matchMedia answers max-width queries. */
    function windowWidth(width: number): void {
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

    afterEach(() => {
        delete (window as { matchMedia?: unknown }).matchMedia;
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
        aside.querySelector<HTMLElement>(".mj_ChatTasks_body")!.scrollTop = 200;
        await act(async () => row(element).click());
        await act(async () => undefined);
        expect(aside.dataset.mode).toBe("sheet");
        expect(aside.querySelector<HTMLElement>(".mj_TrackerDetail_scroll")!.scrollTop).toBe(0);
    });
});
