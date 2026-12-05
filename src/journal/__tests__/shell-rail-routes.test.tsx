/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new frame's rail, entry by entry: each tap lands on its own route and screen. Chats opens
 * the chat list (the last open chat beside it, or the list alone) and never the Coordinator,
 * which has its own entry and takes the full width.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import type { ClientState, Conversation, Session } from "../types";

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
    snippet: "",
    created_at: 1,
    read_up_to_seq: 5,
    ...over,
});

function signedInClient(conversations: Conversation[], over: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations,
        selectedConversationId: undefined,
        events: [],
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
        ...over,
    };
    return client;
}

let root: Root;
let container: HTMLDivElement;

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});

beforeEach(() => {
    // With the new frame on, the app opens the address the page is at; start each test at none.
    window.history.replaceState(null, "", "/");
    sessionStorage.clear();
    localStorage.clear();
    archiveStore.read(SESSION);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    setLook("shell", "current");
});

async function render(client: MatronJournalClient): Promise<void> {
    await act(async () => root.render(<MatronApp client={client} />));
}

/** A window `width` wide, as matchMedia's max-width queries see it; resize() fires their changes. */
function mockWindowWidth(width: number): { resize: (next: number) => void; restore: () => void } {
    const real = window.matchMedia;
    let current = width;
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => {
        const max = Number(/max-width: (\d+)px/.exec(query)?.[1] ?? Infinity);
        return {
            matches: current <= max,
            media: query,
            addEventListener: (_: string, listener: () => void) => listeners.add(listener),
            removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
        };
    }) as unknown as typeof window.matchMedia;
    return {
        resize: (next) => {
            current = next;
            for (const listener of [...listeners]) listener();
        },
        restore: () => {
            window.matchMedia = real;
        },
    };
}

const railButton = (key: string): HTMLButtonElement =>
    container.querySelector<HTMLButtonElement>(`[data-testid="nav-rail"] button[data-nav="${key}"]`)!;
/** The Chats list column is shown unless the frame marks it hidden for the destination. */
const listShown = (): boolean =>
    container.querySelector<HTMLElement>(".mj_App_wrapper")!.getAttribute("data-chat-list") !== "hidden";

