/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Where the installed window's Back and Forward sit (design shell spec SH-8): one set, in the
 * header of the list or page on screen. Side by side, that is the list column's header of the
 * current destination; stacked with a page open, that page's header. A browser tab, or the
 * current frame, has none.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import { historySlot } from "../new/shell/HistoryArrows";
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
let realMatchMedia: typeof window.matchMedia;

/** A window `width` wide, installed or in a browser tab, as matchMedia sees it. */
function mockWindow(width: number, installed: boolean): void {
    window.matchMedia = ((query: string) => {
        const max = /max-width: (\d+)px/.exec(query)?.[1];
        return {
            matches: query.includes("standalone") ? installed : max !== undefined && width <= Number(max),
            media: query,
            addEventListener() {},
            removeEventListener() {},
        };
    }) as unknown as typeof window.matchMedia;
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});

const flush = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await flush();
}

beforeEach(() => {
    realMatchMedia = window.matchMedia;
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
    window.matchMedia = realMatchMedia;
    setLook("shell", "current");
});

async function render(client: MatronJournalClient): Promise<void> {
    await act(async () => root.render(<MatronApp client={client} />));
    await settle();
}

const entry = (key: string): HTMLButtonElement =>
    container.querySelector<HTMLButtonElement>(`[data-testid="nav-rail"] button[data-nav="${key}"]`)!;

/** The headers holding a set of arrows; exactly one is expected wherever they show. */
function arrowHosts(): Element[] {
    return [...container.querySelectorAll(".mn_ShellHistory")].map((arrows) =>
        arrows.closest(
            '[data-testid="conversation-list-header"], .mj_ChatHeader, .mj_SubChatPane_header, .mj_ChatTasks_header, .mj_TrackerDetail_head, .mn_Boxes_head, .mj_TrackerPane_top, .mn_FyHeader, .mn_MemHeader, .mn_MemBar, .mn_Search_header, .mn_ShellNotFound',
        )!,
    );
}

