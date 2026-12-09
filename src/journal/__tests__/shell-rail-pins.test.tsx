/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Pinned chats on the new frame's rail: all of them while there is room, folding into "+N" for
 * height, last first, so a taller window never shows fewer; the ring on an open pinned chat; the
 * running ring and the needs-you and unread badges.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import { pinsShown } from "../new/shell/RailPins";
import { trackerItem } from "./tracker-fixtures";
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

/** Undo steps for the running test, run after it unmounts. */
const afterThis: Array<() => void> = [];

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    setLook("shell", "current");
    while (afterThis.length) afterThis.pop()!();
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

/**
 * A rail with room for `slots` pin tiles (64 each, the tile's height without the stylesheet), for
 * the tests that need pins folded. Returns the undo.
 */
function railRoom(slots: number): () => void {
    const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
    Object.defineProperty(Element.prototype, "clientHeight", {
        configurable: true,
        get(this: Element) {
            return this.classList.contains("mj_NavRail") ? slots * 64 : 0;
        },
    });
    class QuietResizeObserver {
        public observe(): void {}
        public unobserve(): void {}
        public disconnect(): void {}
    }
    Object.defineProperty(globalThis, "ResizeObserver", { value: QuietResizeObserver, configurable: true });
    return () => {
        if (clientHeight) Object.defineProperty(Element.prototype, "clientHeight", clientHeight);
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    };
}

describe("how many pins show", () => {
    it("shows every pin while there is room: no count cap", () => {
        expect([1, 2, 3, 4, 5, 9].map((n) => pinsShown(n, 99))).toEqual([1, 2, 3, 4, 5, 9]);
        expect(pinsShown(9, 9)).toBe(9);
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

    it("show in pin order, every one while there is room", async () => {
        setLook("shell", "new");
        await render(signedInClient(convos, { journalPins: convos.map((c, i) => pin(c.id, (i + 1) % 6)) }));
        expect(shownPins()).toEqual(["f", "a", "b", "c", "d", "e"]);
        expect(container.querySelector(".mn_RailPins_more")).toBeNull();
    });

    it("marks emoji avatars but not first-letter avatars", async () => {
        setLook("shell", "new");
        await render(signedInClient(convos, { journalPins: [pin("a", 0, { emoji: "☀️" }), pin("b", 1)] }));
        const emoji = container.querySelector('[data-pin="a"] .mn_RailPin_avatar')!;
        const letter = container.querySelector('[data-pin="b"] .mn_RailPin_avatar')!;
        expect(emoji.classList.contains("em")).toBe(true);
        expect(emoji.textContent).toBe("☀️");
        expect(letter.classList.contains("em")).toBe(false);
        expect(letter.textContent).toBe("D");
    });

    it("fold into a +N popover when the rail is short, and open a chat with a ring", async () => {
        setLook("shell", "new");
        afterThis.push(railRoom(4));
        const client = signedInClient(convos, { journalPins: convos.map((c, i) => pin(c.id, i)) });
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined as never);
        await render(client);
        expect(shownPins()).toEqual(["a", "b", "c"]);
        const more = container.querySelector<HTMLButtonElement>(".mn_RailPins_more")!;
        expect(more.getAttribute("aria-label")).toBe("3 more pinned");
        expect(more.getAttribute("title")).toBe("3 more pinned");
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

    it("badge needs you and unread on the avatar, and ring a working chat", async () => {
        setLook("shell", "new");
        await render(
            signedInClient([convo("a", { unread_count: 2, read_up_to_seq: 3, session_state: "running" }), convo("b")], {
                journalPins: [pin("a", 0), pin("b", 1)],
                inboxItems: [trackerItem({ origin_convo_id: "a" })],
            }),
        );
        const a = container.querySelector('[data-pin="a"]')!;
        expect(a.querySelector(".mn_RailPin_needs")?.textContent).toBe("1");
        expect(a.querySelector(".mn_ShellBadge_unread")?.textContent).toBe("2");
        expect(a.querySelector(".mn_RailPin_avatar")!.classList.contains("mn_RailPin_running")).toBe(true);
        expect(a.getAttribute("aria-label")).toBe("Desk a, 1 needs you, 2 unread, working");
        expect(a.getAttribute("title")).toBe("Desk a, 1 needs you, 2 unread, working");
        const b = container.querySelector('[data-pin="b"]')!;
        expect(b.querySelector(".mn_ShellBadge")).toBeNull();
        expect(b.querySelector(".mn_RailPin_running")).toBeNull();
    });

    it("fold last first in pin order, a chat that needs you included: nothing lifts it out of +N", async () => {
        setLook("shell", "new");
        afterThis.push(railRoom(4));
        await render(
            signedInClient(convos, {
                journalPins: convos.map((c, i) => pin(c.id, i)),
                inboxItems: [
                    trackerItem({ id: "it_1", num: 1, origin_convo_id: "f" }),
                    trackerItem({ id: "it_2", num: 2, origin_convo_id: "e" }),
                ],
            }),
        );
        expect(shownPins()).toEqual(["a", "b", "c"]);
        const more = container.querySelector<HTMLButtonElement>(".mn_RailPins_more")!;
        expect(more.getAttribute("aria-label")).toBe("3 more pinned");
        expect(more.getAttribute("title")).toBe("3 more pinned");
        await act(async () => more.click());
        expect(
            [...container.querySelectorAll<HTMLButtonElement>(".mn_RailPins_popover [data-pin]")].map(
                (r) => r.dataset.pin,
            ),
        ).toEqual(["d", "e", "f"]);
    });

    it("keeps a gone pin manageable, and badges unread", async () => {
        setLook("shell", "new");
        await render(
            signedInClient([convo("a", { unread_count: 2, read_up_to_seq: 3 }), convo("b")], {
                journalPins: [pin("a", 0), pin("gone", 1, { missing: true }), pin("b", 2)],
            }),
        );
        expect(shownPins()).toEqual(["a", "gone", "b"]);
        expect(container.querySelector('[data-pin="a"]')!.getAttribute("aria-label")).toBe("Desk a, 2 unread");
        const gone = container.querySelector<HTMLButtonElement>('[data-pin="gone"]')!;
        await act(async () => gone.click());
        const menu = document.body.querySelector('[aria-label="Pin actions"]')!;
        expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual([
            "Move Pin…",
            "Unpin",
        ]);
    });
});

const patch = (client: MatronJournalClient, update: Partial<ClientState>): Promise<void> =>
    act(async () => (client as unknown as { patch(u: Partial<ClientState>): void }).patch(update));

describe("which pins the rail shows", () => {
    it("leaves out archived journal pins, as the chat list's Pinned section does", async () => {
        setLook("shell", "new");
        await render(
            signedInClient(
                ["a", "b", "c"].map((id) => convo(id)),
                {
                    journalPins: [pin("a", 0), pin("b", 1), pin("c", 2)],
                    archivedIds: new Set(["b"]),
                },
            ),
        );
        expect(shownPins()).toEqual(["a", "c"]);
    });

    it("keeps a pin whose chat this tab has not seen manageable", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("a")], { journalPins: [pin("a", 0), pin("unseen", 1)] }));
        expect(shownPins()).toEqual(["a", "unseen"]);
    });

    it("shows this browser's pins in the order they were pinned, archived ones left out", async () => {
        setLook("shell", "new");
        await render(
            signedInClient(
                ["a", "b", "c"].map((id) => convo(id)),
                {
                    journalPins: null,
                    pinnedIds: new Set(["c", "a", "b"]),
                    archivedIds: new Set(["b"]),
                },
            ),
        );
        expect(shownPins()).toEqual(["c", "a"]);
    });
});

