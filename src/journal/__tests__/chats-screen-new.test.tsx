/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import * as clipboard from "../clipboard";
import { loadChatsSkin } from "../chats-look";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp, resetCoordinatorEventsForTests } from "../components";
import { formatClockTime } from "../date-format";
import { reloadLooks, setLook } from "../look";
import { notificationsFor } from "../notifications";
import { eventAgentName, streamAgentName } from "../new/chats/message-author";
import { mergeSessionStatus } from "../status";
import { agentName, hasSentReceipt, messageAgentName, modelEffortLine, stepsSummary } from "../new/chats/screen-model";
import type { Step } from "../turn-grouping";
import type { ClientState, Conversation, JournalEvent, Session, SessionStatus } from "../types";

import { trackerComment, trackerItem } from "./tracker-fixtures";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const CONVERSATION: Conversation = {
    id: "c1",
    title: "Release checklist",
    agent_device_id: 7,
    session_state: "running",
    last_seq: 2,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 2,
};

const T = 1_782_000_000_000;
const EVENTS: JournalEvent[] = [
    { seq: 1, convo_id: "c1", ts: T, sender: "user:alice", type: "text", payload: { body: "Where are we?" } },
    {
        seq: 2,
        convo_id: "c1",
        ts: T + 1000,
        sender: "agent:claude",
        type: "text",
        payload: { body: "Nearly done.", model: "claude-opus-4" },
    },
];

function signedInClient(overrides: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    client.sessionShareCandidates = jest.fn(async () => [CONVERSATION.id]);
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [CONVERSATION],
        agents: [{ device_id: 7, name: "box-a" }],
        selectedConversationId: "c1",
        events: EVENTS,
        pendingMessages: [],
        connection: "online",
        sessionStatus: { model: "claude-opus-4", effort: "high", workdir: "/srv/app" },
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
        ...overrides,
    };
    return client;
}

/** Replaces part of the client's state and tells the screen, as a server frame would. */
function patchState(client: MatronJournalClient, update: Partial<ClientState>): void {
    (client as unknown as { patch(update: Partial<ClientState>): void }).patch(update);
}

function loadUnknownBoxes(client: MatronJournalClient): Promise<void> {
    return (client as unknown as { loadUnknownBoxes(ownsReplay: () => boolean): Promise<void> }).loadUnknownBoxes(
        () => true,
    );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    resetCoordinatorEventsForTests();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

async function render(
    overrides: Partial<ClientState> = {},
    prepare?: (client: MatronJournalClient) => void,
): Promise<MatronJournalClient> {
    const client = signedInClient(overrides);
    prepare?.(client);
    await act(async () => root.render(<MatronApp client={client} />));
    return client;
}

async function lookOn(): Promise<void> {
    await act(async () => {
        setLook("chats", "new");
        await loadChatsSkin();
    });
}

const body = (): HTMLElement => container.querySelector<HTMLElement>(".mj_ChatView_body")!;
const sendButton = (): HTMLButtonElement | null =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');

function mockMessageMenuPointer(pointer: "coarse" | "fine"): () => void {
    const media = Object.getOwnPropertyDescriptor(window, "matchMedia");
    Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: (query: string) => ({
            matches: query === `(pointer: ${pointer})`,
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        }),
    });
    return () => {
        if (media) Object.defineProperty(window, "matchMedia", media);
        else Reflect.deleteProperty(window, "matchMedia");
    };
}

describe("new chat screen", () => {
    it("uses the box picture for agent messages and streaming replies", async () => {
        await lookOn();
        const client = await render({ textStreams: { draft: "Working on it." } });
        const preview = jest.spyOn(client, "avatarPreviewStore").mockReturnValue({
            acquire: (id) => ({ ready: Promise.resolve(`blob:${id}`), release: jest.fn() }),
            clear: jest.fn(),
        });
        const senders = () => body().querySelectorAll(".mn_SenderInitial");
        expect([...senders()].map((sender) => sender.textContent)).toEqual(["O", "O"]);
        expect(container.querySelector(".mn_ChatRow .mj_AvatarImage")).toBeNull();

        await act(async () => patchState(client, { boxAvatars: { 7: "picture-1" } }));
        expect([...senders()].map((sender) => sender.querySelector("img")?.src)).toEqual([
            "blob:picture-1",
            "blob:picture-1",
        ]);
        expect(container.querySelector(".mn_ChatRow .mj_AvatarImage")).toBeNull();
        const avatar = body().querySelector(".mn_ChatAvatar")!;
        expect(avatar.querySelector("img")?.src).toBe("blob:picture-1");
        expect(avatar.classList.contains("mn_RunRing")).toBe(true);

        await act(async () => patchState(client, { boxAvatars: { 7: null } }));
        expect(container.querySelector(".mj_AvatarImage")).toBeNull();
        expect(body().querySelector(".mn_ChatAvatar")).toBeNull();
        expect([...senders()].map((sender) => sender.textContent)).toEqual(["O", "O"]);
        expect(container.querySelector(".mn_ChatRow .mj_AvatarImage")).toBeNull();
        preview.mockRestore();
    });

    it("uses each room member's picture and keeps the existing initial for other senders", async () => {
        await lookOn();
        const client = await render({
            conversations: [{ ...CONVERSATION, title: "box-a ↔ box-b", participants: [7, 8, 9] }],
            agents: [
                { device_id: 7, name: "box-a" },
                { device_id: 8, name: "box-b" },
                { device_id: 9, name: "box-c" },
            ],
            events: ["box-a", "box-b", "box-c"].map((name, index) => ({
                seq: index + 1,
                convo_id: "c1",
                ts: T + index * 1000,
                sender: `agent:${name}`,
                type: "text",
                payload: { body: `Message from ${name}.` },
            })),
        });
        const preview = jest.spyOn(client, "avatarPreviewStore").mockReturnValue({
            acquire: (id) => ({ ready: Promise.resolve(`blob:${id}`), release: jest.fn() }),
            clear: jest.fn(),
        });
        const senders = () => [...body().querySelectorAll(".mn_SenderInitial")];
        const initials = senders().map((sender) => sender.textContent);
        expect(initials).toHaveLength(3);

        await act(async () => patchState(client, { boxAvatars: { 7: "picture-1", 8: "picture-2" } }));
        expect(senders().map((sender) => sender.querySelector("img")?.src ?? sender.textContent)).toEqual([
            "blob:picture-1",
            "blob:picture-2",
            initials[2],
        ]);
        expect(body().querySelector(".mn_ChatAvatar img")).toBeNull();

        await act(async () => setLook("chats", "current"));
        expect(container.querySelector(".mj_AvatarImage")).toBeNull();
        preview.mockRestore();
    });

    it("recognises only the reader's server-confirmed composer echoes from this page", () => {
        const sent = (id: string): boolean => id === "local-one";
        const event = { ...EVENTS[0], payload: { body: "Fixture", local_id: "local-one" } };
        // Sent from another page or an earlier visit: history carries no status.
        expect(hasSentReceipt({ ...event, payload: { local_id: "earlier" } }, "alice", sent)).toBe(false);
        expect(hasSentReceipt(event, "alice", sent)).toBe(true);
        expect(hasSentReceipt({ ...event, type: "image" }, "alice", sent)).toBe(true);
        expect(hasSentReceipt({ ...event, type: "file" }, "alice", sent)).toBe(true);
        expect(hasSentReceipt(EVENTS[0], "alice", sent)).toBe(false);
        expect(hasSentReceipt({ ...event, payload: { local_id: "" } }, "alice", sent)).toBe(false);
        expect(hasSentReceipt({ ...event, payload: { local_id: 1 } }, "alice", sent)).toBe(false);
        expect(hasSentReceipt({ ...event, sender: "user:bob" }, "alice", sent)).toBe(false);
        expect(hasSentReceipt({ ...event, sender: "agent:bob" }, "alice", sent)).toBe(false);
        expect(hasSentReceipt({ ...event, type: "prompt_reply" }, "alice", sent)).toBe(false);
        expect(hasSentReceipt(event, undefined, sent)).toBe(false);
    });

    it("keeps each received send receipt and never marks the outbox as Sent", async () => {
        await lookOn();
        const pending = { localId: "local-one", convoId: "c1", body: "First fixture", createdAt: T + 2000 };
        const client = await render({ pendingMessages: [pending], connection: "offline" });
        // Both were sent from this page; "earlier" came from another visit.
        jest.spyOn(client, "sentThisSession").mockImplementation((id) => id === "local-one" || id === "local-two");
        const labels = () => [...container.querySelectorAll(".mj_SendingLabel")].map((node) => node.textContent);
        // The state, then the button that takes it back.
        expect(labels()).toEqual(["QueuedCancel"]);
        await act(async () => patchState(client, { connection: "online" }));
        expect(labels()).toEqual(["Sending…"]);
        const first = {
            ...EVENTS[0],
            seq: 3,
            ts: T + 2000,
            payload: { body: pending.body, local_id: pending.localId },
        };
        const second = { ...first, seq: 4, ts: T + 3000, payload: { body: "Second fixture", local_id: "local-two" } };
        await act(async () => patchState(client, { events: [...EVENTS, first], pendingMessages: [] }));
        expect(labels()).toEqual(["Sent"]);
        const earlier = { ...first, seq: 5, ts: T + 4000, payload: { body: "Earlier visit", local_id: "earlier" } };
        await act(async () => patchState(client, { events: [...EVENTS, first, second, earlier] }));
        expect(labels()).toEqual(["Sent", "Sent"]);
        await act(async () => setLook("chats", "current"));
        expect(labels()).toEqual([]);
    });

    it("recalls only locally sent messages and Escape cancels the walk in the new look", async () => {
        const client = await render();
        await lookOn();
        jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        const field = container.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input")!;
        const press = async (key: string, modifiers: KeyboardEventInit = {}) => {
            await act(async () =>
                field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...modifiers })),
            );
        };
        const type = async (value: string) => {
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
                field.dispatchEvent(new Event("input", { bubbles: true }));
            });
        };
        await press("ArrowUp");
        expect(field.value).toBe("");
        for (const message of ["First line\nSecond line", "Newest message"]) {
            await type(message);
            await act(async () => sendButton()?.click());
            expect(field.value).toBe("");
        }
        await press("ArrowUp", { shiftKey: true });
        expect(field.value).toBe("");
        await press("ArrowUp");
        expect(field.value).toBe("Newest message");
        await press("ArrowUp");
        expect(field.value).toBe("First line\nSecond line");
        await press("ArrowUp");
        expect(field.value).toBe("First line\nSecond line");
        await press("ArrowDown");
        expect(field.value).toBe("Newest message");
        await press("ArrowDown");
        expect(field.value).toBe("");
        await press("ArrowUp");
        await press("Escape");
        expect(field.value).toBe("");
        await press("ArrowUp");
        await type("Edited draft");
        await press("ArrowDown");
        expect(field.value).toBe("Edited draft");
    });

    it("stages dropped files in the new chat tray, with named thumbnails and empty-file errors", async () => {
        const media = Object.getOwnPropertyDescriptor(window, "matchMedia");
        Object.defineProperty(window, "matchMedia", {
            configurable: true,
            value: (query: string) => ({
                matches: false,
                media: query,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
            }),
        });
        const host = (): HTMLElement => container.querySelector<HTMLElement>(".mj_ChatView")!;
        const files = [
            new File(["a".repeat(1024)], "notes.txt", { type: "text/plain" }),
            new File([], "empty.txt", { type: "text/plain" }),
            new File(["image"], "chart.png", { type: "image/png" }),
        ];
        const drag = async (type: string, types = ["Files"], relatedTarget: Node | null = null): Promise<void> => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperties(event, {
                dataTransfer: { value: { files, types } },
                relatedTarget: { value: relatedTarget },
            });
            await act(async () => host().dispatchEvent(event));
        };
        const create = URL.createObjectURL;
        const revoke = URL.revokeObjectURL;
        URL.createObjectURL = jest.fn(() => "blob:fixture-image");
        URL.revokeObjectURL = jest.fn();
        try {
            const client = await render();
            await drag("dragover");
            expect(host().querySelector(".mj_DragOverlay")?.hasAttribute("data-look")).toBe(false);
            await drag("dragleave");
            await lookOn();
            await drag("dragover", ["text/plain"]);
            expect(host().querySelector(".mj_DragOverlay")).toBeNull();
            await drag("dragover");
            expect(host().querySelector(".mj_DragOverlay")?.getAttribute("data-look")).toBe("new");
            await drag("dragleave", ["Files"], body());
            expect(host().querySelector(".mj_DragOverlay")).not.toBeNull();
            await drag("drop");
            expect(host().querySelector(".mj_DragOverlay")).toBeNull();
            expect(client.getSnapshot().composerAttachments.c1.map((item) => item.file)).toEqual(files);
            const chips = [...host().querySelectorAll(".mj_StagedAttachment")];
            expect(chips[0].textContent).toContain("1.0 KB");
            expect(chips[1].textContent).toContain("That file is empty.");
            expect(chips[2].querySelector("img")?.getAttribute("src")).toBe("blob:fixture-image");
            expect(chips[2].textContent).toContain("chart.png");
            expect(chips[2].textContent).toContain("5 B");
            await act(async () =>
                chips[1].querySelector<HTMLButtonElement>('[aria-label="Remove empty.txt"]')!.click(),
            );
            expect(client.getSnapshot().composerAttachments.c1.map((item) => item.file.name)).toEqual([
                "notes.txt",
                "chart.png",
            ]);
        } finally {
            await act(async () => root.unmount());
            URL.createObjectURL = create;
            URL.revokeObjectURL = revoke;
            if (media) Object.defineProperty(window, "matchMedia", media);
            else Reflect.deleteProperty(window, "matchMedia");
        }
    });

    it("opens the message menu, copies rich text or raw Markdown and inspects the event", async () => {
        const event = { ...EVENTS[0], payload: { body: "**Hello** café" } };
        const copy = jest.spyOn(clipboard, "copyText").mockResolvedValue(true);
        const restoreMedia = mockMessageMenuPointer("fine");
        try {
            await render({ events: [event] });
            await lookOn();
            const row = container.querySelector<HTMLElement>('[data-event-id="1"]')!;
            const open = async (): Promise<HTMLButtonElement[]> => {
                await act(async () => {
                    row.dispatchEvent(
                        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
                    );
                });
                const menu = container.querySelector(".mj_EventRowMenu")!;
                expect(menu.getAttribute("data-look")).toBe("new");
                expect(menu.classList.contains("mn_Menu_opaque")).toBe(false);
                const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
                expect(items.map((item) => item.textContent)).toEqual([
                    "Reply",
                    "Copy",
                    "Copy as Markdown",
                    "View source",
                ]);
                expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
                expect(document.activeElement).toBe(items[0]);
                return items;
            };
            let items = await open();
            await act(async () => items[1].click());
            expect(copy).toHaveBeenLastCalledWith("Hello café", "<p><strong>Hello</strong> café</p>");
            items = await open();
            await act(async () => items[2].click());
            expect(copy).toHaveBeenLastCalledWith("**Hello** café");
            items = await open();
            await act(async () => items[3].click());
            const dialog = container.querySelector<HTMLElement>('[aria-label="Event source"]')!;
            expect(dialog.querySelector(".mj_EventSource_grab")).not.toBeNull();
            const json = JSON.stringify(event, null, 2);
            expect(dialog.querySelector("pre")?.textContent).toBe(json);
            expect(dialog.querySelector(".mj_EventSource_note")?.textContent).toBe(
                `Read-only · ${new Blob([json]).size} bytes`,
            );
            const copyJson = dialog.querySelector<HTMLButtonElement>(".mj_EventSource_copy")!;
            expect(document.activeElement).toBe(copyJson);
            await act(async () => copyJson.click());
            expect(copy).toHaveBeenLastCalledWith(json);
            await act(async () =>
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
            );
            expect(container.querySelector('[aria-label="Event source"]')).toBeNull();
            expect(document.activeElement).toBe(row);
        } finally {
            copy.mockRestore();
            restoreMedia();
        }
    });

    it("selects the opened message and clears selection mode when the selection ends, moves, or another hold opens", async () => {
        const restoreMedia = mockMessageMenuPointer("coarse");
        const selection = document.getSelection()!;
        try {
            await render({
                events: [
                    { ...EVENTS[0], payload: { body: "**Hello** café" } },
                    { ...EVENTS[1], payload: { body: "Another message" } },
                ],
            });
            await lookOn();
            const row = container.querySelector<HTMLElement>('[data-event-id="1"]')!;
            const otherRow = container.querySelector<HTMLElement>('[data-event-id="2"]')!;
            const bubble = row.querySelector(".mj_Markdown")!;
            const otherBubble = otherRow.querySelector(".mj_Markdown")!;
            const selectText = async () => {
                await act(async () => {
                    row.dispatchEvent(
                        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
                    );
                });
                const items = [...container.querySelectorAll<HTMLButtonElement>('.mj_EventRowMenu [role="menuitem"]')];
                expect(items.map((item) => item.textContent)).toEqual([
                    "Reply",
                    "Copy",
                    "Copy as Markdown",
                    "Select text",
                    "View source",
                ]);
                await act(async () => items[3].click());
                expect(container.querySelector(".mj_EventRowMenu")).toBeNull();
                expect(bubble.hasAttribute("data-selecting")).toBe(true);
                expect(otherBubble.hasAttribute("data-selecting")).toBe(false);
                expect(selection.toString()).toBe("Hello café");
            };
            await selectText();
            selection.collapse(bubble, 0);
            document.dispatchEvent(new Event("selectionchange"));
            expect(bubble.hasAttribute("data-selecting")).toBe(false);

            await selectText();
            const elsewhere = document.createRange();
            elsewhere.selectNodeContents(otherBubble);
            selection.removeAllRanges();
            selection.addRange(elsewhere);
            document.dispatchEvent(new Event("selectionchange"));
            expect(bubble.hasAttribute("data-selecting")).toBe(false);
            expect(selection.toString()).toBe("Another message");

            await selectText();
            jest.useFakeTimers();
            await act(async () => {
                const down = new MouseEvent("pointerdown", { bubbles: true });
                Object.defineProperties(down, { pointerType: { value: "touch" }, pointerId: { value: 1 } });
                otherRow.dispatchEvent(down);
                jest.advanceTimersByTime(500);
            });
            expect(container.querySelector(".mj_EventRowMenu")).not.toBeNull();
            expect(bubble.hasAttribute("data-selecting")).toBe(false);
            expect(selection.isCollapsed).toBe(true);
        } finally {
            jest.useRealTimers();
            selection.removeAllRanges();
            restoreMedia();
        }
    });

    it.each(["user:alice", "agent:claude"])(
        "keeps a captioned image from %s one message: card and caption bubble in one row and one menu",
        async (sender) => {
            const image: JournalEvent = {
                seq: 3,
                convo_id: "c1",
                ts: T + 2000,
                sender,
                type: "image",
                payload: {
                    blob_ref: "media-a",
                    filename: "wide.png",
                    content_type: "image/png",
                    dims: { width: 1600, height: 700 },
                    caption: "Why not move this title up?",
                },
            };
            const copy = jest.spyOn(clipboard, "copyText").mockResolvedValue(true);
            try {
                const client = await render({ events: [...EVENTS, image] });
                jest.spyOn(client, "mediaPreviewUrl").mockResolvedValue("blob:media-a");
                await lookOn();
                const card = body().querySelector<HTMLElement>(".mn_MediaCard")!;
                const caption = body().querySelector<HTMLElement>(".mn_CaptionBubble")!;
                expect(caption.textContent).toBe("Why not move this title up?");
                expect(card.contains(caption)).toBe(false);
                expect(card.classList.contains("mn_MediaCard_captioned")).toBe(false);
                // One row: no second sender line or avatar between the card and its caption.
                const row = card.closest(".mj_EventTile")!;
                expect(caption.closest(".mj_EventTile")).toBe(row);
                expect(caption.closest(".mn_MediaWithCaption")).toBe(card.parentElement);
                expect(row.querySelectorAll(".mj_SenderName")).toHaveLength(sender.startsWith("agent:") ? 1 : 0);
                await act(async () => {
                    caption.dispatchEvent(
                        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
                    );
                });
                const menu = container.querySelector(".mj_EventRowMenu")!;
                const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
                expect(items.map((item) => item.textContent)).toContain("View source");
                await act(async () => items.find((item) => item.textContent === "View source")!.click());
                expect(container.querySelector('[aria-label="Event source"] pre')?.textContent).toBe(
                    JSON.stringify(image, null, 2),
                );
            } finally {
                copy.mockRestore();
            }
        },
    );

    it("uses the new chat look on the portaled command palette and shares the composer's rows", async () => {
        await lookOn();
        await render();
        const composer = container.querySelector<HTMLTextAreaElement>(".mj_ComposerInput_input")!;
        const press = async (target: EventTarget, key: string, mods: KeyboardEventInit = {}) => {
            const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
            await act(async () => target.dispatchEvent(event));
            return event;
        };
        const palette = () => document.querySelector(".mj_CommandPalette_scrim");
        const shortcut = { ctrlKey: true, shiftKey: true };
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(composer, "/sta");
            composer.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const inline = [...container.querySelectorAll(".mj_SlashPalette_row")].map((row) => row.innerHTML);
        expect(inline).toHaveLength(2);
        await press(composer, "Escape");
        await press(composer, "K", shortcut);
        expect(palette()?.getAttribute("data-look")).toBe("new");
        const filter = palette()!.querySelector<HTMLInputElement>(".mj_CommandPalette_input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "sta");
            filter.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect([...palette()!.querySelectorAll(".mj_SlashPalette_row")].map((row) => row.innerHTML)).toEqual(inline);
        await press(filter, "Escape");
        expect(palette()).toBeNull();
        expect(composer.value).toBe("/sta");
        await act(async () => setLook("chats", "current"));
        await press(composer, "K", shortcut);
        expect(palette()).not.toBeNull();
        expect(palette()?.hasAttribute("data-look")).toBe(false);
    });

    it("wraps markdown tables and renders images only in the new look", async () => {
        await render({
            events: [
                {
                    ...EVENTS[1],
                    payload: {
                        body: "| Box | Name |\n| --- | --- |\n| devbox1 | lab-vm2 |\n\n- [x] Built\n- [ ] Tested\n\n![Sample](/icons/180.png)\n\n![Remote](https://images.example/r.png)\n\n![Slash](/\\host.example/s.png)\n\n![Scheme](//host.example/p.png)",
                    },
                },
            ],
        });
        const prose = () => container.querySelector(".mj_Markdown")!;
        const currentTable = () => prose().querySelector("table")!;
        // Both looks scroll a wide table inside its own region.
        expect(currentTable().parentElement?.className).toBe("mn_MarkdownTable");
        expect(prose().querySelector("img")).toBeNull();
        await lookOn();
        const region = currentTable().parentElement!;
        expect(region.className).toBe("mn_MarkdownTable");
        expect(region.getAttribute("role")).toBe("region");
        expect(region.getAttribute("aria-label")).toBe("Scrollable table");
        expect(region.tabIndex).toBe(0);
        expect(currentTable().querySelector("tbody td")?.textContent).toBe("devbox1");
        expect(currentTable().querySelector("tbody td:nth-child(2)")?.className).toBe("mn_MarkdownCellAtomic");
        const tasks = [...prose().querySelectorAll<HTMLInputElement>(".task-list-item input")];
        expect(tasks.map((input) => [input.disabled, input.checked])).toEqual([
            [true, true],
            [true, false],
        ]);
        // The parser percent-encodes the backslash, so "/\\host" stays a path on this origin.
        expect([...prose().querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
            "/icons/180.png",
            "/%5Chost.example/s.png",
        ]);
        for (const img of prose().querySelectorAll("img")) expect(new URL(img.src).origin).toBe(window.location.origin);
        await act(async () => setLook("chats", "current"));
        expect(currentTable().parentElement?.className).toBe("mn_MarkdownTable");
        expect(prose().querySelector("img")).toBeNull();
    });

    it("opens a copy-or-cancel dialog from a blocked message link only in the new look", async () => {
        const url = "example:blocked";
        await render({
            events: [{ ...EVENTS[1], payload: { body: `[Blocked fixture](${url})` } }],
        });
        const oldLink = container.querySelector(".mj_Markdown a");
        expect(oldLink?.hasAttribute("href")).toBe(false);
        await lookOn();
        const trigger = container.querySelector<HTMLButtonElement>(".mn_BlockedLink")!;
        expect(trigger).not.toBeNull();
        expect(trigger.hasAttribute("href")).toBe(false);
        const writeText = jest.fn(async () => undefined);
        const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        try {
            const address = location.href;
            await act(async () => trigger.click());
            const dialog = document.querySelector(".mn_BlockedLinkDialog")!;
            expect(dialog.textContent).toContain("This link can't be opened from Matron");
            expect(dialog.textContent).toContain(url);
            const buttons = [...dialog.querySelectorAll("button")];
            expect(buttons.map((button) => button.textContent)).toEqual(["Copy Link", "Cancel"]);
            expect(dialog.querySelector("a")).toBeNull();
            await act(async () => buttons[1].click());
            expect(document.querySelector(".mn_BlockedLinkDialog")).toBeNull();
            expect(writeText).not.toHaveBeenCalled();
            await act(async () => trigger.click());
            await act(async () => document.querySelector<HTMLButtonElement>(".mn_BlockedLinkDialog button")!.click());
            expect(writeText).toHaveBeenCalledWith(url);
            expect(document.querySelector(".mn_BlockedLinkDialog")).toBeNull();
            expect(location.href).toBe(address);
        } finally {
            if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
            else Reflect.deleteProperty(navigator, "clipboard");
        }
    });

    it("puts Find in chat directly under the header, above the summary, in the new look", async () => {
        const find = {
            conversationId: "c1",
            query: "",
            matchSeqs: [],
            index: 0,
            loading: false,
            failed: false,
            focusTick: 0,
        };
        const summarised = { ...CONVERSATION, summary: "\u2022 Shipping 0.14 today", summary_updated_at: T };
        const order = (): string[] =>
            [...body().children]
                .map((child) => child.className)
                .filter((name) => /mj_ChatHeader|mj_FindInChat\b|mj_PinnedSummary\b/.test(name))
                .map((name) => name.split(" ")[0]);
        await render({ conversations: [summarised], chatSearch: find });
        // The current look keeps the bar under the summary.
        expect(order()).toEqual(["mj_ChatHeader", "mj_PinnedSummary", "mj_FindInChat"]);
        await lookOn();
        expect(order()).toEqual(["mj_ChatHeader", "mj_FindInChat", "mj_PinnedSummary"]);
    });

    it("uses the new find glyphs and phone Done label without changing the old controls", async () => {
        const client = await render();
        await act(async () => client.openChatSearch());
        const bar = () => body().querySelector(".mj_FindInChat")!;
        expect(bar().querySelector(".mn_FindDone")).toBeNull();
        expect(bar().querySelector(".mj_FindInChat_glyph circle")?.getAttribute("r")).toBe("7");
        await lookOn();
        expect(bar().querySelector(".mj_FindInChat_glyph circle")?.getAttribute("r")).toBe("6");
        const glyphs = [...bar().querySelectorAll("button svg path")].map((path) => path.getAttribute("d"));
        expect(glyphs).toEqual(["M6 14.5l6-6 6 6", "M6 9.5l6 6 6-6", "M6.5 6.5l11 11M17.5 6.5l-11 11"]);
        expect(bar().querySelector(".mn_FindDone")?.textContent).toBe("Done");
        await act(async () => bar().querySelector<HTMLButtonElement>('[aria-label="Done, close search"]')!.click());
        expect(body().querySelector(".mj_FindInChat")).toBeNull();
    });

    it("marks the current and other loaded matches, updates them on navigation, and clears them on close", async () => {
        const find = {
            conversationId: "c1",
            query: "e",
            matchSeqs: [2, 1],
            index: 0,
            loading: false,
            failed: false,
            focusTick: 0,
        };
        const client = await render({ chatSearch: find });
        const matches = () =>
            [...body().querySelectorAll("[data-find-match]")].map((row) => [
                row.getAttribute("data-event-id"),
                row.getAttribute("data-find-match"),
            ]);
        expect(matches()).toEqual([]);
        await lookOn();
        expect(matches()).toEqual([
            ["1", "other"],
            ["2", "current"],
        ]);
        await act(async () => client.stepChatSearch(true));
        expect(matches()).toEqual([
            ["1", "current"],
            ["2", "other"],
        ]);
        expect(body().querySelector(".mj_FindInChat_position")?.textContent).toBe("2 of 2");
        await act(async () => client.endChatSearch());
        expect(matches()).toEqual([]);
    });

    it("starts the new summary collapsed and resets disclosure on chat switches", async () => {
        await lookOn();
        const summary = "• First line\n• Second line";
        const client = await render({
            conversations: [
                { ...CONVERSATION, summary, summary_updated_at: T },
                { ...CONVERSATION, id: "c2", summary },
            ],
        });
        const bar = () => container.querySelector<HTMLButtonElement>(".mj_PinnedSummary_bar")!;
        expect(bar().getAttribute("aria-expanded")).toBe("false");
        expect(bar().querySelector(".mj_PinnedSummary_lead")?.textContent).toBe("First line");
        expect(container.querySelector(".mj_PinnedSummary_body")).toBeNull();
        await act(async () => bar().click());
        expect(bar().getAttribute("aria-expanded")).toBe("true");
        expect(container.querySelector(".mj_PinnedSummary_body")?.textContent).toContain("Second line");
        await act(async () => patchState(client, { selectedConversationId: "c2" }));
        expect(bar().getAttribute("aria-expanded")).toBe("false");
        await act(async () => patchState(client, { selectedConversationId: "c1" }));
        expect(bar().getAttribute("aria-expanded")).toBe("false");
    });

    it("shows no pinned summary in the Coordinator chat, but keeps it in other chats", async () => {
        await lookOn();
        const summary = "• First line";
        const client = await render({
            conversations: [
                { ...CONVERSATION, summary, summary_updated_at: T },
                { ...CONVERSATION, id: "c2", summary, summary_updated_at: T },
            ],
            coordinatorConvoId: CONVERSATION.id,
        });
        expect(container.querySelector(".mj_PinnedSummary")).toBeNull();
        await act(async () => patchState(client, { selectedConversationId: "c2" }));
        expect(container.querySelector(".mj_PinnedSummary")).not.toBeNull();
    });

    it("renders a single summary bullet followed by prose as paragraphs, with just the header control", async () => {
        await lookOn();
        const summary = "- Status\n\nThe release is ready.";
        await render({
            conversations: [{ ...CONVERSATION, summary }],
            events: [{ ...EVENTS[1], payload: { ...EVENTS[1].payload, body: summary } }],
        });
        const bar = container.querySelector<HTMLButtonElement>(".mj_PinnedSummary_bar")!;
        await act(async () => bar.click());
        const body = container.querySelector(".mj_PinnedSummary_body")!;
        expect([...body.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Status", "The release is ready."]);
        expect(body.querySelector("li")).toBeNull();
        expect(body.querySelector("button")).toBeNull();
        expect(container.querySelector(".mj_Markdown li")?.textContent).toBe("Status");
        expect(container.querySelector(".mj_Markdown p")?.textContent).toBe("The release is ready.");
        expect(bar.getAttribute("aria-expanded")).toBe("true");
        await act(async () => bar.click());
        expect(bar.getAttribute("aria-expanded")).toBe("false");
    });

    it.each(["•", "-"])(
        "keeps multiple %s summary bullets and shows the full text without per-bullet controls",
        async (marker) => {
            await lookOn();
            const long = "The release is ready. ".repeat(10) + "Await the final decision.";
            await render({
                conversations: [{ ...CONVERSATION, summary: `${marker} ${long}\n${marker} Record the result.` }],
            });
            await act(async () => container.querySelector<HTMLButtonElement>(".mj_PinnedSummary_bar")!.click());
            const body = container.querySelector(".mj_PinnedSummary_body")!;
            expect([...body.querySelectorAll("li")].map((li) => li.textContent)).toEqual([long, "Record the result."]);
            expect(body.querySelector(".mj_PinnedSummary_item_clamp, button")).toBeNull();
        },
    );

    it("adds nothing while the look is off", async () => {
        await render();
        expect(body().hasAttribute("data-look")).toBe(false);
        expect(container.querySelector(".mn_ChatAvatar")).toBeNull();
        expect(container.querySelector(".mn_SenderInitial")).toBeNull();
        expect(container.querySelector(".mn_HeaderSearch")).toBeNull();
        expect(container.querySelector(".mj_MsgAvatar")).not.toBeNull();
        expect(container.querySelector(".mj_SenderName_displayName")!.textContent).toBe("claude");
        // The current composer shows Send only once there is something to send.
        expect(sendButton()).toBeNull();
    });

    it("skins the chat once the look is on and its chunk is loaded", async () => {
        await render({ userSettings: { notices: true, display_mode: "developer" } });
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
        });
        expect(body().getAttribute("data-look")).toBe("new");

        expect(container.querySelector(".mj_ChatHeader .mn_ChatAvatar")).toBeNull();
        const meta = container.querySelector(".mj_ChatHeader .mj_HeaderMeta")!;
        expect([...meta.children].map((part) => part.textContent)).toEqual(["box-a", "Opus 4", "/srv/app"]);

        // Controls in the new order, search first.
        const controls = [...container.querySelectorAll(".mj_HeaderControls button")].map((button) =>
            button.getAttribute("aria-label"),
        );
        expect(controls[0]).toBe("Search in chat");

        // Messages: the agent is named by its model, beside an initial circle.
        expect(container.querySelector(".mj_MsgAvatar")).toBeNull();
        expect(container.querySelector(".mn_SenderInitial")!.textContent).toBe("O");
        expect(container.querySelector(".mj_SenderName_displayName")!.textContent).toBe("Opus 4");

        // Send stays in place, disabled while the field is empty.
        expect(sendButton()).not.toBeNull();
        expect(sendButton()!.disabled).toBe(true);
    });

    it.each([true, false])(
        "keeps the named header and list row after a retitle (Coordinator: %s)",
        async (coordinator) => {
            const pin = {
                convo_id: "c1",
                label: "My desk",
                emoji: "",
                position: 0,
                device_id: 7,
                created_at: 1,
                updated_at: 1,
            };
            const client = await render({
                coordinatorConvoId: coordinator ? "c1" : undefined,
                journalPins: [pin],
            });
            await lookOn();
            const name = coordinator ? "Coordinator" : pin.label;
            const check = () => {
                expect(container.querySelector(".mj_ChatHeader_truncated")?.textContent).toBe(name);
                expect(container.querySelector('[data-testid="conversation-name"]')?.textContent).toBe(name);
            };
            check();
            await act(async () =>
                patchState(client, {
                    conversations: [
                        { ...CONVERSATION, title: "[3b] Retitled", auto_title: "🐣 [3b] New generated title" },
                    ],
                }),
            );
            check();
            if (!coordinator) {
                await act(async () => patchState(client, { journalPins: [{ ...pin, label: "Edited desk" }] }));
                expect(container.querySelector(".mj_ChatHeader_truncated")?.textContent).toBe("Edited desk");
                await act(async () => patchState(client, { journalPins: [] }));
                expect(container.querySelector(".mj_ChatHeader_truncated")?.textContent).toBe("New generated title");
                expect(container.querySelector(".mn_ChatRow_titleLabel")?.textContent).toBe("New generated title");
            }
        },
    );

    it("names a pinned subagent header in the new look only", async () => {
        await render({
            conversations: [{ ...CONVERSATION, parent_convo_id: "parent" }],
            journalPins: [
                {
                    convo_id: "c1",
                    label: "Child desk",
                    emoji: "",
                    position: 0,
                    device_id: 7,
                    created_at: 1,
                    updated_at: 1,
                },
            ],
        });
        const heading = () => container.querySelector(".mj_ChatHeader_truncated")?.textContent;
        expect(heading()).toContain("Release checklist");
        await lookOn();
        expect(heading()).toBe("Child desk");
    });

    it("lays the header out as the design: one folder string, meters in words, controls in order", async () => {
        await render({
            userSettings: { notices: true, display_mode: "developer" },
            conversations: [{ ...CONVERSATION, title: "🐣 [3b] Release checklist" }],
            sessionStatus: {
                model: "claude-opus-4",
                effort: "high",
                workdir: "~/work/web-client",
                context: { tokens: 82_000, window: 200_000, pct: 41 },
                limits: [{ id: "week_all", label: "Week (all models)", percent: 63, resets: "4d" }],
            },
        });
        await lookOn();

        // The title goes without the bridge's marker and short tag.
        expect(container.querySelector(".mj_ChatHeader .mj_ChatHeader_truncated")!.textContent).toBe(
            "Release checklist",
        );

        // The folder is one string: the last field of the line, which ends in an ellipsis when cut.
        const path = container.querySelector(".mj_ChatHeader .mn_ChatMeta_path")!;
        expect(path.getAttribute("title")).toBe("~/work/web-client");
        expect(path.textContent).toBe("~/work/web-client");
        expect(path.getAttribute("data-header-item")).toBe("folder");
        expect(path.hasAttribute("data-header-tail")).toBe(true);

        // The usage meters say "Context" and "Week", not the short tags; names for assistive tech stay.
        const labels = [...container.querySelectorAll(".mj_ChatHeader .mj_UsageLabel")].map((l) => l.textContent);
        expect(labels).toEqual(expect.arrayContaining(["Context", "Week"]));
        expect(
            container.querySelector('.mj_ChatHeader [role="progressbar"][aria-label="weekly, all models"]'),
        ).not.toBeNull();

        // Find in chat, the Session status gauge, Tasks, Media, Compact, then the rest, More last.
        const controls = [...container.querySelectorAll(".mj_HeaderControls button")]
            .map((button) => button.getAttribute("aria-label"))
            .filter((label) =>
                [
                    "Search in chat",
                    "Session status",
                    "Tasks and decisions",
                    "Media, files and links",
                    "Compact conversation",
                    "Conversation actions",
                ].includes(label!),
            );
        expect(controls).toEqual([
            "Search in chat",
            "Session status",
            "Tasks and decisions",
            "Media, files and links",
            "Compact conversation",
            "Conversation actions",
        ]);
    });

    it("keeps the current look's short usage tags", async () => {
        await render({
            sessionStatus: {
                model: "claude-opus-4",
                context: { tokens: 82_000, window: 200_000, pct: 41 },
                limits: [{ id: "week_all", label: "Week (all models)", percent: 63, resets: "4d" }],
            },
        });
        const labels = [...container.querySelectorAll(".mj_ChatHeader .mj_UsageLabel")].map((l) => l.textContent);
        expect(labels).not.toContain("Context");
        expect(labels).not.toContain("Week");
    });

    it("opens Find in chat from the header's search button", async () => {
        const client = await render();
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
        });
        const open = jest.spyOn(client, "openChatSearch");
        await act(async () => container.querySelector<HTMLButtonElement>(".mn_HeaderSearch")!.click());
        expect(open).toHaveBeenCalled();
    });
});