describe("where Back and Forward sit in the installed window", () => {
    beforeEach(() => setLook("shell", "new"));

    it("shows each recent chat's own list avatar, including the pin glyph", async () => {
        mockWindow(390, true);
        setLook("chats", "new");
        try {
            const client = signedInClient(
                [
                    convo("desk", { agent_device_name: "Alpha" }),
                    convo("box", { agent_device_name: "Beta" }),
                    convo("current", { agent_device_name: "Gamma" }),
                ],
                {
                    journalPins: [
                        {
                            convo_id: "desk",
                            label: "Desk",
                            emoji: "",
                            position: 0,
                            device_id: null,
                            created_at: 1,
                            updated_at: 1,
                        },
                    ],
                },
            );
            await render(client);
            for (const id of ["desk", "box", "current"]) {
                await act(async () =>
                    (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                        selectedConversationId: id,
                    }),
                );
                await settle();
            }
            const back = container.querySelector<HTMLButtonElement>(".mj_ChatHeader [data-back-history]")!;
            await act(async () => back.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
            await settle();
            const entries = [...document.querySelectorAll(".mn_BackHistoryMenu [role=menuitem]")];
            expect(entries.map((entry) => entry.querySelector(".mn_ChatAvatar")?.textContent)).toEqual(["B", "D"]);
            expect(entries[1].querySelector(".mn_ChatAvatar_pin")).not.toBeNull();
            expect(entries[0].querySelector(".mn_ChatAvatar")?.getAttribute("data-box")).not.toBeNull();
        } finally {
            setLook("chats", "current");
        }
    });

    it("puts them in the Chats list header on Chats, side by side", async () => {
        mockWindow(1200, true);
        await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches('[data-testid="conversation-list-header"]')).toBe(true);
    });

    it("moves them to the tracker's header on For you, side by side", async () => {
        mockWindow(1200, true);
        await render(signedInClient([convo("c1")]));
        await act(async () => entry("decisions").click());
        await settle();
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mj_TrackerPane_top:not(.mj_BoxesPage_top)")).toBe(true);
    });

    it("moves them to the Boxes title row on Boxes, side by side", async () => {
        mockWindow(1200, true);
        await render(signedInClient([convo("c1")]));
        await act(async () => entry("ops").click());
        await settle();
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mn_Boxes_head")).toBe(true);
    });

    it("puts them in the chat's header when the chat is shown stacked", async () => {
        mockWindow(700, true);
        await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mj_ChatHeader")).toBe(true);
    });

    it("puts one set at the left end of the Coordinator's header except on a phone", async () => {
        const coordinator = { coordinatorConvoId: "coord", selectedConversationId: "coord" };
        for (const width of [1280, 850, 390]) {
            await act(async () => root.unmount());
            root = createRoot(container);
            window.history.replaceState(null, "", "/");
            mockWindow(width, true);
            await render(signedInClient([convo("c1"), convo("coord")], coordinator));
            const hosts = arrowHosts();
            if (width === 390) {
                expect(hosts).toHaveLength(0);
                expect(container.querySelector(".mj_ChatHeader .mj_BackButton")?.getAttribute("aria-haspopup")).toBe(
                    "menu",
                );
                continue;
            }
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mj_ChatHeader")).toBe(true);
            // Before the avatar and the title, the header's first item.
            expect(hosts[0].firstElementChild?.matches(".mn_ShellHistory")).toBe(true);
            const heading = hosts[0].querySelector('[role="heading"]')!;
            const arrows = hosts[0].querySelector(".mn_ShellHistory")!;
            expect(arrows.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(container.querySelector('[data-testid="conversation-list-header"] .mn_ShellHistory')).toBeNull();
        }
    });

    it("has none on the Coordinator in a browser tab", async () => {
        const coordinator = { coordinatorConvoId: "coord", selectedConversationId: "coord" };
        for (const width of [1280, 850, 390]) {
            await act(async () => root.unmount());
            root = createRoot(container);
            window.history.replaceState(null, "", "/");
            mockWindow(width, false);
            await render(signedInClient([convo("c1"), convo("coord")], coordinator));
            expect(arrowHosts()).toHaveLength(0);
        }
    });

    it("keeps them in the Chats list header when stacked with no page open", async () => {
        mockWindow(700, true);
        await render(signedInClient([convo("c1")]));
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches('[data-testid="conversation-list-header"]')).toBe(true);
    });

    it.each([
        ["For you", "decisions", ".mj_TrackerPane_top:not(.mj_BoxesPage_top)"],
        ["Projects", "projects", ".mj_TrackerPane_top:not(.mj_BoxesPage_top)"],
        ["Boxes", "ops", ".mn_Boxes_head"],
    ])("puts them in %s's own header row at wide widths, never the hidden Chats list", async (_name, nav, bar) => {
        for (const width of [1280, 900, 760]) {
            mockWindow(width, true);
            await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
            await act(async () => entry(nav).click());
            await settle();
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(bar)).toBe(true);
            await act(async () => root.unmount());
            root = createRoot(container);
        }
    });

    it.each([
        ["the tracker", "/app/for-you"],
        ["Ops", "/app/ops"],
    ])("puts them on a not-found page over %s, 1280 wide", async (_name, path) => {
        mockWindow(1280, true);
        window.history.replaceState(null, "", path);
        const client = signedInClient([convo("c1")]);
        await render(client);
        const behind = client.getSnapshot();
        expect(Boolean(behind.trackerView?.open || behind.opsView?.open)).toBe(true);
        window.history.pushState({ shellIndex: 1 }, "", "/u/bob/5");
        await act(async () => {
            window.dispatchEvent(new PopStateEvent("popstate", { state: { shellIndex: 1 } }));
        });
        await settle();
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mn_ShellNotFound")).toBe(true);
    });

    it("puts them on a not-found page over Chats, stacked, and shows that page", async () => {
        mockWindow(700, true);
        window.history.replaceState(null, "", "/app/chats");
        await render(signedInClient([convo("c1")]));
        window.history.pushState({ shellIndex: 1 }, "", "/app/chats/gone");
        await act(async () => {
            window.dispatchEvent(new PopStateEvent("popstate", { state: { shellIndex: 1 } }));
        });
        await settle();
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mn_ShellNotFound")).toBe(true);
        expect(hosts[0].closest(".mj_ChatView_wrapper")!.classList.contains("mj_Chat_mobileHidden")).toBe(false);
    });

    it("puts them in a covering subagent pane's header, stacked", async () => {
        mockWindow(700, true);
        await render(
            signedInClient([convo("c1"), convo("c2", { parent_convo_id: "c1" })], {
                selectedConversationId: "c1",
                subChatPane: { parentId: "c1", childId: "c2" },
            }),
        );
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mj_SubChatPane_header")).toBe(true);
    });

    it("puts them in the Tasks pane's header when it covers the chat, stacked", async () => {
        mockWindow(700, true);
        await render(
            signedInClient([convo("c1")], {
                selectedConversationId: "c1",
                chatTasks: { open: true, items: [] },
            }),
        );
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mj_ChatTasks_header")).toBe(true);
    });

    it("keeps them in the Chats list header beside a Tasks pane, side by side", async () => {
        mockWindow(1280, true);
        await render(
            signedInClient([convo("c1")], {
                selectedConversationId: "c1",
                chatTasks: { open: true, items: [] },
            }),
        );
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches('[data-testid="conversation-list-header"]')).toBe(true);
    });

    it("puts them in a detail page's own head on a phone, not an extra bar", async () => {
        mockWindow(500, true);
        await render(
            signedInClient([convo("c1")], {
                trackerView: { open: true, view: "memories", selectedMemoryName: "" },
                memories: [],
            }),
        );
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mj_TrackerDetail_head")).toBe(true);
    });

    describe("on the new For you look", () => {
        beforeEach(() => setLook("for-you", "new"));
        afterEach(() => setLook("for-you", "current"));

        async function openForYou(): Promise<void> {
            const client = signedInClient([convo("c1")], {
                trackerView: { open: true, view: "inbox" },
                inboxItems: [],
            } as Partial<ClientState>);
            await render(client);
            // The new For you loads in its own chunk.
            for (let i = 0; i < 10 && !container.querySelector(".mn_ForYouHost"); i++) await flush();
            expect(container.querySelector(".mn_ForYouHost")).not.toBeNull();
        }

        it.each([1280, 900])(
            "drops the tracker bar and puts them in For you's own header, %ipx wide",
            async (width) => {
                mockWindow(width, true);
                await openForYou();
                // The rail is the way to Projects and Memories, so the tracker's own switch goes with its bar.
                expect(container.querySelector(".mj_TrackerPane_top")).toBeNull();
                expect(entry("projects")).not.toBeNull();
                expect(container.querySelector('[data-testid="nav-rail"] button[data-nav="memories"]')).not.toBeNull();
                const hosts = arrowHosts();
                expect(hosts).toHaveLength(1);
                expect(hosts[0].matches(".mn_FyHeader")).toBe(true);
            },
        );
    });

    describe("on the new Memories look", () => {
        beforeEach(() => setLook("memories", "new"));
        afterEach(() => setLook("memories", "current"));

        const MEMORY = {
            id: "me_1",
            name: "short-replies",
            type: "feedback" as const,
            description: "Keep replies short",
            body: "",
            scope: "global",
            origin_convo_id: null,
            origin_device_id: null,
            created_by: "user" as const,
            updated_by: "user" as const,
            created_at: 1,
            updated_at: 1,
        };

        async function openMemories(selectedMemoryName?: string): Promise<void> {
            const client = signedInClient([convo("c1")], {
                trackerView: { open: true, view: "memories", selectedMemoryName },
                memories: [MEMORY],
            });
            jest.spyOn(client, "loadMemories").mockResolvedValue(undefined);
            await render(client);
            // The new Memories loads in its own chunk.
            for (let i = 0; i < 10 && !container.querySelector(".mn_MemoriesHost"); i++) await flush();
            expect(container.querySelector(".mn_MemoriesHost")).not.toBeNull();
        }

        async function openMemoriesCurrent(): Promise<void> {
            const client = signedInClient([convo("c1")], {
                trackerView: { open: true, view: "memories" },
                memories: [MEMORY],
            });
            jest.spyOn(client, "loadMemories").mockResolvedValue(undefined);
            await render(client);
        }

        it.each([1280, 900, 700])(
            "drops the tracker bar and puts them after the list header's count, %ipx wide, list or memory",
            async (width) => {
                mockWindow(width, true);
                await openMemories();
                // The rail is the way to Projects and For you, so the tracker's own switch goes with its bar.
                expect(container.querySelector(".mj_TrackerPane_top")).toBeNull();
                expect(container.querySelector(".mj_TrackerViewSwitch")).toBeNull();
                expect(entry("projects")).not.toBeNull();
                expect(entry("decisions")).not.toBeNull();
                expect(container.querySelector(".mn_MemHeader_title")?.textContent).toBe("Memories");
                expect(container.querySelector(".mn_MemHeader_count")?.textContent).toBe("1");
                let hosts = arrowHosts();
                expect(hosts).toHaveLength(1);
                expect(hosts[0].matches(".mn_MemHeader")).toBe(true);
                expect(container.querySelector(".mn_MemHeader_count + .mn_ShellHistory")).not.toBeNull();
                await act(async () => root.unmount());
                root = createRoot(container);
                await openMemories("short-replies");
                expect(container.querySelector(".mj_TrackerPane_top")).toBeNull();
                hosts = arrowHosts();
                expect(hosts).toHaveLength(1);
                expect(hosts[0].matches(".mn_MemHeader")).toBe(true);
            },
        );

        it("puts them in an open memory's bar where the memory takes the list's place, wider than a phone", async () => {
            // The screen (not the window) is narrow enough to stack: memories.pcss's `@container mem`.
            const real = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!;
            Object.defineProperty(Element.prototype, "clientWidth", {
                configurable: true,
                get(this: Element) {
                    return this.classList.contains("mn_Memories") ? 636 : 0;
                },
            });
            try {
                mockWindow(700, true);
                await openMemories("short-replies");
                expect(container.querySelector(".mj_TrackerPane_top")).toBeNull();
                const hosts = arrowHosts();
                expect(hosts).toHaveLength(1);
                expect(hosts[0].matches(".mn_MemBar")).toBe(true);
            } finally {
                Object.defineProperty(Element.prototype, "clientWidth", real);
            }
        });

        it("keeps the tracker bar, with them in it, when the new frame is off or Memories' look is", async () => {
            mockWindow(1280, true);
            setLook("memories", "current");
            await openMemoriesCurrent();
            expect(container.querySelector(".mj_TrackerPane_top .mj_TrackerViewSwitch")).not.toBeNull();
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mj_TrackerPane_top")).toBe(true);
            await act(async () => root.unmount());
            root = createRoot(container);
            await act(async () => {
                setLook("memories", "new");
                setLook("shell", "current");
            });
            await openMemories();
            expect(container.querySelector(".mj_TrackerPane_top .mj_TrackerViewSwitch")).not.toBeNull();
        });

        it("puts them in the list's own header on a phone, not an extra bar", async () => {
            mockWindow(500, true);
            await openMemories();
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mn_MemHeader")).toBe(true);
            expect(container.querySelector(".mj_TrackerPane_top .mn_ShellHistory")).toBeNull();
        });

        it.each([
            ["an open memory", "short-replies"],
            ["the new-memory form", ""],
        ])("puts them in %s's bar on a phone", async (_label, name) => {
            mockWindow(500, true);
            await openMemories(name);
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mn_MemBar")).toBe(true);
        });

        it("has none in a browser tab", async () => {
            mockWindow(500, false);
            await openMemories("short-replies");
            expect(arrowHosts()).toHaveLength(0);
        });
    });

    describe("on the new Search look", () => {
        beforeEach(() => setLook("search", "new"));
        afterEach(() => setLook("search", "current"));

        async function openSearch(): Promise<void> {
            await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
            await act(async () => entry("search").click());
            await settle();
            // The new Search loads in its own chunk.
            for (let i = 0; i < 10 && !container.querySelector(".mn_SearchHost"); i++) await flush();
            expect(container.querySelector(".mn_SearchHost")).not.toBeNull();
        }

        it.each([1280, 900, 700])(
            "drops the tracker bar and puts them before the page header's title, %ipx wide",
            async (width) => {
                mockWindow(width, true);
                await openSearch();
                expect(container.querySelector(".mj_TrackerPane_top")).toBeNull();
                const header = container.querySelector(".mn_Search_header")!;
                expect(header.querySelector(".mn_Search_title")?.textContent).toBe("Search");
                const hosts = arrowHosts();
                expect(hosts).toHaveLength(1);
                expect(hosts[0]).toBe(header);
                expect(header.firstElementChild?.matches(".mn_ShellHistory")).toBe(true);
            },
        );

        it("keeps the tracker bar, with them in it, when the new frame is off or Search's look is", async () => {
            mockWindow(1280, true);
            setLook("search", "current");
            await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
            await act(async () => entry("search").click());
            await settle();
            expect(container.querySelector(".mn_SearchHost")).toBeNull();
            expect(container.querySelector(".mj_TrackerPane_top .mj_TrackerPane_title")?.textContent).toBe("Search");
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mj_TrackerPane_top")).toBe(true);
            await act(async () => root.unmount());
            root = createRoot(container);
            await act(async () => {
                setLook("search", "new");
                setLook("shell", "current");
            });
            await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
            await act(async () => entry("search").click());
            await settle();
            for (let i = 0; i < 10 && !container.querySelector(".mn_SearchHost"); i++) await flush();
            expect(container.querySelector(".mn_SearchHost")).not.toBeNull();
            expect(container.querySelector(".mj_TrackerPane_top .mj_TrackerPane_title")?.textContent).toBe("Search");
        });

        it("puts them in the page's own header on a phone, not an extra bar", async () => {
            mockWindow(500, true);
            await openSearch();
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mn_Search_header")).toBe(true);
            expect(container.querySelector(".mj_TrackerPane_top .mn_ShellHistory")).toBeNull();
        });

        it("has none in a browser tab", async () => {
            mockWindow(500, false);
            await openSearch();
            expect(arrowHosts()).toHaveLength(0);
        });
    });

    it("keeps them in the tracker's top bar on a detail page wider than a phone", async () => {
        mockWindow(700, true);
        await render(
            signedInClient([convo("c1")], {
                trackerView: { open: true, view: "memories", selectedMemoryName: "" },
                memories: [],
            }),
        );
        const hosts = arrowHosts();
        expect(hosts).toHaveLength(1);
        expect(hosts[0].matches(".mj_TrackerPane_top")).toBe(true);
    });

    it("reads the steps from the frame's wrapper, as the stylesheet does, not the window", async () => {
        const realObserver = globalThis.ResizeObserver;
        // The window is wide, but the wrapper (the stylesheet's container) is stacked-narrow.
        globalThis.ResizeObserver = class {
            constructor(private readonly callback: ResizeObserverCallback) {}
            observe(target: Element): void {
                const width = target.classList.contains("mj_App_wrapper") ? 700 : 1280;
                this.callback(
                    [{ target, contentRect: { width } } as unknown as ResizeObserverEntry],
                    this as unknown as ResizeObserver,
                );
            }
            unobserve(): void {}
            disconnect(): void {}
        } as unknown as typeof ResizeObserver;
        try {
            mockWindow(1280, true);
            await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
            const hosts = arrowHosts();
            expect(hosts).toHaveLength(1);
            expect(hosts[0].matches(".mj_ChatHeader")).toBe(true);
        } finally {
            globalThis.ResizeObserver = realObserver;
        }
    });

    it("has none in a browser tab", async () => {
        mockWindow(700, false);
        await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
        expect(arrowHosts()).toHaveLength(0);
        mockWindow(1200, false);
        await act(async () => entry("ops").click());
        await settle();
        expect(arrowHosts()).toHaveLength(0);
    });

    it("has none with the new frame off", async () => {
        setLook("shell", "current");
        mockWindow(700, true);
        await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
        expect(arrowHosts()).toHaveLength(0);
        await act(async () => entry("decisions").click());
        await settle();
        expect(arrowHosts()).toHaveLength(0);
    });
});

