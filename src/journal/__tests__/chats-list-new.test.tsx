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
import * as dateFormat from "../date-format";
import { reloadLooks, setLook } from "../look";
import { chatTopicTitle } from "../new/chats/titles";
import * as sidebarGroups from "../sidebar-groups";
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
    it.each([
        ["🐣", undefined, "session"],
        ["🐣 [ab]", undefined, "session"],
        ["[ab] 🐣", undefined, "session"],
        ["[ab]", "🐣", "session"],
        ["🐣 [ab] Draft", "🐣 [ab]", "Draft"],
        ["[ab] 🐣 Draft", undefined, "Draft"],
        ["[ab] Birds 🐣", undefined, "Birds 🐣"],
        ["[WIP] Draft", undefined, "[WIP] Draft"],
        ["↔️ [ab] Both sides", "🐣 [ab] Topic", "↔️ Topic"],
        ["🔗 [ab] Linked room", "🔗 [ab] Topic", "🔗 Topic"],
        ["↔️ [ab] Both sides", "🐣", "↔️ Both sides"],
    ])("formats the bridge title %s with auto-title %s", (title, auto_title, expected) => {
        expect(chatTopicTitle(convo("session", { title, auto_title }))).toBe(expected);
    });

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

    it("uses roster and durable box names for chats and the Coordinator, and puts the room state inline", async () => {
        await render(
            signedInClient(
                [
                    convo("live", { agent_device_name: "old-live" }),
                    convo("offline", { agent_device_id: 2, agent_device_name: "old-offline" }),
                    convo("deleted", { agent_device_id: 98, agent_device_name: "cedar" }),
                    convo("missing", { agent_device_id: 99 }),
                    convo("legacy", { agent_device_id: null }),
                    convo("coord", { agent_device_id: 2, agent_device_name: "cedar" }),
                    convo("room", {
                        agent_device_id: 98,
                        agent_device_name: "cedar",
                        participant_convos: ["live", "offline"],
                    }),
                ],
                {
                    agents: [BOXES[0]],
                    agentDevices: BOXES,
                    coordinatorConvoId: "coord",
                },
            ),
        );
        await turnOn();
        const row = (id: string): HTMLElement =>
            [...panel().querySelectorAll<HTMLElement>(".mn_ChatRow")].find(
                (element) =>
                    element.querySelector(".mn_ChatRow_title")?.textContent ===
                    (id === "coord" ? "Coordinator" : `Chat ${id}`),
            )!;
        const chip = (id: string): Element | null => row(id).querySelector(".mn_ChatRow_box");
        expect(chip("live")?.textContent).toBe("box-a");
        expect(chip("offline")?.textContent).toBe("box-b");
        expect(chip("deleted")?.textContent).toBe("cedar");
        expect(chip("missing")).toBeNull();
        expect(chip("legacy")).toBeNull();
        expect(chip("coord")?.textContent).toBe("box-b");
        expect([...row("coord").querySelectorAll(".mn_ChatRow_meta > *")].map((part) => part.textContent)).toEqual([
            "",
            "Your agent",
            " · ",
            "box-b",
        ]);
        expect(row("coord").getAttribute("aria-label")).toContain("Waiting for you, Your agent, on box-b");
        const coordDot = row("coord").querySelector(".mn_ChatRow_meta")?.firstElementChild;
        expect(coordDot?.getAttribute("role")).toBe("img");
        expect(coordDot?.getAttribute("aria-label")).toBe("Waiting for you");
        expect([...panel().querySelectorAll(".mn_BoxFilter_chip")].map((element) => element.textContent)).toContain(
            "box-b",
        );
        await act(async () => tab("rooms").click());
        expect(chip("room")).toBeNull();
        expect(row("room").querySelector(".mn_ChatRow_meta")).toBeNull();
        expect(row("room").querySelector(".mn_ChatRow_title")?.firstElementChild?.getAttribute("role")).toBe("img");
        await act(async () => tab("all").click());
        const deletedFilter = [...panel().querySelectorAll<HTMLButtonElement>(".mn_BoxFilter_chip")].find(
            (element) => element.textContent === "cedar",
        )!;
        await act(async () => deletedFilter.click());
        expect(names()).toEqual(["Chat deleted"]);
    });

    it.each([
        ["claude", "Claude"],
        ["codex", "Codex"],
        [undefined, "Your agent"],
    ])("uses the Coordinator's durable box name with neither roster (agent %s)", async (agent_kind, name) => {
        await render(
            signedInClient([convo("coord", { agent_device_name: " durable box ", agent_kind })], {
                agents: [],
                coordinatorConvoId: "coord",
            }),
        );
        await turnOn();
        expect(panel().querySelector(".mn_ChatRow_meta")?.textContent).toBe(`${name} · durable box`);
    });

    it("finds displayed topics and keeps an archived pin's header and row titles in sync", async () => {
        const client = signedInClient(
            [
                convo("active", { title: "Mission", auto_title: "🐣 [ab] Active topic" }),
                convo("archive", { title: "Earlier mission", auto_title: "🐣 [cd] Archived topic" }),
            ],
            {
                archivedIds: new Set(["archive"]),
                journalPins: [pin("archive", 0)],
                selectedConversationId: "archive",
            },
        );
        jest.spyOn(client, "searchMessages").mockResolvedValue(undefined);
        await render(client);
        await turnOn();
        const input = panel().querySelector<HTMLInputElement>("#conversation-search-input")!;
        const search = async (value: string): Promise<void> =>
            act(async () => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
        await search("Active topic");
        expect(names()).toEqual(["Active topic"]);
        await act(async () => tab("archived").click());
        await search("Archived topic");
        expect(names()).toEqual(["Desk archive"]);
        expect(container.querySelector(".mj_ChatHeader_heading")?.textContent).toBe("Desk archive");
        await search("Desk archive");
        expect(names()).toEqual(["Desk archive"]);
    });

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
        // The sheet's chunk resolves on a later tick.
        for (let i = 0; i < 5; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(document.querySelector('.mn_Ns[role="dialog"]')).not.toBeNull();
    });

    it("adds a pin icon only to the new look's pinned label", async () => {
        await render(
            signedInClient([convo("p1"), convo("p2")], {
                journalPins: [pin("p1", 0), { ...pin("p2", 1), emoji: "📌" }],
            }),
        );
        const label = () => panel().querySelector('section[aria-label="Pinned"] .mj_ConversationListGroup_label')!;
        expect(label().querySelector("svg")).toBeNull();
        await turnOn();
        expect(label().firstElementChild?.classList.contains("mn_ChatList_pinIcon")).toBe(true);
        expect(label().textContent).toBe("Pinned2");
        const glyphs = panel().querySelectorAll('section[aria-label="Pinned"] .mn_ChatRow_title > .mn_ChatRow_glyph');
        expect(glyphs).toHaveLength(2);
        expect(glyphs[0].querySelector("svg")).not.toBeNull();
        expect(glyphs[1].textContent).toBe("📌");
    });

    it("uses the branch for a pinned helper without a custom emoji and for the parent's helper count", async () => {
        await render(
            signedInClient([convo("parent"), convo("helper", { parent_convo_id: "parent", title: "Review notes" })], {
                journalPins: [pin("helper", 0)],
            }),
        );
        await turnOn();
        expect(panel().querySelector('section[aria-label="Pinned"] .mn_ChatRow_glyph svg circle')).not.toBeNull();
        expect(panel().querySelector(".mn_ChatRow_subs_button svg circle")).not.toBeNull();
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
        expect(missions[0].querySelector("svg")).toBeNull();
        // In the meta line, as its last item, as the design draws it.
        expect(missions[0].parentElement?.classList.contains("mn_ChatRow_meta")).toBe(true);
        expect(missions[0].nextElementSibling).toBeNull();
        const row = missions[0].closest("button")!;
        expect(row.getAttribute("aria-label")).toContain(", on mission Example project,");
    });

    it("uses the snapshot's current mission, but never repeats the row title", async () => {
        await render(
            signedInClient([
                convo("c1", { title: "[ab] Release notes", mission_num: 7, agent_kind: "codex" }),
                convo("c2", { title: "Same title", auto_title: "Same title", mission_num: 8 }),
                convo("c3", { title: "Plain chat", auto_title: "   ", mission_num: null }),
                convo("c4", { title: "Another chat", auto_title: "Another chat", mission_num: null }),
            ]),
        );
        await turnOn();
        const missions = [...panel().querySelectorAll(".mn_ChatRow_mission")];
        // c1 and c2 are titled by their mission and have no topic of their own: the title already says it.
        expect(missions.map((mission) => mission.textContent)).toEqual([]);
        expect(names()).toContain("Release notes");
        expect(names()).toContain("Same title");
    });
    it("shows the mission under a topic of its own", async () => {
        await render(
            signedInClient([
                convo("c1", {
                    title: "[ab] Release notes",
                    auto_title: "Draft the notes",
                    mission_num: 7,
                    agent_kind: "codex",
                }),
            ]),
        );
        await turnOn();
        const missions = [...panel().querySelectorAll(".mn_ChatRow_mission")];
        expect(missions.map((mission) => mission.textContent)).toEqual(["Release notes"]);
        expect([...missions[0].parentElement!.children].map((part) => part.textContent)).toEqual([
            "",
            "Codex",
            " · ",
            "box-a",
            " · ",
            "Release notes",
        ]);
        expect(missions.every((mission) => mission.classList.contains("mn_ChatRow_mission_link"))).toBe(true);
        expect(missions[0].closest("button")?.getAttribute("aria-label")).toContain(", Codex, on box-a");
    });

    it("opens the mission from its line, without opening the chat", async () => {
        const client = signedInClient([
            convo("c1", { title: "Example project", auto_title: "[ab] Review notes", mission_num: 7 }),
            convo("c2", { title: "Other project", auto_title: "[cd] Notes" }),
        ]);
        const openMission = jest.spyOn(client, "openTrackerMission").mockImplementation(() => undefined);
        const select = jest.spyOn(client, "selectConversation").mockImplementation(async () => undefined);
        await render(client);
        await turnOn();
        const [linked, plain] = Array.from(panel().querySelectorAll<HTMLElement>(".mn_ChatRow_mission"));
        expect(linked.classList.contains("mn_ChatRow_mission_link")).toBe(true);
        expect(plain.classList.contains("mn_ChatRow_mission_link")).toBe(false);
        act(() => linked.click());
        expect(openMission).toHaveBeenCalledWith(7);
        expect(select).not.toHaveBeenCalled();
        act(() => plain.click());
        expect(openMission).toHaveBeenCalledTimes(1);

        const row = linked.closest("button")!;
        act(() => {
            row.dispatchEvent(
                new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
            );
        });
        // The design has no menu entry for it: the line is the way in.
        const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).map(
            (el) => el.textContent,
        );
        expect(items.length).toBeGreaterThan(0);
        expect(items).not.toContain("Open mission");
        // Nor Favorites: the new look has none.
        expect(items.filter((item) => /Favorites/.test(item ?? ""))).toEqual([]);
    });

    it("does not regroup chats when only the header or tracker detail changes", async () => {
        const client = signedInClient([convo("c1")], { controlErrorSeq: 0 });
        await render(client);
        await turnOn();
        const grouped = jest.spyOn(sidebarGroups, "groupByDay");
        const patch = (p: Partial<ClientState>): void =>
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch(p);
        try {
            await act(async () => patch({ conversationMissions: { convoId: "c1", links: [] }, trackerLoading: true }));
            expect(grouped).not.toHaveBeenCalled();
            await act(async () => patch({ conversations: [convo("c2")] }));
            expect(grouped).toHaveBeenCalled();
            expect(names()).toEqual(["Chat c2"]);
        } finally {
            grouped.mockRestore();
        }
    });

    it("anchors a keyboard context menu at the row's own options button", async () => {
        await render(signedInClient([convo("c1"), convo("c2")]));
        await turnOn();
        const row = panel().querySelector<HTMLButtonElement>(".mn_ChatRow")!;
        const trigger = row.parentElement!.querySelector<HTMLButtonElement>(".mj_ConversationMenu_trigger")!;
        const rect = jest.spyOn(trigger, "getBoundingClientRect");
        act(() => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
        expect(rect).toHaveBeenCalled();
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        expect(document.querySelector('[role="menu"]')).not.toBeNull();
    });

    it("marks the state dot while a waiting chat has an active background lease", async () => {
        await render(
            signedInClient([
                convo("bg", { session_state: "waiting", background_until: Date.now() + 60_000 }),
                convo("run", { session_state: "running" }),
                convo("idle", { session_state: "waiting" }),
                convo("over", { session_state: "waiting", background_until: Date.now() - 1 }),
                convo("done", { session_state: "done", background_until: Date.now() + 60_000 }),
            ]),
        );
        await turnOn();
        const dotOf = (id: string): Element => {
            const row = [...panel().querySelectorAll<HTMLElement>(".mn_ChatRow")].find((r) =>
                r.getAttribute("aria-label")?.includes(`Chat ${id},`),
            )!;
            return row.querySelector(".mn_ChatRow_state")!;
        };
        const classes = (id: string): [boolean, boolean] => [
            dotOf(id).classList.contains("mn_ChatRow_state_running"),
            dotOf(id).classList.contains("mn_ChatRow_state_background"),
        ];
        expect(classes("bg")).toEqual([false, true]);
        expect(classes("run")).toEqual([true, false]);
        expect(classes("idle")).toEqual([false, false]);
        expect(classes("over")).toEqual([false, false]);
        expect(classes("done")).toEqual([false, false]);
        expect(dotOf("bg").closest("button")?.getAttribute("aria-label")).toContain(
            "Waiting for you, working in the background",
        );
        expect(dotOf("idle").closest("button")?.getAttribute("aria-label")).not.toContain("background");
    });

    it("re-arms when its timer fires before the lease is over by the clock", async () => {
        const start = Date.now();
        jest.useFakeTimers({ now: start, doNotFake: ["queueMicrotask", "nextTick"] });
        try {
            await render(signedInClient([convo("bg", { session_state: "waiting", background_until: start + 5_000 })]));
            await turnOn();
            const dot = (): Element => panel().querySelector(".mn_ChatRow .mn_ChatRow_state")!;
            // The clock moves back 10 s while the timer is armed: it fires with the lease still due.
            await act(async () => {
                jest.setSystemTime(start - 10_000);
                jest.advanceTimersByTime(5_100);
            });
            expect(dot().classList.contains("mn_ChatRow_state_background")).toBe(true);
            // The re-armed timer ends it once the lease is over by the clock.
            await act(async () => {
                jest.advanceTimersByTime(20_000);
            });
            expect(dot().classList.contains("mn_ChatRow_state_background")).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it("clears the background dot when the lease runs out, with no new frame", async () => {
        jest.useFakeTimers({ now: Date.now(), doNotFake: ["queueMicrotask", "nextTick"] });
        try {
            await render(
                signedInClient([convo("bg", { session_state: "waiting", background_until: Date.now() + 5_000 })]),
            );
            await turnOn();
            const dot = (): Element => panel().querySelector(".mn_ChatRow .mn_ChatRow_state")!;
            expect(dot().classList.contains("mn_ChatRow_state_background")).toBe(true);
            await act(async () => {
                jest.advanceTimersByTime(5_100);
            });
            expect(dot().classList.contains("mn_ChatRow_state_background")).toBe(false);
            expect(dot().classList.contains("mn_ChatRow_state_running")).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it("draws avatar-free rows with a state line and the time on the right", async () => {
        await render(
            signedInClient([
                convo("c1", { session_state: "running", agent_kind: "claude", unread_count: 2 }),
                convo("c2", { agent_device_id: 2 }),
                convo("c3", { session_state: "done" }),
            ]),
        );
        await turnOn();
        expect(panel().getAttribute("data-look")).toBe("new");
        expect(container.querySelector(".mj_ConversationListTitle")?.textContent).toBe("Chats");
        expect(container.querySelector(".mj_ConversationListTabs")).toBeNull();
        const row = container.querySelector<HTMLElement>(".mn_ChatRow")!;
        expect(panel().querySelector(".mn_ChatAvatar")).toBeNull();
        expect(row.querySelector(".mn_ChatRow_state_running")).not.toBeNull();
        expect(row.querySelector(".mn_ChatRow_meta")?.textContent).toBe("box-a");
        const dots = [...panel().querySelectorAll(".mn_ChatRow_meta > :first-child")];
        expect(dots.map((dot) => dot.getAttribute("aria-label"))).toEqual(["Running", "Waiting for you", "Done"]);
        expect(
            dots.every(
                (dot) =>
                    dot.getAttribute("role") === "img" &&
                    dot.getAttribute("title") === dot.getAttribute("aria-label") &&
                    !dot.textContent,
            ),
        ).toBe(true);
        expect(dots[1].closest("button")?.getAttribute("aria-label")).toContain("Waiting for you");
        expect(row.querySelector(".mn_ChatRow_preview")?.textContent).toBe("Restarted nginx");
        expect(row.querySelector(".mn_ChatRow_unreadCount")?.textContent).toBe("2");
        expect(row.getAttribute("aria-label")).toContain("Running, on box-a");
        expect(row.getAttribute("aria-label")).toContain("2 unread");
    });

    it.each([
        ["quiet", 9, "9"],
        ["quiet", 10, "9+"],
        ["standard", 10, "10"],
        ["developer", 10, "10"],
    ] as const)("shows the %s unread badge for %i as %s", async (display_mode, unread_count, badge) => {
        await render(
            signedInClient([convo("c1", { unread_count })], { userSettings: { notices: true, display_mode } }),
        );
        await turnOn();

        const row = panel().querySelector(".mn_ChatRow");
        expect(row?.querySelector(".mn_ChatRow_unreadCount")?.textContent).toBe(badge);
        expect(row?.getAttribute("aria-label")).toContain(`${unread_count} unread`);
    });

    it("splits chats, rooms and what needs you across the tabs, with counts", async () => {
        await render(
            signedInClient(
                [
                    convo("c1"),
                    convo("c2"),
                    convo("r1", {
                        title: "↔️ [ab] A:1a ↔ B:2b",
                        auto_title: "Room topic",
                        participant_convos: ["c1", "c9"],
                    }),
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
        expect(names()).toEqual(["↔️ Room topic"]);
        expect(panel().querySelector(".mn_ChatRow_title > .mn_ChatRow_state")).not.toBeNull();
        expect(panel().querySelector(".mn_ChatRow_meta")).toBeNull();

        await act(async () => tab("archived").click());
        expect(names()).toEqual(["Chat old"]);
    });

    it("always counts Rooms and Archived, and counts Needs you only above zero", async () => {
        await render(signedInClient([convo("c1")]));
        await turnOn();
        expect(tab("needs").textContent).toBe("Needs you");
        expect(tab("needs").getAttribute("aria-label")).toBe("Needs you");
        expect(tab("rooms").textContent).toBe("Rooms0");
        expect(tab("archived").textContent).toBe("Archived0");
        expect(tab("all").querySelector(".mn_ChatTabs_count")).toBeNull();
    });

    it("counts the archived chats on the Archived tab", async () => {
        await render(signedInClient([convo("c1"), convo("o1"), convo("o2")], { archivedIds: new Set(["o1", "o2"]) }));
        await turnOn();
        expect(tab("archived").textContent).toBe("Archived2");
        expect(tab("archived").getAttribute("aria-label")).toBe("Archived, 2");
        await act(async () => tab("archived").click());
        expect(names()).toHaveLength(2);
    });

    it("writes the row time as a relative age with the full time in the title, in the new look only", async () => {
        const ago = (ms: number): number => Date.now() - ms;
        const minute = 60_000;
        const client = signedInClient([
            convo("c1", { last_ts: ago(10_000) }),
            convo("c2", { last_ts: ago(25 * minute + 5_000) }),
            convo("c3", { last_ts: ago(61 * minute) }),
            convo("c4", { last_ts: ago(26 * 60 * minute) }),
            convo("c5", { last_ts: ago(15 * 24 * 60 * minute) }),
        ]);
        await render(client);
        const clockTimes = [...container.querySelectorAll(".mj_ConversationListTime")].map((n) => n.textContent);
        expect(clockTimes).toHaveLength(5);
        expect(container.querySelector(".mn_ChatRow_time")).toBeNull();
        await turnOn();
        const times = [...container.querySelectorAll<HTMLElement>(".mn_ChatRow_time")];
        expect(times.map((node) => node.textContent)).toEqual(["now", "25m", "1h", "1d", "2w"]);
        for (const node of times) expect(node.getAttribute("title")).toMatch(/\d{4}.*\d/);
        const row = times[1].closest("button")!;
        expect(row.getAttribute("aria-label")).toMatch(/, last activity \S+/);
        expect(row.getAttribute("aria-label")).not.toContain("last activity 25m");
    });

    it("updates the time tooltip after a zone change when the row still says 2w", async () => {
        const Format = Intl.DateTimeFormat;
        let zone = "UTC";
        const formatter = jest
            .spyOn(Intl, "DateTimeFormat")
            .mockImplementation((locale, options) => new Format(locale, { timeZone: zone, ...options }));
        try {
            // Forget the machine's own zone, which earlier tests cached.
            dateFormat.deviceZoneKey(true);
            const last_ts = new Date(Date.now() - 15 * 86_400_000).setUTCHours(10);
            await render(signedInClient([convo("alice", { last_ts })]));
            await turnOn();
            const time = (): HTMLElement => panel().querySelector<HTMLElement>(".mn_ChatRow_time")!;
            const title = (): string =>
                new Format(undefined, { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(last_ts);
            expect(time().title).toBe(title());
            zone = "Asia/Tokyo";
            await act(async () => {
                window.dispatchEvent(new Event("focus"));
            });
            expect(time().textContent).toBe("2w");
            expect(time().title).toBe(title());
        } finally {
            formatter.mockRestore();
            dateFormat.deviceZoneKey(true);
        }
    });

    it("only reformats rows when their displayed relative time or other props change", async () => {
        const start = Date.now();
        const clock = jest.spyOn(Date, "now").mockReturnValue(start);
        const formatter = jest.spyOn(dateFormat, "dateTimeFormat");
        try {
            const client = signedInClient([
                convo("c1", { last_ts: start - 10_000 }),
                convo("c2", { last_ts: start - 20_000 }),
            ]);
            await render(client);
            await turnOn();
            const rows = [...panel().querySelectorAll<HTMLButtonElement>(".mn_ChatRow")];
            const openMenu = (row: HTMLButtonElement): void => {
                row.dispatchEvent(
                    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
                );
            };
            const titleFormats = (): number =>
                formatter.mock.calls.filter(([, options]) => options.dateStyle === "medium").length;

            formatter.mockClear();
            clock.mockReturnValue(start + 1000);
            await act(async () => openMenu(rows[0]));
            expect(titleFormats()).toBe(1);

            clock.mockReturnValue(start + 60_000);
            await act(async () => openMenu(rows[1]));
            expect(rows.map((row) => row.querySelector(".mn_ChatRow_time")?.textContent)).toEqual(["1m", "1m"]);
        } finally {
            formatter.mockRestore();
            clock.mockRestore();
        }
    });

    it("shows scroll buttons for the box chips only while there is more to scroll that way", async () => {
        const boxes: AgentRosterEntry[] = ["a", "b", "c"].map((letter, index) => ({
            device_id: index + 1,
            name: `box-${letter}`,
            tag_char: null,
        }));
        await render(
            signedInClient(
                boxes.map((box) => convo(`c${box.device_id}`, { agent_device_id: box.device_id })),
                { agents: boxes },
            ),
        );
        await turnOn();
        const scroller = container.querySelector<HTMLElement>(".mn_BoxFilter")!;
        const buttons = (): string[] =>
            [...container.querySelectorAll(".mn_BoxFilter_arrow")].map((node) => node.getAttribute("aria-label")!);
        expect(buttons()).toEqual([]);

        Object.defineProperty(scroller, "scrollWidth", { value: 600, configurable: true });
        Object.defineProperty(scroller, "clientWidth", { value: 200, configurable: true });
        let left = 0;
        Object.defineProperty(scroller, "scrollLeft", { get: () => left, configurable: true });
        const scrollBy = jest.fn(({ left: by }: { left: number }) => {
            left += by;
        });
        scroller.scrollBy = scrollBy as unknown as typeof scroller.scrollBy;
        await act(async () => {
            scroller.dispatchEvent(new Event("scroll"));
        });
        expect(buttons()).toEqual(["Scroll boxes right"]);

        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Scroll boxes right"]')!.click(),
        );
        expect(scrollBy).toHaveBeenCalledWith({ left: 140 });
        expect(buttons()).toEqual(["Scroll boxes left", "Scroll boxes right"]);

        left = 400;
        await act(async () => {
            scroller.dispatchEvent(new Event("scroll"));
        });
        expect(buttons()).toEqual(["Scroll boxes left"]);
        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Scroll boxes left"]')!.click(),
        );
        expect(scrollBy).toHaveBeenLastCalledWith({ left: -140 });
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
        expect(tab("archived").textContent).toBe("Archived0");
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

    describe("Ctrl/⌘F in a long list", () => {
        const LONG = Array.from({ length: 120 }, (_, index) => convo(`long-${index}`));
        let listHeight: number;
        beforeEach(() => {
            // A page an earlier test opened is still in the address.
            window.history.replaceState(null, "", "/");
            // jsdom has no layout, and a list without a height counts as hidden.
            listHeight = 600;
            jest.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
                return this.matches(".mj_ConversationList") ? listHeight : 0;
            });
        });
        afterEach(() => jest.restoreAllMocks());

        async function show(conversations: Conversation[], over: Partial<ClientState> = {}) {
            const client = signedInClient(conversations);
            await render(client);
            await act(async () => setLook("shell", "new"));
            await turnOn();
            // Once the new frame has read the address, which has nothing open.
            await act(async () => (client as unknown as { patch(p: Partial<ClientState>): void }).patch(over));
            for (const [key, value] of Object.entries(over)) expect(client.getSnapshot()).toHaveProperty(key, value);
            return client;
        }
        const field = (): HTMLInputElement => container.querySelector<HTMLInputElement>("#conversation-search-input")!;
        /** Presses the key; true when the app took it from the browser. */
        const press = async (over: KeyboardEventInit = {}): Promise<boolean> => {
            const event = new KeyboardEvent("keydown", {
                key: "f",
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
                ...over,
            });
            await act(async () => void (document.activeElement ?? document.body).dispatchEvent(event));
            return event.defaultPrevented;
        };

        it("finds a chat whose row is not drawn", async () => {
            await show(LONG);
            expect(names().length).toBeLessThan(LONG.length);
            expect(names()).not.toContain("Chat long-119");
            expect(await press()).toBe(true);
            expect(document.activeElement).toBe(field());
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "long-119");
                field().dispatchEvent(new Event("input", { bubbles: true }));
            });
            expect(names()).toEqual(["Chat long-119"]);
            // The short result is drawn whole, so the browser's Find sees all of it.
            expect(await press()).toBe(false);
        });

        it("keeps a held key from the browser without searching again", async () => {
            await show(LONG);
            expect(await press({ repeat: true })).toBe(true);
            expect(document.activeElement).not.toBe(field());
        });

        it("still finds in the open chat", async () => {
            const client = await show(LONG, { selectedConversationId: "long-3" });
            const find = jest.spyOn(client, "openChatSearch");
            expect(await press()).toBe(true);
            expect(find).toHaveBeenCalledTimes(1);
            expect(document.activeElement).not.toBe(field());
        });

        it.each<[string, () => Promise<unknown>]>([
            ["a list that draws every row", () => show(LONG.slice(0, 60))],
            [
                "an open people chat",
                () =>
                    show(
                        [
                            ...LONG,
                            convo("people", {
                                chat_kind: "people",
                                people_chat: {
                                    id: "pr_test",
                                    convo_id: "people",
                                    state: "open",
                                    role: "starter",
                                    updated_at: 1,
                                    people: [
                                        { name: "Alice", me: true },
                                        { name: "Bob", me: false },
                                    ],
                                    agents: [],
                                },
                            }),
                        ],
                        { selectedConversationId: "people" },
                    ),
            ],
            ["a tracker page", () => show(LONG, { trackerView: { open: true, view: "memories" } })],
            ["the Ops page", () => show(LONG, { opsView: { open: true } as ClientState["opsView"] })],
            [
                "a hidden list",
                async () => {
                    await show(LONG);
                    listHeight = 0;
                },
            ],
            [
                "an open dialog",
                async () => {
                    await show(LONG);
                    const dialog = document.createElement("div");
                    dialog.setAttribute("aria-modal", "true");
                    container.append(dialog);
                },
            ],
        ])("leaves the key to the browser: %s", async (_name, open) => {
            await open();
            expect(container.querySelector(".mj_ConversationList")).not.toBeNull();
            expect(await press()).toBe(false);
            expect(document.activeElement).not.toBe(field());
        });
    });
});
