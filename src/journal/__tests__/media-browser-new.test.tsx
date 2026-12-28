/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApi } from "../api";
import { loadChatsSkin } from "../chats-look";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { reloadLooks, setLook } from "../look";
import { DocsSourceContext } from "../new/docs/context";
import { homeDocs } from "../../../fixtures/design/docs";
import type { ClientState, Conversation, ConversationMissionLink, Session } from "../types";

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
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 1,
};

function signedInClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [CONVERSATION],
        agents: [{ device_id: 7, name: "box-a" }],
        selectedConversationId: "c1",
        events: [
            {
                seq: 1,
                convo_id: "c1",
                ts: 1_782_000_000_000,
                sender: "user:alice",
                type: "text",
                payload: { body: "Hi" },
            },
        ],
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
    };
    return client;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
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

async function openSheet(look: boolean): Promise<HTMLElement> {
    await act(async () => root.render(<MatronApp client={signedInClient()} />));
    if (look) {
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
        });
    }
    await act(async () =>
        container.querySelector<HTMLButtonElement>('button[aria-label="Media, files and links"]')!.click(),
    );
    return document.body.querySelector<HTMLElement>(".mj_MediaBrowser_scrim")!;
}

describe("media browser sheet look", () => {
    it("returns focus to ⋯ after opening Media from the phone menu", async () => {
        const viewport = jest.replaceProperty(window, "innerWidth", 320);
        try {
            const client = signedInClient();
            jest.spyOn(client, "conversationEvents").mockResolvedValue([]);
            await act(async () => {
                setLook("chats", "new");
                setLook("shell", "new");
                await loadChatsSkin();
                root.render(<MatronApp client={client} />);
            });
            const overflow = container.querySelector<HTMLButtonElement>(".mj_HeaderOverflowTrigger")!;
            await act(async () => overflow.click());
            const media = [
                ...document.querySelectorAll<HTMLButtonElement>('.mj_ConversationMenu [role="menuitem"]'),
            ].find((item) => item.textContent === "Media")!;
            media.focus();
            await act(async () => media.click());
            expect(media.isConnected).toBe(false);
            const sheet = document.querySelector<HTMLElement>(".mj_MediaBrowser")!;
            expect(document.activeElement).toBe(sheet.querySelector('[role="tab"]'));
            await act(async () => sheet.querySelector<HTMLButtonElement>(".mj_MediaBrowser_done")!.click());
            expect(document.querySelector(".mj_MediaBrowser")).toBeNull();
            expect(document.activeElement).toBe(overflow);
        } finally {
            viewport.restore();
        }
    });

    it("carries the new look on its portaled root when the Chats look is on", async () => {
        const scrim = await openSheet(true);
        expect(scrim).not.toBeNull();
        expect(scrim.getAttribute("data-look")).toBe("new");
    });

    it.each([true, false])("shows all three empty tabs with new look %s", async (look) => {
        const scrim = await openSheet(look);
        const tabs = [...scrim.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        expect(tabs.map((tab) => tab.textContent)).toEqual(["Media", "Files", "Links"]);
        for (const [index, title, icon] of [
            [0, "No media yet", "image"],
            [1, "No files yet", "file"],
            [2, "No links yet", "link"],
        ] as const) {
            await act(async () => tabs[index].click());
            const empty = scrim.querySelector(look ? ".mn_EmptyState" : ".mj_MediaBrowser_empty");
            expect(empty?.textContent).toBe(title);
            expect(empty?.querySelector("svg")).not.toBeNull();
            expect(empty?.querySelector(`svg[data-empty-icon="${icon}"]`) !== null).toBe(look);
            expect(scrim.querySelector(".mn_EmptyState") !== null).toBe(look);
        }
    });

    it("adds nothing while the look is off", async () => {
        const scrim = await openSheet(false);
        expect(scrim).not.toBeNull();
        expect(scrim.hasAttribute("data-look")).toBe(false);
    });
});

it("shares the scoped Docs list between the header menu and MediaBrowser", async () => {
    const client = signedInClient();
    const trip = { ...homeDocs("c1", 1_782_000_000_000), enabled: true };
    const list = jest.spyOn(trip.source, "listDocs");
    const version = jest.spyOn(trip.source, "getVersion");
    const events = jest.spyOn(client, "conversationEvents").mockResolvedValue([]);
    try {
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
            root.render(
                <DocsSourceContext.Provider value={trip}>
                    <MatronApp client={client} />
                </DocsSourceContext.Provider>,
            );
        });
        expect(list).toHaveBeenCalledWith("c1");
        const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Docs, 3 in this chat"]')!;
        expect(trigger.textContent).toBe("3");
        await act(async () => trigger.click());
        const menu = container.querySelector('[role="menu"][aria-label="Docs in this chat"]')!;
        const titles = ["Packing plan", "Budget", "Grandma’s trains"];
        expect([...menu.querySelectorAll("strong")].map((item) => item.textContent)).toEqual(titles);
        expect(document.activeElement).toBe(menu.querySelector("button"));
        expect(version).not.toHaveBeenCalled();
        await act(async () =>
            document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );
        expect(menu.isConnected).toBe(false);
        expect(document.activeElement).toBe(trigger);

        await act(async () => container.querySelector<HTMLButtonElement>(".mj_MediaBrowserToggle")!.click());
        const sheet = document.querySelector(".mj_MediaBrowser")!;
        const tabs = [...sheet.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        expect(tabs.map((tab) => tab.textContent)).toEqual(["Media", "Files", "Links", "Docs"]);
        expect(events).toHaveBeenCalledTimes(1);
        await act(async () => tabs[3].click());
        expect(events).toHaveBeenCalledTimes(1);
        expect([...sheet.querySelectorAll(".mn_DocRow strong")].map((item) => item.textContent)).toEqual(titles);
        expect(version).not.toHaveBeenCalled();
        await act(async () => sheet.querySelector<HTMLButtonElement>(".mn_DocRow")!.click());
        expect(sheet.isConnected).toBe(false);
        expect(container.querySelector(".mn_DocsPanel h1")?.textContent).toBe("Packing plan");
        expect(version).toHaveBeenCalledWith("c1", "packing", 2, expect.any(AbortSignal));
    } finally {
        jest.restoreAllMocks();
    }
});

