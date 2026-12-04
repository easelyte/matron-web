/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame's keys wired into the app: Alt+digit in a browser tab, Ctrl/Cmd+digit in the
 * installed window, `?` for the shortcut list, and today's keys while the frame is off.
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

const flush = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await flush();
}

beforeEach(() => {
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

function press(init: KeyboardEventInit, target: EventTarget = document.body): void {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
}

function installed(on: boolean): () => void {
    const matchMedia = window.matchMedia;
    window.matchMedia = (query: string) =>
        ({
            matches: on && query.includes("standalone"),
            media: query,
            addEventListener() {},
            removeEventListener() {},
        }) as unknown as MediaQueryList;
    return () => {
        window.matchMedia = matchMedia;
    };
}

describe("the new frame's keys", () => {
    it("keeps today's Ctrl+digit while the frame is off", async () => {
        const client = signedInClient([convo("c1")]);
        await render(client);
        await act(async () => press({ key: "3", code: "Digit3", ctrlKey: true }));
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "inbox" });
    });

    it("jumps with Alt+digit in a browser tab, matched on the key's place, not its character", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        await act(async () => press({ key: "£", code: "Digit3", altKey: true }));
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "inbox" });
        await act(async () => press({ key: "™", code: "Digit6", altKey: true }));
        expect(client.getSnapshot().opsView?.open).toBe(true);
        await act(async () => press({ key: "€", code: "Digit4", altKey: true }));
        expect(client.getSnapshot().trackerView?.open).toBeFalsy();
        expect(client.getSnapshot().opsView?.open).toBeFalsy();
    });

    it("leaves Ctrl+digit to the browser in a tab, and Alt+digit to a text field", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        await act(async () => press({ key: "3", code: "Digit3", ctrlKey: true }));
        expect(client.getSnapshot().trackerView?.open).toBeFalsy();
        const field = document.createElement("input");
        container.append(field);
        field.focus();
        await act(async () => press({ key: "£", code: "Digit3", altKey: true }, field));
        expect(client.getSnapshot().trackerView?.open).toBeFalsy();
    });

    it("takes Ctrl+digit in the installed window", async () => {
        const restore = installed(true);
        try {
            setLook("shell", "new");
            const client = signedInClient([convo("c1")]);
            await render(client);
            await settle();
            await act(async () => press({ key: "5", code: "Digit5", ctrlKey: true }));
            expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "memories" });
        } finally {
            restore();
        }
    });

    it("opens the shortcut list with ? and from Settings", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")]));
        await settle();
        const sheet = (): Element | null => document.querySelector('[role="dialog"][aria-modal="true"]');
        await act(async () => press({ key: "?", code: "Slash", shiftKey: true }));
        expect(sheet()!.textContent).toContain("Browser tab");
        await act(async () => press({ key: "Escape", code: "Escape" }, document.activeElement ?? document.body));
        expect(sheet()).toBeNull();
        const rail = container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!;
        rail.focus();
        await act(async () => rail.click());
        await settle();
        await act(async () => document.querySelector<HTMLButtonElement>('button[data-setting="shortcuts"]')!.click());
        await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
        await settle();
        expect(sheet()!.textContent).toContain("Browser tab");
        expect(sheet()!.contains(document.activeElement)).toBe(true);
        await act(async () => press({ key: "Escape", code: "Escape" }, document.activeElement ?? document.body));
        expect(sheet()).toBeNull();
        // Back to the button that opened Settings, not lost to the page.
        expect(document.activeElement).toBe(rail);
    });

    it("opens Go to a number on Ctrl/Cmd+J, not Search", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await settle();
        await act(async () => press({ key: "j", code: "KeyJ", ctrlKey: true }));
        expect(client.getSnapshot().goToNumberOpen).toBe(true);
        expect(document.getElementById("mj-goto-title")).not.toBeNull();
        expect(client.getSnapshot().trackerView?.view).not.toBe("search");
    });
});
