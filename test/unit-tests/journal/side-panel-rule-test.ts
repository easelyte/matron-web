/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One rule for the side panels beside a chat (new/side-panel/side-panel.ts): one at a time, one
 * width between 320 and 520, Esc closes, and per chat the open panel and its width come back.
 */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../../../src/journal/client";
import { MatronApp } from "../../../src/journal/components";
import { MarkdownPreviewContext } from "../../../src/journal/markdown-preview";
import { FilePreviewRoot } from "../../../src/journal/new/file-preview/FilePreviewRoot";
import { fileChipAttrs, type FileLinkIntercept } from "../../../src/journal/new/file-preview/open";
import { previewParts } from "../../../src/journal/new/file-preview/parts";
import {
    clampSidePanelWidth,
    SIDE_PANEL_MEMORY_LIMIT,
    sidePanelMemory,
} from "../../../src/journal/new/side-panel/side-panel";
import { escapeClosesSidePanel, useSidePanelWidth } from "../../../src/journal/new/side-panel/use-side-panel";
import {
    setSidePanelClient,
    setSidePanelRestorer,
    sidePanelActed,
    takeSidePanelArrival,
    useSidePanelArrival,
} from "../../../src/journal/new/side-panel/use-chat-side-panel";
import type { ClientState, Conversation, JournalEvent, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const convo = (id: string, title: string, parent_convo_id?: string): Conversation => ({
    id,
    title,
    session_state: "done",
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 0,
    parent_convo_id,
    read_up_to_seq: 1,
});

const CHAT_A = convo("chat-a", "Garden plan");
const CHAT_B = convo("chat-b", "Kitchen list");
const HELPER = convo("helper-a", "Measure the beds", "chat-a");

function signedInClient(selectedConversationId: string, events: JournalEvent[] = []): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [CHAT_A, CHAT_B, HELPER],
        selectedConversationId,
        events,
        pendingMessages: [],
        connection: "online",
    };
    jest.spyOn(client, "conversationEvents").mockResolvedValue([]);
    jest.spyOn(client, "loadChatTasks").mockResolvedValue();
    return client;
}

function patchState(client: MatronJournalClient, patch: Partial<ClientState>): void {
    (client as unknown as { patch(patch: Partial<ClientState>): void }).patch(patch);
}

let rendered: { container: HTMLDivElement; root: Root } | undefined;

async function render(element: React.ReactElement): Promise<HTMLDivElement> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(element));
    rendered = { container, root };
    return container;
}

const renderApp = (client: MatronJournalClient): Promise<HTMLDivElement> =>
    render(React.createElement(MatronApp, { client }));

// jsdom lays nothing out: a wide window with the chat beside the list.
function layOut(appRight = 1400, chatLeft = 300): void {
    jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const left = this.classList.contains("mj_ChatView_wrapper") ? chatLeft : 0;
        return {
            left,
            top: 0,
            right: appRight,
            bottom: 800,
            width: appRight - left,
            height: 800,
            x: left,
            y: 0,
        } as DOMRect;
    });
}

const open = (container: HTMLElement): string[] =>
    [
        container.querySelector("aside.mj_ChatTasks") && "tasks",
        container.querySelector("aside.mj_SubChatPane") && "subagent",
        document.querySelector("aside.mn_FilePreview") && "file",
    ].filter((name): name is string => Boolean(name));

async function showChat(client: MatronJournalClient, id: string): Promise<void> {
    await act(async () => patchState(client, { selectedConversationId: id }));
    await act(async () => undefined);
}

function escape(target: EventTarget = document.body): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
        target.dispatchEvent(event);
    });
    return event;
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
    if (rendered) {
        const { container, root } = rendered;
        await act(async () => root.unmount());
        container.remove();
        rendered = undefined;
    }
    document.body.innerHTML = "";
    localStorage.clear();
    jest.restoreAllMocks();
});