it.each(["capability", "look"] as const)("keeps Docs dormant when the %s gate is off", async (gate) => {
    const client = signedInClient();
    const trip = homeDocs("c1", 1_782_000_000_000);
    const list = jest.spyOn(trip.source, "listDocs");
    const subscribe = jest.spyOn(trip.source, "subscribe");
    const version = jest.spyOn(trip.source, "getVersion");
    jest.spyOn(client, "conversationEvents").mockResolvedValue([]);
    try {
        await act(async () => {
            if (gate !== "look") {
                setLook("chats", "new");
                await loadChatsSkin();
            }
            root.render(
                <DocsSourceContext.Provider value={{ ...trip, enabled: gate !== "capability" }}>
                    <MatronApp client={client} />
                </DocsSourceContext.Provider>,
            );
        });
        expect(container.querySelector(".mn_DocsHeader, .mn_DocCard, .mn_DocsPanel")).toBeNull();
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_MediaBrowserToggle")!.click());
        expect([...document.querySelectorAll(".mj_MediaBrowser [role='tab']")].map((tab) => tab.textContent)).toEqual([
            "Media",
            "Files",
            "Links",
        ]);
        expect(list).not.toHaveBeenCalled();
        expect(subscribe).not.toHaveBeenCalled();
        expect(version).not.toHaveBeenCalled();
    } finally {
        jest.restoreAllMocks();
    }
});

it("returns from the narrow reader and releases a pending read and subscription", async () => {
    const viewport = jest.replaceProperty(window, "innerWidth", 390);
    const client = signedInClient();
    client.getSnapshot().conversations.push({
        ...CONVERSATION,
        id: "helper",
        title: "Packing helper",
        parent_convo_id: "c1",
    });
    const trip = homeDocs("c1", 1_782_000_000_000);
    const stop = jest.fn();
    jest.spyOn(trip.source, "subscribe").mockReturnValue(stop);
    const version = jest.spyOn(trip.source, "getVersion").mockImplementation(() => new Promise(() => {}));
    const render = (capabilities: string[]) =>
        root.render(
            <DocsSourceContext.Provider value={{ ...trip, enabled: capabilities.includes("docs") }}>
                <MatronApp client={client} />
            </DocsSourceContext.Provider>,
        );
    try {
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
            render(["docs"]);
        });
        const card = container.querySelector<HTMLButtonElement>(".mn_DocCard")!;
        await act(async () => card.click());
        const panel = container.querySelector(".mn_DocsPanel")!;
        const close = panel.querySelector('[aria-label="Close document"]');
        expect(document.activeElement).toBe(close);
        expect(panel.textContent).toContain("Loading document");
        const signal = version.mock.calls[0][3];
        expect(signal?.aborted).toBe(false);
        const back = container.querySelector<HTMLButtonElement>('[aria-label="Back to chat"]')!;
        back.focus();
        await act(async () => back.click());
        expect(panel.isConnected).toBe(false);
        expect(client.getSnapshot().selectedConversationId).toBe("c1");
        expect(signal?.aborted).toBe(true);
        await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
        expect(document.activeElement).toBe(card);

        await act(async () => card.click());
        await act(async () => client.toggleChatTasks(true));
        expect(container.querySelector(".mn_DocsPanel")).toBeNull();
        expect(client.getSnapshot().chatTasks?.open).toBe(true);
        await act(async () => card.click());
        expect(container.querySelector(".mn_DocsPanel")).not.toBeNull();
        expect(client.getSnapshot().chatTasks?.open).toBe(false);

        await act(async () => client.openSubChat("helper"));
        expect(container.querySelector(".mn_DocsPanel")).toBeNull();
        expect(client.getSnapshot().subChatPane?.childId).toBe("helper");
        await act(async () => card.click());
        expect(container.querySelector(".mn_DocsPanel")).not.toBeNull();
        expect(client.getSnapshot().subChatPane).toBeUndefined();

        await act(async () => window.dispatchEvent(new PopStateEvent("popstate")));
        expect(container.querySelector(".mn_DocsPanel")).toBeNull();
        await act(async () => render([]));
        expect(stop).toHaveBeenCalledTimes(1);
        expect(card.isConnected).toBe(false);
    } finally {
        viewport.restore();
    }
});