describe("the ring", () => {
    const convos = ["a", "b", "c", "d", "e", "f"].map((id) => convo(id));

    it("leaves the pin while Ops covers the chat", async () => {
        setLook("shell", "new");
        await render(
            signedInClient(convos, {
                journalPins: [pin("a", 0), pin("b", 1)],
                selectedConversationId: "b",
                opsView: { open: true },
            }),
        );
        expect(container.querySelector('[data-pin="b"]')!.hasAttribute("data-open")).toBe(false);
    });

    it("goes on +N when the open chat is folded", async () => {
        setLook("shell", "new");
        afterThis.push(railRoom(4));
        await render(
            signedInClient(convos, { journalPins: convos.map((c, i) => pin(c.id, i)), selectedConversationId: "e" }),
        );
        expect(container.querySelector(".mn_RailPins_more")!.getAttribute("data-open")).toBe("true");
    });
});

describe("the +N menu", () => {
    const convos = ["a", "b", "c", "d", "e", "f"].map((id) => convo(id));
    let client: MatronJournalClient;

    const more = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>(".mn_RailPins_more")!;
    const menu = (): HTMLElement | null => container.querySelector<HTMLElement>(".mn_RailPins_popover");
    const openMenu = async (): Promise<void> => {
        await act(async () => more().click());
        expect(menu()).not.toBeNull();
    };

    beforeEach(async () => {
        setLook("shell", "new");
        afterThis.push(railRoom(4));
        client = signedInClient(convos, { journalPins: convos.map((c, i) => pin(c.id, i)) });
        jest.spyOn(client, "selectConversation").mockResolvedValue(undefined as never);
        await render(client);
    });

    afterEach(() => jest.restoreAllMocks());

    it("goes when nothing is folded any more, and stays closed when pins fold again", async () => {
        await openMenu();
        await patch(client, { journalPins: convos.slice(0, 3).map((c, i) => pin(c.id, i)) });
        expect(more()).toBeNull();
        await patch(client, { journalPins: convos.map((c, i) => pin(c.id, i)) });
        expect(more()).not.toBeNull();
        expect(menu()).toBeNull();
    });

    it("closes when the window resizes", async () => {
        await openMenu();
        await act(async () => window.dispatchEvent(new Event("resize")));
        expect(menu()).toBeNull();
    });

    it("closes when the rail scrolls", async () => {
        await openMenu();
        await act(async () => container.querySelector('[data-testid="nav-rail"]')!.dispatchEvent(new Event("scroll")));
        expect(menu()).toBeNull();
    });

    it("closes when focus leaves it", async () => {
        await openMenu();
        await act(async () =>
            container
                .querySelector<HTMLButtonElement>('[data-testid="nav-rail"] button[data-nav="conversations"]')!
                .focus(),
        );
        expect(menu()).toBeNull();
    });

    it("closes when another chat opens", async () => {
        await openMenu();
        await patch(client, { selectedConversationId: "a" });
        expect(menu()).toBeNull();
    });

    it("moves between rows with the arrow keys, Home and End", async () => {
        await openMenu();
        const key = (name: string): Promise<void> =>
            act(async () => {
                document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
            });
        const focused = (): string | undefined => (document.activeElement as HTMLElement).dataset.pin;
        expect(focused()).toBe("d");
        await key("ArrowDown");
        expect(focused()).toBe("e");
        await key("End");
        expect(focused()).toBe("f");
        await key("ArrowDown");
        expect(focused()).toBe("d");
        await key("ArrowUp");
        expect(focused()).toBe("f");
        await key("Home");
        expect(focused()).toBe("d");
    });

    it("stays inside the window", async () => {
        Object.defineProperty(window, "innerHeight", { value: 300, configurable: true });
        const box = (over: Partial<DOMRect>): DOMRect =>
            ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, ...over }) as DOMRect;
        jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            if (this.classList.contains("mn_RailPins_more")) return box({ top: 280, right: 72 });
            if (this.classList.contains("mn_RailPins_popover")) return box({ height: 200 });
            return box({});
        });
        await openMenu();
        expect(menu()!.style.top).toBe("92px");
        expect(menu()!.style.left).toBe("72px");
    });
});