describe("the width", () => {
    it("is kept between 320 and 520, 380 to start", () => {
        expect(clampSidePanelWidth(200)).toBe(320);
        expect(clampSidePanelWidth(700)).toBe(520);
        expect(clampSidePanelWidth(431.4)).toBe(431);
        expect(clampSidePanelWidth(Number.NaN)).toBe(380);
        expect(sidePanelMemory.width("chat-a")).toBe(380);
    });

    it("is the chat's own, and a chat without one starts at the width used last", async () => {
        function Probe({ convoId }: { convoId: string }): React.ReactElement {
            const width = useSidePanelWidth(convoId);
            return React.createElement("div", {
                role: "separator",
                "aria-valuenow": width.width,
                tabIndex: 0,
                onKeyDown: width.onKeyDown,
                ...width.handle,
            });
        }
        const container = await render(React.createElement(Probe, { convoId: "chat-a" }));
        const grip = (): HTMLElement => container.querySelector<HTMLElement>('[role="separator"]')!;
        const key = (name: string): void =>
            act(() => {
                grip().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
            });
        const drag = (from: number, to: number): void =>
            act(() => {
                for (const [type, x] of [
                    ["pointerdown", from],
                    ["pointermove", to],
                    ["pointerup", to],
                ] as const)
                    grip().dispatchEvent(new MouseEvent(type, { clientX: x, button: 0, bubbles: true }));
            });
        drag(600, 0);
        expect(grip().getAttribute("aria-valuenow")).toBe("520");
        drag(600, 1200);
        expect(grip().getAttribute("aria-valuenow")).toBe("320");
        key("Home");
        key("ArrowRight");
        expect(sidePanelMemory.width("chat-a")).toBe(510);
        await act(async () => rendered!.root.render(React.createElement(Probe, { convoId: "chat-b" })));
        expect(grip().getAttribute("aria-valuenow")).toBe("510");
        key("End");
        expect(sidePanelMemory.width("chat-b")).toBe(320);
        await act(async () => rendered!.root.render(React.createElement(Probe, { convoId: "chat-a" })));
        expect(grip().getAttribute("aria-valuenow")).toBe("510");
    });
});

describe("the memory", () => {
    it("keeps the last 50 chats, in this browser, per account", () => {
        for (let index = 0; index < SIDE_PANEL_MEMORY_LIMIT + 10; index++)
            sidePanelMemory.setOpen(`chat-${index}`, { panel: "tasks" });
        expect(sidePanelMemory.get("chat-0")).toBeUndefined();
        expect(sidePanelMemory.get("chat-9")).toBeUndefined();
        expect(sidePanelMemory.get("chat-10")?.open).toEqual({ panel: "tasks" });
        expect(sidePanelMemory.get(`chat-${SIDE_PANEL_MEMORY_LIMIT + 9}`)?.open).toEqual({ panel: "tasks" });
        const stored = JSON.parse(localStorage.getItem("matron-side-panels")!) as { chats: unknown[] };
        expect(stored.chats).toHaveLength(SIDE_PANEL_MEMORY_LIMIT);
        // Signed in, the record is the account's own: this tab's client's, whatever another tab stores.
        setSidePanelClient({ getSnapshot: () => ({ session: SESSION }) as ClientState });
        expect(sidePanelMemory.get("chat-10")).toBeUndefined();
        sidePanelMemory.setOpen("chat-x", { panel: "tasks" });
        localStorage.setItem("matron_journal_session_v1", JSON.stringify({ ...SESSION, userId: 99 }));
        expect(sidePanelMemory.get("chat-x")?.open).toEqual({ panel: "tasks" });
        setSidePanelClient({ getSnapshot: () => ({}) as ClientState });
    });

    it("keeps only records of the right shape", () => {
        localStorage.setItem(
            "matron-side-panels",
            JSON.stringify({
                width: "wide",
                chats: [
                    ["a", { open: { panel: "file" }, width: 400 }],
                    [
                        "b",
                        {
                            open: {
                                panel: "file",
                                file: { kind: "blob", blobRef: "r", name: "n", mime: "x", size: -1 },
                            },
                        },
                    ],
                    ["c", { open: { panel: "subagent" } }],
                    ["d", { open: { panel: "item", num: 4 } }],
                    ["e", { open: { panel: "file", file: { kind: "path", path: "/notes.md" } } }],
                    ["f", null],
                    [7, {}],
                ],
            }),
        );
        expect(sidePanelMemory.get("a")).toEqual({ width: 400 });
        expect(sidePanelMemory.get("b")).toEqual({});
        expect(sidePanelMemory.get("c")).toEqual({});
        expect(sidePanelMemory.get("d")).toEqual({});
        expect(sidePanelMemory.get("e")?.open).toEqual({ panel: "file", file: { kind: "path", path: "/notes.md" } });
        expect(sidePanelMemory.get("f")).toBeUndefined();
        expect(sidePanelMemory.width()).toBe(380);
    });

    it("keeps a change for the page when storage refuses it, and never shows one account another's", () => {
        const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("quota");
        });
        sidePanelMemory.setWidth("chat-a", 500);
        expect(sidePanelMemory.width("chat-a")).toBe(500);
        setItem.mockRestore();
        const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new Error("blocked");
        });
        setSidePanelClient({ getSnapshot: () => ({ session: SESSION }) as ClientState });
        expect(sidePanelMemory.get("chat-a")).toBeUndefined();
        getItem.mockRestore();
        setSidePanelClient({ getSnapshot: () => ({}) as ClientState });
    });
});