it("loads from a supporting journal, clears on capability loss and never injects a timeline card", async () => {
    const client = signedInClient();
    const request = jest.spyOn(JournalApi.prototype, "request").mockResolvedValue({
        status: 200,
        headers: {} as Headers,
        body: new TextEncoder().encode(
            JSON.stringify({
                docs: [
                    {
                        id: "plan",
                        title: "Weekend",
                        home: { kind: "chat", id: "c1" },
                        version: 2,
                        updated_at: 1200,
                        updated_by: "agent",
                        bytes: 30,
                    },
                ],
            }),
        ).buffer,
    });
    try {
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
            root.render(<MatronApp client={client} />);
        });
        expect(request.mock.calls.filter(([url]) => url.startsWith("/docs"))).toEqual([]);
        expect(container.querySelector(".mn_DocsHeader")).toBeNull();
        await act(async () => client["patch"]({ docsEnabled: true }));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
        expect(request).toHaveBeenCalledWith("/docs?convo=c1", expect.anything());
        expect(container.querySelector(".mn_DocCard")).toBeNull();
        expect(container.querySelector(".mn_DocsTrigger")?.textContent).toBe("1");
        await act(async () => client["patch"]({ docsEnabled: false }));
        expect(container.querySelector(".mn_DocsHeader")).toBeNull();
    } finally {
        request.mockRestore();
    }
});

it("keeps the document open when the mission arrives", async () => {
    const client = signedInClient();
    const request = jest.spyOn(JournalApi.prototype, "request").mockResolvedValue({
        status: 200,
        headers: new Headers(),
        body: new TextEncoder().encode(
            JSON.stringify({ docs: homeDocs("c1", 1_782_000_000_000).source.listDocs("c1") }),
        ).buffer,
    });
    try {
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
            client["patch"]({ docsEnabled: true });
            root.render(<MatronApp client={client} />);
        });
        await act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
        await act(async () => container.querySelector<HTMLButtonElement>(".mn_DocsTrigger")!.click());
        await act(async () => document.querySelector<HTMLButtonElement>('.mn_DocsMenu [role="menuitem"]')!.click());
        expect(container.querySelector(".mn_DocsPanel")).not.toBeNull();
        await act(async () =>
            client["patch"]({
                conversationMissions: {
                    convoId: "c1",
                    links: [{ id: "spring", current: true } as ConversationMissionLink],
                },
            }),
        );
        expect(container.querySelector(".mn_DocsPanel")).not.toBeNull();
    } finally {
        request.mockRestore();
    }
});

it.each(["back", "delete"])("keeps phone navigation and focus in the chat after %s", async (action) => {
    const viewport = jest.replaceProperty(window, "innerWidth", 390);
    window.history.replaceState(null, "", "/");
    const client = signedInClient();
    const trip = homeDocs("c1", 1_782_000_000_000);
    try {
        await act(async () => {
            setLook("shell", "new");
            setLook("chats", "new");
            await loadChatsSkin();
            root.render(
                <DocsSourceContext.Provider value={{ ...trip, enabled: true }}>
                    <MatronApp client={client} />
                </DocsSourceContext.Provider>,
            );
        });
        await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
        const index = window.history.state.shellIndex;
        const opener = container.querySelector<HTMLButtonElement>(".mn_DocCard")!;
        await act(async () => opener.click());
        if (action === "back") {
            expect(window.history.state.shellIndex).toBe(index + 1);
            await act(async () => {
                window.history.back();
                await new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
            });
            expect(container.querySelector(".mn_DocsPanel")).toBeNull();
            expect(client.getSnapshot().selectedConversationId).toBe("c1");
        } else {
            await act(async () =>
                container.querySelector<HTMLButtonElement>('.mn_DocsAction[aria-label="Delete document"]')!.click(),
            );
            await act(async () =>
                document.querySelector<HTMLButtonElement>(".mn_DocsConfirm .mn_PillButton_danger")!.click(),
            );
            await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
            expect(document.activeElement).toBe(container.querySelector(".mj_HeaderOverflowTrigger"));
        }
    } finally {
        viewport.restore();
    }
});
