/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame behind the `shell` look switch: the wrapper's markers, the rail's names, the
 * phone tab bar with its More page, and the stylesheet's width steps. The current frame must
 * stay as it is while the switch is off.
 */

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import {
    chatOverlayQuery,
    openShellMore,
    SHELL_RAIL_WIDTH,
    SHELL_STACKED_MAX,
    shellChatListShown,
    shellTab,
    shellTabBarVisible,
} from "../new/shell/shell-layout";
import type { ClientState, Conversation, Session, TrackerViewState } from "../types";
import { trackerItem } from "./tracker-fixtures";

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
        userSettings: { notices: true, display_mode: "standard" },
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

const wrapper = (): HTMLElement => container.querySelector<HTMLElement>(".mj_App_wrapper")!;
const tabBar = (): HTMLElement | null => container.querySelector('[data-testid="shell-tab-bar"]');
const tab = (key: string): HTMLButtonElement => tabBar()!.querySelector<HTMLButtonElement>(`[data-tab="${key}"]`)!;

describe("the app frame look switch", () => {
    it("leaves the current frame unmarked and without a tab bar", async () => {
        await render(signedInClient([convo("c1")]));
        expect(wrapper().hasAttribute("data-shell")).toBe(false);
        expect(tabBar()).toBeNull();
        expect(container.querySelector('button[data-nav="conversations"]')!.textContent).toBe("Conversations");
    });

    it("marks the wrapper, renames Conversations to Chats and adds the tab bar when on", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        expect(wrapper().dataset.shell).toBe("new");
        expect(document.body.querySelector(".mn_ShellStatusEdge")).toBeNull();
        expect(wrapper().dataset.tabbar).toBe("on");
        expect(container.querySelector('[data-testid="nav-rail"] button[data-nav="conversations"]')!.textContent).toBe(
            "Chats",
        );
        expect([...tabBar()!.querySelectorAll("[data-tab]")].map((b) => b.getAttribute("data-tab"))).toEqual([
            "coordinator",
            "for-you",
            "chats",
            "more",
        ]);
        expect(tab("chats").getAttribute("aria-current")).toBe("page");
    });

    it("keeps the installed status-edge sample outside the shell across navigation", async () => {
        const original = Object.getOwnPropertyDescriptor(navigator, "standalone");
        Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
        try {
            setLook("shell", "new");
            const client = signedInClient([convo("c1")]);
            await render(client);
            const edge = document.body.querySelector(".mn_ShellStatusEdge");
            expect(edge?.parentElement).toBe(document.body);
            expect(edge?.getAttribute("aria-hidden")).toBe("true");
            expect(wrapper().querySelector(".mn_ShellStatusEdge")).toBeNull();
            await act(async () => {
                (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                    selectedConversationId: "c1",
                });
            });
            expect(wrapper().dataset.tabbar).toBeUndefined();
            expect(document.body.querySelector(".mn_ShellStatusEdge")).toBe(edge);
            await act(async () => root.render(null));
            expect(document.body.querySelector(".mn_ShellStatusEdge")).toBeNull();
        } finally {
            if (original) Object.defineProperty(navigator, "standalone", original);
            else Reflect.deleteProperty(navigator, "standalone");
        }
    });

    it("hides the tab bar on an open chat and shows it on the list", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
        expect(wrapper().dataset.tabbar).toBeUndefined();
    });
});