describe("historySlot", () => {
    const none = { trackerOpen: false, opsOpen: false, chatOpen: false, notFound: false };

    it("follows the destination side by side", () => {
        expect(historySlot(none, false)).toBe("list");
        expect(historySlot({ ...none, chatOpen: true }, false)).toBe("list");
        expect(historySlot({ ...none, chatOpen: true, chatCover: "subchat" }, false)).toBe("list");
        expect(historySlot({ ...none, chatOpen: true, trackerOpen: true }, false)).toBe("tracker");
        expect(historySlot({ ...none, opsOpen: true }, false)).toBe("ops");
    });

    it("follows the page on screen when stacked", () => {
        expect(historySlot(none, true)).toBe("list");
        expect(historySlot({ ...none, chatOpen: true }, true)).toBe("chat");
        expect(historySlot({ ...none, chatOpen: true, chatCover: "subchat" }, true)).toBe("subchat");
        expect(historySlot({ ...none, chatOpen: true, chatCover: "tasks" }, true)).toBe("tasks");
        expect(historySlot({ ...none, trackerOpen: true }, true)).toBe("tracker");
        expect(historySlot({ ...none, opsOpen: true }, true)).toBe("ops");
    });

    it("never names the Chats list on a destination that hides it", () => {
        for (const stacked of [false, true]) {
            for (const open of [{ trackerOpen: true }, { opsOpen: true }]) {
                expect(historySlot({ ...none, ...open }, stacked)).not.toBe("list");
                expect(historySlot({ ...none, ...open, chatOpen: true }, stacked)).not.toBe("list");
            }
        }
    });

    it("puts them in the Coordinator's header at every width, unless a pane covers it", () => {
        const coordinator = { ...none, chatOpen: true, coordinator: true };
        for (const stacked of [false, true]) {
            expect(historySlot(coordinator, stacked)).toBe("coordinator");
            expect(historySlot({ ...coordinator, chatCover: "subchat" }, stacked)).toBe("subchat");
            expect(historySlot({ ...coordinator, trackerOpen: true }, stacked)).toBe("tracker");
        }
        expect(historySlot({ ...coordinator, chatCover: "tasks" }, false)).toBe("coordinator");
        expect(historySlot({ ...coordinator, chatCover: "tasks" }, true)).toBe("tasks");
    });

    it("puts them on the not-found page at every width", () => {
        for (const stacked of [false, true]) {
            expect(historySlot({ ...none, notFound: true }, stacked)).toBe("notFound");
            expect(historySlot({ ...none, notFound: true, chatOpen: true }, stacked)).toBe("notFound");
            expect(historySlot({ ...none, notFound: true, trackerOpen: true }, stacked)).toBe("notFound");
            expect(historySlot({ ...none, notFound: true, opsOpen: true }, stacked)).toBe("notFound");
        }
    });
});