describe("chat screen rules", () => {
    const step = (id: string, tool: string, input: Step["input"]): Step => ({
        kind: "step",
        id,
        tool,
        input,
        status: "ok",
    });

    it("names the agent by its model family", () => {
        expect(agentName("claude-opus-4", "agent:claude")).toBe("Opus");
        expect(agentName("claude-sonnet", "agent:claude")).toBe("Sonnet");
        expect(agentName("claude-fable-5", "agent:box-a")).toBe("Fable");
        expect(agentName("gpt-5-codex", "agent:codex")).toBe("Codex");
        expect(agentName(undefined, "agent:claude")).toBe("Claude");
        expect(modelEffortLine("claude-opus-4", "high")).toBe("Opus · high");
        expect(modelEffortLine("claude-opus-4", null)).toBe("Opus");
    });

    const said = (seq: number, model?: string, sender = "agent:box-a"): JournalEvent => ({
        seq,
        convo_id: "c1",
        ts: T + seq * 1000,
        sender,
        type: "text",
        payload: { body: "Ready.", ...(model ? { model } : {}) },
    });
    const worked = (seq: number, sender = "agent:box-a"): JournalEvent => ({
        ...said(seq, undefined, sender),
        type: "tool_output",
        payload: { command: "make", exit_code: 0 },
    });

    it.each([
        ["claude-opus-5-6", "Opus 5.6"],
        ["claude-opus-5-6[1m]", "Opus 5.6"],
        ["claude-fable-5", "Fable 5"],
        ["claude-sonnet-4-20250514", "Sonnet 4"],
        ["claude-3-5-sonnet-20241022", "Sonnet"],
        ["opus", "Opus"],
        ["gpt-5.6-sol", "Codex"],
    ])("names a message written by %s as %s", (model, name) => {
        expect(messageAgentName(said(1, model))).toBe(name);
    });

    it("names work by the message of its turn, else by the agent's last message", () => {
        const events = [
            said(1, "claude-opus-5-5"),
            said(2, undefined, "user:alice"),
            worked(3),
            worked(4),
            said(5, "claude-opus-5-6"),
            said(6, undefined, "user:alice"),
            worked(7),
        ];
        const name = (seq: number, upTo = events.length): string =>
            eventAgentName(events[seq - 1], events.slice(0, upTo), "Fable 5");
        // Until the turn's message arrives, the last one speaks for it.
        expect(name(3, 4)).toBe("Opus 5.5");
        expect(name(3)).toBe("Opus 5.6");
        expect(name(7)).toBe("Opus 5.6");
        expect(streamAgentName(events, "Fable 5")).toBe("Opus 5.6");
    });

    it("names work before the agent's first message by the session, and never another agent's", () => {
        const events = [said(1, undefined, "user:alice"), worked(2)];
        expect(eventAgentName(events[1], events, "Opus 5.6")).toBe("Opus 5.6");
        expect(eventAgentName(events[1], events, undefined)).toBe("box-a");
        expect(streamAgentName(events, "Opus 5.6")).toBe("Opus 5.6");
        expect(streamAgentName([], undefined)).toBe("agent");
        const other = [said(1, "claude-fable-5", "agent:box-b"), worked(2)];
        expect(eventAgentName(other[1], other, undefined)).toBe("box-a");
    });

    it("names a room's work by its agent's last message once another agent has spoken", () => {
        const events = [
            said(1, "claude-opus-5-5"),
            said(2, undefined, "user:alice"),
            worked(3),
            said(4, "claude-fable-5", "agent:box-b"),
            said(5, "claude-opus-5-6"),
        ];
        expect(eventAgentName(events[2], events)).toBe("Opus 5.5");
    });

    it("streams under the name of the agent's last message, also when that one names no model", () => {
        expect(streamAgentName([said(1, "claude-opus-5-5"), said(2)], "Opus 5.6")).toBe("box-a");
    });

    it("goes on past an approval, which is an answer within the turn", () => {
        const events = [
            said(1, "claude-opus-5-5"),
            said(2, undefined, "user:alice"),
            worked(3),
            { ...said(4, undefined, "user:alice"), type: "prompt_reply" as const, payload: { target_seq: 3 } },
            said(5, "claude-opus-5-6"),
        ];
        expect(eventAgentName(events[2], events)).toBe("Opus 5.6");
    });

    it("never names work of a closed turn by the session", () => {
        const events = [worked(1), said(2, undefined, "user:alice"), worked(3)];
        expect(eventAgentName(events[0], events, "Opus 5.6")).toBe("box-a");
        expect(eventAgentName(events[2], events, "Opus 5.6")).toBe("Opus 5.6");
        expect(streamAgentName([worked(1), said(2, undefined, "user:alice")], "Opus 5.6")).toBe("Opus 5.6");
    });

    it("keeps the box name on messages from before models were sent, and on their work", () => {
        const events = [worked(1), said(2), said(3, undefined, "user:alice"), worked(4)];
        for (const event of [events[0], events[1], events[3]])
            expect(eventAgentName(event, events, "Opus 5.6")).toBe("box-a");
        expect(streamAgentName(events, "Opus 5.6")).toBe("box-a");
    });

    it("sums a folded run of steps", () => {
        expect(stepsSummary([])).toBe("");
        expect(
            stepsSummary([
                step("1", "Bash", { command: "pnpm build" }),
                step("2", "Bash", { command: "make" }),
                step("3", "Edit", { path: "a.ts" }),
                step("4", "Edit", { path: "b.ts" }),
                step("5", "Edit", { path: "a.ts" }),
                step("6", "Read", { path: "c.ts" }),
                { kind: "narration", text: "Looking." },
            ]),
        ).toBe("Read 1 file, changed 2 files, ran 2 commands");
    });
});