describe("the Chats list column", () => {
    const forYouItem = { trackerView: { open: true, view: "inbox", selectedItemId: 7 } as TrackerViewState };
    const projects = { trackerView: { open: true, view: "missions" } as TrackerViewState };
    const ops = { opsView: { open: true } as ClientState["opsView"] };
    const coordinator = { coordinatorConvoId: "coord", selectedConversationId: "coord" };
    const pinned = { coordinatorConvoId: "coord", selectedConversationId: "c1", pinnedIds: new Set(["c1"]) };

    it("is marked hidden on the Coordinator, For you, Projects and Ops, keeping the rail and the tab bar host", async () => {
        setLook("shell", "new");
        for (const over of [forYouItem, projects, ops, coordinator]) {
            await act(async () => root.unmount());
            root = createRoot(container);
            await render(signedInClient([convo("c1")], over));
            expect(wrapper().dataset.chatList).toBe("hidden");
            expect(container.querySelector(".mj_Sidebar_outerWrapper [data-testid='nav-rail']")).not.toBeNull();
            expect(container.querySelector(".mj_Sidebar_outerWrapper .mn_ShellTabBarHost")).not.toBeNull();
        }
    });

    it("shows on Chats, an open chat and a pinned chat", async () => {
        setLook("shell", "new");
        for (const over of [{}, { selectedConversationId: "c1" }, pinned]) {
            await act(async () => root.unmount());
            root = createRoot(container);
            await render(signedInClient([convo("c1"), convo("coord")], over));
            expect(wrapper().dataset.chatList).toBeUndefined();
            expect(container.querySelector(".mj_ConversationListPanel")).not.toBeNull();
        }
    });

    it("keeps Back on the Coordinator on phones", async () => {
        const back = (): Element | null => container.querySelector(".mj_ChatHeader .mj_BackButton");
        for (const [shell, over, shown] of [
            ["new", coordinator, true],
            ["new", { selectedConversationId: "c1" }, true],
            ["new", pinned, true],
            ["current", coordinator, true],
        ] as const) {
            setLook("shell", shell);
            await act(async () => root.unmount());
            root = createRoot(container);
            window.history.replaceState(null, "", "/");
            await render(signedInClient([convo("c1"), convo("coord")], over));
            expect(back() !== null).toBe(shown);
        }
    });

    it("keeps the Coordinator as a root page at rail widths", async () => {
        const width = mockWindowWidth(1200);
        try {
            setLook("shell", "new");
            await render(signedInClient([convo("c1"), convo("coord")], coordinator));
            expect(container.querySelector(".mj_ChatHeader .mj_BackButton")).toBeNull();
            await act(async () => width.resize(390));
            expect(container.querySelector(".mj_ChatHeader .mj_BackButton")).not.toBeNull();
            expect(wrapper().dataset.tabbar).toBe("on");
        } finally {
            width.restore();
        }
    });

    it("is left alone in the current frame", async () => {
        await render(signedInClient([convo("c1")], forYouItem));
        expect(wrapper().hasAttribute("data-chat-list")).toBe(false);
    });

    it("follows the destination", () => {
        const base = signedInClient([convo("c1"), convo("coord")]).getSnapshot();
        expect(shellChatListShown({ ...base })).toBe(true);
        expect(shellChatListShown({ ...base, ...coordinator })).toBe(false);
        expect(shellChatListShown({ ...base, ...forYouItem })).toBe(false);
        expect(shellChatListShown({ ...base, ...projects })).toBe(false);
        expect(shellChatListShown({ ...base, ...ops })).toBe(false);
    });
});

describe("leaving Chats for a page that hides the list", () => {
    const rail = (key: string): HTMLButtonElement =>
        container.querySelector<HTMLButtonElement>(`[data-testid="nav-rail"] button[data-nav="${key}"]`)!;
    const listWidth = (): string =>
        container
            .querySelector<HTMLElement>(".mj_Sidebar_outerWrapper")!
            .style.getPropertyValue("--mj-left-panel-width");

    it("moves focus from inside the list to the new page's heading", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        const search = container.querySelector<HTMLInputElement>(".mj_ConversationListPanel input")!;
        search.focus();
        expect(document.activeElement).toBe(search);
        await act(async () => rail("decisions").click());
        expect(wrapper().dataset.chatList).toBe("hidden");
        const heading = container.querySelector<HTMLElement>(".mj_ChatView_wrapper h1")!;
        expect(heading).not.toBeNull();
        expect(document.activeElement).toBe(heading);
        expect(heading.tabIndex).toBe(-1);
    });

    it("moves focus from inside the list to the Coordinator, which takes the list's room", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1"), convo("coord")], { coordinatorConvoId: "coord" });
        await render(client);
        const search = container.querySelector<HTMLInputElement>(".mj_ConversationListPanel input")!;
        search.focus();
        // What the rail's Coordinator entry does once the journal names it.
        await act(async () =>
            (client as unknown as { patch(over: Partial<ClientState>): void }).patch({
                selectedConversationId: "coord",
            }),
        );
        expect(wrapper().dataset.chatList).toBe("hidden");
        const heading = container.querySelector<HTMLElement>('.mj_ChatHeader [role="heading"][aria-level="1"]')!;
        expect(heading).not.toBeNull();
        expect(document.activeElement).toBe(heading);
        expect(heading.tabIndex).toBe(-1);
    });

    it("leaves focus that was outside the list where it is", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        rail("projects").focus();
        await act(async () => rail("projects").click());
        expect(wrapper().dataset.chatList).toBe("hidden");
        expect(document.activeElement).toBe(rail("projects"));
    });

    it("leaves focus alone in the current frame, where the list stays", async () => {
        await render(signedInClient([convo("c1")]));
        const search = container.querySelector<HTMLInputElement>(".mj_ConversationListPanel input")!;
        search.focus();
        await act(async () => rail("decisions").click());
        expect(document.activeElement).toBe(search);
    });

    it("keeps the dragged list width through a Projects round trip", async () => {
        setLook("shell", "new");
        const widthGetter = jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
        try {
            await render(signedInClient([convo("c1")]));
            const resizer = container.querySelector<HTMLElement>('[data-id="lp-resizer"]')!;
            await act(async () => {
                resizer.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 517 }));
                // The list starts past the new frame's 82 rail: 382 is 300 of list (the default is 435).
                resizer.dispatchEvent(new MouseEvent("pointermove", { clientX: 382, bubbles: true }));
                resizer.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
            });
            expect(listWidth()).toBe("300px");
            expect(localStorage.getItem("matron_sidebar_width")).toBe("300");
            await act(async () => rail("projects").click());
            expect(wrapper().dataset.chatList).toBe("hidden");
            await act(async () => rail("conversations").click());
            expect(wrapper().dataset.chatList).toBeUndefined();
            expect(listWidth()).toBe("300px");
            expect(localStorage.getItem("matron_sidebar_width")).toBe("300");
            // A fresh load still reads the dragged width.
            await act(async () => root.unmount());
            root = createRoot(container);
            await render(signedInClient([convo("c1")]));
            expect(listWidth()).toBe("300px");
            widthGetter.mockReturnValue(791);
            await act(async () => window.dispatchEvent(new Event("resize")));
            expect(listWidth()).toBe("293px");
            expect(localStorage.getItem("matron_sidebar_width")).toBe("300");
            widthGetter.mockReturnValue(1200);
            await act(async () => window.dispatchEvent(new Event("resize")));
            expect(listWidth()).toBe("300px");
            await act(async () =>
                container
                    .querySelector('[data-id="lp-resizer"]')!
                    .dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
            );
            expect(listWidth()).toBe("435px");
            expect(localStorage.getItem("matron_sidebar_width")).toBeNull();
        } finally {
            widthGetter.mockRestore();
        }
    });
});

