/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { MatronJournalClient } from "../client";
import { CoordinatorAvatar } from "../CoordinatorAvatar";
import { MatronApp } from "../components";
import { loadChatsSkin } from "../chats-look";
import { reloadLooks, setAllLooks } from "../look";
import { NameIconSheet } from "../new/chats/NameIconSheet";
import { ChatAvatar } from "../new/chats/ChatScreen";
import { PinDialogNew } from "../new/coordinator/CoordinatorSheetsNew";
import type { ClientState, Conversation, ConvoPin, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const convo = (id: string, over: Partial<Conversation> = {}): Conversation => ({
    id,
    title: `Chat ${id}`,
    session_state: "idle",
    last_seq: 5,
    unread_count: 0,
    snippet: "Restarted the server",
    created_at: Date.now() - 60_000,
    last_ts: Date.now() - 60_000,
    read_up_to_seq: 5,
    agent_device_id: 7,
    ...over,
});

let root: Root;
let container: HTMLDivElement;

beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});
beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = "";
    localStorage.clear();
    reloadLooks({ fresh: true });
});

function signedIn(over: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        agents: [{ device_id: 7, name: "box-a", tag_char: null }],
        connection: "online",
        conversations: [convo("a", { own_name: "", own_icon: "" })],
        chatLabels: new Map(),
        ...over,
    };
    return client;
}