describe("folding for height", () => {
    // The pin tile's height when the stylesheet is not loaded (RailPins' fallback for --mn-pin-tile).
    const TILE = 64;
    const heights = new WeakMap<Element, number>();
    let railHeight = 0;
    const observers = new Set<{ targets: Set<Element>; callback: () => void }>();
    const saved: Record<string, PropertyDescriptor | undefined> = {};

    class FakeResizeObserver {
        private readonly entry: { targets: Set<Element>; callback: () => void };
        public constructor(callback: () => void) {
            this.entry = { targets: new Set(), callback };
            observers.add(this.entry);
        }
        public observe(target: Element): void {
            this.entry.targets.add(target);
        }
        public unobserve(target: Element): void {
            this.entry.targets.delete(target);
        }
        public disconnect(): void {
            this.entry.targets.clear();
        }
    }

    const resized = (target: Element): Promise<void> =>
        act(async () => {
            for (const entry of observers) if (entry.targets.has(target)) entry.callback();
        });

    beforeEach(() => {
        observers.clear();
        saved.offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
        saved.clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight");
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
            configurable: true,
            get(this: HTMLElement) {
                return heights.get(this) ?? 0;
            },
        });
        Object.defineProperty(Element.prototype, "clientHeight", {
            configurable: true,
            get(this: Element) {
                return this.classList.contains("mj_NavRail") ? railHeight : 0;
            },
        });
        Object.defineProperty(globalThis, "ResizeObserver", { value: FakeResizeObserver, configurable: true });
    });

    afterEach(() => {
        if (saved.offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", saved.offsetHeight);
        if (saved.clientHeight) Object.defineProperty(Element.prototype, "clientHeight", saved.clientHeight);
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    });

    const fourPins = async (): Promise<HTMLElement> => {
        setLook("shell", "new");
        railHeight = 5 * TILE;
        const convos = ["a", "b", "c", "d"].map((id) => convo(id));
        await render(signedInClient(convos, { journalPins: convos.map((c, i) => pin(c.id, i)) }));
        expect(shownPins()).toEqual(["a", "b", "c", "d"]);
        return container.querySelector<HTMLElement>('[data-testid="nav-rail"]')!;
    };

    it("folds when another tile on the rail grows", async () => {
        const rail = await fourPins();
        const other = rail.querySelector<HTMLElement>('button[data-nav="conversations"]')!;
        heights.set(other, 2 * TILE);
        await resized(other);
        expect(shownPins()).toEqual(["a", "b"]);
    });

    it("counts the pins block's own hairlines out of the room its tiles get", async () => {
        const rail = await fourPins();
        const host = rail.querySelector<HTMLElement>('[data-testid="rail-pins"]')!;
        railHeight = 4 * TILE;
        await resized(rail);
        expect(shownPins()).toEqual(["a", "b", "c", "d"]);
        // The block is its tiles plus two hairlines with their margins (34 in the stylesheet).
        heights.set(host, 34);
        await resized(rail);
        expect(shownPins()).toEqual(["a", "b"]);
    });

    it("folds when a tile joins the rail", async () => {
        const rail = await fourPins();
        const row = document.createElement("div");
        heights.set(row, 2 * TILE);
        await act(async () => {
            rail.append(row);
            await Promise.resolve();
        });
        expect(shownPins()).toEqual(["a", "b"]);
        heights.set(row, 0);
        await resized(row);
        expect(shownPins()).toEqual(["a", "b", "c", "d"]);
    });
});

