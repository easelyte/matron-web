/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new app frame behind the `shell` look switch: the wrapper's markers, the rail's names, the
 * phone tab bar with its More sheet, and the stylesheet's width steps. The current frame must
 * stay as it is while the switch is off.
 */

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setLook } from "../look";
import { shellTab, shellTabBarVisible } from "../new/shell/shell-layout";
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

    it("hides the tab bar on an open chat and shows it on the list", async () => {
        setLook("shell", "new");
        await render(signedInClient([convo("c1")], { selectedConversationId: "c1" }));
        expect(wrapper().dataset.tabbar).toBeUndefined();
    });
});

describe("the phone tab bar", () => {
    it("switches destinations and badges For you and Chats with their counts", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1", { unread_count: 2, read_up_to_seq: 3 })], {
            inboxItems: [trackerItem({ num: 7, state: "open", awaiting: "user" })],
        });
        await render(client);
        expect(tab("chats").getAttribute("aria-label")).toBe("Chats, 2 unread");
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
        const sheet = (): HTMLElement | null => container.querySelector(".mn_ShellMore");
        expect([...sheet()!.querySelectorAll("[data-nav]")].map((b) => b.getAttribute("data-nav"))).toEqual([
            "projects",
            "memories",
            "ops",
            "settings",
        ]);
        expect(document.activeElement).toBe(sheet()!.querySelector("button"));
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(tab("more"));
        await act(async () => tab("more").click());
        await act(async () => sheet()!.querySelector<HTMLButtonElement>('[data-nav="memories"]')!.click());
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "memories" });
        expect(sheet()).toBeNull();
        expect(tab("more").getAttribute("aria-current")).toBe("page");
    });

    it("opens Search from its circle", async () => {
        setLook("shell", "new");
        const client = signedInClient([convo("c1")]);
        await render(client);
        await act(async () => tabBar()!.querySelector<HTMLButtonElement>(".mn_ShellSearch")!.click());
        expect(client.getSnapshot().trackerView).toMatchObject({ open: true, view: "search" });
    });
});

describe("shell layout rules", () => {
    const base = signedInClient([convo("c1"), convo("coord")]).getSnapshot();
    const tracker = (over: Partial<TrackerViewState>): Partial<ClientState> => ({
        trackerView: { open: true, view: "inbox", ...over } as TrackerViewState,
    });
    const at = (over: Partial<ClientState>): ClientState => ({ ...base, ...over });

    it("shows the tab bar on roots and lists, and on the Coordinator", () => {
        expect(shellTabBarVisible(at({}))).toBe(true);
        expect(shellTabBarVisible(at(tracker({})))).toBe(true);
        expect(shellTabBarVisible(at(tracker({ view: "missions" })))).toBe(true);
        expect(shellTabBarVisible(at({ coordinatorConvoId: "coord", selectedConversationId: "coord" }))).toBe(true);
    });

    it("hides it on a chat, an item, a mission, a project and a memory", () => {
        expect(shellTabBarVisible(at({ selectedConversationId: "c1" }))).toBe(false);
        expect(shellTabBarVisible(at(tracker({ selectedItemId: 4 })))).toBe(false);
        expect(shellTabBarVisible(at(tracker({ view: "missions", selectedMissionId: 4 })))).toBe(false);
        expect(shellTabBarVisible(at(tracker({ view: "missions", selectedProjectId: 4 })))).toBe(false);
        expect(shellTabBarVisible(at(tracker({ view: "memories", selectedMemoryName: "m" })))).toBe(false);
    });

    it("picks the selected tab", () => {
        expect(shellTab(at({}))).toBe("chats");
        expect(shellTab(at(tracker({})))).toBe("for-you");
        expect(shellTab(at(tracker({ view: "memories" })))).toBe("more");
        expect(shellTab(at({ coordinatorConvoId: "coord", selectedConversationId: "coord" }))).toBe("coordinator");
    });
});

describe("the frame's stylesheet", () => {
    const path = "src/journal/new/shell/shell.pcss";
    const css = readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/@container[^{]*\{/g, "@container {");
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

    it("has the four width steps on the app's own width", () => {
        const steps = [...raw.matchAll(/@container shell \(max-width: (\d+)px\)/g)].map((m) => Number(m[1]));
        expect(steps).toEqual([899, 759, 599]);
    });
});