describe("the phone tab bar", () => {
    it("switches destinations and badges only For you when chats are unread", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1", { unread_count: 2, read_up_to_seq: 3 })], {
            inboxItems: [trackerItem({ num: 7, state: "open", awaiting: "user" })],
        });
        await render(client);
        expect(tab("chats").querySelector(".mn_ShellBadge")).toBeNull();
        expect(tab("chats").getAttribute("aria-label")).toBe("Chats");
        expect(tab("for-you").querySelector(".mn_ShellBadge")?.textContent).toBe("1");
        expect(tab("for-you").getAttribute("aria-label")).toBe("For you, 1 need you");
        await act(async () => tab("for-you").click());
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "inbox" });
        expect(tab("for-you").getAttribute("aria-current")).toBe("page");
        await act(async () => tab("chats").click());
        expect(client.getSnapshot().trackerView?.open).toBeFalsy();
    });

    it("opens More with the other destinations and Settings, and closes on Escape", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await act(async () => tab("more").click());
        const page = (): HTMLElement | null => container.querySelector(".mn_ShellMore");
        expect([...page()!.querySelectorAll("[data-nav]")].map((b) => b.getAttribute("data-nav"))).toEqual([
            "projects",
            "memories",
            "ops",
            "settings",
        ]);
        expect(page()!.querySelectorAll(".mn_ShellMore_chevron")).toHaveLength(4);
        expect(page()!.querySelector('[data-nav="integrations"]')).toBeNull();
        expect(page()!.tagName).toBe("SECTION");
        expect(page()!.getAttribute("aria-labelledby")).toBe("mn-more-title");
        expect(page()!.querySelectorAll(".mn_ShellMore_row")).toHaveLength(4);
        expect(container.querySelector(".mn_ShellMore_scrim")).toBeNull();
        expect(page()!.getAttribute("role")).not.toBe("dialog");
        expect(tab("more").getAttribute("aria-current")).toBe("page");
        expect(tab("chats").hasAttribute("aria-current")).toBe(false);
        expect(document.activeElement).toBe(page()!.querySelector("h1"));
        expect(window.location.pathname).toBe("/app/more");
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
            // Browser history traversal is asynchronous.
            await new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
        });
        expect(page()).toBeNull();
        expect(window.location.pathname).toBe("/app/chats");
        expect(document.activeElement).toBe(tab("more"));
        await act(async () => tab("more").click());
        await act(async () => page()!.querySelector<HTMLButtonElement>('[data-nav="memories"]')!.click());
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "memories" });
        expect(page()).toBeNull();
        expect(tab("more").getAttribute("aria-current")).toBe("page");
    });

    it("leads to Docs from More where the journal can list documents", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        (client as unknown as { patch: (state: object) => void }).patch({ features: { docs_list_v1: true } });
        await render(client);
        await act(async () => tab("more").click());
        const rows = [...container.querySelectorAll<HTMLElement>(".mn_ShellMore [data-nav]")];
        expect(rows.map((row) => row.dataset.nav)).toEqual(["projects", "docs", "memories", "ops", "settings"]);
        await act(async () => rows[1].click());
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "docs" });
        expect(tab("more").getAttribute("aria-current")).toBe("page");
    });

    it("restores the More page and its heading when browser history returns to it", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        await act(async () => tab("more").click());
        await act(async () => tab("for-you").click());
        await act(async () => {
            const popped = new Promise<void>((resolve) =>
                window.addEventListener("popstate", () => resolve(), { once: true }),
            );
            window.history.back();
            await popped;
        });
        expect(window.location.pathname).toBe("/app/more");
        expect(tab("more").getAttribute("aria-current")).toBe("page");
        expect(document.activeElement).toBe(container.querySelector(".mn_ShellMore_title"));
        await act(async () => {
            const popped = new Promise<void>((resolve) =>
                window.addEventListener("popstate", () => resolve(), { once: true }),
            );
            window.history.forward();
            await popped;
        });
        expect(window.location.pathname).toBe("/app/for-you");
        expect(container.querySelector(".mn_ShellMore")).toBeNull();
        expect(tab("for-you").getAttribute("aria-current")).toBe("page");
    });

    it("does not leave More or its tab bar mounted when switching to the current frame", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        await act(async () => tab("more").click());
        await act(async () => setLook("shell", "current"));
        expect(container.querySelector(".mn_ShellMore")).toBeNull();
        expect(tabBar()).toBeNull();
        expect(wrapper().hasAttribute("data-shell")).toBe(false);
    });

    it("opens Search from its circle, which then is the current one", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        const search = (): HTMLButtonElement => tabBar()!.querySelector<HTMLButtonElement>(".mn_ShellSearch")!;
        await act(async () => search().click());
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "search" });
        expect(search().getAttribute("aria-current")).toBe("page");
        expect(tabBar()!.querySelectorAll('[data-tab][aria-current="page"]')).toHaveLength(0);
    });

    it("returns to Chats from the Coordinator with Back, then allows tab navigation", async () => {
        setLook("shell", "new");
        const coordinatorOpen = { coordinatorConvoId: "coord", selectedConversationId: "coord" };
        const client = signedInClient([convo("c1"), convo("coord")], coordinatorOpen);
        await render(client);
        expect(tab("coordinator").getAttribute("aria-current")).toBe("page");
        expect(wrapper().dataset.tabbar).toBe("on");
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_ChatHeader .mj_BackButton")!.click());
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(tab("chats").getAttribute("aria-current")).toBe("page");
        expect(wrapper().dataset.tabbar).toBe("on");

        await act(async () => tab("for-you").click());
        await act(async () => tab("chats").click());
        expect(client.getSnapshot().trackerView?.open).toBeFalsy();
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(tab("chats").getAttribute("aria-current")).toBe("page");
    });

    it("keeps More in screen order, lets Tab leave the page and switches tabs", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        await act(async () => tab("more").click());
        const rows = [...container.querySelectorAll<HTMLButtonElement>(".mn_ShellMore_row")];
        const title = container.querySelector<HTMLHeadingElement>(".mn_ShellMore_title")!;
        expect(document.activeElement).toBe(title);
        act(() => title.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
        expect(document.activeElement).toBe(rows[0]);
        act(() => rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
        expect(document.activeElement).toBe(rows[1]);
        act(() => rows[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })));
        expect(document.activeElement).toBe(rows[0]);
        rows[rows.length - 1].focus();
        const tabKey = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
        act(() => rows[rows.length - 1].dispatchEvent(tabKey));
        expect(tabKey.defaultPrevented).toBe(false);
        expect(
            rows[rows.length - 1].compareDocumentPosition(tab("coordinator")) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        await act(async () => tab("for-you").click());
        expect(container.querySelector(".mn_ShellMore")).toBeNull();
        expect(tab("for-you").getAttribute("aria-current")).toBe("page");
        expect(document.activeElement).toBe(tab("for-you"));
        expect(window.location.pathname).toBe("/app/for-you");
    });

    describe("on a window that changes width", () => {
        let window_: ReturnType<typeof mockWindowWidth>;
        afterEach(() => window_.restore());

        it("opens More for another screen only while the tab bar shows", async () => {
            window_ = mockWindowWidth(390);
            setLook("shell", "new");
            await render(signedInClient([convo("c1")]));
            expect(container.querySelector(".mn_ShellMore")).toBeNull();
            let opened = false;
            act(() => {
                opened = openShellMore();
            });
            expect(opened).toBe(true);
            expect(container.querySelector(".mn_ShellMore")).not.toBeNull();
            act(() => window_.resize(800));
            expect(openShellMore()).toBe(false);
            expect(container.querySelector(".mn_ShellMore")).toBeNull();
        });

        it("closes More, and stops taking Escape, when the window grows past the tab bar", async () => {
            window_ = mockWindowWidth(390);
            setLook("shell", "new");
            await render(signedInClient([convo("c1")]));
            await act(async () => tab("more").click());
            expect(container.querySelector(".mn_ShellMore")).not.toBeNull();
            act(() => window_.resize(800));
            expect(container.querySelector(".mn_ShellMore")).toBeNull();
            expect(tab("more").hasAttribute("aria-haspopup")).toBe(false);
            const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
            act(() => {
                document.dispatchEvent(escape);
            });
            expect(escape.defaultPrevented).toBe(false);
            // Back to phone width the page stays closed until asked for.
            act(() => window_.resize(390));
            expect(container.querySelector(".mn_ShellMore")).toBeNull();
        });

        it("closes More when its page drops the tab bar", async () => {
            window_ = mockWindowWidth(390);
            setLook("shell", "new");
            const client = signedInClient([convo("c1")]);
            await render(client);
            await act(async () => tab("more").click());
            await act(async () => {
                (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch({
                    selectedConversationId: "c1",
                });
            });
            expect(container.querySelector(".mn_ShellMore")).toBeNull();
        });

        const railChats = (): HTMLButtonElement =>
            container.querySelector<HTMLButtonElement>('[data-testid="nav-rail"] button[data-nav="conversations"]')!;

        it("lands the rail's Chats on the list where the list and the chat stack", async () => {
            window_ = mockWindowWidth(700);
            setLook("shell", "new");
            const client = signedInClient([convo("c1")], { selectedConversationId: "c1" });
            await render(client);
            await act(async () => railChats().click());
            expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        });

        it("keeps the open chat beside the list on a wide window, and in the current frame", async () => {
            window_ = mockWindowWidth(1200);
            setLook("shell", "new");
            const client = signedInClient([convo("c1")], { selectedConversationId: "c1" });
            await render(client);
            await act(async () => railChats().click());
            expect(client.getSnapshot().selectedConversationId).toBe("c1");

            await act(async () => root.unmount());
            root = createRoot(container);
            window_.resize(390);
            setLook("shell", "current");
            const current = signedInClient([convo("c1")], { selectedConversationId: "c1" });
            await render(current);
            await act(async () => railChats().click());
            expect(current.getSnapshot().selectedConversationId).toBe("c1");
        });
    });
});

