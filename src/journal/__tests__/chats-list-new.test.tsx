/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { loadChatsSkin } from "../chats-look";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { reloadLooks, setLook } from "../look";
import { boxInitial, boxSlot, foldPins, onTab, pinsShown, rowState } from "../new/chats/model";
import type { AgentRosterEntry, ClientState, Conversation, ConvoPin, Session } from "../types";
import { trackerItem } from "./tracker-fixtures";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const BOXES: AgentRosterEntry[] = [
    { device_id: 1, name: "box-a", tag_char: null },
    { device_id: 2, name: "box-b", tag_char: null },
];

const convo = (id: string, over: Partial<Conversation> = {}): Conversation => ({
    id,
    title: `Chat ${id}`,
    session_state: "idle",
    last_seq: 5,
    unread_count: 0,
    snippet: "Restarted nginx",
    created_at: Date.now() - 60_000,
    last_ts: Date.now() - 60_000,
    read_up_to_seq: 5,
    agent_device_id: 1,
    ...over,
});

const pin = (convoId: string, position: number): ConvoPin => ({
    convo_id: convoId,
    label: `Desk ${convoId}`,
    emoji: "",
    position,
    device_id: 1,
    created_at: 1,
    updated_at: 1,
});

function signedInClient(conversations: Conversation[], over: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations,
        agents: BOXES,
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

describe("chats look rules", () => {
    it("gives a box the same colour slot every time, 1 to 7", () => {
        expect(boxSlot("box-a")).toBe(boxSlot("box-a"));
        for (const name of ["a", "box-a", "box-b", "a much longer box name", ""]) {
            expect(boxSlot(name)).toBeGreaterThanOrEqual(1);
            expect(boxSlot(name)).toBeLessThanOrEqual(7);
        }
    });

    it("takes the first letter or digit of a box name for its avatar", () => {
        expect(boxInitial("box-a")).toBe("B");
        expect(boxInitial("  9lives")).toBe("9");
        expect(boxInitial(undefined)).toBe("?");
    });

    it("folds pins after three, but never hides a single one", () => {
        expect(pinsShown(3, false)).toBe(3);
        expect(pinsShown(4, false)).toBe(4);
        expect(pinsShown(5, false)).toBe(3);
        expect(pinsShown(5, true)).toBe(5);
    });

    it("never folds away a pin that must stay in view", () => {
        const pins = [1, 2, 3, 4, 5, 6];
        expect(foldPins(pins, false, () => false)).toEqual({ shown: [1, 2, 3], hidden: 3 });
        expect(foldPins(pins, false, (pin) => pin === 5)).toEqual({ shown: [1, 2, 3, 5], hidden: 2 });
        expect(foldPins(pins, true, () => false)).toEqual({ shown: pins, hidden: 0 });
    });

    it("keeps rooms on the Rooms tab, and anything that waits on you on Needs you", () => {
        expect(onTab("all", false, 0)).toBe(true);
        expect(onTab("all", true, 0)).toBe(false);
        expect(onTab("needs", false, 0)).toBe(false);
        expect(onTab("needs", false, 2)).toBe(true);
        expect(onTab("needs", true, 1)).toBe(true);
        expect(onTab("rooms", true, 0)).toBe(true);
        expect(onTab("rooms", false, 3)).toBe(false);
    });

    it("reads the state word from the session state", () => {
        expect(rowState({ session_state: "running" })).toBe("running");
        expect(rowState({ session_state: "done" })).toBe("done");
        expect(rowState({ session_state: "idle" })).toBe("waiting");
    });
});

describe("chats list, new look", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
    });

    beforeEach(() => {
        localStorage.clear();
        reloadLooks({ fresh: true });
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        localStorage.clear();
        reloadLooks({ fresh: true });
    });

    async function render(client: MatronJournalClient): Promise<void> {
        await act(async () => root.render(<MatronApp client={client} />));
    }

    async function turnOn(): Promise<void> {
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
        });
    }

    const panel = (): HTMLElement => container.querySelector<HTMLElement>(".mj_ConversationListPanel")!;
    const names = (): string[] =>
        // The title attribute holds the plain name; the visible title also carries the box tag.
        [...container.querySelectorAll('[data-testid="conversation-name"]')].map(
            (node) => node.getAttribute("title") ?? "",
        );
    const tab = (key: string): HTMLButtonElement =>
        container.querySelector<HTMLButtonElement>(`.mn_ChatTabs_tab[data-tab="${key}"]`)!;

    it("leaves the current look untouched while the switch is off", async () => {
        await render(signedInClient([convo("c1")]));
        expect(panel().hasAttribute("data-look")).toBe(false);
        expect(container.querySelector(".mn_ChatTabs")).toBeNull();
        expect(container.querySelector(".mn_ChatRow")).toBeNull();
        expect(container.querySelector(".mj_ConversationListTitle")?.textContent).toBe("Conversations");
        expect(container.querySelector('.mj_ConversationListTab[data-tab="favorites"]')).not.toBeNull();
    });

    it("opens the new session sheet from the New chat button", async () => {
        const client = signedInClient([convo("c1")]);
        jest.spyOn(client, "listAgents").mockResolvedValue([]);
        await render(client);
        await turnOn();
        const button = panel().querySelector<HTMLButtonElement>('button[aria-label="New chat"]')!;
        expect(button.textContent).toBe("New");
        expect(button.querySelector("svg")).not.toBeNull();
        await act(async () => button.click());
        expect(document.querySelector('[role="dialog"].mj_NewSessionSheet')).not.toBeNull();
    });

    it("adds a pin icon only to the new look's pinned label", async () => {
        await render(signedInClient([convo("p1")], { journalPins: [pin("p1", 0)] }));
        const label = () => panel().querySelector('section[aria-label="Pinned"] .mj_ConversationListGroup_label')!;
        expect(label().querySelector("svg")).toBeNull();
        await turnOn();
        expect(label().firstElementChild?.classList.contains("mn_ChatList_pinIcon")).toBe(true);
        expect(label().textContent).toBe("Pinned1");
    });

    it("separates the session title from the mission name only in the new look", async () => {
        await render(
            signedInClient([
                convo("c1", { title: "Example project", auto_title: "[ab] Review notes" }),
                convo("c2", { title: "Same title", auto_title: "Same title" }),
                convo("c3"),
            ]),
        );
        expect(names()).toContain("Example project");
        expect(panel().querySelector(".mn_ChatRow_mission")).toBeNull();
        await turnOn();
        expect(names()).toContain("Review notes");
        const missions = panel().querySelectorAll(".mn_ChatRow_mission");
        expect(missions).toHaveLength(1);
        expect(missions[0].textContent).toBe("Example project");
        expect(missions[0].querySelector("svg")).not.toBeNull();
        expect(missions[0].previousElementSibling?.classList.contains("mn_ChatRow_meta")).toBe(true);
        const row = missions[0].closest("button")!;
        expect(row.getAttribute("aria-label")).toContain(", on mission Example project,");
    });

    it("draws rows with a box avatar, a state line and the time on the right", async () => {
        await render(
            signedInClient([
                convo("c1", { session_state: "running", agent_kind: "claude", unread_count: 2 }),
                convo("c2", { agent_device_id: 2 }),
            ]),
        );
        await turnOn();
        expect(panel().getAttribute("data-look")).toBe("new");
        expect(container.querySelector(".mj_ConversationListTitle")?.textContent).toBe("Chats");
        expect(container.querySelector(".mj_ConversationListTabs")).toBeNull();
        const row = container.querySelector<HTMLElement>(".mn_ChatRow")!;
        const avatar = row.querySelector(".mn_ChatAvatar")!;
        expect(avatar.textContent).toBe("B");
        expect(avatar.getAttribute("data-box")).toBe(String(boxSlot("box-a")));
        expect(avatar.classList.contains("mn_ChatAvatar_running")).toBe(true);
        expect(row.querySelector(".mn_ChatRow_meta")?.textContent).toBe("Runningbox-aClaude");
        expect(row.querySelector(".mn_ChatRow_preview")?.textContent).toBe("Restarted nginx");
        expect(row.querySelector(".mn_ChatRow_unreadCount")?.textContent).toBe("2");
        expect(row.getAttribute("aria-label")).toContain("Running, on box-a");
        expect(row.getAttribute("aria-label")).toContain("2 unread");
    });

    it("splits chats, rooms and what needs you across the tabs, with counts", async () => {
        await render(
            signedInClient(
                [
                    convo("c1"),
                    convo("c2"),
                    convo("r1", { title: "A:1a ↔ B:2b", participant_convos: ["c1", "c9"] }),
                    convo("old"),
                ],
                {
                    archivedIds: new Set(["old"]),
                    inboxItems: [trackerItem({ origin_convo_id: "c2" })],
                },
            ),
        );
        await turnOn();
        expect(names()).toEqual(["Chat c1", "Chat c2"]);
        expect(tab("all").getAttribute("aria-pressed")).toBe("true");
        expect(tab("needs").textContent).toBe("Needs you1");
        expect(tab("needs").getAttribute("aria-label")).toBe("Needs you, 1");
        expect(tab("all").getAttribute("aria-label")).toBe("All");
        expect(tab("rooms").textContent).toBe("Rooms1");
        expect(tab("archived").textContent).toBe("Archived1");

        await act(async () => tab("needs").click());
        expect(names()).toEqual(["Chat c2"]);
        expect(container.querySelector(".mn_ChatRow_needs")?.textContent).toBe("? 1");

        await act(async () => tab("rooms").click());
        expect(names()).toEqual(["A:1a ↔ B:2b"]);
        expect(container.querySelector(".mn_ChatAvatar_room")).not.toBeNull();

        await act(async () => tab("archived").click());
        expect(names()).toEqual(["Chat old"]);
    });

    it("filters by box", async () => {
        await render(signedInClient([convo("c1"), convo("c2", { agent_device_id: 2 })]));
        await turnOn();
        const chips = [...container.querySelectorAll<HTMLButtonElement>(".mn_BoxFilter_chip")];
        expect(chips.map((chip) => chip.textContent)).toEqual(["All", "box-a", "box-b"]);
        await act(async () => chips[2].click());
        expect(names()).toEqual(["Chat c2"]);
        await act(async () => chips[0].click());
        expect(names()).toEqual(["Chat c1", "Chat c2"]);
    });

    it("applies the box filter to pins and tab counts, and lets go of a box that has left", async () => {
        const client = signedInClient(
            [
                convo("p1"),
                convo("p2", { agent_device_id: 2 }),
                convo("c3", { agent_device_id: 2 }),
                convo("old", { agent_device_id: 1 }),
            ],
            {
                journalPins: [pin("p1", 0), pin("p2", 1)],
                archivedIds: new Set(["old"]),
                inboxItems: [trackerItem({ origin_convo_id: "p1" })],
            },
        );
        await render(client);
        await turnOn();
        const chip = (name: string): HTMLButtonElement =>
            [...container.querySelectorAll<HTMLButtonElement>(".mn_BoxFilter_chip")].find(
                (node) => node.textContent === name,
            )!;
        expect(tab("needs").textContent).toBe("Needs you1");
        expect(tab("archived").textContent).toBe("Archived1");
        await act(async () => chip("box-b").click());
        expect(names()).toEqual(["Desk p2", "Chat c3"]);
        expect(tab("needs").textContent).toBe("Needs you");
        expect(tab("archived").textContent).toBe("Archived");
        // box-b's chats go: the filter lets go instead of showing an empty list.
        await act(async () =>
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                conversations: [convo("p1"), convo("old", { agent_device_id: 1 })],
            }),
        );
        expect(names()).toEqual(["Desk p1"]);
        expect(container.querySelector(".mn_BoxFilter")).toBeNull();
    });

    it("shows three pins, then folds the rest under More pinned", async () => {
        const ids = ["p1", "p2", "p3", "p4", "p5"];
        await render(
            signedInClient(
                ids.map((id) => convo(id)),
                { journalPins: ids.map((id, index) => pin(id, index)) },
            ),
        );
        await turnOn();
        const pinned = (): number => container.querySelectorAll('section[aria-label="Pinned"] .mn_ChatRow').length;
        expect(pinned()).toBe(3);
        const more = container.querySelector<HTMLButtonElement>(".mn_ChatList_morePins")!;
        expect(more.textContent).toBe("More pinned (2)");
        await act(async () => more.click());
        expect(pinned()).toBe(5);
        expect(more.getAttribute("aria-expanded")).toBe("true");
        expect(more.getAttribute("aria-controls")).toBe(
            container.querySelector('section[aria-label="Pinned"] [role="list"]')!.id,
        );
    });

    it("keeps the open, unread or waiting pin in view when the rest fold", async () => {
        const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
        await render(
            signedInClient(
                ids.map((id) => convo(id, id === "p5" ? { unread_count: 2 } : {})),
                { journalPins: ids.map((id, index) => pin(id, index)), selectedConversationId: "p6" },
            ),
        );
        await turnOn();
        expect(
            [...container.querySelectorAll('section[aria-label="Pinned"] .mn_ChatRow_title')].map((node) =>
                node.getAttribute("title"),
            ),
        ).toEqual(["Desk p1", "Desk p2", "Desk p3", "Desk p5", "Desk p6"]);
        expect(container.querySelector(".mn_ChatList_morePins")?.textContent).toBe("More pinned (1)");
    });

    it("opens a chat when its row is tapped", async () => {
        const client = signedInClient([convo("c1"), convo("c2")]);
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        await render(client);
        await turnOn();
        await act(async () => container.querySelectorAll<HTMLButtonElement>(".mn_ChatRow")[1].click());
        expect(select).toHaveBeenCalledWith("c2");
    });
});