describe("the Coordinator's avatar", () => {
    it("carries the Coordinator chat's needs-you and unread counts in the new frame", async () => {
        setLook("shell", "new");
        await render(
            signedInClient([convo("coord", { unread_count: 1, read_up_to_seq: 4 })], {
                coordinatorConvoId: "coord",
                inboxItems: [
                    trackerItem({ origin_convo_id: "coord" }),
                    trackerItem({ origin_convo_id: "coord", id: "it_2" }),
                ],
            }),
        );
        const tile = container.querySelector<HTMLButtonElement>(
            '[data-testid="nav-rail"] button[data-nav="coordinator"]',
        )!;
        expect(tile.querySelector(".mj_NavRail_badge_needs")?.textContent).toBe("2");
        expect(tile.querySelector(".mj_NavRail_badge:not(.mj_NavRail_badge_needs)")?.textContent).toBe("1");
        expect(tile.getAttribute("aria-label")).toBe("Coordinator, 2 need you, 1 unread");
        expect(tile.querySelector(".mj_NavRail_tip")?.getAttribute("title")).toMatch(
            /^Coordinator, 2 need you, 1 unread \(/,
        );
    });

    it("shows no needs-you count in the current frame", async () => {
        await render(
            signedInClient([convo("coord")], {
                coordinatorConvoId: "coord",
                inboxItems: [trackerItem({ origin_convo_id: "coord" })],
            }),
        );
        const tile = container.querySelector('[data-testid="nav-rail"] button[data-nav="coordinator"]');
        expect(tile?.querySelector(".mj_NavRail_badge_needs") ?? null).toBeNull();
    });
});

describe("the rail's glyphs", () => {
    /** The first path each destination's glyph draws, by its data-nav. */
    const firstPaths = (): Record<string, string | null> =>
        Object.fromEntries(
            [...container.querySelectorAll<HTMLElement>('[data-testid="nav-rail"] .mj_NavRail_entry[data-nav]')].map(
                (entry) => [
                    entry.dataset.nav!,
                    entry
                        .querySelector(".mj_NavRail_icon > svg path, .mj_NavRail_icon > svg circle")
                        ?.getAttribute("d") ?? null,
                ],
            ),
        );

    it("are the prototype's marks in the new frame", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("a")]));
        const paths = firstPaths();
        expect(paths.projects).toBe("M12 4l8 4-8 4-8-4z");
        expect(paths.decisions).toMatch(/^M4 13l2\.4-7\.2/);
        expect(paths.conversations).toMatch(/^M5 6\.5A2\.5/);
        expect(paths.memories).toMatch(/^M9 5a3 3 0 0 0-3 3/);
    });

    it("stay the current frame's in the current frame", async () => {
        await render(signedInClient([convo("a")]));
        const paths = firstPaths();
        expect(paths.projects).not.toBe("M12 4l8 4-8 4-8-4z");
        expect(paths.decisions ?? "").not.toMatch(/^M4 13l2\.4-7\.2/);
    });
});