const dialog = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"]')!;
const button = (name: string): HTMLButtonElement =>
    [...document.querySelectorAll("button")].find(
        (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
    )!;
const type = (input: HTMLInputElement, value: string): void =>
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
const nameInput = (): HTMLInputElement => dialog().querySelector<HTMLInputElement>(".mn_Field_input")!;

describe("the Name and icon sheet", () => {
    async function open(
        conversation: Conversation,
        save = jest.fn().mockResolvedValue(undefined),
        coordinator = false,
    ) {
        const client = signedIn({ conversations: [conversation] });
        client.saveChatLabel = save;
        const onClose = jest.fn();
        await act(async () =>
            root.render(
                <NameIconSheet
                    client={client}
                    conversation={conversation}
                    coordinator={coordinator}
                    onClose={onClose}
                />,
            ),
        );
        return { save, onClose };
    }

    it("saves only what changed", async () => {
        const { save, onClose } = await open(convo("a", { own_name: "", own_icon: "" }));
        expect(nameInput().placeholder).toBe("Automatic title");
        expect(button("Save").disabled).toBe(true);
        type(nameInput(), "  Help   desk ");
        await act(async () => button("Save").click());
        expect(save).toHaveBeenCalledWith("a", { label: "Help desk" });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("names the agent's title and brings it back when the name is cleared", async () => {
        const { save } = await open(
            convo("a", { title: "[ab] Fix the header", own_name: "Help desk", own_icon: "🛟" }),
        );
        expect(nameInput().value).toBe("Help desk");
        expect(dialog().textContent).toContain("was: Fix the header");
        type(nameInput(), "");
        act(() => button("Emoji 🛟").click());
        act(() => button("No icon").click());
        await act(async () => button("Save").click());
        expect(save).toHaveBeenCalledWith("a", { label: "", emoji: "" });
    });

    it("stays open with the reason when the save fails", async () => {
        const { onClose } = await open(convo("a", { own_name: "" }), jest.fn().mockResolvedValue("offline"));
        type(nameInput(), "Desk");
        await act(async () => button("Save").click());
        expect(dialog().querySelector('[role="alert"]')!.textContent).toBe("offline");
        expect(nameInput().value).toBe("Desk");
        expect(onClose).not.toHaveBeenCalled();
    });

    it("folds the emoji grid on Escape without closing the sheet", async () => {
        const { onClose } = await open(convo("a", { own_name: "" }));
        act(() => button("Choose an emoji").click());
        const search = dialog().querySelector<HTMLInputElement>('[aria-label="Search emoji"]')!;
        act(() => void search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(dialog().querySelector('[aria-label="Emoji picker"]')).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("shows the Coordinator's robot as its icon", async () => {
        await open(convo("a", { own_name: "" }), undefined, true);
        expect(nameInput().placeholder).toBe("Coordinator");
        expect(button("Choose an emoji").querySelector("svg")).not.toBeNull();
    });
});

describe("the pin dialog on a journal with chat names", () => {
    async function open(conversation: Conversation, over: Partial<ClientState> = {}): Promise<MatronJournalClient> {
        const client = signedIn({ conversations: [conversation], journalPins: [], ...over });
        client.savePin = jest.fn().mockResolvedValue(undefined);
        client.saveChatLabel = jest.fn().mockResolvedValue(undefined);
        await act(async () =>
            root.render(
                <PinDialogNew
                    client={client}
                    state={client.getSnapshot()}
                    target={{ kind: "edit", convoId: "a" }}
                    onClose={jest.fn()}
                />,
            ),
        );
        return client;
    }
    const field = (): HTMLInputElement => document.querySelector<HTMLInputElement>("#mj-pin-label")!;

    it("pins a chat without freezing its title as its name", async () => {
        const client = await open(
            convo("a", { title: "[ab] A title well over the limit", own_name: "", own_icon: "" }),
        );
        expect(field().value).toBe("");
        await act(async () => button("Pin").click());
        expect(jest.mocked(client.savePin).mock.calls).toEqual([["a", { label: "" }]]);
        expect(client.saveChatLabel).not.toHaveBeenCalled();
    });

    it("takes the name away from a pinned chat in the same request", async () => {
        const pin = { convo_id: "a", label: "Help desk", emoji: "🛟", position: 0 } as ConvoPin;
        const client = await open(convo("a", { own_name: "Help desk", own_icon: "🛟" }), { journalPins: [pin] });
        type(field(), "");
        await act(async () => button("Save").click());
        expect(jest.mocked(client.savePin).mock.calls).toEqual([["a", { label: "" }]]);
        expect(client.saveChatLabel).not.toHaveBeenCalled();
    });

    it("still needs a name on a journal without them, starting from the title", async () => {
        const client = await open(convo("a", { title: "[ab] A title well over the limit" }), { chatLabels: null });
        expect(field().value).toBe("A title well over the li");
        type(field(), " ");
        expect(button("Pin").disabled).toBe(true);
        type(field(), "Desk");
        await act(async () => button("Pin").click());
        expect(client.savePin).toHaveBeenCalledWith("a", { label: "Desk" });
    });

    it("starts from the chat's own name and saves it with the pin", async () => {
        const client = await open(convo("a", { own_name: "Help desk", own_icon: "🛟" }));
        expect(field().value).toBe("Help desk");
        await act(async () => button("Pin").click());
        type(field(), "Desk");
        await act(async () => button("Pin").click());
        expect(jest.mocked(client.savePin).mock.calls).toEqual([
            // Untouched, the name is the chat's own to keep; a new pin needs one part.
            ["a", { emoji: "🛟" }],
            ["a", { label: "Desk" }],
        ]);
        expect(client.saveChatLabel).not.toHaveBeenCalled();
    });

    it("pins with the icon the chat has by then, unless one was picked here", async () => {
        const client = signedIn({ conversations: [convo("a", { own_name: "Desk", own_icon: "🛟" })], journalPins: [] });
        client.savePin = jest.fn().mockResolvedValue("offline");
        const show = async (own_icon: string): Promise<void> =>
            act(async () =>
                root.render(
                    <PinDialogNew
                        client={client}
                        state={{
                            ...client.getSnapshot(),
                            conversations: [convo("a", { own_name: "Desk", own_icon })],
                        }}
                        target={{ kind: "edit", convoId: "a" }}
                        onClose={jest.fn()}
                    />,
                ),
            );
        await show("🛟");
        await show("🚀");
        await act(async () => button("Pin").click());
        expect(client.savePin).toHaveBeenLastCalledWith("a", { emoji: "🚀" });
        act(() => button("Use first letter").click());
        await act(async () => button("Pin").click());
        expect(client.savePin).toHaveBeenLastCalledWith("a", { emoji: "" });
    });

    it("sends only what was changed on a pinned chat, over a name given elsewhere meanwhile", async () => {
        const pin = { convo_id: "a", label: "Help desk", emoji: "🛟", position: 0 } as ConvoPin;
        const onClose = jest.fn();
        const named = (own_name: string): Partial<ClientState> => ({
            conversations: [convo("a", { own_name, own_icon: "🛟" })],
            journalPins: [{ ...pin, label: own_name }],
        });
        const client = signedIn(named("Help desk"));
        client.savePin = jest.fn().mockResolvedValue("offline");
        const show = async (over: Partial<ClientState>): Promise<void> =>
            act(async () =>
                root.render(
                    <PinDialogNew
                        client={client}
                        state={{ ...client.getSnapshot(), ...over }}
                        target={{ kind: "edit", convoId: "a" }}
                        onClose={onClose}
                    />,
                ),
            );
        await show({});
        await show(named("Named elsewhere"));
        act(() => button("Use first letter").click());
        await act(async () => button("Save").click());
        expect(client.savePin).toHaveBeenLastCalledWith("a", { emoji: "" });
        await act(async () => root.render(<></>));
        await show({});
        await act(async () => button("Save").click());
        expect(client.savePin).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe("where the icon shows", () => {
    it("takes the place of a box picture in the header circle", async () => {
        await act(async () => root.render(<ChatAvatar boxAvatar="blob" icon="🛟" running />));
        expect(container.querySelector(".mn_ChatAvatar.mn_RunRing")!.textContent).toBe("🛟");
        await act(async () => root.render(<ChatAvatar />));
        expect(container.innerHTML).toBe("");
    });

    it("replaces the Coordinator's robot only once the user picks one", async () => {
        const robot = (props: React.SVGProps<SVGSVGElement>): React.ReactElement => <svg data-robot {...props} />;
        const state = { coordinatorConvoId: "a" };
        const plain = signedIn(state);
        const named = signedIn({ ...state, chatLabels: new Map([["a", { label: "", emoji: "🧭" }]]) });
        await act(async () => root.render(<CoordinatorAvatar client={plain} fallback={robot} />));
        expect(container.querySelector("[data-robot]")).not.toBeNull();
        await act(async () => root.render(<CoordinatorAvatar client={named} fallback={robot} />));
        expect(container.textContent).toBe("🧭");
        await act(async () => root.render(<CoordinatorAvatar picture client={named} fallback={robot} />));
        expect(container.querySelector("[data-robot]")).not.toBeNull();
    });

    it("offers Name and icon in the row's menu only where the journal keeps them", async () => {
        window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
        setAllLooks("new");
        await loadChatsSkin();
        for (const chatLabels of [new Map(), null]) {
            const client = signedIn({ chatLabels });
            await act(async () => root.render(<MatronApp client={client} />));
            const row = container.querySelector<HTMLElement>(".mn_ChatRow")!;
            await act(async () => {
                row.dispatchEvent(
                    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
                );
            });
            const items = [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent);
            expect(items.length).toBeGreaterThan(2);
            expect(items.includes("Name and icon…")).toBe(chatLabels !== null);
            await act(async () => root.unmount());
            root = createRoot(container);
        }
    });
});