describe("new chat screen: narrow pane, working line and sender names", () => {
    // The chat body reports this width to the header's ResizeObserver; other observers stay quiet.
    let paneWidth = 1200;
    const bodies = new Set<{ target: Element; callback: ResizeObserverCallback }>();

    class PaneResizeObserver {
        private readonly callback: ResizeObserverCallback;
        public constructor(callback: ResizeObserverCallback) {
            this.callback = callback;
        }
        public observe(target: Element): void {
            if (!target.classList.contains("mj_ChatView_body")) return;
            bodies.add({ target, callback: this.callback });
            this.report(target);
        }
        public unobserve(): void {}
        public disconnect(): void {
            for (const body of bodies) if (body.callback === this.callback) bodies.delete(body);
        }
        private report(target: Element): void {
            this.callback(
                [{ target, contentRect: { width: paneWidth } } as unknown as ResizeObserverEntry],
                this as unknown as ResizeObserver,
            );
        }
    }

    // A phone is a pane and a window that are both narrow.
    const windowWidth = window.innerWidth;
    const setPane = (width: number, window_ = windowWidth): void => {
        paneWidth = width;
        Object.defineProperty(window, "innerWidth", { value: window_, configurable: true, writable: true });
    };

    beforeEach(() => {
        setPane(1200);
        Object.defineProperty(globalThis, "ResizeObserver", { value: PaneResizeObserver, configurable: true });
    });

    afterEach(() => {
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
        bodies.clear();
        Object.defineProperty(window, "innerWidth", { value: windowWidth, configurable: true, writable: true });
    });

    // The pane changes width while the chat is open.
    const resizeTo = async (width: number): Promise<void> => {
        setPane(width);
        await act(async () => {
            for (const body of bodies) {
                body.callback(
                    [{ target: body.target, contentRect: { width } } as unknown as ResizeObserverEntry],
                    {} as ResizeObserver,
                );
            }
            await new Promise((resolve) => setTimeout(resolve, 40));
        });
    };

    // Lets the header's measuring frame run.
    const settle = async (): Promise<void> => {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });
    };

    const STATUS = {
        model: "claude-opus-4",
        effort: "high",
        workdir: "/srv/app",
        context: { tokens: 50_000, window: 200_000, pct: 25 },
        limits: [{ id: "session", label: "5h", percent: 40 }],
    };

    const header = (): HTMLElement => container.querySelector<HTMLElement>(".mj_ChatHeader")!;
    const openMenu = async (): Promise<string[]> => {
        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Conversation actions"]')!.click(),
        );
        return [
            ...document.body.querySelectorAll(
                '.mj_ConversationMenu :is([role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"])',
            ),
        ].map((item) => item.textContent ?? "");
    };
    const pickMenuItem = async (name: string): Promise<void> => {
        await act(async () =>
            [
                ...document.body.querySelectorAll<HTMLButtonElement>(
                    '.mj_ConversationMenu :is([role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"])',
                ),
            ]
                .find((item) => item.textContent === name)!
                .click(),
        );
    };

    const toggleCoordinatorView = async (): Promise<void> => {
        await act(async () => header().querySelector<HTMLButtonElement>('[aria-label="Quiet view"]')!.click());
    };

    it("keeps the helper pills out of the header in Quiet, and the menu brings the list back", async () => {
        await lookOn();
        const helper = { ...CONVERSATION, id: "h1", title: "Review", parent_convo_id: CONVERSATION.id };
        const client = await render({
            conversations: [CONVERSATION, helper],
            userSettings: { notices: true, display_mode: "quiet" },
        });
        expect(container.querySelector(".mj_SubagentPill")).toBeNull();
        expect(await openMenu()).toContain("Helper sessions (1)");
        const helperItem = document.body.querySelector('[role="menuitemcheckbox"][aria-checked="false"]');
        expect(helperItem?.textContent).toBe("Helper sessions (1)");
        expect(helperItem?.querySelector("svg.mj_V6Icon_branch path")).not.toBeNull();
        await pickMenuItem("Helper sessions (1)");
        const pill = container.querySelector<HTMLButtonElement>(".mj_SubagentPill")!;
        await act(async () => pill.click());
        await settle();
        const paneHeader = container.querySelector(".mj_SubChatPane_header")!;
        expect(paneHeader.querySelector("h2")?.textContent).toBe("Review");
        expect(paneHeader.querySelector("h2 svg.mj_V6Icon_branch path")).not.toBeNull();
        await act(async () =>
            paneHeader.querySelector<HTMLButtonElement>('button[aria-label="Close subagent"]')!.click(),
        );
        // Standard and Developer keep the pills, and have no menu entry for them.
        await act(async () => patchState(client, { userSettings: { notices: true, display_mode: "standard" } }));
        expect(container.querySelector(".mj_SubagentPill")).not.toBeNull();
        expect(await openMenu()).not.toContain("Helper sessions (1)");
    });

    it("keeps the sibling switcher in a helper's own view in Quiet", async () => {
        await lookOn();
        const helper = { ...CONVERSATION, id: "h1", title: "Review", parent_convo_id: CONVERSATION.id };
        await render({
            conversations: [CONVERSATION, helper],
            selectedConversationId: helper.id,
            userSettings: { notices: true, display_mode: "quiet" },
        });
        expect(container.querySelector(".mj_SubagentPill")).not.toBeNull();
        expect(header().querySelector("svg.mj_V6Icon_branch path")).not.toBeNull();
    });

    it.each([
        ["ordinary", {}, true, false, true],
        ["coordinator", {}, true, true, false],
        ["child", { parent_convo_id: "parent" }, true, false, false],
        ["People", { system: "people", agent_device_id: null }, false, false, false],
        ["system", { system: "control" }, false, false, false],
        ["script post", { kind: "channel" }, false, false, false],
        ["agentless", { agent_device_id: null }, false, false, false],
        ["guest twin", {}, false, false, false],
    ] as const)(
        "gates sharing in the header and row menus: %s",
        async (_name, fields, inRoster, coordinator, eligible) => {
            setPane(1440, 1440);
            const client = await render({
                conversations: [{ ...CONVERSATION, ...fields }],
                coordinatorConvoId: coordinator ? CONVERSATION.id : undefined,
            });
            const candidates = jest.fn(async () => (inRoster ? [CONVERSATION.id] : []));
            client.sessionShareCandidates = candidates;
            await lookOn();
            await settle();
            if (container.querySelector('button[aria-label="Conversation actions"]')) {
                const items = await openMenu();
                expect(items.includes("Share")).toBe(eligible);
                expect(items.includes("Shared with")).toBe(eligible);
                await openMenu(); // Toggle the header menu closed.
            } else {
                expect(_name).toBe("child"); // The dedicated child header has no overflow menu.
            }
            const row = container.querySelector<HTMLButtonElement>(".mn_ChatRow");
            expect(row).not.toBeNull();
            await act(async () =>
                row!.dispatchEvent(
                    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
                ),
            );
            const rowItems = [...document.body.querySelectorAll('.mj_ConversationMenu [role="menuitem"]')].map(
                (item) => item.textContent,
            );
            expect(rowItems.length).toBeGreaterThan(0);
            expect(rowItems.includes("Share")).toBe(eligible);
            expect(rowItems.includes("Shared with")).toBe(eligible);
        },
    );

    it("keeps Find and ⋯ in a regular phone header and folds the other actions in priority order", async () => {
        setPane(390, 390);
        const client = await render({ sessionStatus: STATUS, inboxItems: [trackerItem()] });
        await lookOn();
        await settle();

        expect(
            [...header().querySelectorAll(".mj_HeaderControls button:not([hidden])")].map((button) =>
                button.getAttribute("aria-label"),
            ),
        ).toEqual(["Search in chat", "Conversation actions"]);
        expect(header().querySelector(".mj_UsageCluster")).toBeNull();
        const overflow = header().querySelector(".mj_HeaderOverflowTrigger");
        expect(overflow?.querySelector(".mj_TrackerNeedsYouBadge")?.textContent).toBe("1");
        expect(overflow?.getAttribute("aria-description")).toBe("Tasks and decisions, 1 need you");

        const items = await openMenu();
        expect(items.slice(0, 3)).toEqual(["Media", "Session status", "Tasks and decisions1"]);
        expect(items).toContain("Compact context");
        expect(document.body.querySelector(".mj_ConversationMenu")?.getAttribute("data-look")).toBe("new");
        expect(document.body.querySelector(".mj_ConversationMenu")?.parentElement).toBe(document.body);
        expect(document.body.querySelector(".mj_ConversationMenu > .mj_MenuSeparator + button")?.textContent).toBe(
            "Share",
        );

        // Compact sends the same command as the button.
        const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        const item = (name: string): HTMLButtonElement =>
            [...document.body.querySelectorAll<HTMLButtonElement>('.mj_ConversationMenu [role="menuitem"]')].find(
                (button) => button.textContent === name,
            )!;
        await act(async () => item("Compact context").click());
        expect(send).toHaveBeenCalledWith("/snap-compact", "c1");

        // Session status opens the same body-portalled modal as the avatar.
        await openMenu();
        await act(async () => item("Session status").click());
        const dialog = document.body.querySelector('[role="dialog"][aria-label="Session status"]')!;
        expect(dialog.parentElement).toBe(document.body);
        expect(dialog.querySelector(".mn_SessionStatusSheet .mn_UsagePanel")).not.toBeNull();
        expect(container.querySelector(".mn_SessionStatusSheet")).toBeNull();
        await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
        expect(document.activeElement).toBe(header().querySelector(".mj_HeaderOverflowTrigger"));

        // The folded Tasks entry opens the same pane as the inline button.
        const toggleTasks = jest.spyOn(client, "toggleChatTasks");
        await openMenu();
        await act(async () => item("Tasks and decisions1").click());
        expect(toggleTasks).toHaveBeenCalledWith(true);

        await openMenu();
        await act(async () => item("Media").click());
        expect(document.body.querySelector(".mn_SessionStatusSheet")).toBeNull();
        expect(document.body.querySelector('.mj_MediaBrowser[role="dialog"]')).not.toBeNull();
    });

    it.each(["session", "box"])(
        "hides the phone Session status entry when the only %s meter has reset",
        async (source) => {
            setPane(430, 430);
            const expired = {
                id: "week_all",
                label: "Week",
                percent: 40,
                resets_at: new Date(Date.now() - 60_000).toISOString(),
            };
            const status = (line: typeof expired): Partial<ClientState> =>
                source === "session"
                    ? { sessionStatus: { limits: [line] } }
                    : {
                          sessionStatus: {},
                          boxStatuses: { 7: { reported_at: Date.now(), limits: { as_of: Date.now(), lines: [line] } } },
                      };
            const client = await render(status(expired));
            await lookOn();
            await settle();

            expect(header().querySelector('[aria-label="Session status"]')).toBeNull();
            expect(await openMenu()).not.toContain("Session status");
            await openMenu();

            const current = { ...expired, resets_at: new Date(Date.now() + 60_000).toISOString() };
            await act(async () => patchState(client, status(current)));
            await settle();
            const inline = header().querySelector<HTMLButtonElement>('[aria-label="Session status"]:not([hidden])');
            if (inline) await act(async () => inline.click());
            else {
                expect(await openMenu()).toContain("Session status");
                await pickMenuItem("Session status");
            }
            const dialog = document.body.querySelector('[role="dialog"][aria-label="Session status"]')!;
            expect(dialog.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
        },
    );

    it("jumps from Quiet to Everything when the reader follows a link into a folded run", async () => {
        await lookOn();
        const events: JournalEvent[] = [
            ...EVENTS,
            {
                ...EVENTS[1],
                seq: 3,
                ts: T + 2000,
                payload: { body: "Routine reply", turn_causes: [{ kind: "routine" }] },
            },
            { ...EVENTS[1], seq: 4, ts: T + 3000, payload: { body: "Alert reply", turn_causes: [{ kind: "alert" }] } },
            {
                ...EVENTS[1],
                seq: 5,
                ts: T + 4000,
                payload: { body: "Your reply", turn_causes: [{ kind: "user_message", ref: "c1:1" }] },
            },
        ];
        const client = await render({ coordinatorConvoId: CONVERSATION.id, events });
        const fold = body().querySelector<HTMLDetailsElement>(".mj_SystemGroup")!;
        expect(fold.querySelector("summary")?.textContent).toContain("2 background events: 2 replies");
        expect(fold.open).toBe(false);
        expect(fold.querySelectorAll(".mj_QuietFoldLine")).toHaveLength(2);
        expect(fold.compareDocumentPosition(body().querySelector('[data-event-id="5"]')!)).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING,
        );
        await act(async () => {
            await client.focusMessage(CONVERSATION.id, 5);
        });
        expect(fold.isConnected).toBe(true);
        await act(async () => {
            await client.focusMessage(CONVERSATION.id, 4, "search");
        });
        // The jump is a per-session override: nothing is stored.
        expect(localStorage.getItem("matron.coordinatorAllEvents")).toBeNull();
        expect(fold.isConnected).toBe(false);
        const target = body().querySelector('[data-event-id="4"]');
        expect(target?.textContent).toContain("Alert reply");
        expect(target?.classList.contains("mj_EventTile_focused")).toBe(true);
        expect(client.getSnapshot().focusTarget).toBeUndefined();
    });

    it("previews background replies and notices around a visible attachment", async () => {
        await lookOn();
        const firstWords =
            "Release notes are ready for review. The changelog and installation guide have also been updated.";
        const tail = "Supercalifragilisticexpialidocious";
        const reply = `${firstWords}\n${tail}`;
        const longName = "x".repeat(160) + ".pdf";
        const events: JournalEvent[] = [
            ...EVENTS,
            { ...EVENTS[1], seq: 3, payload: { body: reply, turn_causes: [{ kind: "routine" }] } },
            {
                ...EVENTS[1],
                seq: 4,
                type: "file",
                payload: { blob_ref: "release-notes", filename: longName, turn_causes: [{ kind: "routine" }] },
            },
            {
                ...EVENTS[1],
                seq: 5,
                payload: {
                    notice: { kind: "error", summary: "Bash failed", failed: true },
                    body: "Bash failed\nThe command returned an error.",
                },
            },
        ];
        setPane(390, 390);
        await render({ coordinatorConvoId: CONVERSATION.id, events });
        const folds = [...body().querySelectorAll<HTMLDetailsElement>(".mj_QuietFold")];
        const file = body().querySelector('[data-event-id="4"]')!;
        expect(folds).toHaveLength(2);
        expect(file.textContent).toContain(longName);
        expect(folds[0].compareDocumentPosition(file)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(file.compareDocumentPosition(folds[1])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        await act(async () => folds.forEach((fold) => fold.querySelector("summary")!.click()));
        expect(folds.every((fold) => fold.open)).toBe(true);
        const entries = folds.flatMap((fold) => [
            ...fold.querySelectorAll<HTMLButtonElement>("button.mj_QuietFoldEntry"),
        ]);
        const previews = () => entries.map((entry) => entry.querySelector(".mj_QuietFoldPreview")?.textContent);
        const expanded = () => entries.map((entry) => entry.getAttribute("aria-expanded"));
        const full = (index: number) =>
            entries[index].parentElement!.querySelector<HTMLDivElement>(".mj_QuietFoldEntry_body")!;
        expect(previews()).toEqual(["Release notes are ready for review. The…", "Command failed · retried"]);
        setPane(1200, 1200);
        await act(async () => window.dispatchEvent(new Event("resize")));
        expect(previews()[0]).toBe(`${firstWords}…`);
        expect(expanded()).toEqual(["false", "false"]);
        expect(entries.map((_, index) => full(index).textContent)).toEqual(["", ""]);
        await act(async () => entries[0].querySelector("time")!.click());
        expect(expanded()).toEqual(["true", "false"]);
        expect(full(0).hidden).toBe(false);
        expect(full(0).textContent).toBe(reply);
        await act(async () => {
            entries[0].click();
            entries[1].click();
        });
        expect(expanded()).toEqual(["false", "true"]);
        expect(full(0).hidden).toBe(true);
        expect(full(0).textContent).toBe("");
        expect(full(1).textContent).toBe(events[4].payload.body);
    });

    it("keeps a user image between two Coordinator background folds in Quiet", async () => {
        await lookOn();
        const before: JournalEvent = {
            ...EVENTS[1],
            payload: { body: "Routine reply", turn_causes: [{ kind: "routine" }] },
        };
        const image: JournalEvent = {
            ...EVENTS[0],
            seq: 3,
            ts: T + 2000,
            sender: "user:op",
            type: "image",
            payload: { blob_ref: "image-3", filename: "upload.png" },
        };
        const after: JournalEvent = {
            ...before,
            seq: 4,
            ts: T + 3000,
            payload: { body: "Alert reply", turn_causes: [{ kind: "alert" }] },
        };
        await render({ coordinatorConvoId: CONVERSATION.id, events: [before, image, after] });

        const rows = [...body().querySelectorAll('.mj_QuietFold, [data-event-id="3"]')];
        expect(
            rows.map((row) => row.querySelector("summary > span")?.textContent ?? row.getAttribute("data-event-id")),
        ).toEqual(["1 background event: 1 reply", "3", "1 background event: 1 reply"]);
        expect(rows[1].querySelector(".mn_MediaCard")).not.toBeNull();
    });

    it("shows a routine-started briefing in full in Quiet, folds its background reply and omits tool runs", async () => {
        await lookOn();
        const routine = { turn_causes: [{ kind: "routine" }] };
        const briefingBody = [
            "## Morning briefing",
            "",
            "- Release checklist: two items left, both waiting on review.",
            "- Billing migration: the dry run passed; the cut-over is booked for Thursday.",
            "- Nothing needs you before noon.",
        ].join("\n");
        const events: JournalEvent[] = [
            ...EVENTS,
            {
                ...EVENTS[1],
                seq: 3,
                ts: T + 2000,
                type: "tool_output",
                payload: { ...routine, command: "git status", output: "clean" },
            },
            { ...EVENTS[1], seq: 4, ts: T + 3000, payload: { ...routine, body: "Routine reply" } },
            {
                ...EVENTS[1],
                seq: 5,
                ts: T + 4000,
                payload: { ...routine, body: briefingBody, briefing_id: "b1" },
            },
            {
                ...EVENTS[1],
                seq: 6,
                ts: T + 5000,
                type: "tool_output",
                payload: { ...routine, command: "ls", output: "" },
            },
        ];
        await render({
            coordinatorConvoId: CONVERSATION.id,
            events,
            userSettings: { notices: true, display_mode: "quiet" },
        });
        const briefing = body().querySelector<HTMLElement>('[data-event-id="5"]');
        expect(briefing).not.toBeNull();
        expect(briefing!.closest(".mj_SystemGroup")).toBeNull();
        expect(briefing!.querySelector(".mj_BriefingBadge")).not.toBeNull();
        for (const line of [
            "Morning briefing",
            "Release checklist: two items left, both waiting on review.",
            "Billing migration: the dry run passed; the cut-over is booked for Thursday.",
            "Nothing needs you before noon.",
        ])
            expect(briefing!.textContent).toContain(line);
        const folds = [...body().querySelectorAll<HTMLDetailsElement>(".mj_SystemGroup")];
        expect(folds).toHaveLength(1);
        expect(folds[0].querySelector("summary")?.textContent).toContain("1 background event: 1 reply");
        expect(folds[0].textContent).toContain("Routine reply");
        expect(folds[0].open).toBe(false);
        expect(body().querySelector('[data-event-id="3"], [data-event-id="6"]')).toBeNull();
    });

    it.each([
        ["quiet", true],
        ["standard", false],
        ["developer", false],
    ] as const)("opens the Coordinator in the quiet view only in %s mode: %s", async (mode, quiet) => {
        await lookOn();
        const events: JournalEvent[] = [
            ...EVENTS,
            {
                ...EVENTS[1],
                seq: 3,
                ts: T + 2000,
                payload: { body: "Routine reply", turn_causes: [{ kind: "routine" }] },
            },
        ];
        await render({
            coordinatorConvoId: CONVERSATION.id,
            events,
            userSettings: { notices: true, display_mode: mode },
        });
        expect(body().querySelector(".mj_QuietFoldLine") !== null).toBe(quiet);
        expect(body().textContent).toContain("Routine reply");
    });

    it("lets the header switch override the mode's start view for the session, and a new mode resets it", async () => {
        await lookOn();
        const events: JournalEvent[] = [
            ...EVENTS,
            {
                ...EVENTS[1],
                seq: 3,
                ts: T + 2000,
                payload: { body: "Routine reply", turn_causes: [{ kind: "routine" }] },
            },
        ];
        const client = await render({
            coordinatorConvoId: CONVERSATION.id,
            events,
            userSettings: { notices: true, display_mode: "standard" },
        });
        expect(body().querySelector(".mj_QuietFoldLine")).toBeNull();
        await toggleCoordinatorView();
        expect(body().querySelector(".mj_QuietFoldLine")).not.toBeNull();
        await act(async () => patchState(client, { userSettings: { notices: true, display_mode: "developer" } }));
        expect(body().querySelector(".mj_QuietFoldLine")).toBeNull();
    });

    it.each(["chat", "Coordinator", "agent room", "people room", "standard", "developer"] as const)(
        "keeps queue controls while pending and hides delivery only in Quiet (%s)",
        async (view) => {
            await lookOn();
            const card: JournalEvent = {
                ...EVENTS[1],
                seq: 3,
                ts: T + 2000,
                type: "prompt",
                payload: {
                    kind: "queued_release",
                    prompt_id: "pr_1",
                    items: [{ id: "pr_1::0", text: "Please check the changelog." }],
                    actions: [
                        { id: "send", label: "Send now", intent: "primary" },
                        { id: "cancel", label: "Cancel", intent: "neutral" },
                    ],
                },
            };
            const tap: JournalEvent = {
                ...EVENTS[0],
                seq: 4,
                ts: T + 3000,
                type: "prompt_reply",
                payload: { target_seq: card.seq, choice: "send" },
            };
            const release: JournalEvent = {
                ...card,
                seq: 5,
                ts: T + 4000,
                type: "prompt_reply",
                payload: { kind: "queued_release", action: "send", released: ["pr_1::0"] },
            };
            const person: JournalEvent = {
                ...EVENTS[1],
                seq: 6,
                ts: T + 5000,
                sender: "person:bob@peer.example",
                payload: { body: "Hello." },
            };
            const events = (...replies: JournalEvent[]) => [
                ...EVENTS,
                card,
                ...replies,
                ...(view === "people room" ? [person] : []),
            ];
            const client = await render({
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                conversations:
                    view === "agent room" ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] : [CONVERSATION],
                userSettings:
                    view === "standard" || view === "developer" ? { notices: true, display_mode: view } : undefined,
                events: events(),
            });
            const row = () => body().querySelector(`[data-event-id="${card.seq}"]`);
            const controls = () =>
                [...(row()?.querySelectorAll(".mj_QueuedReleaseCard button") ?? [])].map(
                    (button) => button.textContent,
                );
            expect(controls()).toEqual(["Send now", "Cancel"]);
            expect(row()?.textContent).toContain("Please check the changelog.");

            const replies = view === "Coordinator" ? [] : [tap];
            if (replies.length) {
                await act(async () => patchState(client, { events: events(...replies) }));
                expect(controls()).toEqual(["Send now", "Cancel"]);
            }

            await act(async () => patchState(client, { events: events(...replies, release) }));
            if (view === "chat" || view === "Coordinator") {
                expect(row()).toBeNull();
                expect(body().textContent).not.toContain("Please check the changelog.");
            } else {
                expect(row()?.querySelector(".mj_Answered")?.textContent).toBe("Sent");
            }
            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expect(row()?.querySelector(".mj_Answered")?.textContent).toBe("Sent");
            }
        },
    );

    it.each(["chat", "Coordinator", "agent room", "people room", "standard", "developer"] as const)(
        "keeps a sending reminder live and folds a terminal reminder where Quiet applies (%s)",
        async (view) => {
            await lookOn();
            const reminder: JournalEvent = {
                ...EVENTS[1],
                seq: 3,
                ts: T + 2000,
                type: "prompt",
                payload: {
                    prompt_id: "timer_5_1700",
                    question: '⏰ The agent set itself reminder #5 — in 10 min (at 3pm): "Check the release".',
                    options: [
                        { id: "timer-send-5", label: "📤 Send now", value: "timer:send:5" },
                        { id: "timer-cancel-5", label: "🚫 Cancel timer", value: "timer:cancel:5" },
                    ],
                },
            };
            const sending: JournalEvent = {
                ...EVENTS[1],
                seq: 4,
                ts: T + 3000,
                payload: {
                    body: '⏰ Timer #5: sending "Check the release"',
                    notice: {
                        kind: "reminder",
                        summary: 'Timer #5: sending "Check the release"',
                        reminder_ids: [5],
                        reminder_event: "sending",
                        reminder_repeats: false,
                    },
                },
            };
            const terminal: JournalEvent = {
                ...EVENTS[1],
                seq: 5,
                ts: T + 4000,
                payload: {
                    body: "Reminder status updated",
                    notice: {
                        kind: "reminder",
                        summary: "Reminder status updated",
                        reminder_ids: [5],
                        reminder_event: "cancelled",
                    },
                },
            };
            const otherPerson: JournalEvent = {
                ...EVENTS[1],
                seq: 6,
                ts: T + 5000,
                sender: "person:bob@peer.example",
                payload: { body: "Thanks for the reminder." },
            };
            const extra = view === "people room" ? [otherPerson] : [];
            const client = await render({
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                conversations:
                    view === "agent room" ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] : [CONVERSATION],
                userSettings:
                    view === "standard" || view === "developer" ? { notices: true, display_mode: view } : undefined,
                events: [...EVENTS, reminder, ...extra],
            });
            const controls = () =>
                [...body().querySelectorAll(".mj_PromptCard button")].map((button) => button.textContent);
            expect(controls()).toEqual(["📤 Send now", "🚫 Cancel timer"]);
            await act(async () => patchState(client, { events: [...EVENTS, reminder, sending, ...extra] }));
            expect(controls()).toEqual(["📤 Send now", "🚫 Cancel timer"]);
            await act(async () => patchState(client, { events: [...EVENTS, reminder, sending, terminal, ...extra] }));
            if (view !== "chat" && view !== "Coordinator") {
                expect(controls()).toEqual(["📤 Send now", "🚫 Cancel timer"]);
                expect(body().querySelector(".mj_QuietFold")).toBeNull();
                if (view === "standard" || view === "developer")
                    expect(body().querySelector('[data-event-id="5"]')?.textContent).toContain(
                        "Reminder status updated",
                    );
                else expect(body().querySelector('[data-event-id="5"]')).toBeNull();
            } else {
                expect(body().querySelector(".mj_PromptCard")).toBeNull();
                const fold = body().querySelector<HTMLDetailsElement>(".mj_QuietFold");
                expect(fold?.open).toBe(false);
                const entry = fold?.querySelector<HTMLButtonElement>('[data-event-id="3"] .mj_QuietFoldEntry');
                expect(entry?.querySelector(".mj_QuietFoldPreview")?.textContent).toBe("Reminder: Check the release");
                await act(async () => {
                    fold!.querySelector("summary")!.click();
                    entry!.click();
                });
                expect(entry?.getAttribute("aria-expanded")).toBe("true");
                expect(entry?.parentElement?.querySelector(".mj_QuietFoldEntry_text")?.textContent).toBe(
                    reminder.payload.question,
                );
                expect(fold?.querySelector('[data-event-id="3"] time')?.getAttribute("datetime")).toBe(
                    new Date(reminder.ts).toISOString(),
                );
            }
            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expect(controls()).toEqual(["📤 Send now", "🚫 Cancel timer"]);
                expect(body().querySelector(".mj_QuietFold")).toBeNull();
            }
        },
    );

    it("shows a terminal failure on the reminder card in Quiet", async () => {
        await lookOn();
        const reminder: JournalEvent = {
            ...EVENTS[1],
            seq: 3,
            type: "prompt",
            payload: {
                prompt_id: "timer_5_1700",
                question: 'The agent set itself reminder #5: "Check the release".',
                options: [{ id: "timer-send-5", label: "Send now", value: "timer:send:5" }],
            },
        };
        const message = "Timer #5 could not resume this conversation";
        const failed: JournalEvent = {
            ...EVENTS[1],
            seq: 4,
            payload: {
                body: message,
                notice: {
                    kind: "reminder",
                    summary: message,
                    reminder_ids: [5],
                    reminder_event: "failed",
                    reminder_repeats: false,
                    failed: true,
                },
            },
        };
        await render({ events: [...EVENTS, reminder, failed] });
        const card = body().querySelector('[data-event-id="3"] .mj_PromptCard');
        expect(card?.querySelector('[role="alert"]')?.textContent).toContain(message);
        expect(card?.querySelector("button")).toBeNull();
    });

    it.each(["chat", "Coordinator"] as const)(
        "folds bridge permission prompts and replies in %s Quiet",
        async (view) => {
            await lookOn();
            const tool = "mcp__claude_ai_Work_Calendar__list_calendars";
            const question = `🔐 Permission: Assistant wants to run ${tool}\n{"pageSize":1}`;
            const at = (seq: number, type: string, payload: JournalEvent["payload"]): JournalEvent => ({
                ...EVENTS[1],
                seq,
                ts: T + seq * 1000,
                type,
                payload,
            });
            const options = (id: string) => [
                { label: "Allow once", value: `perm:${id}:allow` },
                { label: "Always allow (session)", value: `perm:${id}:always` },
                { label: "Deny", value: `perm:${id}:deny` },
            ];
            const ask = at(3, "prompt", { question, options: options("01234567-89ab-cdef-0123-456789abcdef") });
            const command = 'printf "%s\\n" "example"';
            const bashQuestion = `Your assistant wants to run a command.\n\nDetails:\nBash\n${command}`;
            const bash = at(4, "prompt", {
                question: bashQuestion,
                options: options("01234567-89ab-cdef-0123-456789abcdee"),
                permission: { tool: "Bash", input: command },
            });
            const events = [...EVENTS, ask, bash];
            const client = await render({
                events,
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
            });
            const row = (seq: number) => body().querySelector(`[data-event-id="${seq}"]`);
            const card = (seq: number) => row(seq)?.querySelector(".mj_PromptCard");
            const title = (seq: number) => card(seq)?.querySelector(".mj_PromptQuestion")?.textContent;
            const fold = () => body().querySelector<HTMLDetailsElement>(".mj_QuietFold");
            expect(title(3)).toBe("Allow Work Calendar (list calendars)?");
            expect(title(4)).toBe("Allow a command?");
            expect(card(4)?.querySelector("pre")?.textContent).toBe(command);
            const details = card(3)!.querySelector("details")!;
            expect(details.open).toBe(false);
            expect(details.querySelector("summary")?.textContent).toBe("Details");
            await act(async () => details.querySelector("summary")!.click());
            expect(details.open).toBe(true);
            expect(details.querySelector("pre")?.textContent).toBe(question);
            expect(card(4)?.querySelector("details")?.open).toBe(false);
            const buttons = [...card(3)!.querySelectorAll("button")];
            const choices = options("01234567-89ab-cdef-0123-456789abcdef");
            expect(buttons.map((button) => button.textContent)).toEqual(choices.map((option) => option.label));
            const send = jest.spyOn(client, "sendPromptReply").mockReturnValue(true);
            await act(async () => buttons[1].click());
            expect(send).toHaveBeenCalledWith(3, choices[1].value, undefined, "c1");

            const choice = {
                ...at(5, "prompt_reply", { target_seq: 3, choice: choices[1].value }),
                sender: EVENTS[0].sender,
            };
            const reply = at(6, "text", { body: `Allowed for this session: ${tool}` });
            const denied = at(7, "text", {
                body: "Denied: Bash",
                notice: { kind: "permission", permission_event: "answered", verdict: "deny", tool: "Bash" },
            });
            await act(async () => patchState(client, { events: [...events, choice, reply, denied] }));
            expect(row(5)).toBeNull();
            expect(body().querySelector(".mj_Answered")).toBeNull();
            const entries = () => [...body().querySelectorAll<HTMLButtonElement>(".mj_QuietFoldEntry")];
            expect(entries().map((entry) => entry.querySelector(".mj_QuietFoldPreview")?.textContent)).toEqual([
                "Allowed Work Calendar",
                "Denied a command",
            ]);
            const entry = entries()[0];
            await act(async () => {
                fold()!.querySelector("summary")!.click();
                entry.click();
            });
            expect(entry.parentElement?.querySelector(".mj_QuietFoldEntry_text")?.textContent).toBe(question);

            const expectFull = () => {
                expect(fold()).toBeNull();
                expect(title(3)).toBe(question);
                expect(title(4)).toBe(bashQuestion);
                expect(card(3)?.querySelector(".mj_Answered")?.textContent).toBe("Answered");
                expect(row(6)?.textContent).toContain(reply.payload.body);
                expect(row(7)?.textContent).toContain(denied.payload.body);
            };
            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expectFull();
            }
            for (const mode of ["standard", "developer"] as const) {
                await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
                expectFull();
            }
        },
    );

    it.each(["chat", "Coordinator", "agent room", "people room"] as const)(
        "keeps pending permission cards and folds confirmed Allow and Deny where Quiet applies (%s)",
        async (view) => {
            await lookOn();
            const permission = (seq: number, description: string): JournalEvent => ({
                ...EVENTS[1],
                seq,
                ts: T + seq * 1000,
                type: "permission_request",
                payload: { description },
            });
            const allow = permission(3, "Read release notes");
            const deny = permission(4, "Update the changelog");
            const replies = [allow, deny].map((request, index): JournalEvent => ({
                ...EVENTS[0],
                seq: 6 + index,
                ts: T + (6 + index) * 1000,
                type: "prompt_reply",
                payload: { target_seq: request.seq, choice: index === 0 ? "Allow" : "Deny" },
            }));
            const events = [...EVENTS, allow, deny];
            if (view === "people room") {
                events.push({
                    ...EVENTS[1],
                    seq: 5,
                    ts: T + 5000,
                    sender: "person:bob@peer.example",
                    payload: { body: "Checking the release." },
                });
            }
            const client = await render({
                events,
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                conversations:
                    view === "agent room" ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] : [CONVERSATION],
            });
            const cards = () => [...body().querySelectorAll(".mj_PromptCard_permission")];
            const fold = () => body().querySelector<HTMLDetailsElement>(".mj_QuietFold");
            const expectFullCards = () => {
                expect(cards().map((card) => card.querySelector(".mj_Answered")?.textContent)).toEqual([
                    "Allowed",
                    "Denied",
                ]);
                expect(fold()).toBeNull();
            };
            expect(cards()).toHaveLength(2);
            for (const card of cards()) {
                expect([...card.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
                    "Allow",
                    "Deny",
                ]);
            }
            const send = jest.spyOn(client, "sendPromptReply").mockReturnValue(true);
            await act(async () => cards()[0].querySelector("button")!.click());
            expect(send).toHaveBeenCalledWith(allow.seq, "Allow", undefined, allow.convo_id);
            expect(cards()[0].textContent).toContain("Sending…");
            expect(fold()).toBeNull();

            await act(async () => patchState(client, { events: [...events, ...replies] }));
            if (view === "agent room" || view === "people room") {
                expectFullCards();
                return;
            }
            expect(cards()).toHaveLength(0);
            const disclosure = fold()!;
            expect(disclosure.open).toBe(false);
            const summary = disclosure.querySelector("summary")!;
            expect(summary.textContent).toContain("2 background events: 2 requests");
            await act(async () => summary.click());
            expect(disclosure.open).toBe(true);
            const lines = [...disclosure.querySelectorAll(".mj_QuietFoldLine")];
            expect(lines.map((line) => line.querySelector(".mj_QuietFoldPreview")?.textContent)).toEqual([
                "Allowed a permission request: Read release notes",
                "Denied a permission request: Update the changelog",
            ]);
            expect(lines.map((line) => line.querySelector("time")?.dateTime)).toEqual(
                [allow, deny].map((request) => new Date(request.ts).toISOString()),
            );
            expect(lines.map((line) => line.querySelector("time")?.textContent)).toEqual(
                [allow, deny].map((request) => formatClockTime(request.ts)),
            );
            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expectFullCards();
            }
            for (const mode of ["standard", "developer"] as const) {
                await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
                expectFullCards();
            }
        },
    );

    it("keeps the latest item update in Quiet and uses the message clock in its disclosure", async () => {
        await lookOn();
        const ts = new Date(2026, 5, 10, 13, 27).getTime();
        const item = trackerItem({ awaiting: "user" });
        const comment = trackerComment({ author: "agent", body: "The notes are ready to review." });
        const reopened: JournalEvent = {
            seq: 1,
            ts,
            convo_id: CONVERSATION.id,
            sender: "agent:alice",
            type: "item",
            payload: { action: "reopened", num: item.num, item_id: item.id, title: item.title, awaiting: "user" },
        };
        const latest: JournalEvent = {
            ...reopened,
            seq: 2,
            ts: ts + 30_000,
            payload: { ...reopened.payload, action: "commented", comment },
        };
        const client = await render({ events: [reopened, latest], coordinatorConvoId: CONVERSATION.id }, (client) =>
            jest.spyOn(client, "readItem").mockResolvedValue({ item, comments: [comment] }),
        );
        const cards = () => [...body().querySelectorAll(".mj_ReplyCard")];
        const fold = body().querySelector(".mj_QuietFold")!;
        expect(cards()).toHaveLength(1);
        expect(cards()[0].querySelector(".mj_ReplyCard_body")?.textContent).toBe(comment.body);
        expect(cards()[0].textContent).toContain("Needs you");
        expect(fold.querySelector("summary")?.textContent).toContain("1 background event: 1 item reply");
        expect(fold.querySelector("summary time")?.textContent).toBe(formatClockTime(ts));
        await act(async () => patchState(client, { userSettings: { notices: false, display_mode: "standard" } }));
        expect(cards()).toHaveLength(2);
        expect(body().querySelector(".mj_QuietFold")).toBeNull();
    });

    it.each(["chat", "Coordinator", "agent room", "people room"] as const)(
        "groups tracker reply cards where Quiet applies (%s)",
        async (view) => {
            await lookOn();
            const item = (seq: number, payload: JournalEvent["payload"]): JournalEvent => ({
                ...EVENTS[1],
                seq,
                ts: T + seq * 1000,
                sender: "journal",
                type: "item",
                payload: {
                    num: seq,
                    title: "Release checklist",
                    action: "commented",
                    by: "agent",
                    ...payload,
                },
            });
            const agent = item(3, { comment: { body: "Draft ready" } });
            const closed = item(4, { action: "closed", comment: { body: "Published" } });
            const ownReply = trackerComment({
                body: "Thanks",
                attachments: [{ blob_ref: "file-5", name: "notes.txt", mime: "text/plain", size: 12 }],
            });
            const user = item(5, { by: "user", comment: { id: ownReply.id, body: ownReply.body } });
            const waiting = item(6, { awaiting: "user", comment: { body: "Which title should I use?" } });
            const events = [...EVENTS, agent, closed, user, waiting];
            if (view === "people room") {
                events.push({ ...EVENTS[0], seq: 7, ts: T + 7000, sender: "person:bob@peer.example" });
            }
            const client = await render(
                {
                    events,
                    coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                    conversations:
                        view === "agent room"
                            ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }]
                            : [CONVERSATION],
                },
                (client) =>
                    jest.spyOn(client, "readItem").mockImplementation(async (num) => ({
                        item: trackerItem({
                            num,
                            awaiting: num === 6 ? "user" : null,
                            state: num === 4 ? "closed" : "open",
                        }),
                        comments: num === user.seq ? [ownReply] : [],
                    })),
            );
            const fold = () => body().querySelector<HTMLDetailsElement>(".mj_QuietFold");
            const expectFullCards = () => {
                expect(fold()).toBeNull();
                expect(body().querySelectorAll(".mj_ReplyCard")).toHaveLength(4);
            };
            if (view === "agent room" || view === "people room") {
                expect(fold()).toBeNull();
                expect(body().querySelectorAll(".mj_ReplyCard")).toHaveLength(1);
                expect(body().querySelector(".mj_ReplyCard")?.textContent).toContain("Published");
                return;
            }
            const disclosure = fold()!;
            expect(disclosure.open).toBe(false);
            const summary = disclosure.querySelector("summary")!;
            expect(summary.textContent).toContain("2 background events: 2 item replies");
            const userCard = body().querySelector(`.mj_ReplyCard a[href="matron://item/${user.seq}"]`);
            expect(userCard?.closest(".mj_ReplyCard_answered")?.textContent).toContain("Replied");
            const userReply = userCard?.closest(".mj_ReplyCard");
            expect(userReply?.textContent).toContain("Thanks");
            expect(userReply?.textContent).toContain("notes.txt");
            expect(userCard?.closest(".mj_QuietFold")).toBeNull();
            const waitingCard = body().querySelector(`.mj_ReplyCard a[href="matron://item/${waiting.seq}"]`);
            expect(waitingCard?.closest(".mj_ReplyCard")?.querySelector(".mj_ReplyCard_body")?.textContent).toBe(
                "Which title should I use?",
            );
            await act(async () => {
                summary.click();
                disclosure.dispatchEvent(new Event("toggle"));
            });
            expect(disclosure.open).toBe(true);
            const entries = [...disclosure.querySelectorAll<HTMLButtonElement>(".mj_QuietFoldEntry")];
            expect(entries.map((entry) => entry.querySelector(".mj_QuietFoldPreview")?.textContent)).toEqual([
                "#3 Release checklist",
                "#4 Release checklist",
            ]);
            expect(entries.every((entry) => entry.getAttribute("aria-expanded") === "false")).toBe(true);
            await act(async () => entries.forEach((entry) => entry.click()));
            expect([...disclosure.querySelectorAll(".mj_ReplyCard_body")].map((card) => card.textContent)).toEqual([
                "Draft ready",
                "Published",
            ]);
            expect(
                [...disclosure.querySelectorAll<HTMLTimeElement>(".mj_QuietFoldHead > time")].map(
                    (time) => time.dateTime,
                ),
            ).toEqual([agent, closed].map((event) => new Date(event.ts).toISOString()));
            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expectFullCards();
                await toggleCoordinatorView();
            }
            for (const mode of ["standard", "developer"] as const) {
                await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
                expectFullCards();
            }
        },
    );

    it.each(["chat", "Coordinator", "agent room", "people room"] as const)(
        "shows saved memories as plain lines inside the Quiet disclosure (%s)",
        async (view) => {
            await lookOn();
            const memory = (seq: number, payload: JournalEvent["payload"]): JournalEvent => ({
                ...EVENTS[1],
                seq,
                ts: T + seq * 1000,
                sender: "journal",
                type: "memory",
                payload: { action: "saved", created: true, ...payload },
            });
            const saved = memory(3, { name: "checklist", description: "Check links.\nCheck dates." });
            const named = memory(4, { name: "release notes", description: "  " });
            const privateMemory = memory(5, {});
            const waiting = memory(6, { name: "waiting", awaiting: "user" });
            const deleted = memory(7, { name: "deleted", action: "deleted" });
            const events = [...EVENTS, saved, named, privateMemory, waiting, deleted];
            if (view === "people room") {
                events.push({ ...EVENTS[0], seq: 8, ts: T + 8000, sender: "person:bob@peer.example" });
            }
            const client = await render({
                events,
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                conversations:
                    view === "agent room" ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] : [CONVERSATION],
            });
            const expectFullNotice = () => {
                expect(body().querySelector('[data-event-id="3"] .mj_TrackerMemoryNotice')?.textContent).toContain(
                    "Saved a memory · checklist — Check links. Check dates.",
                );
                expect(body().textContent).not.toContain("Memory saved: Check links.");
            };
            if (view === "agent room" || view === "people room") {
                expect(body().querySelector('[data-event-id="3"]')).toBeNull();
                expect(body().querySelector(".mj_QuietFold")).toBeNull();
                return;
            }
            const disclosure = body().querySelector<HTMLDetailsElement>(".mj_QuietFold")!;
            expect(disclosure.open).toBe(false);
            const summary = disclosure.querySelector("summary")!;
            expect(summary.textContent).toContain("3 background events");
            await act(async () => summary.click());
            expect(disclosure.open).toBe(true);
            const lines = [...disclosure.querySelectorAll(".mj_QuietFoldLine")];
            expect(lines.map((line) => line.querySelector(".mj_QuietFoldPreview")?.textContent)).toEqual([
                "Memory saved: Check links. Check dates.",
                "Memory saved: release notes",
                "Memory saved",
            ]);
            expect(lines.map((line) => line.querySelector("time")?.dateTime)).toEqual(
                [saved, named, privateMemory].map((event) => new Date(event.ts).toISOString()),
            );
            expect(disclosure.querySelector("button:not(.mj_QuietFoldEntry)")).toBeNull();
            expect(body().querySelector('[data-event-id="6"] .mj_TrackerMemoryNotice')?.textContent).toContain(
                "Saved a memory · waiting",
            );
            expect(body().textContent).not.toContain("Memory saved: deleted");

            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expectFullNotice();
            }
            for (const mode of ["standard", "developer"] as const) {
                await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
                expectFullNotice();
            }
        },
    );

    it("groups approved asks and resolved requests in an ordinary Quiet chat and keeps Open", async () => {
        await lookOn();
        const at = (seq: number, type: string, payload: JournalEvent["payload"]): JournalEvent => ({
            ...EVENTS[1],
            seq,
            ts: T + seq * 1000,
            type,
            payload,
        });
        const spawn = (requestId: string, topic: string) => ({
            kind: "agent_spawn",
            request_id: requestId,
            task: topic,
            topic,
        });
        const events = [
            ...EVENTS,
            at(3, "permission_request", spawn("spawn-1", "Release notes")),
            at(4, "spawn_outcome", { request_id: "spawn-1", outcome: "started", room_id: "new-chat" }),
            at(5, "permission_request", {
                kind: "agent_chat",
                request: "invite",
                room_id: "planning-room",
                from_device_id: 8,
                target_device_id: 7,
                from_name: "Bob",
                topic: "Planning",
                justification: "Compare the two release schedules.",
            }),
            at(6, "consent_decision", {
                kind: "chat",
                decision: "approve",
                room_id: "planning-room",
                target_device_id: 7,
            }),
            at(7, "consent_decision", { kind: "spawn", decision: "decline", request_id: "earlier-spawn" }),
            at(8, "permission_request", spawn("spawn-2", "Review the release")),
        ];
        const client = await render({ events });
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const fold = body().querySelector<HTMLDetailsElement>(".mj_QuietFold")!;
        expect(fold.querySelector("summary")?.textContent).toContain(
            "3 background events: 1 session start, 2 requests",
        );
        expect(fold.open).toBe(false);
        expect(fold.textContent).toContain("Approved a chat request from Bob: Planning");
        expect(fold.textContent).toContain("Coordinator declined the spawn request");
        expect(body().querySelector('[data-event-id="8"]')?.textContent).toContain("Review the release");
        expect(body().querySelector('[data-event-id="8"]')?.textContent).toContain("Approve");
        await act(async () => client.focusMessage(CONVERSATION.id, 5));
        expect(fold.open).toBe(true);
        const invite = fold.querySelector<HTMLButtonElement>('[data-event-id="5"] .mj_QuietFoldEntry')!;
        expect(invite.getAttribute("aria-expanded")).toBe("true");
        expect(invite.parentElement?.querySelector(".mj_QuietFoldEntry_text")?.textContent).toContain(
            "Why: Compare the two release schedules.",
        );
        const open = fold.querySelector<HTMLButtonElement>('[data-event-id="3"] .mj_TextButton')!;
        expect(open.textContent).toBe("Open");
        await act(async () => open.click());
        expect(select).toHaveBeenCalledWith("new-chat", { suppressNotFound: true });

        for (const mode of ["standard", "developer"] as const) {
            await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
            expect(body().querySelector(".mj_QuietFold")).toBeNull();
            expect(body().querySelector('[data-event-id="3"]')?.textContent).toContain("Started");
            const request = body().querySelector('[data-event-id="5"]')!;
            expect(request.textContent).toContain("Approved");
            expect(request.querySelectorAll(".mj_SystemCard_icon svg path")).toHaveLength(2);
        }
    });

    it("opens the matching entry when search jumps into an ordinary Quiet disclosure", async () => {
        await lookOn();
        const memory: JournalEvent = {
            ...EVENTS[1],
            seq: 3,
            type: "memory",
            payload: {
                action: "saved",
                description: "Check the release notes. ".repeat(8) + "Hidden search phrase",
            },
        };
        const client = await render({ events: [...EVENTS, memory] });
        const fold = body().querySelector<HTMLDetailsElement>(".mj_QuietFold")!;
        const entry = fold.querySelector<HTMLButtonElement>(".mj_QuietFoldEntry")!;
        expect(entry.querySelector(".mj_QuietFoldPreview")?.textContent).not.toContain("Hidden search phrase");
        expect(entry.getAttribute("aria-expanded")).toBe("false");
        await act(async () => client.focusMessage(CONVERSATION.id, memory.seq, "search"));
        expect(fold.open).toBe(true);
        expect(entry.getAttribute("aria-expanded")).toBe("true");
        expect(entry.parentElement?.querySelector(".mj_QuietFoldEntry_text")?.textContent).toContain(
            "Hidden search phrase",
        );
    });

    it("keeps reply buttons after a contributor replies and folds after the local answer", async () => {
        await lookOn();
        const question = trackerComment({ author: "agent", body: "Ready to publish?", actions: ["Publish"] });
        const contributor = trackerComment({ id: "peer", contributor: { name: "Bob", via: "user" } });
        const local = trackerComment({ id: "local", body: "Yes, publish it." });
        const item = trackerItem({ awaiting: null });
        const marker: JournalEvent = {
            ...EVENTS[1],
            seq: 3,
            type: "item",
            payload: {
                action: "commented",
                by: "agent",
                num: item.num,
                comment: { id: question.id, body: question.body },
            },
        };
        const events = [...EVENTS, marker];
        let comments = [question, contributor];
        const client = await render({ events, userSettings: { notices: true, display_mode: "standard" } }, (client) =>
            jest.spyOn(client, "readItem").mockImplementation(async () => ({ item, comments })),
        );
        const card = () => body().querySelector(".mj_ReplyCard");
        expect(card()?.textContent).toContain("Publish");
        await act(async () => patchState(client, { userSettings: { notices: true, display_mode: "quiet" } }));
        expect(card()?.textContent).toContain("Publish");
        expect(body().querySelector(".mj_QuietFold")).toBeNull();

        comments = [...comments, local];
        await act(async () => client.refreshQueuedItem(item.num));
        expect(card()).toBeNull();
        const fold = body().querySelector<HTMLDetailsElement>(".mj_QuietFold")!;
        expect(fold.querySelector(".mj_QuietFoldPreview")?.textContent).toBe(`#${item.num} ${item.title}`);
        await act(async () => {
            const toggled = new Promise<void>((resolve) => {
                fold.addEventListener("toggle", () => resolve(), { once: true });
            });
            fold.querySelector("summary")!.click();
            await toggled;
        });
        expect(fold.open).toBe(true);
        const entry = fold.querySelector<HTMLButtonElement>(".mj_QuietFoldEntry")!;
        await act(async () => entry.click());
        const details = fold.querySelector<HTMLDivElement>(".mj_QuietFoldEntry_body");
        expect(entry.getAttribute("aria-expanded")).toBe("true");
        expect(details?.hidden).toBe(false);
        expect(details?.querySelector(".mj_ReplyCard_body")?.textContent).toBe(question.body);
    });

    it.each([false, true])(
        "keeps agent replies that look like bridge notices or tool steps (Coordinator %s)",
        async (coordinator) => {
            await lookOn();
            const replies = ["Sent 1 queued message", "Session stopped.", "Sending 2 queued messages", "`WebSearch`"];
            await render({
                events: [
                    ...EVENTS,
                    ...replies.map((body, i) => ({
                        ...EVENTS[1],
                        seq: i + 3,
                        ts: T + (i + 3) * 1000,
                        payload: { body },
                    })),
                ],
                coordinatorConvoId: coordinator ? CONVERSATION.id : undefined,
            });
            for (const reply of replies) expect(body().textContent).toContain(reply.replaceAll("`", ""));
            expect(body().querySelector(".mj_QuietFold")).toBeNull();
        },
    );

    it("retains the existing Quiet milestone suppression in a room", async () => {
        await lookOn();
        await render({
            conversations: [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }],
            events: [...EVENTS, { ...EVENTS[1], seq: 3, type: "milestone", payload: { title: "Review complete" } }],
        });
        expect(body().textContent).toContain("Nearly done.");
        expect(body().textContent).not.toContain("Review complete");
    });

    it.each(["waiting", "actions"] as const)(
        "keeps a tracker reply visible with live %s outside loaded markers",
        async (mode) => {
            await lookOn();
            const comment = trackerComment({
                author: "agent",
                body: "Pick a title",
                actions: mode === "actions" ? ["Use this title"] : [],
            });
            const item = trackerItem({ awaiting: mode === "waiting" ? "user" : null });
            const marker: JournalEvent = {
                ...EVENTS[1],
                seq: 3,
                type: "item",
                payload: {
                    action: "commented",
                    by: "agent",
                    num: item.num,
                    comment: { id: comment.id, body: comment.body },
                },
            };
            type Detail = { item: typeof item; comments: (typeof comment)[] };
            let resolve!: (detail: Detail) => void;
            const pending = new Promise<Detail>((done) => {
                resolve = done;
            });
            await render({ events: [...EVENTS, marker] }, (client) =>
                jest.spyOn(client, "readItem").mockReturnValue(pending),
            );
            const card = () => body().querySelector(".mj_ReplyCard");
            expect(card()?.textContent).toContain(comment.body);
            expect(body().querySelector(".mj_QuietFold")).toBeNull();
            await act(async () => resolve({ item, comments: [comment] }));
            expect(card()).not.toBeNull();
            expect(card()?.textContent).toContain(mode === "waiting" ? "Needs you" : "Use this title");
            expect(card()?.closest(".mj_QuietFold")).toBeNull();
        },
    );

    it("hides tool steps and system lines in Quiet mode, keeps the answer and the working pill", async () => {
        await lookOn();
        const at = (seq: number, type: string, payload: Record<string, unknown>): JournalEvent => ({
            seq,
            convo_id: "c1",
            ts: T + seq * 1000,
            sender: seq === 1 ? "user:op" : "agent:claude",
            type,
            payload,
        });
        const events = [
            at(1, "text", { body: "Run it" }),
            at(2, "tool_output", { command: "pnpm test", exit_code: 0, snippet: "ok" }),
            at(3, "text", {
                notice: { kind: "resume", resume_event: "resuming", summary: "Session was idle, auto-resuming." },
            }),
            at(4, "text", { body: "All green.", from: "assistant" }),
        ];
        const conversations = [{ ...CONVERSATION, last_seq: 4, read_up_to_seq: 4, session_state: "running" }];
        const client = await render({ events, conversations, userSettings: { notices: true, display_mode: "quiet" } });
        expect(body().textContent).toContain("All green.");
        expect(body().querySelector(".mj_TurnCard")).toBeNull();
        expect(body().textContent).not.toContain("auto-resuming");
        expect(container.querySelector('[data-spec="chat.activity"]')).not.toBeNull();
        await act(async () => patchState(client, { userSettings: { notices: true, display_mode: "standard" } }));
        expect(body().querySelector(".mj_TurnCard")).not.toBeNull();
        expect(body().textContent).toContain("All green.");
    });

    it.each(["chat", "Coordinator", "agent room", "people room"] as const)(
        "shows session housekeeping in the appropriate modes (%s)",
        async (view) => {
            await lookOn();
            const idle: JournalEvent = {
                ...EVENTS[1],
                seq: 3,
                ts: T + 3000,
                payload: {
                    body: "Session was idle, auto-resuming.",
                    notice: { kind: "resume", resume_event: "resuming", summary: "Session was idle, auto-resuming." },
                },
            };
            const sending: JournalEvent = {
                ...idle,
                seq: 4,
                ts: T + 4000,
                payload: {
                    body: "📬 Sending 2 queued messages:",
                    notice: { kind: "queue", queue_event: "sending", summary: "Sending 2 queued messages" },
                },
            };
            const running: JournalEvent = {
                ...sending,
                seq: 5,
                ts: T + 5000,
                type: "session_status",
                payload: { state: "running" },
            };
            const events = [
                ...EVENTS.map((event) =>
                    view === "people room" && event === EVENTS[1]
                        ? { ...event, sender: "person:bob@peer.example" }
                        : event,
                ),
                idle,
            ];
            const client = await render({
                events,
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                conversations:
                    view === "agent room" ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] : [CONVERSATION],
            });
            const line = (event: JournalEvent) => body().querySelector(`[data-event-id="${event.seq}"]`);
            const room = view === "agent room" || view === "people room";
            if (room) expect(line(idle)).toBeNull();
            else expect(line(idle)?.textContent).toContain("Resuming the inactive session");
            await act(async () => patchState(client, { events: [...events, sending] }));
            expect(line(idle)).toBeNull();
            if (room) expect(line(sending)).toBeNull();
            else {
                expect(line(sending)?.textContent).toContain("Sending 2 queued messages");
                expect(line(sending)?.closest(".mj_QuietFold")).toBeNull();
            }
            await act(async () => patchState(client, { events: [...events, sending, running] }));
            expect(line(idle)).toBeNull();
            expect(line(sending)).toBeNull();

            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expect(line(idle)).not.toBeNull();
                expect(line(sending)).not.toBeNull();
            }
            for (const mode of ["standard", "developer"] as const) {
                await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
                expect(line(idle)).not.toBeNull();
                expect(line(sending)).not.toBeNull();
            }
        },
    );

    it.each([false, true])("keeps legacy failures on red rows in Quiet (Coordinator: %s)", async (coordinator) => {
        await lookOn();
        const exit = "[Session ended (exit 3221225794)]";
        const events: JournalEvent[] = [
            ...EVENTS,
            { ...EVENTS[1], seq: 3, payload: { body: exit } },
            {
                ...EVENTS[1],
                seq: 4,
                payload: { body: exit, notice: { kind: "error", icon: "!", summary: exit } },
            },
        ];
        await render({ events, coordinatorConvoId: coordinator ? CONVERSATION.id : undefined });
        expect(body().querySelectorAll('[data-event-id="3"] .mj_QuietLine_failed')).toHaveLength(1);
        expect(body().querySelector('[data-event-id="3"]')?.textContent).toContain("Session ended unexpectedly");
        expect(body().querySelectorAll('[data-event-id="4"] .mj_QuietLine_failed')).toHaveLength(1);
        expect(body().querySelector(".mj_QuietFold")).toBeNull();
    });

    it.each([false, true])("preserves legacy housekeeping in Quiet (Coordinator: %s)", async (coordinator) => {
        await lookOn();
        const wake = "Session was idle, auto-resuming.";
        const wakeWithIcon = `⏳ ${wake}`;
        const sending = "📬 Sending 2 queued messages:";
        const events: JournalEvent[] = [
            ...EVENTS,
            { ...EVENTS[1], seq: 3, payload: { body: wakeWithIcon } },
            {
                ...EVENTS[1],
                seq: 4,
                payload: { body: wakeWithIcon, notice: { kind: "session", icon: "⏳", summary: wakeWithIcon } },
            },
            {
                ...EVENTS[1],
                seq: 5,
                payload: { body: sending, notice: { kind: "queue", icon: "📬", summary: sending } },
            },
        ];
        await render({ events, coordinatorConvoId: coordinator ? CONVERSATION.id : undefined });
        if (coordinator) {
            const fold = body().querySelector(".mj_QuietFold");
            expect(fold?.querySelector("summary")?.textContent).toEqual(expect.stringContaining("3 background events"));
            expect([...fold!.querySelectorAll(".mj_QuietFoldPreview")].map((preview) => preview.textContent)).toEqual([
                wake,
                wake,
                sending,
            ]);
        } else {
            expect(body().querySelector('[data-event-id="3"], [data-event-id="4"], [data-event-id="5"]')).toBeNull();
        }
        expect(body().textContent).not.toContain("Replied:");
    });

    it.each(["chat", "Coordinator", "agent room", "people room"] as const)(
        "groups failures that need no action only in Quiet (%s)",
        async (view) => {
            await lookOn();
            const failure: JournalEvent = {
                ...EVENTS[1],
                seq: 3,
                ts: T + 3000,
                payload: { body: "Bash failed", notice: { kind: "error", summary: "Bash failed", failed: true } },
            };
            const exit: JournalEvent = {
                ...failure,
                seq: 4,
                ts: T + 4000,
                payload: {
                    body: "[Session ended (exit 1)]",
                    notice: { kind: "error", summary: "[Session ended (exit 1)]", failed: true },
                },
            };
            const delivery: JournalEvent = {
                ...failure,
                seq: 5,
                ts: T + 5000,
                payload: {
                    body: "Message not delivered · try again",
                    notice: { kind: "error", summary: "Message not delivered · try again" },
                },
            };
            const routine: JournalEvent = {
                ...failure,
                seq: 6,
                ts: T + 6000,
                type: "routine",
                payload: { action: "fired", routine_id: "r", name: "Cleanup" },
            };
            const events = [...EVENTS, failure, exit, delivery, routine];
            if (view === "people room") {
                events.push({
                    ...exit,
                    seq: 7,
                    ts: T + 7000,
                    sender: "person:bob@peer.example",
                    payload: { body: "Hello." },
                });
            }
            const client = await render({
                events,
                coordinatorConvoId: view === "Coordinator" ? CONVERSATION.id : undefined,
                conversations:
                    view === "agent room" ? [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] : [CONVERSATION],
            });
            const fold = () => body().querySelector<HTMLDetailsElement>(".mj_QuietFold");
            const expectWarnings = () => {
                expect(fold()).toBeNull();
                for (const event of [failure, exit]) {
                    const row = body().querySelector(`[data-event-id="${event.seq}"]`);
                    const warning = row?.querySelector('.mj_QuietLine_failed[role="alert"]');
                    expect(warning?.querySelector(".mj_QuietLine_warningIcon")?.textContent).toBe("!");
                    expect(row?.querySelector(".mj_SystemNotice")).toBeNull();
                }
            };
            const expectExpandableFailure = () => {
                expect(fold()).toBeNull();
                expect(body().querySelector('[data-event-id="3"] details.mj_SystemNotice')).not.toBeNull();
                expect(body().querySelector('[data-event-id="6"]')?.textContent).toContain("Cleanup");
            };
            if (view === "agent room" || view === "people room") {
                expectWarnings();
                expect(body().querySelector('[data-event-id="6"]')).toBeNull();
                return;
            }
            const disclosure = fold()!;
            expect(disclosure.open).toBe(false);
            const summary = disclosure.querySelector("summary")!;
            expect(summary.textContent).toContain("2 background events");
            await act(async () => summary.click());
            expect(disclosure.open).toBe(true);
            const lines = [...disclosure.querySelectorAll(".mj_QuietFoldLine")];
            expect(lines.map((line) => line.querySelector(".mj_QuietFoldPreview")?.textContent)).toEqual([
                "Command failed · retried",
                "Session ended unexpectedly",
            ]);
            expect(lines.map((line) => line.querySelector("time")?.dateTime)).toEqual(
                [failure, exit].map((event) => new Date(event.ts).toISOString()),
            );
            expect(disclosure.querySelector(".mj_QuietLine_failed")).toBeNull();
            expect(body().querySelector('[data-event-id="6"]')).toBeNull();
            expect(body().querySelectorAll('[data-event-id="3"], [data-event-id="4"]')).toHaveLength(2);
            const actionable = body().querySelector('[data-event-id="5"]');
            expect(actionable?.textContent).toContain("try again");
            expect(actionable?.closest(".mj_QuietFold")).toBeNull();

            if (view === "Coordinator") {
                await toggleCoordinatorView();
                expectExpandableFailure();
            }
            for (const mode of ["standard", "developer"] as const) {
                await act(async () => patchState(client, { userSettings: { notices: true, display_mode: mode } }));
                expectExpandableFailure();
            }
        },
    );

    it.each([
        ["Reminder #3 (set by the agent): ", "Reminder", "Review the missed run, failed check and error log."],
        ["Reminder #4 (set by the agent, every day at 9am): ", "Reminder", "Water the plants"],
        ["Timer #5: sending ", "Sending reminder", "Check the garden. ".repeat(12).trim()],
        ["Reminder #6 (set by the agent): ", "Reminder", "Read the notes.\nCheck the results."],
    ])("opens the full Quiet reminder for %s", async (prefix, lead, message) => {
        await lookOn();
        const line = prefix + '"' + message + '"';
        const first = line.split("\n")[0];
        const summary = first.length > 140 ? first.slice(0, 139) + "…" : first;
        const reminder = {
            ...EVENTS[1],
            seq: 3,
            ts: T + 2000,
            payload: { body: "⏰ " + line, notice: { kind: "reminder", summary, reminder_event: "sending" } },
        };
        await render({ events: [...EVENTS, reminder], conversations: [{ ...CONVERSATION, session_state: "idle" }] });
        const details = body().querySelector<HTMLDetailsElement>('details[data-notice-kind="reminder"]')!;
        expect(details?.classList.contains("mj_QuietLine_failed")).toBe(false);
        expect(details.querySelector(".mj_SystemNotice_summary")?.textContent).toBe(
            lead + " · " + (first.length > 140 ? summary.slice(prefix.length + 1) : message.split("\n")[0]),
        );
        await act(async () => details.querySelector("summary")!.click());
        expect(details.querySelector(".mj_SystemNotice_body")?.textContent).toBe(message);
    });

    it("keeps the original capped summary and full body in Everything", async () => {
        await lookOn();
        const summary = 'Reminder #3 (set by the agent): "Review missed runs…';
        const line = '⏰ Reminder #3 (set by the agent): "Review missed runs and check the notes"';
        const reminder = {
            ...EVENTS[1],
            seq: 3,
            ts: T + 2000,
            payload: { body: line, notice: { kind: "reminder", summary } },
        };
        await render({ events: [...EVENTS, reminder], coordinatorConvoId: CONVERSATION.id });
        await toggleCoordinatorView();
        const row = body().querySelector('details[data-notice-kind="reminder"]')!;
        expect(row.classList.contains("mj_QuietLine_failed")).toBe(false);
        expect(row.querySelector(".mj_SystemNotice_summary")?.textContent).toBe(summary);
        expect(row.querySelector(".mj_SystemNotice_body")?.textContent).toBe(line);
    });

    it.each(["quiet", "standard", "developer", "Everything"] as const)(
        "keeps recovery links in the %s failure notice",
        async (mode) => {
            await lookOn();
            const url = "https://example.org/recover";
            const failure: JournalEvent = {
                ...EVENTS[1],
                seq: 3,
                payload: {
                    body: "Delivery failed\n\n[Recovery guide](" + url + ")",
                    notice: { kind: "error", summary: "Delivery failed", failed: true },
                },
            };
            await render({
                events: [...EVENTS, failure],
                coordinatorConvoId: mode === "Everything" ? CONVERSATION.id : undefined,
                userSettings: mode === "Everything" ? undefined : { notices: true, display_mode: mode },
            });
            if (mode === "Everything") {
                await toggleCoordinatorView();
            }
            if (mode === "quiet") {
                const row = body().querySelector('[data-event-id="3"]');
                expect(row?.querySelector('[role="alert"] a')?.getAttribute("href")).toBe(url);
                expect(row?.closest(".mj_QuietFold")).toBeNull();
                return;
            }
            const details = body().querySelector<HTMLDetailsElement>('[data-event-id="3"] details.mj_SystemNotice');
            expect(details?.open).toBe(false);
            await act(async () => details!.querySelector("summary")!.click());
            expect(details?.open).toBe(true);
            expect(details?.querySelector(".mj_SystemNotice_body a")?.getAttribute("href")).toBe(url);
            expect(details?.closest("[data-event-id]")?.querySelector(".mj_MessageCorner")).toBeNull();
        },
    );

    it("hides a turn with only steps in Quiet", async () => {
        await lookOn();
        const events: JournalEvent[] = [
            { seq: 1, convo_id: "c1", ts: T + 1000, sender: "user:op", type: "text", payload: { body: "Go" } },
            {
                seq: 2,
                convo_id: "c1",
                ts: T + 2000,
                sender: "agent:claude",
                type: "tool_output",
                payload: { command: "ls", exit_code: 0, snippet: "ok" },
            },
        ];
        await render({
            events,
            conversations: [{ ...CONVERSATION, last_seq: 2, read_up_to_seq: 2 }],
            userSettings: { notices: true, display_mode: "quiet" },
        });
        expect(body().querySelector(".mj_AgentTurn")).toBeNull();
        expect(body().querySelector(".mj_ToolCard")).toBeNull();
    });

    it("keeps Coordinator meters in Session status and puts Routines in the desktop header", async () => {
        setPane(1440, 1440);
        await render({
            coordinatorConvoId: CONVERSATION.id,
            sessionStatus: { ...STATUS, limits: [{ id: "session", label: "5-hour session", percent: 40 }] },
        });
        await lookOn();
        await settle();
        expect(header().querySelector("[data-header-usage]")).toBeNull();
        const routines = header().querySelector<HTMLButtonElement>('button[aria-label="Routines"]')!;
        expect(routines.hidden).toBe(false);
        expect(routines.textContent).toBe("");
        await act(async () =>
            header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
        );
        expect(Array.from(header().querySelectorAll(".mn_UsageDetail_head > b"), (label) => label.textContent)).toEqual(
            ["Context", "Session"],
        );
    });

    it.each([390, 1440])(
        "shows the Coordinator actions first and includes relevant chat actions at %s",
        async (width) => {
            setPane(width, width);
            const client = await render({
                coordinatorConvoId: CONVERSATION.id,
                sessionStatus: { ...STATUS, extras: ["fixture"] },
                events: [
                    ...EVENTS,
                    {
                        seq: 3,
                        convo_id: CONVERSATION.id,
                        ts: T + 2000,
                        sender: "agent:claude",
                        type: "routine",
                        payload: { routine_id: "r", name: "Daily routine", action: "fired" },
                    },
                ],
            });
            const notifier = notificationsFor(client) as unknown as { view: unknown; emitSettings(): void };
            notifier.view = { mode: "all", events: {}, convos: [], device_level: "all" };
            await act(async () => notifier.emitSettings());
            await lookOn();
            await settle();
            expect(header().querySelector('[aria-label="Search in chat"]')).not.toBeNull();
            if (width === 390) {
                const controls = header().querySelectorAll(".mj_HeaderControls .mj_IconButton:not([hidden])");
                expect(Array.from(controls, (button) => button.getAttribute("aria-label"))).toEqual([
                    "Search in chat",
                    "Your requests",
                    "Conversation actions",
                ]);
            }
            expect(await openMenu()).toEqual([
                ...(width === 390 ? ["Routines", "Media", "Session status", "Tasks and decisions"] : []),
                ...(width === 390 ? ["Quiet", "Everything"] : []),
                "Notifications",
                "Model and effort…",
                "Compact context",
                "Enable browser tools…",
                "Mark as unread",
            ]);
            const show = document.body.querySelector('.mj_ConversationMenu [role="group"][aria-label="Show"]');
            expect(body().textContent).not.toContain("Daily routine");
            if (width === 390) {
                expect(header().querySelector('[aria-label="Quiet view"]')).toBeNull();
                expect(
                    Array.from(show!.querySelectorAll('[role="menuitemradio"]'), (item) => item.textContent),
                ).toEqual(["Quiet", "Everything"]);
                expect(show!.previousElementSibling?.getAttribute("role")).toBe("separator");
                await pickMenuItem("Everything");
                expect(body().textContent).toContain("Daily routine");
                await openMenu();
                await pickMenuItem("Quiet");
            } else {
                expect(show).toBeNull();
                const toggle = header().querySelector<HTMLButtonElement>('[aria-label="Quiet view"]')!;
                expect(toggle.hidden).toBe(false);
                await openMenu(); // Close ⋯ before using the inline control.
                await toggleCoordinatorView();
                expect(body().textContent).toContain("Daily routine");
                await toggleCoordinatorView();
            }
            expect(body().textContent).not.toContain("Daily routine");

            await openMenu();
            await pickMenuItem("Mark as unread");
            expect(client.getSnapshot().unreadOverrideIds.has(CONVERSATION.id)).toBe(true);
            expect(container.querySelector('.mj_NavRail [data-nav="coordinator"]')?.getAttribute("aria-label")).toBe(
                "Coordinator, 1 unread",
            );
            expect(await openMenu()).toContain("Mark as read");
            await pickMenuItem("Mark as read");
            expect(client.getSnapshot().unreadOverrideIds.has(CONVERSATION.id)).toBe(false);

            const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
            await openMenu();
            await pickMenuItem("Enable browser tools…");
            expect(send).not.toHaveBeenCalled();
            const restart = [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
                (button) => button.textContent === "Restart and enable",
            )!;
            await act(async () => restart.click());
            expect(send).toHaveBeenCalledWith("/restart --browser --fixture", CONVERSATION.id);
        },
    );

    it("hides Model and effort for a Codex Coordinator", async () => {
        await render({
            coordinatorConvoId: CONVERSATION.id,
            conversations: [{ ...CONVERSATION, agent_kind: "codex" }],
        });
        await lookOn();
        expect(await openMenu()).not.toContain("Model and effort…");
    });

    it.each([
        ["phone avatar", 390, false],
        ["Coordinator phone avatar", 390, true],
        ["Coordinator desktop menu", 1440, true],
    ])("opens session status from the %s", async (_name, width, coordinator) => {
        setPane(width, width);
        const client = await render({
            coordinatorConvoId: coordinator ? CONVERSATION.id : undefined,
            conversations: [{ ...CONVERSATION, agent_kind: "claude" }],
            boxStatuses: {
                7: {
                    reported_at: T,
                    limits: {
                        as_of: T,
                        lines: [{ id: "codex:codex:secondary", label: "Codex · Weekly", percent: 41 }],
                    },
                },
            },
            sessionStatus: {
                ...STATUS,
                model_options: [
                    { value: "claude-opus-4", label: "Opus" },
                    { value: "sonnet", label: "Sonnet" },
                ],
                effort_levels: [{ value: "high" }, { value: "low" }],
                vitals: { cpu_pct: 34, ram_pct: 62, sampled_at_ms: Date.now() },
            },
        });
        await lookOn();
        await settle();
        // The phone's Coordinator header keeps its avatar as the entry; a chat's is in the ⋯ menu.
        const viaAvatar = width === 390 && coordinator;
        const opener = header().querySelector<HTMLButtonElement>(
            viaAvatar ? 'button[aria-label="Session status"]' : ".mj_HeaderOverflowTrigger",
        )!;
        const openStatus = async (): Promise<void> => {
            if (viaAvatar) await act(async () => opener.click());
            else {
                await openMenu();
                await pickMenuItem("Model and effort…");
            }
        };
        expect(opener).not.toBeNull();
        await openStatus();
        const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Session status"]')!;
        expect(dialog).not.toBeNull();
        expect(dialog.contains(document.activeElement)).toBe(true);
        for (const text of ["Context", "Claude Session", "Codex Weekly", "Box vitals", "Model", "Effort"]) {
            expect(dialog.textContent).toContain(text);
        }
        await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
        expect(dialog.isConnected).toBe(false);
        expect(document.activeElement).toBe(opener);
        await openStatus();
        const model = document.body.querySelector<HTMLButtonElement>('[aria-label^="Model:"]')!;
        await act(async () => model.click());
        const picker = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Model and effort"]')!;
        expect(picker).not.toBeNull();
        const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        const sonnet = [...picker.querySelectorAll("button")].find((button) => button.textContent === "Sonnet")!;
        await act(async () => sonnet.click());
        expect(send).not.toHaveBeenCalled();
        const apply = [...picker.querySelectorAll("button")].find((button) => button.textContent === "Apply")!;
        await act(async () => apply.click());
        expect(send).toHaveBeenCalledWith("/model sonnet", CONVERSATION.id);
        expect(document.activeElement).toBe(opener);

        await openStatus();
        const effort = document.body.querySelector<HTMLButtonElement>('[aria-label^="Effort:"]')!;
        await act(async () => effort.click());
        const effortPicker = document.body.querySelector<HTMLElement>(
            '[role="dialog"][aria-label="Model and effort"]',
        )!;
        const low = [...effortPicker.querySelectorAll("button")].find((button) => button.textContent === "low")!;
        await act(async () => low.click());
        await act(async () =>
            [...effortPicker.querySelectorAll("button")].find((button) => button.textContent === "Apply")!.click(),
        );
        expect(send).toHaveBeenCalledWith("/effort low", CONVERSATION.id);
        expect(document.activeElement).toBe(opener);

        await openStatus();
        const compact = document.body.querySelector<HTMLButtonElement>(
            ".mn_SessionStatusSheet .mn_UsageDetail_compact",
        )!;
        await act(async () => compact.click());
        expect(send).toHaveBeenCalledWith("/snap-compact");
        expect(document.activeElement).toBe(opener);
    });

    it("has no avatar in a phone chat header; Session status stays in the ⋯ menu", async () => {
        setPane(390, 390);
        await render({ sessionStatus: STATUS });
        await lookOn();
        await settle();
        expect(header().querySelector(".mn_ChatAvatar")).toBeNull();
        expect(header().querySelector(".mn_ChatStatusAvatar")).toBeNull();
        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Conversation actions"]')!.click(),
        );
        const items = [...document.body.querySelectorAll('.mj_ConversationMenu [role="menuitem"]')].map(
            (item) => item.textContent,
        );
        expect(items).toContain("Model and effort…");
    });

    it("keeps Session status in the ⋯ menu of a Codex chat that has no usage meter", async () => {
        setPane(390, 390);
        await render({ conversations: [{ ...CONVERSATION, agent_kind: "codex" }] });
        await lookOn();
        await settle();
        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Conversation actions"]')!.click(),
        );
        const items = [...document.body.querySelectorAll('.mj_ConversationMenu [role="menuitem"]')].map(
            (item) => item.textContent,
        );
        expect(items).toContain("Session status");
        expect(items).not.toContain("Model and effort…");
        await act(async () =>
            [...document.body.querySelectorAll<HTMLButtonElement>('.mj_ConversationMenu [role="menuitem"]')]
                .find((item) => item.textContent === "Session status")!
                .click(),
        );
        expect(document.body.querySelector('[role="dialog"][aria-label="Session status"]')).not.toBeNull();
    });

    it.each([
        [390, "running", true],
        [390, "waiting", false],
        [1440, "running", false],
    ] as const)(
        "marks the box-name dot busy only on a phone while the agent runs (%s, %s)",
        async (width, state, busy) => {
            setPane(width, width);
            await render({ conversations: [{ ...CONVERSATION, session_state: state }], sessionStatus: STATUS });
            await lookOn();
            await settle();
            const dot = header().querySelector(".mn_ChatMeta_dot");
            expect(dot).not.toBeNull();
            expect(dot!.classList.contains("mn_ChatMeta_dot_busy")).toBe(busy);
        },
    );

    it("blinks the busy dot on a phone and holds it steady under reduced motion", () => {
        const css = readFileSync(join(__dirname, "../new/chats/chat-screen.pcss"), "utf8");
        expect(css).toMatch(
            /@media \(max-width: 599px\) \{\s*\[data-look="new"\] \.mn_ChatMeta_dot_busy \{\s*animation: mn-dot-blink/,
        );
        expect(css).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{\s*\[data-look="new"\] \.mn_ChatMeta_dot_busy \{\s*animation: none;\s*background: transparent;\s*box-shadow: inset/,
        );
    });

    it("says Working to a screen reader and shows the busy dot even with no box name", async () => {
        setPane(390, 390);
        await render({
            agents: [],
            conversations: [{ ...CONVERSATION, session_state: "running", agent_device_name: undefined }],
            sessionStatus: STATUS,
        });
        await lookOn();
        await settle();
        const chip = header().querySelector(".mj_HeaderMeta .mn_ChatMeta_box");
        expect(chip).not.toBeNull();
        expect(chip!.querySelector(".mn_ChatMeta_dot_busy")).not.toBeNull();
        expect(chip!.querySelector(".mj_SrOnly")?.textContent).toBe("Working");
        expect(chip!.querySelector(".mn_ChatMeta_boxName")).toBeNull();
    });

    // A conversation in one agent room, and notification settings loaded, so the bell and the rooms exist.
    const withRoomAndSettings = async (): Promise<MatronJournalClient> => {
        const client = await render({
            sessionStatus: STATUS,
            conversations: [
                CONVERSATION,
                { ...CONVERSATION, id: "r1", title: "Planning room", participant_convos: ["c1", "c2"] },
            ],
        });
        const notifier = notificationsFor(client) as unknown as { view: unknown; emitSettings(): void };
        notifier.view = { mode: "all", events: {}, convos: [], device_level: "all" };
        await act(async () => notifier.emitSettings());
        return client;
    };

    it("has no notification bell in the new look's header, and keeps it in the current look's", async () => {
        await withRoomAndSettings();
        await settle();
        expect(header().querySelector(".mj_NotifyBell")).not.toBeNull();
        await lookOn();
        await settle();
        expect(header().querySelector(".mj_NotifyBell")).toBeNull();
        expect(header().querySelector('[aria-label="Notifications"]')).toBeNull();
    });

    it("lists no rooms or notification choices at the top of the ⋯ menu in the new look", async () => {
        // A phone, where Rooms folds by step without a measured row.
        setPane(390, 390);
        await withRoomAndSettings();
        await settle();
        // The current look folds Rooms and the bell into the menu on a narrow header.
        await openMenu();
        expect(container.querySelector('.mj_ConversationMenu [aria-label="Agent chat rooms"]')).not.toBeNull();
        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Conversation actions"]')!.click(),
        );
        await lookOn();
        await settle();
        const items = await openMenu();
        expect(container.querySelector(".mj_ConversationMenu .mj_RoomsMenu")).toBeNull();
        expect(container.querySelector(".mj_ConversationMenu .mj_NotifyMenu")).toBeNull();
        expect(items).not.toContain("Planning room");
        expect(items).toContain("Notifications");
        expect(items.filter((item) => item === "Rooms · 1")).toHaveLength(1);
        await act(async () => {
            Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
                .find((item) => item.textContent?.trim() === "Rooms · 1")!
                .click();
        });
        expect(document.body.querySelector(".mj_ConversationMenu")).toBeNull();
        expect(document.body.querySelector('.mj_RoomsMenu[aria-label="Agent chat rooms"]')?.textContent).toContain(
            "Planning room",
        );
        await openMenu();
        await act(async () =>
            [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                .find((item) => item.textContent === "Notifications")!
                .click(),
        );
        expect(
            document.body.querySelector('[role="menu"][aria-label="Notifications"] [role="menuitemradio"]'),
        ).not.toBeNull();
    });

    it("shows the muted notification entry and unmute choice", async () => {
        setPane(390, 390);
        const client = await withRoomAndSettings();
        const notifier = notificationsFor(client) as unknown as { view: unknown; emitSettings(): void };
        notifier.view = {
            mode: "all",
            events: {},
            device_level: "all",
            convos: [{ convo_id: CONVERSATION.id, level: null, mute_until: Date.now() + 3600000 }],
        };
        await act(async () => notifier.emitSettings());
        await lookOn();
        await settle();
        expect(await openMenu()).toEqual([
            "Media",
            "Session status",
            "Tasks and decisions",
            "Rooms · 1",
            "Share",
            "Shared with",
            "Notifications · off",
            "Model and effort…",
            "Compact context",
            "Pin",
            "Mark as unread",
            "Archive",
        ]);
        const menu = document.body.querySelector(".mj_ConversationMenu")!;
        expect(
            Array.from(menu.children, (item) =>
                item.previousElementSibling?.getAttribute("role") === "separator" ? item.textContent : null,
            ).filter(Boolean),
        ).toEqual(["Rooms · 1", "Share", "Notifications · off", "Pin", "Archive"]);
        const icon = (label: string) =>
            Array.from(menu.querySelectorAll("button"))
                .find((item) => item.textContent === label)
                ?.querySelector("svg");
        expect(icon("Rooms · 1")?.querySelectorAll("path")).toHaveLength(2);
        expect(icon("Shared with")?.querySelector("circle")).not.toBeNull();
        await act(async () =>
            [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                .find((x) => x.textContent === "Notifications · off")!
                .click(),
        );
        const unmute = document.body.querySelector('[data-mute="unmute"]');
        expect(unmute?.querySelector("svg")).not.toBeNull();
        expect(document.body.querySelector('[role="menu"][aria-label="Notifications"]')).not.toBeNull();
    });

    it("opens related rooms from the overflow on a wide header", async () => {
        await withRoomAndSettings();
        await lookOn();
        await settle();
        expect(header().querySelector(".mj_RoomsControl_trigger")).toBeNull();
        expect(await openMenu()).toContain("Rooms · 1");
        await pickMenuItem("Rooms · 1");
        expect(document.body.querySelector('[aria-label="Agent chat rooms"]')).not.toBeNull();
    });

    it.each([
        ["quiet", false],
        ["standard", true],
        ["developer", true],
    ] as const)(
        "keeps the large-conversation bar and the header Compact only outside Quiet (%s: %s)",
        async (mode, bar) => {
            setPane(1440, 1440);
            await render({
                sessionStatus: { ...STATUS, context: { tokens: 450_000, window: 1_000_000, pct: 45 } },
                userSettings: { notices: true, display_mode: mode },
            });
            await lookOn();
            await settle();
            expect(container.querySelector(".mj_CompactNudge") !== null).toBe(bar);
            expect(header().querySelector(".mj_CompactButton") !== null).toBe(bar);
            const menu = await openMenu();
            expect(menu.includes("Compact context")).toBe(!bar);
            if (!bar) expect(menu.indexOf("Compact context")).toBeGreaterThan(menu.indexOf("Model and effort…"));
        },
    );

    it.each(["quiet", "standard", "developer"] as const)("leaves the unseen-updates nudge out in %s", async (mode) => {
        const nudge: JournalEvent = {
            ...EVENTS[1],
            seq: 3,
            ts: T + 2000,
            payload: {
                body: "3 important things unseen for over 2 hours",
                notice: { kind: "unseen", summary: "3 important things unseen for over 2 hours" },
            },
        };
        const other: JournalEvent = {
            ...EVENTS[1],
            seq: 4,
            ts: T + 3000,
            payload: { body: "Waking the session", notice: { kind: "other", summary: "Waking the session" } },
        };
        await render({ events: [...EVENTS, nudge, other], userSettings: { notices: true, display_mode: mode } });
        await lookOn();
        await settle();
        expect(body().textContent).not.toContain("important");
        expect(body().textContent).not.toContain("important things unseen");
        // Other notices are untouched: Developer still lists them.
        if (mode === "developer") expect(body().textContent).toContain("Waking the session");
    });

    it("has no chevron after the title on a phone, and keeps the meta line in the header", async () => {
        setPane(390, 390);
        await render({ sessionStatus: STATUS });
        await lookOn();
        await settle();
        expect(header().querySelector(".mj_HeaderTitleDisclosure")).toBeNull();
        expect(header().querySelector(".mj_HeaderTitleCluster_compact")).toBeNull();
        expect(header().querySelector(".mj_HeaderMeta .mn_ChatMeta_box")).not.toBeNull();
    });

    it("keeps the current look's title chevron on a narrow pane", async () => {
        setPane(390, 390);
        await render({ sessionStatus: STATUS });
        await settle();
        expect(header().querySelector(".mj_HeaderTitleDisclosure")).not.toBeNull();
    });

    it("gates the meter columns by pane width and keeps every action until the row is measured", async () => {
        const gauge = (): boolean => header().querySelector('button[aria-label="Session status"]') !== null;
        const columns = (): string[] =>
            Array.from(header().querySelectorAll(".mn_UsageColumn:not([hidden])"), (column) =>
                column.getAttribute("data-header-item")!,
            );
        const items = (): string[] =>
            Array.from(header().querySelectorAll("[data-header-item]:not([hidden])"), (item) =>
                item.getAttribute("data-header-item")!,
            );
        await withRoomAndSettings();
        await lookOn();

        await resizeTo(1000);
        expect(columns()).toEqual(["col1"]);
        expect(gauge()).toBe(true);
        await resizeTo(900);
        expect(columns()).toEqual(["col1"]);
        await resizeTo(800);
        expect(columns()).toEqual([]);
        // Without layout nothing else moves: the fit needs measured widths (design checks cover it).
        // Quiet keeps Compact out of the row (it is in ⋯).
        expect(items()).toEqual(expect.arrayContaining(["box", "gauge", "tasks", "media"]));
        expect(items()).not.toContain("compact");
        // No action has moved, so ⋯ lists none of them.
        const menu = await openMenu();
        expect(menu.slice(0, 6)).toEqual([
            "Rooms · 1",
            "Share",
            "Shared with",
            "Notifications",
            "Model and effort…",
            "Compact context",
        ]);
        expect(items()).not.toContain("rooms");
        expect(menu).not.toContain("Media, files & links");
        expect(menu).not.toContain("Session status");
    });

    it("hydrates the new header's box name and persisted vitals after a cold sign-in", async () => {
        const client = signedInClient({ agents: [], sessionStatus: STATUS });
        const devices = jest.fn().mockResolvedValue({
            devices: [
                {
                    device_id: 7,
                    kind: "agent",
                    name: "box-a",
                    connected: true,
                    is_self: false,
                    status: {
                        reported_at: Date.now(),
                        vitals: { cpu_pct: 34, ram_pct: 62, sampled_at_ms: Date.now() },
                    },
                },
            ],
        });
        (client as unknown as { api: unknown }).api = { devices };
        await act(async () => root.render(<MatronApp client={client} />));
        expect(devices).not.toHaveBeenCalled();
        await act(async () => loadUnknownBoxes(client));
        await lookOn();
        await settle();
        expect(devices).toHaveBeenCalledTimes(1);
        expect(header().querySelector(".mn_ChatMeta_box")?.textContent).toBe("box-a");
        expect(Array.from(header().querySelectorAll(".mj_UsageLabel"), (el) => el.textContent)).toEqual([
            "Context",
            "5h",
        ]);
    });

    it("keeps a live box rename and vitals sample that arrive during the roster request", async () => {
        const old = { reported_at: 10, vitals: { cpu_pct: 5, ram_pct: 5, sampled_at_ms: 10 } };
        const current = { reported_at: 10, vitals: { cpu_pct: 33, ram_pct: 44, sampled_at_ms: 20 } };
        const client = signedInClient({ agents: [], boxStatuses: { 7: old } });
        let resolve!: (value: unknown) => void;
        const devices = jest.fn(
            () =>
                new Promise((done) => {
                    resolve = done;
                }),
        );
        (client as unknown as { api: unknown }).api = { devices };
        const load = loadUnknownBoxes(client);
        patchState(client, { agents: [{ device_id: 7, name: "box-b" }], boxStatuses: { 7: current } });
        resolve({ devices: [{ device_id: 7, kind: "agent", name: "box-a", status: old }] });
        await load;
        expect(client.getSnapshot().agents[0].name).toBe("box-b");
        expect(client.getSnapshot().boxStatuses[7]).toEqual(current);
    });

    it.each([
        ["quiet", false],
        ["standard", false],
        ["developer", true],
    ] as const)("shows box and model on desktop in %s: folder %s", async (mode, details) => {
        setPane(763, 1280);
        await render({
            agents: [{ device_id: 7, name: "fantin main vps" }],
            sessionStatus: { ...STATUS, model: "claude-opus-5-5[1m]" },
            userSettings: { notices: true, display_mode: mode },
        });
        await lookOn();
        const meta = header().querySelector(".mj_HeaderMeta")!;
        expect(meta.querySelector(".mn_ChatMeta_box")?.textContent).toBe("fantin main vps");
        const model = meta.querySelector(".mn_ChatMeta_box + .mn_ChatMeta_model:not([hidden])");
        expect(model?.textContent).toBe("Opus 5.5");
        expect(meta.querySelector(".mn_ChatMeta_path") !== null).toBe(details);
    });

    it("uses the current session backend when it identifies Codex, and omits an unknown model", async () => {
        setPane(763, 1280);
        const client = await render({
            sessionStatus: undefined,
            conversations: [{ ...CONVERSATION, agent_kind: "codex" }],
        });
        await lookOn();
        expect(header().querySelector(".mn_ChatMeta_model")?.textContent).toBe("Codex");
        await act(async () => patchState(client, { conversations: [CONVERSATION] }));
        expect(header().querySelector(".mn_ChatMeta_model")).toBeNull();
    });

    it("keeps the header box name when only the conversation remembers it", async () => {
        await render({ agents: [], conversations: [{ ...CONVERSATION, agent_device_name: "box-a" }] });
        await lookOn();
        await settle();
        expect(header().querySelector(".mn_ChatMeta_box")?.textContent).toBe("box-a");
    });

    it("keeps the box name on a Developer phone without the desktop model", async () => {
        const boxName = "a-long-box-name-for-a-narrow-header";
        setPane(320, 320);
        await render({
            agents: [{ device_id: 7, name: boxName }],
            sessionStatus: { ...STATUS, effort: "auto", effort_levels: [{ value: "auto", label: "Adaptive" }] },
            userSettings: { notices: true, display_mode: "developer" },
        });
        await lookOn();
        await settle();
        const meta = header().querySelector(".mj_HeaderMeta")!;
        expect(meta.querySelector(".mn_ChatMeta_boxName")?.textContent).toBe(boxName);
        expect(meta.querySelector(".mn_ChatMeta_model")).toBeNull();
    });

    it("identifies the owning box on a room header as well as a regular chat", async () => {
        await render({
            conversations: [{ ...CONVERSATION, participant_convos: ["c1", "c2"] }],
            userSettings: { notices: true, display_mode: "developer" },
        });
        await lookOn();
        await settle();
        const chip = header().querySelector(".mn_ChatMeta_box");
        expect(chip?.textContent).toBe("box-a");
        expect(chip?.querySelector(".mn_ChatMeta_dot")).not.toBeNull();
        expect(header().querySelector(".mn_ChatMeta_part")?.textContent).toBe("Opus · high");
    });

    it("shows Context over 5h, then Week over Fable, never the box vitals, which stay in Session status", async () => {
        await render({
            sessionStatus: {
                ...STATUS,
                limits: [
                    { id: "week_fable", label: "Week (Fable)", percent: 18 },
                    { id: "week_all", label: "Week (all models)", percent: 63 },
                    { id: "session", label: "5h", percent: 40 },
                ],
                vitals: { cpu_pct: 34, ram_pct: 62, sampled_at_ms: Date.now() },
            },
        });
        await lookOn();
        const labels = () =>
            Array.from(header().querySelectorAll(".mj_HeaderControls .mj_UsageLabel"), (el) => el.textContent);
        // The fit sets `hidden` on a column that has left the row.
        const shown = () =>
            Array.from(
                header().querySelectorAll(".mj_HeaderControls .mn_UsageColumn:not([hidden]) .mj_UsageLabel"),
                (el) => el.textContent,
            );
        expect(labels()).toEqual(["Context", "5h", "Week", "Fable"]);
        await resizeTo(1000);
        expect(shown()).toEqual(["Context", "5h", "Week", "Fable"]);
        await resizeTo(999);
        expect(shown()).toEqual(["Context", "5h"]);
        expect(header().querySelector(".mn_ChatMeta_box")?.textContent).toBe("box-a");
        await resizeTo(860);
        expect(shown()).toEqual(["Context", "5h"]);
        await resizeTo(859);
        expect(shown()).toEqual([]);
        expect(header().querySelector("[data-header-usage]")?.hasAttribute("hidden")).toBe(true);
        await act(async () =>
            header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
        );
        expect(Array.from(header().querySelectorAll(".mn_UsageDetail_head > b"), (el) => el.textContent)).toEqual([
            "Context",
            "Session",
            "Week",
            "Fable",
            "CPU",
            "RAM",
        ]);
    });

    it("uses the design's usage names for real status ids and retains both values and resets", async () => {
        setPane(500);
        await render({
            sessionStatus: {
                ...STATUS,
                limits: [
                    { id: "session", label: "5-hour session", percent: 40 },
                    { id: "week_all", label: "Weekly all models", percent: 63 },
                    {
                        id: "week_fable_variant",
                        label: "Fable weekly",
                        percent: 18,
                        used: 18,
                        limit: 100,
                        resets: "4d",
                    },
                ],
            },
        });
        await lookOn();
        await settle();
        await act(async () =>
            header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
        );
        const panel = header().querySelector(".mn_UsagePanel")!;
        const labels = Array.from(panel.querySelectorAll(".mn_UsageDetail_head > b"), (label) => label.textContent);
        expect(labels).toEqual(["Context", "Session", "Week", "Fable"]);
        expect(panel.textContent).not.toContain("not reported");
        expect(panel.textContent).toContain("25% · 50k/200k");
        expect(panel.textContent).toContain("18% · 18/100 · resets 4d");
        expect(panel.textContent).not.toContain("No 5-hour limit on this plan");
    });

    it.each(["claude", "codex"])(
        "shows both box providers on a %s session without duplicate limits",
        async (agent_kind) => {
            setPane(500);
            const id = agent_kind === "claude" ? "week_all" : "codex:codex:secondary";
            await render({
                conversations: [{ ...CONVERSATION, agent_kind }],
                sessionStatus: { ...STATUS, limits: [{ id, label: "Weekly", percent: 9 }] },
                boxStatuses: {
                    7: {
                        reported_at: T,
                        limits: {
                            as_of: T,
                            lines: [
                                { id: "week_all", label: "Week (all models)", percent: 63, resets: "in 2 days" },
                                {
                                    id: "codex:codex:secondary",
                                    label: "Codex · Weekly",
                                    percent: 41,
                                    resets: "in 3 days",
                                },
                            ],
                        },
                    },
                },
            });
            await lookOn();
            await settle();
            await act(async () =>
                header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
            );
            const panel = header().querySelector(".mn_UsagePanel")!;
            expect([...panel.querySelectorAll(".mn_UsageDetail_head > b")].map((e) => e.textContent)).toEqual([
                "Context",
                "Claude Week",
                "Codex Weekly",
            ]);
            expect(panel.textContent).toContain("63% · resets in 2 days");
            expect(panel.textContent).toContain("41% · resets in 3 days");
            expect(panel.textContent).not.toContain("not reported");
            expect(panel.textContent).not.toContain("5-hour");
        },
    );

    it("leaves off the agent prefix when only Codex usage is shown", async () => {
        setPane(500);
        const weekly = { id: "codex:codex:primary", label: "Codex · Weekly", percent: 41 };
        await render({
            conversations: [{ ...CONVERSATION, agent_kind: "codex" }],
            sessionStatus: { ...STATUS, model: "gpt-5.1-codex", effort: "xhigh", limits: [weekly] },
            boxStatuses: { 7: { reported_at: T, limits: { as_of: T, lines: [weekly] } } },
        });
        await lookOn();
        await settle();
        await act(async () =>
            header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
        );
        const panel = header().querySelector(".mn_UsagePanel")!;
        expect([...panel.querySelectorAll(".mn_UsageDetail_head > b")].map((e) => e.textContent)).toEqual([
            "Context",
            "Weekly",
        ]);
        expect(panel.textContent).not.toContain("5-hour");
        expect(panel.querySelector(".mn_UsagePanel_footer")?.textContent).toBe("5.1-codex · X-High effort");
    });

    describe("usage popover footer", () => {
        const openPanel = async (
            sessionStatus: Record<string, unknown>,
            mode: "quiet" | "standard" | "developer" = "quiet",
            width = 1440,
        ): Promise<Element> => {
            setPane(width, width);
            await render({
                sessionStatus: { ...STATUS, ...sessionStatus },
                userSettings: { notices: true, display_mode: mode },
            });
            await lookOn();
            await settle();
            await act(async () =>
                header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
            );
            return header().querySelector(".mn_UsagePanel")!;
        };

        it.each(["quiet", "standard", "developer"] as const)(
            "shows model and effort below the meters in %s",
            async (mode) => {
                const panel = await openPanel(
                    {
                        model: "claude-opus-5-5",
                        effort: "high",
                        workdir: "/home/sam/work/example-app",
                    },
                    mode,
                );
                const [footer, workdir] = panel.querySelectorAll(".mn_UsagePanel_footer");
                expect(footer.textContent).toBe("Claude Opus · High effort");
                expect(footer.getAttribute("title")).toBe(
                    "claude-opus-5-5 \u00b7 high \u00b7 /home/sam/work/example-app",
                );
                expect(workdir.textContent).toBe("~/work/example-app");
                expect(footer.parentElement!.lastElementChild).toBe(workdir);
            },
        );

        it("shows just the model when effort is null in a narrow usage popover", async () => {
            const panel = await openPanel(
                {
                    model: "claude-opus-5-5",
                    effort: null,
                },
                "quiet",
                600,
            );
            expect(panel.querySelector(".mn_UsagePanel_footer")!.textContent).toBe("Claude Opus");
        });

        it.each([
            ["xhigh", [{ value: "auto", label: "Adaptive" }], "X-High"],
            ["xhigh", [{ value: "xhigh", label: "Extra High" }], "Extra High"],
            ["auto", [{ value: "auto", label: "Adaptive" }], "Adaptive"],
            ["ultracode", [{ value: "ultracode" }], "Ultracode"],
        ] as const)("formats effort %s with options %j", async (effort, effort_levels, label) => {
            const panel = await openPanel({ model: "claude-opus-5-5", effort, effort_levels });
            expect(panel.querySelector(".mn_UsagePanel_footer")?.textContent).toBe(`Claude Opus · ${label} effort`);
        });

        it("omits the model line when the model is unknown", async () => {
            const panel = await openPanel({ model: undefined, effort: "high", workdir: undefined });
            expect(panel.querySelector(".mn_UsagePanel_footer")).toBeNull();
        });

        it("drops the Box, Agent, Model and Working folder rows", async () => {
            const panel = await openPanel({ model: "claude-opus-5-5", effort: "high", workdir: "/srv/app" });
            expect(panel.querySelector(".mn_UsagePanel_details, dl, dt, dd")).toBeNull();
            for (const label of ["Box", "Agent", "Model and effort", "Working folder"]) {
                expect(panel.textContent).not.toContain(label);
            }
        });
    });

    it("reconciles the popover's weekly quota with the active account window, not the newest report", async () => {
        setPane(500);
        const now = Date.now();
        const weekly = (percent: number, days: number) => ({
            id: "codex:codex:secondary",
            label: "Codex · Weekly",
            percent,
            resets_at: new Date(now + days * 86_400_000).toISOString(),
        });
        const box = (percent: number, days: number, age: number) => ({
            reported_at: now,
            codex_account: { id: "acct-1" },
            limits: {
                as_of: now - age,
                lines: [
                    weekly(percent, days),
                    { id: "codex:codex:primary", label: "Codex · 5-hour", percent: percent ? 12 : 35 },
                ],
            },
        });
        await render({
            conversations: [{ ...CONVERSATION, agent_kind: "codex" }],
            sessionStatus: { ...STATUS, limits: [weekly(96, 2)] },
            boxStatuses: { 7: box(96, 2, 0), 8: box(0, 7, 60_000) },
        });
        await lookOn();
        await settle();
        await act(async () =>
            header().querySelector<HTMLButtonElement>('button[aria-label="Session status"]')!.click(),
        );
        const panel = header().querySelector(".mn_UsagePanel")!;
        expect(panel.querySelector('[aria-label="Weekly"]')?.getAttribute("aria-valuenow")).toBe("0");
        expect(panel.querySelector('[aria-label="Codex · 5-hour"]')?.getAttribute("aria-valuenow")).toBe("12");
        expect(panel.textContent).not.toContain("No 5-hour limit on this plan");
        expect(panel.textContent).not.toContain("96%");
    });

    it("keeps Files, Compact and the usage in the header on a wide pane", async () => {
        await render({ sessionStatus: STATUS, userSettings: { notices: true, display_mode: "standard" } });
        await lookOn();
        await settle();
        expect(header().querySelector(".mj_MediaBrowserToggle")).not.toBeNull();
        expect(header().querySelector(".mj_CompactButton")).not.toBeNull();
        expect(header().querySelector(".mj_UsageCluster")).not.toBeNull();
        const items = await openMenu();
        expect(items).not.toContain("Media, files and links");
        expect(items).not.toContain("Compact conversation");
        expect(items).not.toContain("Session status");
    });

    it("leaves the current look's header and menu as they were on a narrow pane", async () => {
        setPane(390, 390);
        await render({ sessionStatus: STATUS });
        await settle();
        expect(header().querySelector(".mj_MediaBrowserToggle")).not.toBeNull();
        expect(header().querySelector(".mj_UsageCluster")).not.toBeNull();
        const items = await openMenu();
        expect(items).not.toContain("Media, files and links");
        expect(items).not.toContain("Compact conversation");
        expect(items).not.toContain("Usage");
        expect(container.querySelector(".mj_ConversationMenu")?.hasAttribute("data-look")).toBe(false);
        expect(container.querySelector(".mj_ConversationMenu")!.className).toBe(
            "mj_HeaderMenu mj_ConversationMenu mj_ConversationMenu_withSections",
        );
    });

    it("marks the bar as running only while the chat's agent works, and only in the new look", async () => {
        const client = await render();
        const bar = (): HTMLElement => container.querySelector<HTMLElement>(".mj_Composer_wrapper")!;
        expect(bar().hasAttribute("data-running")).toBe(false);

        await lookOn();
        expect(bar().hasAttribute("data-running")).toBe(true);

        await act(async () => patchState(client, { conversations: [{ ...CONVERSATION, session_state: "idle" }] }));
        expect(bar().hasAttribute("data-running")).toBe(false);
    });

    it("shows historical model names, falls back to the box, and leaves the old look alone", async () => {
        const events = ["claude-opus-5-5", "claude-fable-5", "gpt-5.6-sol", undefined].flatMap(
            (model, index) =>
                [
                    {
                        seq: 2 * index + 1,
                        convo_id: "c1",
                        ts: T + index * 600_000,
                        sender: "user:alice",
                        type: "text",
                        payload: { body: "Review the notes." },
                    },
                    {
                        seq: 2 * index + 2,
                        convo_id: "c1",
                        ts: T + index * 600_000 + 1000,
                        sender: "agent:box-a",
                        type: "text",
                        payload: { body: "Ready.", ...(model ? { model } : {}) },
                    },
                ] satisfies JournalEvent[],
        );
        await render({ conversations: [{ ...CONVERSATION, last_seq: 8, read_up_to_seq: 8 }], events });
        const names = () =>
            [...container.querySelectorAll(".mj_SenderName_displayName")].map((name) => name.textContent);
        expect(names()).toEqual(["box-a", "box-a", "box-a", "box-a"]);
        await lookOn();
        expect(names()).toEqual(["Opus 5.5", "Fable 5", "Codex", "box-a"]);
    });

    it("adds the box beside the model only in a room of the user's own agents", async () => {
        const events = ["agent:box-a", "agent:box-b"].map((sender, index): JournalEvent => ({
            seq: index + 1,
            convo_id: "c1",
            ts: T + index * 600_000,
            sender,
            type: "text",
            payload: { body: "Ready.", model: "claude-opus-5-6" },
        }));
        const client = await render({ conversations: [{ ...CONVERSATION, last_seq: 2, read_up_to_seq: 2 }], events });
        await lookOn();
        const rows = () =>
            [...container.querySelectorAll(".mj_EventTile .mj_SenderName")].map((row) =>
                [...row.querySelectorAll(".mj_SenderName_displayName, .mj_SenderName_detail")].map(
                    (part) => part.textContent,
                ),
            );
        expect(rows()).toEqual([["Opus 5.6"], ["Opus 5.6"]]);
        await act(async () =>
            patchState(client, { conversations: [{ ...CONVERSATION, participant_convos: ["c2", "c3"] }] }),
        );
        expect(rows()).toEqual([
            ["Opus 5.6", "box-a"],
            ["Opus 5.6", "box-b"],
        ]);
    });

    const transcript = (...entries: [string, JournalEvent["type"], JournalEvent["payload"]][]): JournalEvent[] =>
        entries.map(([sender, type, payload], index) => ({
            seq: index + 1,
            convo_id: "c1",
            ts: T + index * 1000,
            sender,
            type,
            payload,
        }));
    const senderNames = () =>
        [...container.querySelectorAll(".mj_SenderName_displayName")].map((name) => name.textContent);

    it("names a turn by its reply's model across an approval in Developer view", async () => {
        await render({
            conversations: [{ ...CONVERSATION, last_seq: 6, read_up_to_seq: 6 }],
            userSettings: { notices: true, display_mode: "developer" },
            events: transcript(
                ["agent:box-a", "text", { body: "Ready.", model: "claude-opus-5-5" }],
                ["user:alice", "text", { body: "Run the checks." }],
                ["agent:box-a", "tool_output", { command: "make", exit_code: 0 }],
                ["agent:box-a", "permission_request", { description: "Run make test?", request_id: "r1" }],
                ["user:alice", "prompt_reply", { target_seq: 4, choice: "Allow" }],
                ["agent:box-a", "text", { body: "The checks pass.", model: "claude-opus-5-6" }],
            ),
        });
        await lookOn();
        expect(senderNames()).toEqual(["Opus 5.5", "Opus 5.6"]);
    });

    it("never names a turn by a message the transcript leaves out", async () => {
        await render({
            conversations: [{ ...CONVERSATION, last_seq: 4, read_up_to_seq: 4 }],
            userSettings: { notices: true, display_mode: "developer" },
            events: transcript(
                ["user:alice", "text", { body: "Run the checks." }],
                ["agent:box-a", "tool_output", { command: "make", exit_code: 0 }],
                ["agent:box-a", "text", { body: "Filed a task.", fallback_for: "item" }],
                ["agent:box-a", "text", { body: "The checks pass.", model: "claude-opus-5-6" }],
            ),
        });
        await lookOn();
        expect(container.textContent).not.toContain("Filed a task.");
        expect(senderNames()).toEqual(["Opus 5.6"]);
    });

    it("keeps the name of work that is over when the session's model changes", async () => {
        const client = await render({
            conversations: [{ ...CONVERSATION, session_state: "running", last_seq: 2, read_up_to_seq: 2 }],
            userSettings: { notices: true, display_mode: "developer" },
            sessionStatus: { model: "claude-opus-5-5" },
            events: transcript(
                ["user:alice", "text", { body: "Run the checks." }],
                ["agent:box-a", "tool_output", { command: "make", exit_code: 0 }],
            ),
        });
        await lookOn();
        expect(senderNames()).toEqual(["Opus 5.5"]);
        const idle = [{ ...CONVERSATION, session_state: "waiting", last_seq: 2, read_up_to_seq: 2 }];
        await act(async () => patchState(client, { conversations: idle }));
        expect(senderNames()).toEqual(["box-a"]);
        await act(async () => patchState(client, { sessionStatus: { model: "claude-opus-5-6" } }));
        expect(senderNames()).toEqual(["box-a"]);
    });

    it("draws a phone transcript after a status frame with malformed options", async () => {
        const width = window.innerWidth;
        Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
        try {
            const options = [{ value: "example-model", label: 5 }, null];
            await render({
                sessionStatus: mergeSessionStatus(undefined, {
                    model: "example-model",
                    model_options: options,
                } as unknown as SessionStatus),
                conversations: [{ ...CONVERSATION, session_state: "running" }],
                events: transcript(
                    ["user:alice", "text", { body: "Run the checks." }],
                    ["agent:box-a", "tool_output", { command: "make", exit_code: 0 }],
                ),
                textStreams: { s1: "Looking at the notes" },
            });
            await lookOn();
            expect(senderNames().at(-1)).toBe("example-model");
        } finally {
            Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
        }
    });

    it("names a stream before the agent's first message by the session's model", async () => {
        await render({
            conversations: [{ ...CONVERSATION, session_state: "running" }],
            events: [EVENTS[0]],
            textStreams: { s1: "Looking at the notes" },
            sessionStatus: { model: "claude-opus-5-6" },
        });
        await lookOn();
        expect(EVENTS[0].sender).toBe("user:alice");
        const stream = container.querySelector(".mj_Markdown_streaming")!.closest(".mj_EventTile")!;
        expect(stream.querySelector(".mj_SenderName_displayName")!.textContent).toBe("Opus 5.6");
    });

    it("names only the agent's own message by its model; other senders keep their names", async () => {
        await render({
            conversations: [{ ...CONVERSATION, last_seq: 6, read_up_to_seq: 6 }],
            events: [
                ...EVENTS,
                ...[
                    { sender: "user:alice", body: "And the notes?" },
                    { sender: "journal", body: "Card from the journal." },
                    { sender: "user:alice", body: "Thanks." },
                    { sender: "agent:claude", body: "Written before a model switch." },
                ].map(({ sender, body }, index): JournalEvent => ({
                    seq: 3 + index,
                    convo_id: "c1",
                    ts: T + (2 + index) * 600_000,
                    sender,
                    type: "text",
                    payload: { body },
                })),
            ],
        });
        await lookOn();
        const names = [...container.querySelectorAll(".mj_SenderName_displayName")].map((name) => name.textContent);
        expect(names).toEqual(["Opus 4", "journal", "claude"]);
        const initials = [...container.querySelectorAll(".mn_SenderInitial")].map((initial) => initial.textContent);
        expect(initials).toEqual(["O", "J", "C"]);
    });
});

describe("new chat screen: the message bar", () => {
    const glyphPaths = (button: Element | null): string[] =>
        [...(button?.querySelectorAll("path, rect") ?? [])].map(
            (shape) => shape.getAttribute("d") ?? `rect ${shape.getAttribute("width")}`,
        );

    it("draws the design's attach, mic and stop glyphs, and only in the new look", async () => {
        await render();
        const attach = (): Element | null => container.querySelector('button[aria-label="Attach a file"]');
        const mic = (): Element | null => container.querySelector(".mj_ComposerMic");
        const stop = (): Element | null => container.querySelector(".mj_StopTurn");
        expect(attach()!.querySelector(".mn_BarGlyph")).toBeNull();
        expect(mic()!.querySelector(".mn_BarGlyph")).toBeNull();
        expect(stop()!.querySelector(".mn_StopGlyph")).toBeNull();

        await lookOn();
        // A plain plus (no circle), the mic capsule on its stand, a rounded square.
        expect(glyphPaths(attach())).toEqual(["M12 5v14M5 12h14"]);
        expect(glyphPaths(mic())).toEqual(["rect 6", "M6 11.5a6 6 0 0 0 12 0M12 17.5V21"]);
        expect(glyphPaths(stop())).toEqual(["rect 11"]);
        expect(glyphPaths(sendButton())).toEqual(["M12 19V6M6.5 11.5L12 6l5.5 5.5"]);
    });

    it("keeps following through programmatic scroll events while the new chat settles", async () => {
        const client = await render();
        await lookOn();
        const panel = container.querySelector<HTMLElement>(".mj_ChatView_messagePanel")!;
        let top = 0;
        let height = 1000;
        const write = jest.fn((value: number) => {
            top = Math.min(value, height - 300);
        });
        Object.defineProperties(panel, {
            scrollHeight: { configurable: true, get: () => height },
            clientHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, get: () => top, set: write },
        });
        await act(async () => {
            patchState(client, { textStreams: { example: "History and live text arrive" } });
        });
        expect(top).toBe(700);
        expect(write).toHaveBeenCalledTimes(1);
        write.mockClear();

        // The browser can deliver a scroll event from the previous pin after new rows
        // have grown the list. It is not evidence that the reader scrolled up.
        height += 100;
        await act(async () => {
            panel.dispatchEvent(new Event("scroll", { bubbles: true }));
        });
        expect(container.querySelector(".mj_JumpToBottom")).toBeNull();
        await act(async () => {
            patchState(client, { textStreams: { example: "More live text" } });
        });
        expect(top).toBe(800);
        expect(write).toHaveBeenCalledTimes(1);

        // At a settled tail, scrolling to a reading position must still release it.
        top = 400;
        await act(async () => {
            panel.dispatchEvent(new Event("scroll", { bubbles: true }));
        });
        expect(container.querySelector(".mj_JumpToBottom")).not.toBeNull();
        write.mockClear();
        await act(async () => {
            height += 20;
            patchState(client, { textStreams: { example: "More live text arrives" } });
        });
        expect(write).not.toHaveBeenCalled();
        expect(top).toBe(400);
    });

    it.each(["jump", "scroll"])(
        "keeps a %s to latest authoritative through delayed stream scroll events",
        async (action) => {
            const client = await render();
            await lookOn();
            const panel = container.querySelector<HTMLElement>(".mj_ChatView_messagePanel")!;
            let top = 700;
            let height = 1000;
            Object.defineProperties(panel, {
                scrollHeight: { configurable: true, get: () => height },
                clientHeight: { configurable: true, value: 300 },
                scrollTop: {
                    configurable: true,
                    get: () => top,
                    set: (value: number) => {
                        top = Math.min(value, height - 300);
                    },
                },
            });
            const stream = async (text: string): Promise<void> => {
                await act(async () => {
                    height += 100;
                    patchState(client, { textStreams: { reply: text } });
                });
            };
            // A durable send, followed by multiple reply chunks.
            await act(async () =>
                patchState(client, {
                    sendTick: 1,
                    events: [...EVENTS, { ...EVENTS[0], seq: 3, ts: T + 2000, payload: { body: "Another question" } }],
                }),
            );
            await stream("First chunk");
            await stream("Second chunk");
            await act(async () => {
                panel.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
                top -= 300;
                panel.dispatchEvent(new Event("scroll", { bubbles: true }));
            });
            expect(container.querySelector(".mj_JumpToBottom")).not.toBeNull();
            await act(async () => {
                if (action === "jump") container.querySelector<HTMLButtonElement>(".mj_JumpToBottom")!.click();
                else {
                    panel.dispatchEvent(new WheelEvent("wheel", { deltaY: 300, bubbles: true }));
                    top = height - 300;
                    panel.dispatchEvent(new Event("scroll", { bubbles: true }));
                }
            });
            expect(top).toBe(height - 300);
            // The stream grows before the browser delivers the jump's scroll event.
            height += 100;
            await act(async () => panel.dispatchEvent(new Event("scroll", { bubbles: true })));
            await stream("Third chunk");
            await stream("Fourth chunk");
            expect(top).toBe(height - 300);
            expect(container.querySelector(".mj_JumpToBottom")).toBeNull();
        },
    );

    it.each(["bottom", "timeout"])("keeps the reader's place and collapses the jump on %s", async (collapse) => {
        const client = await render();
        await lookOn();
        const panel = container.querySelector<HTMLElement>(".mj_ChatView_messagePanel")!;
        let top = 700;
        const height = 1000;
        const write = jest.fn((value: number) => {
            top = Math.min(value, height - 300);
        });
        Object.defineProperties(panel, {
            scrollHeight: { configurable: true, get: () => height },
            clientHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, get: () => top, set: write },
        });
        await act(async () => {
            panel.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
            top -= 300;
            panel.dispatchEvent(new Event("scroll", { bubbles: true }));
        });
        const jump = container.querySelector<HTMLButtonElement>(".mn_ChatControls .mj_JumpToBottom")!;
        const arrow = jump.querySelector("svg");
        expect(arrow).not.toBeNull();
        expect(jump.getAttribute("aria-label")).toBe("Jump to latest");
        write.mockClear();
        jest.useFakeTimers();
        try {
            await act(async () =>
                patchState(client, {
                    sendTick: 1,
                    sendAfterSeq: Math.max(...EVENTS.map((event) => event.seq)),
                    events: [...EVENTS, { ...EVENTS[0], seq: 30, ts: T + 2000, payload: { body: "Another question" } }],
                }),
            );
            expect(top).toBe(400);
            expect(write).not.toHaveBeenCalled();
            expect(jump.getAttribute("aria-label")).toBe("Sent. Jump to latest");
            expect(jump.textContent).toBe("Sent ✓ · Jump to latest");
            expect(jump.querySelector("svg")).toBe(arrow);
            expect(container.querySelectorAll(".mj_JumpToBottom")).toHaveLength(1);
            expect(container.querySelector(".mj_JumpToBottom_pill")).toBeNull();

            await act(async () =>
                patchState(client, {
                    events: [
                        ...EVENTS,
                        { ...EVENTS[0], seq: 30, ts: T + 2000, payload: { body: "Another question" } },
                        { ...EVENTS[0], seq: 31, sender: "agent:test", ts: T + 3000, payload: { body: "An answer" } },
                    ],
                }),
            );
            expect(top).toBe(400);
            expect(jump.hasAttribute("data-sent")).toBe(true);
            if (collapse === "timeout") {
                act(() => jest.advanceTimersByTime(2000));
                await act(async () => patchState(client, { sendTick: 2, sendAfterSeq: 31 }));
                act(() => jest.advanceTimersByTime(3999));
                expect(jump.hasAttribute("data-sent")).toBe(true);
                act(() => jest.advanceTimersByTime(1));
                expect(top).toBe(400);
                expect(container.querySelector(".mj_JumpToBottom")).toBe(jump);
                expect(jump.getAttribute("aria-label")).toBe("Jump to latest");
                expect(jump.querySelector("svg")).toBe(arrow);
            } else {
                await act(async () => {
                    panel.dispatchEvent(new WheelEvent("wheel", { deltaY: 600, bubbles: true }));
                    top = height - 300;
                    panel.dispatchEvent(new Event("scroll", { bubbles: true }));
                });
                expect(container.querySelector(".mj_JumpToBottom")).toBeNull();
            }
            expect(container.querySelector(".mn_ChatJump[data-sent]")).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });

    it("does not restore a history request's old scroll position after jumping and scrolling again", async () => {
        const events = EVENTS.map((event) => ({ ...event, seq: event.seq + 1 }));
        const client = await render({ events, hasOlderHistory: true });
        await lookOn();
        const panel = container.querySelector<HTMLElement>(".mj_ChatView_messagePanel")!;
        let top = 1700;
        let height = 2000;
        const write = jest.fn((value: number) => {
            top = Math.min(value, height - 300);
        });
        Object.defineProperties(panel, {
            scrollHeight: { configurable: true, get: () => height },
            clientHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, get: () => top, set: write },
        });
        const load = jest.spyOn(client, "loadOlderHistory").mockImplementation(async () => {
            patchState(client, { loadingHistory: true });
        });
        const scroll = async (position: number): Promise<void> => {
            await act(async () => {
                top = position;
                panel.dispatchEvent(new Event("scroll", { bubbles: true }));
            });
        };
        await act(async () => {
            panel.dispatchEvent(new WheelEvent("wheel", { deltaY: -1500, bubbles: true }));
        });
        await scroll(200);
        if (!load.mock.calls.length)
            await act(async () => container.querySelector<HTMLButtonElement>(".mj_LoadHistory")!.click());
        expect(load).toHaveBeenCalledTimes(1);
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_JumpToBottom")!.click());
        expect(top).toBe(1700);
        await scroll(900);
        await scroll(1100);
        write.mockClear();
        await act(async () => {
            height += 100;
            patchState(client, { events: [EVENTS[0], ...events], loadingHistory: false, hasOlderHistory: false });
        });
        // JSDOM has no row geometry. The browser check exercises the windowed list's
        // live anchor; the old request must never write to the scroller.
        expect(write).not.toHaveBeenCalled();
        expect(top).toBe(1100);
    });

    it.each(["wheel", "touchmove"])("releases the live tail on upward %s before the scroll event", async (input) => {
        const client = await render();
        await lookOn();
        const panel = container.querySelector<HTMLElement>(".mj_ChatView_messagePanel")!;
        let top = 700;
        let height = 1000;
        const write = jest.fn((value: number) => {
            top = Math.min(value, height - 300);
        });
        Object.defineProperties(panel, {
            scrollHeight: { configurable: true, get: () => height },
            clientHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, get: () => top, set: write },
        });
        const jump = () => container.querySelector(".mj_JumpToBottom");
        await act(async () => {
            if (input === "wheel") {
                panel.dispatchEvent(new WheelEvent("wheel", { deltaY: -30, bubbles: true }));
            } else {
                for (const [type, clientY] of [
                    ["touchstart", 100],
                    ["touchmove", 130],
                ] as const) {
                    panel.dispatchEvent(new TouchEvent(type, { touches: [{ clientY } as Touch], bubbles: true }));
                }
            }
            // A stream frame arrives before the browser delivers the native scroll event.
            top -= 30;
            height += 20;
            patchState(client, { textStreams: { example: "More text" } });
        });
        expect(write).not.toHaveBeenCalled();
        expect(top).toBe(670);
        expect(jump()).not.toBeNull();

        // Still within the old 80px tail threshold: more chunks must not re-arm following.
        await act(async () => {
            panel.dispatchEvent(new Event("scroll", { bubbles: true }));
            await new Promise((resolve) => requestAnimationFrame(resolve));
        });
        await act(async () => {
            height += 20;
            patchState(client, { textStreams: { example: "More text arrives" } });
        });
        expect(write).not.toHaveBeenCalled();
        expect(jump()).not.toBeNull();

        // A deliberate return to the actual tail resumes following and hides the jump arrow.
        await act(async () => {
            top = height - 300;
            panel.dispatchEvent(new Event("scroll", { bubbles: true }));
        });
        expect(jump()).toBeNull();
    });

    it("uses the prototype jump arrow only in the new look", async () => {
        await render();
        const panel = container.querySelector<HTMLElement>(".mj_ChatView_messagePanel")!;
        Object.defineProperties(panel, {
            scrollHeight: { configurable: true, value: 1000 },
            clientHeight: { configurable: true, value: 300 },
        });
        await act(async () => {
            panel.scrollTop = 100;
            panel.dispatchEvent(new Event("scroll", { bubbles: true }));
            await new Promise((resolve) => requestAnimationFrame(resolve));
        });
        const jump = () => container.querySelector(".mj_JumpToBottom");
        expect(jump()?.textContent).toBe("↓");
        await lookOn();
        expect(jump()?.querySelector("path")?.getAttribute("d")).toBe("M12 5v13M6.5 12.5L12 18l5.5-5.5");
    });

    it("lets the field grow to ten lines in the new look", async () => {
        await render();
        await lookOn();
        const field = container.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input")!;
        const measurement = container.querySelector("textarea[data-composer-measure]")!;
        Object.defineProperty(measurement, "scrollHeight", { configurable: true, get: () => 400 });
        await act(async () => {
            const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
            setValue.call(field, "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl");
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        // Ten 16px lines plus 14px above and below; the current look stops at 144px.
        expect(field.style.height).toBe("188px");
    });

    it("marks the Coordinator's chat, so its bar spans the column; an ordinary chat is not marked", async () => {
        await render();
        await lookOn();
        expect(body().hasAttribute("data-coordinator")).toBe(false);
        await act(async () => root.unmount());
        root = createRoot(container);
        await render({ coordinatorConvoId: "c1" });
        expect(body().hasAttribute("data-coordinator")).toBe(true);
    });
});

describe("new chat screen: header styles", () => {
    const css = readFileSync(join(__dirname, "../new/chats/chat-screen.pcss"), "utf8");

    it("draws the header avatar on the surface with a hairline ring", () => {
        expect(css).toMatch(
            /\.mn_ChatAvatar \{[^}]*background: var\(--matron-surface-card\);[^}]*box-shadow: inset 0 0 0 var\(--matron-border-hair\) var\(--matron-line-default\);/,
        );
    });

    it("uses the shared header count badge and hides its question glyph in the new look", () => {
        expect(css).toMatch(
            /\.mn_RoomsBadge,\s*\[data-look="new"\] \.mj_ChatHeader :is\(\.mj_ChatTasksToggle, \.mj_HeaderOverflowTrigger\) \.mj_TrackerNeedsYouBadge,\s*\[data-look="new"\]\.mj_HeaderMenu \.mn_HeaderTasksItem \.mj_TrackerNeedsYouBadge \{/,
        );
        expect(css).toMatch(/\.mn_HeaderTasksItem \.mj_TrackerNeedsYouBadge svg \{\s*display: none;/);
    });
});

describe("new chat screen: timeline styles", () => {
    const css = readFileSync(join(__dirname, "../new/chats/chat-screen.pcss"), "utf8");

    it("keeps the scroll lane full width and centres its inner frame above 700px", () => {
        expect(css).toMatch(/\[data-look="new"\] \.mj_ChatView_messageList \{\s*padding: 0 var\(--mn-frame-gutter\)/);
        expect(css.match(/\.mj_ChatView_messageList \{/g)).toHaveLength(1);
        expect(css).toContain("--mn-frame-gutter: var(--matron-space-panel-gutter)");
        expect(css).toContain("--mn-frame-max: 1400px");
        expect(css).toContain(
            "--mn-frame-gutter: max(var(--matron-space-panel-gutter), (100cqw - var(--mn-frame-max)) / 2)",
        );
    });

    it("lets agent bubbles containing a Markdown table use the full column width", () => {
        expect(css).toMatch(/\.mj_Markdown:has\(\.mn_MarkdownTable\) \{\s*max-width: 100%;/);
    });

    it("sizes agent bubbles to their content using card material, retaining the reader bubble fill", () => {
        expect(css).toMatch(
            /width: fit-content;\s*max-width: var\(--mn-agent-bubble-max\);[^}]*background: var\(--matron-surface-card\);[^}]*box-shadow: var\(--matron-shadow-glass\);/,
        );
        expect(css).toMatch(
            /\.mj_EventTile\[data-self="true"\] \.mj_EventTile_line\.mj_EventTile_line_dated,\s*\[data-look="new"\] \.mj_EventTile\[data-self="true"\] \.mn_CaptionBubble \{[^}]*background: var\(--matron-surface-own-bubble\);/,
        );
    });
});

describe("new chat screen: message bar styles", () => {
    const css =
        readFileSync(join(__dirname, "../new/chats/chat-screen.pcss"), "utf8") +
        readFileSync(join(__dirname, "../new/composer.pcss"), "utf8");

    it("keeps the desktop bar in a narrow pane: the phone capsule needs a phone-size window", () => {
        const phone = css.slice(css.indexOf("@media (max-width: 599px)"));
        expect(phone).toMatch(/\.mj_Composer_wrapper \{\s*width: auto;/);
        for (const block of css.split("@container mj-chat").slice(1))
            expect(block.slice(0, block.indexOf("\n}\n"))).not.toMatch(/\.mj_Composer_wrapper/);
    });

    it("centres the text in the field with even gaps above and below as it grows", () => {
        expect(css).toMatch(
            /padding: calc\(\(var\(--matron-height-glass\) - var\(--matron-line-composer\)\) \/ 2\) var\(--matron-space-6\);/,
        );
        expect(css).toMatch(/line-height: var\(--matron-line-composer\);/);
    });

    it("keeps the default composer gutters and shares the wide frame", () => {
        expect(css).toMatch(/\.mj_ChatView_body \{[^}]*--mn-bar-width: calc\(100% - 2 \* var\(--matron-space-4\)\);/);
        expect(css).toContain("--mn-bar-width: calc(100% - 2 * var(--mn-frame-gutter))");
    });

    it("turns the running ring round Stop, keeps an empty Send at full colour, and draws no line on the bar", () => {
        expect(css).toMatch(/\.mn_StopRing_arc \{[^}]*animation: mn-ring-spin/);
        expect(css).toMatch(/\.mj_ComposerSend:disabled \{\s*opacity: 1;/);
        expect(css).not.toMatch(/\.mj_Composer_wrapper\[data-running\]::after/);
    });

    it("gives Stop Send's size and a 44px target", () => {
        expect(css).toMatch(
            /\.mj_StopTurn::before \{[^}]*inset: calc\(\s*\(var\(--matron-height-send\) - var\(--matron-height-glass\)\) \/ 2\s*\);/,
        );
    });
});

describe("new chat screen: the activity pill", () => {
    const turnEvents = (messages: number): JournalEvent[] => {
        const events: JournalEvent[] = [
            { seq: 1, convo_id: "c1", ts: T, sender: "user:alice", type: "text", payload: { body: "Ship it." } },
        ];
        for (let index = 0; index < messages; index += 1) {
            const at = events.length;
            events.push(
                {
                    seq: at + 1,
                    convo_id: "c1",
                    ts: T + (at + 1) * 1000,
                    sender: "agent:claude",
                    type: "tool_output",
                    payload: { command: `pnpm test --shard ${index + 1}`, exit_code: 0, snippet: "ok" },
                },
                {
                    seq: at + 2,
                    convo_id: "c1",
                    ts: T + (at + 2) * 1000,
                    sender: "agent:claude",
                    type: "text",
                    payload: { body: `Message ${index + 1} of the turn.`, from: "assistant", model: "claude-opus-4" },
                },
            );
        }
        return events;
    };

    it("keeps one pill, fixed over the thread, while a turn with a steps card streams three messages", async () => {
        const client = await render({
            userSettings: { notices: true, display_mode: "standard" },
            events: turnEvents(1),
            conversations: [{ ...CONVERSATION, last_seq: 3, read_up_to_seq: 3 }],
        });
        await lookOn();
        for (const count of [2, 3]) {
            const events = turnEvents(count);
            await act(async () =>
                patchState(client, {
                    events,
                    conversations: [{ ...CONVERSATION, last_seq: events.length, read_up_to_seq: events.length }],
                }),
            );
        }

        const pill = container.querySelector<HTMLElement>('[data-spec="chat.activity"]');
        expect(pill).not.toBeNull();
        // Not a message in the scrolling list: it sits in the overlay layer with Stop.
        expect(pill!.closest("ol")).toBeNull();
        expect(pill!.closest(".mj_ChatView_messagePanel")).toBeNull();
        expect(pill!.parentElement!.querySelector(":scope > .mj_StopTurn")).not.toBeNull();
        expect(container.querySelectorAll('[data-spec="chat.activity"]')).toHaveLength(1);
        expect(container.textContent).toContain("Message 3 of the turn.");
        expect(pill!.textContent).toMatch(/^(Working|Thinking|Running.*?) · \d+ s$/);
        // v1 "dot wave": three decorative dots lead the words while the agent runs.
        const dots = pill!.querySelector(":scope > .mn_ActivityDots");
        expect(dots?.getAttribute("aria-hidden")).toBe("true");
        expect(dots?.querySelectorAll(":scope > i")).toHaveLength(3);
        expect(pill!.firstElementChild).toBe(dots);
        // The turn's card no longer carries a "Working…" line where the turn began.
        const card = container.querySelector(".mj_TurnCard");
        expect(card).not.toBeNull();
        expect(card!.textContent).not.toMatch(/Working…/);
    });

    it("shows the pill's words and pins it 8 px above the bar, just inside its left edge", () => {
        const css = readFileSync(join(__dirname, "../new/composer.pcss"), "utf8");
        const rule = (selector: string): string => {
            const at = css.indexOf(`${selector} {`);
            expect(at).toBeGreaterThan(-1);
            return css.slice(at, css.indexOf("}", at));
        };
        const pill = rule('[data-look="new"] .mj_TypingIndicator.mj_Activity');
        expect(pill).toMatch(/position: absolute;/);
        expect(pill).toMatch(/bottom: var\(--matron-space-4\);/);
        expect(pill).toMatch(/left: var\(--mn-pill-left\);/);
        expect(rule('[data-look="new"] .mj_TypingIndicator.mj_Activity > .mn_ActivityText')).toMatch(/width: auto;/);
        expect(css).not.toMatch(/\.mj_Activity > span:nth-child\(2\),/);
    });

    it("leaves the pill out once the agent stops", async () => {
        await render({
            events: turnEvents(3),
            conversations: [{ ...CONVERSATION, session_state: "idle", last_seq: 7, read_up_to_seq: 7 }],
        });
        await lookOn();
        expect(container.querySelector('[data-spec="chat.activity"]')).toBeNull();
        expect(container.querySelector(".mn_ActivityDots")).toBeNull();
    });
});

describe("ordinary new-look feedback", () => {
    const toast = (): HTMLElement | null => document.querySelector(".mn_Toast");
    it("shows an archive Undo after the originating chat closes, then unarchives it", async () => {
        const client = await render();
        await lookOn();
        await act(async () => client.archiveConversation("c1"));
        expect(client.getSnapshot().archivedIds.has("c1")).toBe(true);
        expect(toast()?.textContent).toContain("Archived");
        expect(toast()?.querySelector(".mn_Toast_action")?.textContent).toBe("Undo");
        await act(async () => toast()?.querySelector<HTMLButtonElement>(".mn_Toast_action")?.click());
        expect(client.getSnapshot().archivedIds.has("c1")).toBe(false);
        expect(toast()?.textContent).toBe("Unarchived");
    });

    it("replaces ordinary feedback and expires 4200ms after the latest notice", async () => {
        const client = await render();
        await lookOn();
        jest.useFakeTimers();
        try {
            await act(async () => client.pinConversation("c1"));
            expect(toast()?.textContent).toBe("Pinned");
            await act(async () => jest.advanceTimersByTime(4000));
            await act(async () => client.unpinConversation("c1"));
            expect(toast()?.textContent).toBe("Unpinned");
            await act(async () => jest.advanceTimersByTime(4199));
            expect(toast()?.textContent).toBe("Unpinned");
            await act(async () => jest.advanceTimersByTime(1));
            expect(toast()).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });

    it("uses a toast for code copy success and failure without relabelling the button", async () => {
        const copy = jest.spyOn(clipboard, "copyText").mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        try {
            await render({
                events: [{ ...EVENTS[1], payload: { body: "\u0060\u0060\u0060js\nconst x = 1;\n\u0060\u0060\u0060" } }],
            });
            await lookOn();
            const button = container.querySelector<HTMLButtonElement>('[aria-label="Copy code"]')!;
            await act(async () => button.click());
            expect(toast()?.textContent).toBe("Copied");
            expect(button.textContent).toBe("Copy code");
            await act(async () => button.click());
            expect(toast()?.textContent).toBe("Copy failed");
            expect(button.textContent).toBe("Copy code");
            expect(toast()?.getAttribute("role")).toBe("alert");
        } finally {
            copy.mockRestore();
        }
    });

    it("reports an outbox write failure without erasing the draft", async () => {
        const client = await render();
        await lookOn();
        const send = jest.spyOn(client, "sendMessage").mockRejectedValue(new Error("Storage full"));
        const field = container.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input")!;
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        try {
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "hello");
                field.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => sendButton()?.click());
            expect(send).toHaveBeenCalledWith("hello", "c1");
            expect(toast()?.textContent).toBe("Couldn’t send message");
            expect(field.value).toBe("hello");
        } finally {
            warn.mockRestore();
            send.mockRestore();
        }
    });

    it("uses one alert for an operation error; current look keeps its inline error", async () => {
        const client = await render();
        await act(async () => patchState(client, { controlError: "Couldn't update pins" }));
        expect(toast()).toBeNull();
        expect(container.querySelector(".mj_ConnectionError")?.textContent).toContain("Couldn't update pins");
        await lookOn();
        expect(toast()?.getAttribute("role")).toBe("alert");
        expect(toast()?.textContent).toBe("Couldn't update pins");
        expect(container.querySelector(".mj_ConnectionError")).toBeNull();
    });
});