describe("the rail's shortcut tooltips", () => {
    const realMatchMedia = window.matchMedia;
    const realPlatform = Object.getOwnPropertyDescriptor(Navigator.prototype, "platform")!;
    afterEach(() => {
        window.matchMedia = realMatchMedia;
        Object.defineProperty(Navigator.prototype, "platform", realPlatform);
    });

    const railEntry = (key: string): HTMLButtonElement =>
        container.querySelector<HTMLButtonElement>(`[data-testid="nav-rail"] button[data-nav="${key}"]`)!;
    const settings = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!;
    const installedWindow = (): void => {
        window.matchMedia = ((query: string) => ({
            matches: query === "(display-mode: standalone)",
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
        })) as unknown as typeof window.matchMedia;
    };
    const platform = (value: string): void => {
        Object.defineProperty(Navigator.prototype, "platform", { get: () => value, configurable: true });
    };
    const coordinated = (): MatronJournalClient =>
        signedInClient([convo("c1", { unread_count: 2, read_up_to_seq: 3 }), convo("coord")], {
            coordinatorConvoId: "coord",
        });

    /** The tooltip of an entry with a shortcut: an aria-hidden layer, so the button has no title. */
    const tip = (nav: string): string | null => {
        const button = railEntry(nav);
        const layer = button.querySelector(".mj_NavRail_tip");
        expect(button.hasAttribute("title")).toBe(false);
        expect(layer?.getAttribute("aria-hidden")).toBe("true");
        return layer?.getAttribute("title") ?? null;
    };

    it("leaves the current frame's tooltips as they were", async () => {
        platform("Linux x86_64");
        await render(coordinated());
        expect(railEntry("coordinator").title).toBe("Coordinator");
        expect(railEntry("decisions").title).toBe("For you");
        expect(railEntry("conversations").title).toBe("Conversations");
        expect(railEntry("decisions").hasAttribute("aria-keyshortcuts")).toBe(false);
        expect(railEntry("decisions").querySelector(".mj_NavRail_tip")).toBeNull();
        expect(railEntry("search").title).toBe("Search (Ctrl+K)");
        expect(settings().title).toBe("Settings · connected");
    });

    it("shows Alt digits in a browser tab off a Mac, and keeps the accessible names", async () => {
        platform("Linux x86_64");
        setLook("shell", "new");
        await render(coordinated());
        expect(tip("coordinator")).toBe("Coordinator (Alt+1)");
        expect(tip("projects")).toBe("Projects (Alt+2)");
        expect(tip("decisions")).toBe("For you (Alt+3)");
        expect(tip("conversations")).toBe("Chats (Alt+4)");
        expect(tip("memories")).toBe("Memories (Alt+5)");
        // The Ops page's boxes, named Boxes on the rail, with the box glyph.
        expect(tip("ops")).toBe("Boxes (Alt+6)");
        expect(railEntry("ops").getAttribute("aria-label")).toBe("Boxes");
        // The Coordinator's robot avatar, and Settings as a labelled tile at the foot.
        expect(railEntry("coordinator").querySelector(".mn_CoordinatorGlyph")).not.toBeNull();
        expect(settings().classList.contains("mj_NavRail_entry")).toBe(true);
        expect(settings().querySelector(".mj_NavRail_label")?.textContent).toBe("Settings");
        expect(railEntry("decisions").getAttribute("aria-keyshortcuts")).toBe("Alt+3");
        expect(railEntry("conversations").getAttribute("aria-label")).toBe("Chats");
        // The key reaches assistive tech once: not in the name, and no title to become a description.
        expect(railEntry("coordinator").getAttribute("aria-label")).toBe("Coordinator");
        expect(railEntry("coordinator").getAttribute("aria-keyshortcuts")).toBe("Alt+1");
        expect(railEntry("search").title).toBe("Search (Ctrl+K)");
        // The browser keeps Ctrl+, in a tab.
        expect(settings().title).toBe("Settings · connected");
    });

    it("keeps Chats unbadged with unread messages and script posts", async () => {
        platform("Linux x86_64");
        setLook("shell", "new");
        await render(
            signedInClient([
                convo("c1", { kind: "agent", unread_count: 123 }),
                convo("ch1", { kind: "channel", unread_count: 47 }),
            ]),
        );
        expect(railEntry("conversations").querySelector(".mj_NavRail_badge")).toBeNull();
        expect(railEntry("conversations").getAttribute("aria-label")).toBe("Chats");
        expect(tip("conversations")).toBe("Chats (Alt+4)");
    });

    it("shows Option digits in a browser tab on a Mac", async () => {
        platform("MacIntel");
        setLook("shell", "new");
        await render(coordinated());
        expect(tip("decisions")).toBe("For you (⌥3)");
        expect(railEntry("decisions").getAttribute("aria-keyshortcuts")).toBe("Alt+3");
        expect(railEntry("search").title).toBe("Search (⌘K)");
        expect(settings().title).toBe("Settings · connected");
    });

    it("shows Ctrl digits and Settings' key in the installed window", async () => {
        platform("Linux x86_64");
        installedWindow();
        setLook("shell", "new");
        await render(coordinated());
        expect(tip("coordinator")).toBe("Coordinator (Ctrl+1)");
        expect(tip("decisions")).toBe("For you (Ctrl+3)");
        expect(railEntry("decisions").getAttribute("aria-keyshortcuts")).toBe("Control+3");
        expect(railEntry("search").title).toBe("Search (Ctrl+K)");
        expect(settings().title).toBe("Settings (Ctrl+,) · connected");
        expect(settings().getAttribute("aria-label")).toBe("Settings, connected");
    });

    it("shows ⌘ digits in the installed window on a Mac", async () => {
        platform("MacIntel");
        installedWindow();
        setLook("shell", "new");
        await render(coordinated());
        expect(tip("decisions")).toBe("For you (⌘3)");
        expect(railEntry("decisions").getAttribute("aria-keyshortcuts")).toBe("Meta+3");
        expect(settings().title).toBe("Settings (⌘,) · connected");
    });
});