describe("one panel at a time, remembered per chat", () => {
    it("brings back each chat's own panel when it comes back", async () => {
        layOut();
        const client = signedInClient("chat-a");
        const container = await renderApp(client);
        await act(async () => client.toggleChatTasks(true));
        expect(open(container)).toEqual(["tasks"]);

        await showChat(client, "chat-b");
        expect(open(container)).toEqual([]);
        await showChat(client, "chat-a");
        expect(open(container)).toEqual(["tasks"]);

        await act(async () => client.openSubChat(HELPER.id));
        expect(open(container)).toEqual(["subagent"]);
        await showChat(client, "chat-b");
        await act(async () => client.toggleChatTasks(true));
        expect(open(container)).toEqual(["tasks"]);
        await showChat(client, "chat-a");
        expect(open(container)).toEqual(["subagent"]);
        expect(client.getSnapshot().subChatPane).toEqual({ parentId: "chat-a", childId: HELPER.id });
        await showChat(client, "chat-b");
        expect(open(container)).toEqual(["tasks"]);

        // Closed stays closed.
        await act(async () => client.toggleChatTasks(false));
        await showChat(client, "chat-a");
        await showChat(client, "chat-b");
        expect(open(container)).toEqual([]);
    });

    it("keeps a panel opened together with the chat (a chat row's helper count)", async () => {
        layOut();
        const client = signedInClient("chat-b");
        const container = await renderApp(client);
        await act(async () => {
            // As the row's helper count does: select the chat, then open its helper.
            patchState(client, { selectedConversationId: "chat-a" });
            client.openSubChat(HELPER.id);
        });
        await act(async () => undefined);
        expect(open(container)).toEqual(["subagent"]);
        expect(sidePanelMemory.get("chat-a")?.open).toEqual({ panel: "subagent", childId: HELPER.id });
    });

    it("drops a remembered subagent that is no longer this chat's, and stays on the chat", async () => {
        layOut();
        sidePanelMemory.setOpen("chat-b", { panel: "subagent", childId: HELPER.id });
        sidePanelMemory.setOpen("chat-a", { panel: "subagent", childId: "gone" });
        const client = signedInClient("chat-a");
        const select = jest.spyOn(client, "selectConversation");
        const container = await renderApp(client);
        await showChat(client, "chat-b");
        expect(open(container)).toEqual([]);
        expect(client.getSnapshot().selectedConversationId).toBe("chat-b");
        await showChat(client, "chat-a");
        expect(open(container)).toEqual([]);
        expect(client.getSnapshot().selectedConversationId).toBe("chat-a");
        // Never sent to the helper as a chat of its own.
        expect(select).not.toHaveBeenCalled();
    });

    it("leaves phones alone: nothing is brought back or remembered there", async () => {
        layOut();
        // A phone-width window: matchMedia says every max-width query matches.
        Object.defineProperty(window, "matchMedia", {
            configurable: true,
            value: (query: string) => ({
                matches: query.includes("max-width"),
                media: query,
                addEventListener() {},
                removeEventListener() {},
                addListener() {},
                removeListener() {},
            }),
        });
        sidePanelMemory.setOpen("chat-b", { panel: "tasks" });
        const client = signedInClient("chat-a");
        const container = await renderApp(client);
        await showChat(client, "chat-b");
        expect(open(container)).toEqual([]);
        await act(async () => client.toggleChatTasks(true));
        expect(sidePanelMemory.get("chat-b")?.open).toEqual({ panel: "tasks" });
        await act(async () => client.toggleChatTasks(false));
        // Still the desktop's record: a phone's Tasks sheet leaves it as it was.
        expect(sidePanelMemory.get("chat-b")?.open).toEqual({ panel: "tasks" });
        delete (window as { matchMedia?: unknown }).matchMedia;
    });

    it("lets a file preview replace Tasks", async () => {
        layOut();
        const file: JournalEvent = {
            seq: 1,
            convo_id: "chat-a",
            ts: 1_782_000_000_000,
            sender: "agent:claude",
            type: "file",
            payload: { blob_ref: "plan-1", name: "plan.csv", size: 120, content_type: "text/csv" },
        };
        const client = signedInClient("chat-a", [file]);
        jest.spyOn(client, "conversationEvents").mockResolvedValue([file]);
        const container = await renderApp(client);
        await act(async () => client.toggleChatTasks(true));
        expect(open(container)).toEqual(["tasks"]);
        const chip = (): HTMLElement | null =>
            container.querySelector<HTMLElement>('.mj_ChatView_wrapper [data-file-ref="plan-1"]');
        await act(async () => {
            for (let tries = 0; tries < 20 && !chip(); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
        });
        // The preview's own chunk loads on first use.
        await act(async () => {
            chip()!.click();
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        await act(async () => {
            chip()!.click();
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(open(container)).toEqual(["file"]);
        expect(client.getSnapshot().chatTasks?.open).toBe(false);
        expect(sidePanelMemory.get("chat-a")?.open).toEqual({
            panel: "file",
            file: { kind: "blob", blobRef: "plan-1", name: "plan.csv", mime: "text/csv", size: 120, download: true },
        });
    });
});

describe("a chat arriving", () => {
    function Arrival(props: { convoId?: string; side?: string; busy?: boolean }): null {
        useSidePanelArrival({ getSnapshot: () => ({}) as ClientState }, props.convoId, props.side, !!props.busy);
        return null;
    }
    const arrive = (props: { convoId?: string; side?: string; busy?: boolean }) =>
        act(async () => rendered!.root.render(React.createElement(Arrival, props)));
    afterEach(() => setSidePanelRestorer(undefined));

    it("may bring its panel back once, and only while nothing else has happened", async () => {
        const asked: string[] = [];
        await render(React.createElement(Arrival, { convoId: "chat-a" }));
        // The restore loads later: it still gets this arrival.
        setSidePanelRestorer((id) => asked.push(id));
        expect(asked).toEqual(["chat-a"]);
        expect(takeSidePanelArrival("chat-a")).toBe(true);
        expect(takeSidePanelArrival("chat-a")).toBe(false);

        // Something opened or closed before the restore loaded: the newer action wins.
        setSidePanelRestorer(undefined);
        await arrive({ convoId: "chat-b" });
        sidePanelActed();
        setSidePanelRestorer((id) => asked.push(id));
        expect(takeSidePanelArrival("chat-b")).toBe(false);

        // A Tasks opened and closed again in the meantime is an action too.
        setSidePanelRestorer(undefined);
        await arrive({ convoId: "chat-a" });
        await arrive({ convoId: "chat-a", side: "tasks" });
        await arrive({ convoId: "chat-a" });
        expect(takeSidePanelArrival("chat-a")).toBe(false);
    });

    it("leaves a panel opened with the chat, and a chat opened under the inspector or viewer", async () => {
        await render(React.createElement(Arrival, { convoId: "chat-a" }));
        takeSidePanelArrival("chat-a");
        await arrive({ convoId: "chat-b", side: "subagent:helper-b" });
        expect(takeSidePanelArrival("chat-b")).toBe(false);
        await arrive({ convoId: "chat-a", busy: true });
        expect(takeSidePanelArrival("chat-a")).toBe(false);
    });
});

describe("a file preview, per chat", () => {
    it("closes for another chat and comes back with its chat, leaving the focus where it is", async () => {
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, text: async () => "x" }) as Response,
        );
        let selected = "chat-a";
        const client = {
            mediaUrl: jest.fn(async (id: string) => `blob:test/${id}`),
            filesApi: () => undefined,
            isMediaExpired: () => false,
            getSnapshot: () => ({ conversations: [], selectedConversationId: selected }),
        } as unknown as MatronJournalClient;
        // The app marks each chat's arrival.
        function Arrival({ convoId }: { convoId: string }): null {
            useSidePanelArrival(client, convoId, undefined, false);
            return null;
        }
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const intercept: { current?: FileLinkIntercept } = {};
        const scene = (convoId: string): React.ReactElement =>
            React.createElement(
                "div",
                { ref: row },
                React.createElement(
                    "div",
                    { ref: host },
                    React.createElement(
                        "button",
                        { type: "button", ...fileChipAttrs("md1", "notes.md", "text/markdown", 12) },
                        "notes.md",
                    ),
                    React.createElement(
                        "div",
                        { className: "mj_Composer" },
                        React.createElement("textarea", { "aria-label": "Message" }),
                    ),
                ),
                React.createElement(FilePreviewRoot, {
                    client,
                    parts: previewParts,
                    row,
                    host,
                    split: false,
                    intercept: intercept as { current: FileLinkIntercept | undefined },
                    othersOpen: false,
                    closeOthers: () => undefined,
                    viewKey: convoId,
                    convoId,
                }),
                React.createElement(Arrival, { convoId }),
            );
        const container = await render(scene("chat-a"));
        await act(async () => container.querySelector<HTMLButtonElement>("[data-file-ref]")!.click());
        expect(document.querySelector("aside.mn_FilePreview")).not.toBeNull();
        selected = "chat-b";
        await act(async () => rendered!.root.render(scene("chat-b")));
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
        selected = "chat-a";
        const field = container.querySelector("textarea")!;
        field.focus();
        await act(async () => rendered!.root.render(scene("chat-a")));
        expect(document.querySelector("aside.mn_FilePreview")?.textContent).toContain("notes.md");
        expect(document.activeElement).toBe(field);
        // Closed by the reader, it stays closed for the chat; the focus goes to the file's chip.
        const x = document.querySelector<HTMLButtonElement>(".mn_FilePreview_close")!;
        x.focus();
        await act(async () => x.click());
        expect(document.activeElement).toBe(container.querySelector("[data-file-ref]"));
        await act(async () => rendered!.root.render(scene("chat-b")));
        await act(async () => rendered!.root.render(scene("chat-a")));
        expect(document.querySelector("aside.mn_FilePreview")).toBeNull();
        delete (globalThis as { fetch?: unknown }).fetch;
    });
});

describe("Open, from a file whose chip has gone", () => {
    it("hands the file on and forgets the chat's preview", async () => {
        const client = {
            mediaUrl: jest.fn(async (id: string) => `blob:test/${id}`),
            filesApi: () => undefined,
            isMediaExpired: () => false,
            getSnapshot: () => ({ conversations: [], selectedConversationId: "chat-a" }),
        } as unknown as MatronJournalClient;
        (globalThis as { fetch?: unknown }).fetch = jest.fn(
            async () => ({ ok: true, text: async () => "x" }) as Response,
        );
        const openMarkdownPreview = jest.fn();
        const row = React.createRef<HTMLDivElement>();
        const host = React.createRef<HTMLDivElement>();
        const scene = (chip: boolean): React.ReactElement =>
            React.createElement(
                MarkdownPreviewContext.Provider,
                { value: { openMarkdownPreview } },
                React.createElement(
                    "div",
                    { ref: row },
                    React.createElement(
                        "div",
                        { ref: host },
                        // A Tasks attachment: Tasks gives way to the preview, and its chip goes with it.
                        chip &&
                            React.createElement(
                                "button",
                                { type: "button", ...fileChipAttrs("md1", "notes.md", "text/markdown", 12) },
                                "notes.md",
                            ),
                        React.createElement(
                            "div",
                            { className: "mj_Composer" },
                            React.createElement("textarea", { "aria-label": "Message" }),
                        ),
                    ),
                    React.createElement(FilePreviewRoot, {
                        client,
                        parts: previewParts,
                        row,
                        host,
                        split: false,
                        intercept: {} as { current: FileLinkIntercept | undefined },
                        othersOpen: false,
                        closeOthers: () => undefined,
                        viewKey: "chat-a",
                        convoId: "chat-a",
                    }),
                ),
            );
        const container = await render(scene(true));
        await act(async () => container.querySelector<HTMLButtonElement>("[data-file-ref]")!.click());
        expect(sidePanelMemory.get("chat-a")?.open?.panel).toBe("file");
        await act(async () => rendered!.root.render(scene(false)));
        await act(async () => document.querySelector<HTMLButtonElement>(".mn_FilePreview_open")!.click());
        expect(openMarkdownPreview).toHaveBeenCalledWith({ blobRef: "md1", name: "notes.md", size: 12 });
        expect(sidePanelMemory.get("chat-a")?.open).toBeUndefined();

        // Closed with its chip gone, the focus goes to the composer rather than the page.
        await act(async () => rendered!.root.render(scene(true)));
        await act(async () => container.querySelector<HTMLButtonElement>("[data-file-ref]")!.click());
        await act(async () => rendered!.root.render(scene(false)));
        const x = document.querySelector<HTMLButtonElement>(".mn_FilePreview_close")!;
        x.focus();
        await act(async () => x.click());
        expect(document.activeElement).toBe(container.querySelector("textarea"));
        delete (globalThis as { fetch?: unknown }).fetch;
    });
});

describe("Esc", () => {
    it("closes the panel beside the chat, from the page or the composer", async () => {
        layOut();
        const client = signedInClient("chat-a");
        const container = await renderApp(client);
        await act(async () => client.toggleChatTasks(true));
        escape();
        expect(client.getSnapshot().chatTasks?.open).toBe(false);
        await act(async () => client.openSubChat(HELPER.id));
        const composer = container.querySelector<HTMLTextAreaElement>(".mj_Composer textarea")!;
        composer.focus();
        escape(composer);
        expect(client.getSnapshot().subChatPane).toBeUndefined();
    });

    it("waits for a menu, a field or the composer's own use of it (a quote chip)", async () => {
        layOut();
        const client = signedInClient("chat-a");
        const container = await renderApp(client);
        await act(async () => client.toggleChatTasks(true));

        const menu = document.createElement("div");
        menu.setAttribute("role", "menu");
        document.body.append(menu);
        escape();
        expect(client.getSnapshot().chatTasks?.open).toBe(true);
        menu.remove();

        const search = document.createElement("input");
        document.body.append(search);
        escape(search);
        expect(client.getSnapshot().chatTasks?.open).toBe(true);

        const composer = container.querySelector<HTMLTextAreaElement>(".mj_Composer textarea")!;
        const quoteChip = (event: KeyboardEvent): void => event.preventDefault();
        composer.addEventListener("keydown", quoteChip);
        escape(composer);
        expect(client.getSnapshot().chatTasks?.open).toBe(true);
        composer.removeEventListener("keydown", quoteChip);

        escape(composer);
        expect(client.getSnapshot().chatTasks?.open).toBe(false);
    });

    it("decides from the press alone", () => {
        const press = (init: KeyboardEventInit, target: Element = document.body): boolean => {
            const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
            let result = false;
            target.addEventListener("keydown", (e) => (result = escapeClosesSidePanel(e as KeyboardEvent)), {
                once: true,
            });
            target.dispatchEvent(event);
            return result;
        };
        const composer = document.createElement("div");
        composer.className = "mj_Composer";
        const field = document.createElement("textarea");
        composer.append(field);
        document.body.append(composer);
        expect(press({ key: "Escape" })).toBe(true);
        expect(press({ key: "Enter" })).toBe(false);
        expect(press({ key: "Escape", isComposing: true })).toBe(false);
        // An input method still composing, in a browser that leaves isComposing false.
        expect(press({ key: "Escape", keyCode: 229 } as KeyboardEventInit, field)).toBe(false);
        expect(press({ key: "Escape" }, field)).toBe(true);
        const select = document.createElement("select");
        document.body.append(select);
        expect(press({ key: "Escape" }, select)).toBe(false);
        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        document.body.append(dialog);
        expect(press({ key: "Escape" })).toBe(false);
        dialog.setAttribute("data-side-panel", "");
        expect(press({ key: "Escape" })).toBe(true);
    });
});