describe("the new frame's rail routes", () => {
    let widthMock: ReturnType<typeof mockWindowWidth>;
    beforeEach(() => {
        widthMock = mockWindowWidth(1200);
        act(() => {
            setLook("shell", "new");
            setLook("chats", "new");
        });
    });
    afterEach(() => {
        widthMock.restore();
        act(() => setLook("chats", "current"));
    });

    const coordinated = (over: Partial<ClientState> = {}): MatronJournalClient => {
        const client = signedInClient([convo("c1"), convo("coord", { title: "Coordinator" })], {
            coordinatorConvoId: "coord",
            ...over,
        });
        // The tracker and ops views fetch from the journal; the rail's routing is what is under test.
        for (const name of ["openTrackerView", "openOpsView"] as const) {
            jest.spyOn(client, name).mockImplementation(((opts?: unknown) => {
                const patch = (client as unknown as { state: ClientState }).state;
                (client as unknown as { state: ClientState }).state = {
                    ...patch,
                    selectedConversationId: undefined,
                    ...(name === "openOpsView"
                        ? { opsView: { open: true } as ClientState["opsView"] }
                        : { trackerView: { open: true, ...(opts as object) } as ClientState["trackerView"] }),
                };
                (client as unknown as { emit?: () => void }).emit?.();
            }) as never);
        }
        return client;
    };

    /**
     * selectConversation as the rail sees it: the selection moves and the window's recent chats
     * record it, as the real one does; nothing is fetched.
     */
    const selectsInPlace = (client: MatronJournalClient): void => {
        jest.spyOn(client, "selectConversation").mockImplementation(async (id: string) => {
            (client as unknown as { rememberChat(session: Session, id: string): void }).rememberChat(SESSION, id);
            (client as unknown as { state: ClientState }).state = {
                ...(client as unknown as { state: ClientState }).state,
                selectedConversationId: id,
            };
            (client as unknown as { emit?: () => void }).emit?.();
        });
    };
    const patchState = (client: MatronJournalClient, over: Partial<ClientState>): void => {
        act(() => {
            (client as unknown as { state: ClientState }).state = {
                ...(client as unknown as { state: ClientState }).state,
                ...over,
            };
            (client as unknown as { emit?: () => void }).emit?.();
        });
    };

    it("Chats leaves the Coordinator for the chat list on a wide window", async () => {
        const client = coordinated({ selectedConversationId: "coord" });
        await render(client);
        expect(listShown()).toBe(false);
        await act(async () => railButton("conversations").click());
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(window.location.pathname).toBe("/app/chats");
        expect(listShown()).toBe(true);
        expect(railButton("coordinator").getAttribute("aria-current")).toBeNull();
        expect(railButton("conversations").getAttribute("aria-current")).toBe("page");
    });

    it("Chats goes back to the last open chat when there is one", async () => {
        const client = coordinated();
        selectsInPlace(client);
        await act(async () => client.selectConversation("c1"));
        jest.spyOn(client, "openCoordinator").mockImplementation(async () => {
            (client as unknown as { state: ClientState }).state = {
                ...(client as unknown as { state: ClientState }).state,
                selectedConversationId: "coord",
            };
            (client as unknown as { emit?: () => void }).emit?.();
            return true;
        });
        await render(client);
        await act(async () => railButton("coordinator").click());
        expect(window.location.pathname).toBe("/app/coordinator");
        await act(async () => railButton("conversations").click());
        await act(async () => undefined);
        expect(client.getSnapshot().selectedConversationId).toBe("c1");
        expect(window.location.pathname).toBe("/app/chats/c1");
    });

    it("Coordinator opens full width, with no chat list", async () => {
        const client = coordinated();
        jest.spyOn(client, "openCoordinator").mockImplementation(async () => {
            (client as unknown as { state: ClientState }).state = {
                ...(client as unknown as { state: ClientState }).state,
                selectedConversationId: "coord",
            };
            (client as unknown as { emit?: () => void }).emit?.();
            return true;
        });
        await render(client);
        await act(async () => railButton("coordinator").click());
        expect(window.location.pathname).toBe("/app/coordinator");
        expect(listShown()).toBe(false);
        expect(railButton("coordinator").getAttribute("aria-current")).toBe("page");
    });

    it("Chats leaves a Coordinator that was on screen before its id was known", async () => {
        // A reload restores the Coordinator's conversation before hello_ok names it the Coordinator.
        const client = coordinated({ selectedConversationId: "coord", coordinatorConvoId: undefined });
        selectsInPlace(client);
        await render(client);
        expect(listShown()).toBe(true);
        patchState(client, { coordinatorConvoId: "coord" });
        expect(listShown()).toBe(false);
        await act(async () => railButton("conversations").click());
        await act(async () => undefined);
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(window.location.pathname).toBe("/app/chats");
        expect(listShown()).toBe(true);
    });

    it("Chats from For you, the Coordinator still selected behind it, reopens the last chat", async () => {
        const client = coordinated();
        selectsInPlace(client);
        await act(async () => client.selectConversation("c1"));
        // The real tracker view keeps the selection underneath it.
        jest.spyOn(client, "openTrackerView").mockImplementation(((opts?: object) =>
            patchState(client, { trackerView: { open: true, ...opts } as ClientState["trackerView"] })) as never);
        await render(client);
        patchState(client, { selectedConversationId: "coord" });
        await act(async () => railButton("decisions").click());
        expect(window.location.pathname).toBe("/app/for-you");
        await act(async () => railButton("conversations").click());
        await act(async () => undefined);
        expect(client.getSnapshot().selectedConversationId).toBe("c1");
        expect(window.location.pathname).toBe("/app/chats/c1");
    });

    it("Chats after a reload reopens the chat open before it, not the Coordinator", async () => {
        const first = coordinated();
        selectsInPlace(first);
        await act(async () => first.selectConversation("c1"));
        await render(first);
        await act(async () => root.unmount());
        root = createRoot(container);
        // The same window, reloaded on the Coordinator.
        window.history.replaceState(null, "", "/");
        const client = coordinated({ selectedConversationId: "coord" });
        selectsInPlace(client);
        await render(client);
        expect(listShown()).toBe(false);
        await act(async () => railButton("conversations").click());
        await act(async () => undefined);
        expect(client.getSnapshot().selectedConversationId).toBe("c1");
        expect(window.location.pathname).toBe("/app/chats/c1");
    });

    it("the Chats key leaves the Coordinator, as the rail does", async () => {
        const client = coordinated({ selectedConversationId: "coord" });
        selectsInPlace(client);
        await render(client);
        expect(listShown()).toBe(false);
        // Ctrl+4 in the installed window (the test window matches display-mode standalone), Alt+4 in a tab.
        await act(async () => {
            for (const init of [{ ctrlKey: true }, { altKey: true }])
                document.dispatchEvent(
                    new KeyboardEvent("keydown", { key: "4", code: "Digit4", bubbles: true, ...init }),
                );
        });
        await act(async () => undefined);
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(window.location.pathname).toBe("/app/chats");
        expect(listShown()).toBe(true);
    });

    it("the phone tab bar's Chats leaves the Coordinator for the list", async () => {
        widthMock.resize(400);
        const client = coordinated({ selectedConversationId: "c1" });
        selectsInPlace(client);
        await render(client);
        patchState(client, { selectedConversationId: "coord" });
        await act(async () =>
            container.querySelector<HTMLButtonElement>('.mn_ShellTabBar [data-tab="chats"]')!.click(),
        );
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(window.location.pathname).toBe("/app/chats");
    });

    it.each([
        ["decisions", "/app/for-you"],
        ["projects", "/app/projects"],
        ["memories", "/app/memories"],
        ["ops", "/app/ops"],
        ["search", "/app/search"],
    ])("%s opens its own route, without the chat list", async (key, path) => {
        const client = coordinated({ selectedConversationId: "c1" });
        await render(client);
        expect(listShown()).toBe(true);
        await act(async () => railButton(key).click());
        expect(window.location.pathname).toBe(path);
        expect(railButton(key).getAttribute("aria-current")).toBe("page");
        expect(listShown()).toBe(false);
        // And back to Chats.
        await act(async () => railButton("conversations").click());
        expect(listShown()).toBe(true);
        expect(window.location.pathname).toMatch(/^\/app\/chats/);
    });
});