describe("shell layout rules", () => {
    const base = signedInClient([convo("c1"), convo("coord")]).getSnapshot();
    const tracker = (over: Partial<TrackerViewState>): Partial<ClientState> => ({
        trackerView: { open: true, view: "inbox", ...over } as TrackerViewState,
    });
    const at = (over: Partial<ClientState>): ClientState => ({ ...base, ...over });

    it("shows the tab bar on roots and lists", () => {
        expect(shellTabBarVisible(at({}))).toBe(true);
        expect(shellTabBarVisible(at({ coordinatorConvoId: "coord", selectedConversationId: "coord" }))).toBe(true);
        expect(shellTabBarVisible(at(tracker({})))).toBe(true);
        expect(shellTabBarVisible(at(tracker({ view: "missions" })))).toBe(true);
    });

    it("hides it on chats, items and memories, but not mission or project lists", () => {
        expect(shellTabBarVisible(at({ selectedConversationId: "c1" }))).toBe(false);
        expect(shellTabBarVisible(at(tracker({ selectedItemId: 4 })))).toBe(false);
        // A mission and a project are list pages: the tab bar stays (SH-5).
        expect(shellTabBarVisible(at(tracker({ view: "missions", selectedMissionId: 4 })))).toBe(true);
        expect(shellTabBarVisible(at(tracker({ view: "missions", selectedProjectId: 4 })))).toBe(true);
        expect(shellTabBarVisible(at(tracker({ view: "memories", selectedMemoryName: "m" })))).toBe(false);
        // The new-memory form is a pushed page too: its name is empty, not absent.
        expect(shellTabBarVisible(at(tracker({ view: "memories", selectedMemoryName: "" })))).toBe(false);
        expect(shellTabBarVisible(at(tracker({ view: "memories" })))).toBe(true);
    });

    it("picks the selected tab", () => {
        expect(shellTab(at({}))).toBe("chats");
        expect(shellTab(at(tracker({})))).toBe("for-you");
        expect(shellTab(at(tracker({ view: "memories" })))).toBe("more");
        expect(shellTab(at(tracker({ view: "search" })))).toBe("search");
        expect(shellTab(at({ coordinatorConvoId: "coord", selectedConversationId: "coord" }))).toBe("coordinator");
    });
});

