/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Pinned chats on the new frame's rail: up to 4, then 3 and "+N"; folding for height, last
 * first, so a taller window never shows fewer; the ring on an open pinned chat.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import { pinsShown } from "../new/shell/RailPins";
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

const pin = (id: string, position: number, over: Partial<ConvoPin> = {}): ConvoPin => ({
    convo_id: id,
    label: `Desk ${id}`,
    emoji: "",
    position,
    device_id: null,
    created_at: 1,
    updated_at: 1,
    ...over,
});

const shownPins = (): string[] =>
    [...container.querySelectorAll<HTMLElement>('[data-testid="rail-pins"] > button[data-pin]')].map(
        (b) => b.dataset.pin!,
    );

describe("how many pins show", () => {
    it("shows up to 4, then 3 and a +N tile", () => {
        expect([1, 2, 3, 4, 5, 9].map((n) => pinsShown(n, 99))).toEqual([1, 2, 3, 4, 3, 3]);
    });

    it("folds one at a time for height, keeping room for +N", () => {
        expect(pinsShown(4, 4)).toBe(4);
        expect(pinsShown(4, 3)).toBe(2);
        expect(pinsShown(4, 1)).toBe(0);
        expect(pinsShown(9, 2)).toBe(1);
    });

    it("never shows fewer pins with more room", () => {
        for (const total of [1, 3, 4, 5, 12]) {
            let last = 0;
            for (let slots = 0; slots <= 10; slots++) {
                const shown = pinsShown(total, slots);
                expect(shown).toBeGreaterThanOrEqual(last);
                last = shown;
            }
        }
    });
});

describe("pinned chats on the rail", () => {
    const convos = ["a", "b", "c", "d", "e", "f"].map((id) => convo(id));

    it("are not on the current frame's rail", async () => {
        await render(signedInClient(convos, { journalPins: [pin("a", 0)] }));
        expect(container.querySelector('[data-testid="rail-pins"]')).toBeNull();
    });

    it("show in pin order, up to 4", async () => {
        setLook("shell", "new");
        await render(signedInClient(convos, { journalPins: [pin("b", 1), pin("a", 0), pin("c", 2)] }));
        expect(shownPins()).toEqual(["a", "b", "c"]);
        expect(container.querySelector(".mn_RailPins_more")).toBeNull();
    });

    it("show 3 and a +N popover with the rest past 4, and open a chat with a ring", async () => {
        setLook("shell", "new");
        const client = signedInClient(convos, { journalPins: convos.map((c, i) => pin(c.id, i)) });
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined as never);
        await render(client);
        expect(shownPins()).toEqual(["a", "b", "c"]);
        const more = container.querySelector<HTMLButtonElement>(".mn_RailPins_more")!;
        expect(more.getAttribute("aria-label")).toBe("3 more pinned");
        await act(async () => more.click());
        const rows = [...container.querySelectorAll<HTMLButtonElement>(".mn_RailPins_popover [data-pin]")];
        expect(rows.map((r) => r.dataset.pin)).toEqual(["d", "e", "f"]);
        expect(document.activeElement).toBe(rows[0]);
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(container.querySelector(".mn_RailPins_popover")).toBeNull();
        await act(async () => more.click());
        await act(async () =>
            container.querySelector<HTMLButtonElement>('.mn_RailPins_popover [data-pin="e"]')!.click(),
        );
        expect(select).toHaveBeenLastCalledWith("e");
        expect(container.querySelector(".mn_RailPins_popover")).toBeNull();
        await act(async () =>
            container.querySelector<HTMLButtonElement>('[data-testid="rail-pins"] [data-pin="b"]')!.click(),
        );
        expect(select).toHaveBeenLastCalledWith("b");
        expect(
            container
                .querySelector('[data-testid="nav-rail"] button[data-nav="conversations"]')!
                .getAttribute("aria-current"),
        ).toBe("page");
    });

    it("ring the open chat's pin while Chats stays the current tile", async () => {
        setLook("shell", "new");
        await render(signedInClient(convos, { journalPins: [pin("a", 0), pin("b", 1)], selectedConversationId: "b" }));
        expect(container.querySelector('[data-pin="b"]')!.getAttribute("data-open")).toBe("true");
        expect(container.querySelector('[data-pin="a"]')!.hasAttribute("data-open")).toBe(false);
        expect(
            container
                .querySelector('[data-testid="nav-rail"] button[data-nav="conversations"]')!
                .getAttribute("aria-current"),
        ).toBe("page");
    });

    it("leave out a pin whose chat is gone, and badge unread", async () => {
        setLook("shell", "new");
        await render(
            signedInClient([convo("a", { unread_count: 2, read_up_to_seq: 3 }), convo("b")], {
                journalPins: [pin("a", 0), pin("gone", 1, { missing: true }), pin("b", 2)],
            }),
        );
        expect(shownPins()).toEqual(["a", "b"]);
        expect(container.querySelector('[data-pin="a"]')!.getAttribute("aria-label")).toBe("Desk a, 2 unread");
    });
});
