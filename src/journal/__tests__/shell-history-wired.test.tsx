/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame's addresses wired into the app: the address bar follows the screen, the
 * browser's Back walks it, the installed window gets Back and Forward, and an address with
 * nothing to show gets the not-found page. Off, the frame leaves the browser alone.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import { ShellHistory } from "../new/shell/routes";
import { notificationsFor } from "../notifications";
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

const flush = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await flush();
}

beforeEach(() => {
    window.history.replaceState(null, "", "/");
    document.title = "Matron";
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

const entry = (key: string): HTMLButtonElement =>
    container.querySelector<HTMLButtonElement>(`[data-testid="nav-rail"] button[data-nav="${key}"]`)!;

describe("the new frame's addresses", () => {
    it("leaves the address bar alone with the switch off", async () => {
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        await act(async () => entry("decisions").click());
        await settle();
        expect(window.location.pathname).toBe("/");
    });

    it("follows the screen into the address bar and the title", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        expect(window.location.pathname).toBe("/app/chats");
        await act(async () => entry("decisions").click());
        await settle();
        expect(window.location.pathname).toBe("/app/for-you");
        expect(document.title).toBe("For you — Matron");
        await act(async () => entry("ops").click());
        await settle();
        expect(window.location.pathname).toBe("/app/ops");
    });

    it("shows the screen an address names when the browser goes back", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        await act(async () => entry("decisions").click());
        await settle();
        const chats = window.history.state;
        await act(async () => entry("memories").click());
        await settle();
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "memories" });
        window.history.replaceState({ ...window.history.state, shellIndex: 1 }, "", "/app/for-you");
        await act(async () => {
            window.dispatchEvent(new PopStateEvent("popstate", { state: { ...chats, shellIndex: 1 } }));
        });
        await settle();
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "inbox" });
    });

    it("opens the screen of the address the page was loaded at", async () => {
        setLook("shell", "new");
        window.history.replaceState(null, "", "/app/memories");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "memories" });
    });

    it("has no Back and Forward of its own in a browser tab", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        await settle();
        expect(container.querySelector(".mn_ShellHistory")).toBeNull();
    });

    it("shows Back and Forward in the installed app window", async () => {
        setLook("shell", "new");
        const matchMedia = window.matchMedia;
        window.matchMedia = (query: string) =>
            ({
                matches: query.includes("standalone"),
                media: query,
                addEventListener() {},
                removeEventListener() {},
            }) as unknown as MediaQueryList;
        try {
            await render(signedInClient([convo("c1")]));
            await settle();
            const buttons = [...container.querySelectorAll<HTMLButtonElement>(".mn_ShellHistory button")];
            expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Back", "Forward"]);
            expect(buttons.every((b) => b.disabled)).toBe(true);
            expect(document.title).toBe("Matron");
            await act(async () => entry("decisions").click());
            await settle();
            await act(async () => entry("conversations").click());
            await settle();
            expect(document.title).toBe("Matron");
            expect(container.querySelector<HTMLButtonElement>('.mn_ShellHistory [aria-label="Back"]')!.disabled).toBe(
                false,
            );
        } finally {
            window.matchMedia = matchMedia;
        }
    });

    it("shows the not-found page for someone else's number, with a way back", async () => {
        setLook("shell", "new");
        window.history.replaceState(null, "", "/app/chats");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        window.history.pushState({ shellIndex: 1 }, "", "/u/bob/5");
        await act(async () => {
            window.dispatchEvent(new PopStateEvent("popstate", { state: { shellIndex: 1 } }));
        });
        await settle();
        const page = container.querySelector(".mn_ShellNotFound")!;
        expect(page.textContent).toContain("Nothing to show at this address");
        await act(async () => page.querySelector("button")!.click());
        await settle();
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "inbox" });
        expect(container.querySelector(".mn_ShellNotFound")).toBeNull();
        expect(window.location.pathname).toBe("/app/for-you");
    });

    async function notFoundOver(path: string, client: MatronJournalClient): Promise<void> {
        await render(client);
        await settle();
        window.history.pushState({ shellIndex: 1 }, "", path);
        await act(async () => {
            window.dispatchEvent(new PopStateEvent("popstate", { state: { shellIndex: 1 } }));
        });
        await settle();
        expect(container.querySelector(".mn_ShellNotFound")).not.toBeNull();
    }

    it("leaves the not-found page for For you when For you is the screen behind it", async () => {
        setLook("shell", "new");
        window.history.replaceState(null, "", "/app/for-you");
        const client = signedInClient([convo("c1")]);
        await notFoundOver("/u/bob/5", client);
        await act(async () => container.querySelector<HTMLButtonElement>(".mn_ShellNotFound button")!.click());
        await settle();
        expect(container.querySelector(".mn_ShellNotFound")).toBeNull();
        expect(window.location.pathname).toBe("/app/for-you");
    });

    it("leaves the not-found page for Chats when Chats is the screen behind it", async () => {
        setLook("shell", "new");
        window.history.replaceState(null, "", "/app/chats");
        const client = signedInClient([convo("c1")]);
        await notFoundOver("/app/chats/gone", client);
        await act(async () => entry("conversations").click());
        await settle();
        expect(container.querySelector(".mn_ShellNotFound")).toBeNull();
        expect(window.location.pathname).toBe("/app/chats");
        expect(document.title).toBe("Chats — Matron");
    });

    it("puts the plain title back when the switch goes off", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        await settle();
        expect(document.title).toBe("Chats — Matron");
        await act(async () => setLook("shell", "current"));
        await settle();
        expect(document.title).toBe("Matron");
    });

    it("keeps the screen's name out of the title notifications put back", async () => {
        window.history.replaceState(null, "", "/app/ops");
        const client = signedInClient([convo("c1")]);
        const stopShell = new ShellHistory(client).start();
        await settle();
        expect(document.title).toBe("Boxes — Matron");
        const stopNotifications = notificationsFor(client).start();
        stopShell();
        stopNotifications();
        expect(document.title).toBe("Matron");
    });
});