describe("the chat's covering panes", () => {
    it("cover the chat from the phone line, or from the stacked step in the new frame", () => {
        expect(chatOverlayQuery()).toBe("(max-width: 700px)");
        setLook("shell", "new");
        expect(chatOverlayQuery()).toBe("(max-width: 777px)");
    });
});

describe("the frame's stylesheet", () => {
    const path = "src/journal/new/shell/shell.pcss";
    const css = readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        // Keyframes name steps, not elements: nothing in them to scope.
        .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
        .replace(/@container[^{]*\{/g, "@container {");
    const tokens = readFileSync("src/design/matron-tokens.css", "utf8");
    const raw = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

    it("scopes every rule under the new frame", () => {
        for (const rule of css.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
            for (const selector of rule[1].split(",")) expect(`${selector.trim()}`).toContain('[data-shell="new"]');
        }
    });

    it("uses tokens only outside the pending-token block", () => {
        const body = css.replace(/^\[data-shell="new"\] \{[^}]*--mn-pending-[^}]*\}/m, "");
        expect(body).not.toMatch(/(?<![\w-])\d*\.?\d+(?:px|rem|em|ms|s|vh|vw)\b/);
        expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/);
    });

    it("uses the prototype's 66px More row height through the row class", () => {
        expect(tokens).toContain("--matron-height-more-row:66px;");
        const row = /\.mn_ShellMore_row \{([^}]*)\}/.exec(css)![1];
        expect(row).toContain("min-height: var(--matron-height-more-row)");
    });

    it("stacks the app at 777px and switches to tabs at 599px of its own width", () => {
        const steps = [...raw.matchAll(/@container shell \(max-width: (\d+)px\)/g)].map((m) => Number(m[1]));
        expect(steps).toEqual([SHELL_STACKED_MAX, 599]);
        expect(SHELL_STACKED_MAX).toBe(777);
        // The stacking step depends on the rail's width.
        expect(tokens).toContain(`--matron-width-rail:${SHELL_RAIL_WIDTH}px;`);
        expect(raw).toContain("width: var(--matron-width-rail);");
    });

    const selectorsHiding = (): string[] =>
        [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)]
            .filter((rule) => /display:\s*none/.test(rule[2]))
            .flatMap((rule) => rule[1].split(",").map((selector) => selector.replace(/\s+/g, " ").trim()));

    it("hides only the tracker's own switch and title under the tab bar, never the Ops header", () => {
        const ops = readFileSync("src/journal/new/boxes/BoxesPage.tsx", "utf8");
        expect(ops).toContain('className="mj_TrackerPane_top mj_BoxesPage_top"');
        for (const selector of selectorsHiding().filter((s) => s.includes("mj_TrackerPane_top"))) {
            expect(selector).not.toContain("mj_BoxesPage_top");
        }
        // The new shell has no Boxes bar: the screen's own title row carries the history arrows, and a
        // phone width drops them.
        const boxesCss = readFileSync("src/journal/new/boxes/boxes-page.pcss", "utf8");
        expect(boxesCss).toContain('[data-shell="new"] .mn_Boxes_head > .mn_ShellHistory {');
        expect(ops).toContain("{newLook ? null : (");
        // The spinner is never hidden, and the bar only goes when it has no spinner in it.
        expect(selectorsHiding().filter((s) => /mj_TrackerPane_spinner(?!\))/.test(s))).toEqual([]);
    });

    it("hides the Chats list column and its resizer off Chats at every width, keeping the rail", () => {
        const hidden = selectorsHiding().filter((s) => s.includes('[data-chat-list="hidden"]'));
        expect(hidden).toEqual([
            '[data-shell="new"][data-chat-list="hidden"] .mj_Sidebar_outerWrapper > .mj_ConversationListPanel',
            '[data-shell="new"][data-chat-list="hidden"] .mj_App > .mj_ResizeHandle[data-id="lp-resizer"]',
        ]);
        // Outside every width step, and never on the sidebar itself (the rail and the tab bar host).
        const firstStep = raw.indexOf("@container shell");
        expect(raw.indexOf('[data-chat-list="hidden"]')).toBeLessThan(firstStep);
        expect(raw.lastIndexOf('[data-chat-list="hidden"]')).toBeLessThan(firstStep);
        expect(
            selectorsHiding().filter((s) => /mj_Sidebar_outerWrapper$|mj_NavRail$|mn_ShellTabBarHost$/.test(s)),
        ).toEqual([
            '[data-shell="new"] .mn_ShellTabBarHost',
            '[data-shell="new"]:not([data-tabbar="failed"]) .mj_NavRail',
        ]);
    });

    it("keeps the rail's labels inside the tile and ends them with an ellipsis", () => {
        const label = /\[data-shell="new"\] \.mj_NavRail_label \{([^}]*)\}/.exec(css)![1];
        expect(label).toContain("max-width: var(--matron-width-rail-label)");
        expect(label).toContain("padding: 0;");
        expect(label).toContain("box-sizing: border-box");
        const base = readFileSync("src/journal/shell.pcss", "utf8");
        expect(/\.mj_NavRail_label \{([^}]*)\}/.exec(base)![1]).toContain("text-overflow: ellipsis");
    });

    it("keeps the rail and the tracker's switch on a phone whose tab bar failed to load", () => {
        const phone = css.slice(css.lastIndexOf("@container {"));
        const rules = [...phone.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].flatMap((rule) =>
            rule[1].split(",").map((selector) => ({ selector: selector.replace(/\s+/g, " ").trim(), body: rule[2] })),
        );
        const gated = (pattern: RegExp): void => {
            const matching = rules.filter((rule) => pattern.test(rule.selector));
            expect(matching.length).toBeGreaterThan(0);
            for (const { selector } of matching)
                expect(selector).toMatch(/:not\(\[data-tabbar="failed"\]\)|\[data-tabbar="on"\]/);
        };
        gated(/\.mj_NavRail$/);
        gated(/\.mj_TrackerViewSwitch$/);
        gated(/\.mj_TrackerPane_title$/);
        gated(/\.mj_Sidebar_mobileHidden$/);
    });

    it("never hides a live voice note's bar along with the stacked chat", () => {
        const chat = selectorsHiding().filter((s) => s.includes(".mj_Chat_mobileHidden"));
        expect(chat.length).toBeGreaterThan(0);
        for (const selector of chat) {
            // Either the stacked chat without a voice note, or the voice note's column minus its bar.
            expect(selector).toMatch(/:not\(\.mj_ChatView_wrapper_voiceNote\)$|> :not\(\.mj_VoiceNoteBar\)$/);
        }
        const stacked = raw.slice(raw.indexOf("(max-width: 777px)"), raw.indexOf("(max-width: 599px)"));
        expect(stacked).toContain(".mj_Chat_mobileHidden.mj_ChatView_wrapper_voiceNote {");
    });
});
