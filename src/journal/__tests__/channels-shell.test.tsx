/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { channelsDestination } from "../channels";
import { archiveStore, MatronJournalClient } from "../client";
import { MatronApp } from "../components";
import type { JournalDatabase } from "../database";
import { LOOK_SCREENS, reloadLooks, setLook } from "../look";
import { mainSurfaceOpen } from "../mobile-shell";
import { NavRail } from "../NavRail";
import { channelsFixture } from "../new/channels/fixtures";
import { applyRoute, parseRoute, routeFromState } from "../new/shell/routes";
import { channelOnScreen, shellChatListShown, shellTab, shellTabBarVisible } from "../new/shell/shell-layout";
import { ShellTabBar } from "../new/shell/ShellTabBar";
import type { ClientState, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://example.com",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const CHANNEL = "box-a-alerts";
const CHAT = "00000000-0000-4000-8000-000000000001";
const OPEN = { open: true } as const;

function signedInClient(over: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    const internals = client as unknown as { state: ClientState; database: JournalDatabase };
    internals.state = {
        ...client.getSnapshot(),
        ...channelsFixture(Date.now()),
        phase: "signed-in",
        session: SESSION,
        connection: "online",
        ...over,
    };
    // No network or IndexedDB: selection still runs the real client setters and local refresh.
    internals.database = {
        events: jest.fn().mockResolvedValue([]),
        outbox: jest.fn().mockResolvedValue([]),
    } as unknown as JournalDatabase;
    return client;
}

function enableChannels(): void {
    setLook("shell", "new");
    setLook("channels", "new");
}

let root: Root;
let container: HTMLDivElement;

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});

beforeEach(() => {
    window.history.replaceState(null, "", "/");
    sessionStorage.clear();
    localStorage.clear();
    reloadLooks({ fresh: true });
    archiveStore.read(SESSION);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    reloadLooks({ fresh: true });
    jest.restoreAllMocks();
});

describe("Channels routes", () => {
    it("addresses the Channels list, including when the retained selection is a chat", () => {
        enableChannels();
        for (const selectedConversationId of [undefined, CHAT]) {
            const state = signedInClient({ channelsView: OPEN, selectedConversationId }).getSnapshot();
            expect(routeFromState(state, "alice")).toMatchObject({
                path: "/app/channels",
                title: "Channels — Matron",
                screen: "channels",
                route: { kind: "screen", screen: "channels" },
            });
        }
    });

    it("addresses an open channel with its own path and chat pane", () => {
        enableChannels();
        const state = signedInClient({ channelsView: OPEN, selectedConversationId: CHANNEL }).getSnapshot();
        expect(routeFromState(state, "alice")).toMatchObject({
            path: "/app/channels/box-a-alerts",
            title: "Alerts — Matron",
            screen: "channels",
            pane: "chat:box-a-alerts",
            route: { kind: "channel", conversationId: CHANNEL },
        });
    });

    it("falls back to Chats when a look is turned off while Channels is open", () => {
        enableChannels();
        const state = signedInClient({ channelsView: OPEN, selectedConversationId: CHANNEL }).getSnapshot();
        expect(routeFromState(state, "alice").screen).toBe("channels");
        setLook("channels", "current");
        expect(routeFromState(state, "alice")).toMatchObject({ path: "/app/chats/box-a-alerts", screen: "chats" });
        expect(shellChatListShown(state)).toBe(true);
        expect(shellTab(state)).toBe("chats");
        expect(channelOnScreen(state)).toBe(false);
        expect(mainSurfaceOpen({ ...state, selectedConversationId: undefined })).toBe(false);
    });

    it("closes Channels on the Chats address, and clears the channel on the Channels one", async () => {
        enableChannels();
        const client = signedInClient({ channelsView: OPEN, selectedConversationId: CHANNEL });
        expect(await applyRoute({ kind: "screen", screen: "channels" }, client)).toEqual({ ok: true });
        expect(client.getSnapshot().selectedConversationId).toBeUndefined();
        expect(client.getSnapshot().channelsView).toEqual(OPEN);
        expect(await applyRoute({ kind: "screen", screen: "chats" }, client)).toEqual({ ok: true });
        expect(client.getSnapshot().channelsView).toBeUndefined();
    });

    it("parses both Channels addresses", () => {
        expect(parseRoute("/app/channels", "alice")).toEqual({ kind: "screen", screen: "channels" });
        expect(parseRoute("/app/channels/box-a-alerts", "alice")).toEqual({
            kind: "channel",
            conversationId: CHANNEL,
        });
    });

    it("applies the Channels list only with both looks new", async () => {
        const client = signedInClient();
        const open = jest.spyOn(client, "openChannelsView");
        const route = { kind: "screen", screen: "channels" } as const;
        for (const [shell, channels] of [
            ["current", "current"],
            ["new", "current"],
            ["current", "new"],
        ] as const) {
            setLook("shell", shell);
            setLook("channels", channels);
            expect(channelsDestination()).toBe(false);
            expect(await applyRoute(route, client)).toEqual({ ok: false, reason: "none" });
            expect(open).not.toHaveBeenCalled();
        }

        enableChannels();
        expect(channelsDestination()).toBe(true);
        expect(await applyRoute(route, client)).toEqual({ ok: true });
        expect(open).toHaveBeenCalledTimes(1);
        expect(client.getSnapshot().channelsView).toEqual(OPEN);
    });

    it("selects a channel address but rejects an ordinary chat or missing id", async () => {
        enableChannels();
        const client = signedInClient();
        const select = jest.spyOn(client, "selectConversation");
        expect(await applyRoute({ kind: "channel", conversationId: CHANNEL }, client)).toEqual({ ok: true });
        expect(select).toHaveBeenCalledWith(CHANNEL, { suppressNotFound: true });
        expect(client.getSnapshot().selectedConversationId).toBe(CHANNEL);
        select.mockClear();
        for (const conversationId of [CHAT, "box-a-missing"]) {
            expect(await applyRoute({ kind: "channel", conversationId }, client)).toEqual({
                ok: false,
                reason: "none",
            });
        }
        expect(select).not.toHaveBeenCalled();
        expect(client.getSnapshot().selectedConversationId).toBe(CHANNEL);
    });
});

describe("Channels shell layout", () => {
    it("hides Chats and selects More while Channels is open", () => {
        enableChannels();
        const base = signedInClient().getSnapshot();
        expect(shellChatListShown(base)).toBe(true);
        const state = { ...base, channelsView: OPEN };
        expect(shellChatListShown(state)).toBe(false);
        expect(shellTab(state)).toBe("more");
    });

    it("shows the tab bar on the list, not on an open channel", () => {
        enableChannels();
        const base = signedInClient({ channelsView: OPEN }).getSnapshot();
        for (const selectedConversationId of [undefined, CHAT]) {
            const state = { ...base, selectedConversationId };
            expect(channelOnScreen(state)).toBe(false);
            expect(shellTabBarVisible(state)).toBe(true);
        }
        const channel = { ...base, selectedConversationId: CHANNEL };
        expect(channelOnScreen(channel)).toBe(true);
        expect(shellTabBarVisible(channel)).toBe(false);
        expect(channelOnScreen({ ...channel, channelsView: undefined })).toBe(false);
    });
});

describe("Channels client state", () => {
    it("opens Channels exclusively with Tracker and Ops, in both directions", () => {
        const client = signedInClient();
        client.openTrackerView();
        client.openChannelsView();
        expect(client.getSnapshot().channelsView).toEqual(OPEN);
        expect(client.getSnapshot().trackerView).toBeUndefined();

        client.openTrackerView();
        expect(client.getSnapshot().trackerView?.open).toBe(true);
        expect(client.getSnapshot().channelsView).toBeUndefined();

        client.openOpsView();
        client.openChannelsView();
        expect(client.getSnapshot().channelsView).toEqual(OPEN);
        expect(client.getSnapshot().opsView).toBeUndefined();

        client.openOpsView();
        expect(client.getSnapshot().opsView?.open).toBe(true);
        expect(client.getSnapshot().channelsView).toBeUndefined();
    });

    it("never publishes the chat list while switching between Tracker, Ops and Channels", () => {
        enableChannels();
        const client = signedInClient();
        const seen: string[] = [];
        client.subscribe(() => seen.push(routeFromState(client.getSnapshot(), SESSION.username).path));
        client.openTrackerView({ view: "memories" });
        client.openOpsView();
        client.openTrackerView({ view: "memories" });
        client.openChannelsView();
        client.openOpsView();
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.filter((path) => path.startsWith("/app/chats"))).toEqual([]);
    });

    it("selects a channel under Channels only with both looks new", async () => {
        const client = signedInClient();
        for (const [shell, channels] of [
            ["current", "current"],
            ["new", "current"],
            ["current", "new"],
            ["new", "new"],
        ] as const) {
            setLook("shell", shell);
            setLook("channels", channels);
            await client.selectConversation(CHANNEL);
            expect(client.getSnapshot().selectedConversationId).toBe(CHANNEL);
            expect(client.getSnapshot().channelsView).toEqual(shell === "new" && channels === "new" ? OPEN : undefined);
        }
    });

    it("clears Channels when selecting an ordinary chat", async () => {
        enableChannels();
        const client = signedInClient();
        await client.selectConversation(CHANNEL);
        expect(client.getSnapshot().channelsView).toEqual(OPEN);
        await client.selectConversation(CHAT);
        expect(client.getSnapshot().selectedConversationId).toBe(CHAT);
        expect(client.getSnapshot().channelsView).toBeUndefined();
    });
});

describe("Channels navigation", () => {
    it("offers an optional rail entry with its unread count", async () => {
        const props = { active: "conversations" as const, counts: { channels: 3 }, onSelect: jest.fn() };
        await act(async () => root.render(<NavRail {...props} />));
        expect(container.querySelector('[data-nav="channels"]')).toBeNull();
        await act(async () => root.render(<NavRail {...props} extra={["channels"]} />));
        expect(container.querySelector('[data-nav="channels"]')?.getAttribute("aria-label")).toBe("Channels, 3 unread");
    });

    it("offers Channels in More, whose badge shows channel posts when nothing needs you", async () => {
        const props = {
            tab: "chats" as const,
            visible: true,
            counts: { projects: 2, channels: 3 },
            coordinator: false,
            coordinatorUnread: 0,
            onCoordinator: jest.fn(),
            onSelect: jest.fn(),
            onSettings: jest.fn(),
        };
        await act(async () => root.render(<ShellTabBar {...props} channels />));
        const more = container.querySelector<HTMLButtonElement>('[data-tab="more"]')!;
        expect(more.getAttribute("aria-label")).toBe("More, 2 need you, 3 unread");
        expect(more.querySelector(".mn_ShellBadge")?.textContent).toBe("2");
        await act(async () => more.click());
        expect(more.getAttribute("aria-current")).toBe("page");
        expect(container.querySelector(".mn_ShellMore")?.getAttribute("role")).not.toBe("dialog");
        expect(container.querySelectorAll(".mn_ShellMore_row")).toHaveLength(5);
        expect(
            [...container.querySelectorAll(".mn_ShellMore [data-nav]")].map((item) => item.getAttribute("data-nav")),
        ).toEqual(["projects", "memories", "channels", "ops", "settings"]);
        const row = container.querySelector<HTMLButtonElement>('.mn_ShellMore [data-nav="channels"]');
        expect(row?.getAttribute("aria-label")).toBe("Channels, 3 unread");
        expect(row?.querySelector(".mn_ShellMore_glyph > .mn_ShellBadge")?.textContent).toBe("3");
        await act(async () => row!.click());
        expect(props.onSelect).toHaveBeenCalledWith("channels");
        // An alert with nothing needing you still badges More.
        await act(async () => root.render(<ShellTabBar {...props} counts={{ channels: 3 }} channels />));
        const quiet = container.querySelector<HTMLButtonElement>('[data-tab="more"]')!;
        expect(quiet.getAttribute("aria-label")).toBe("More, 3 unread");
        expect(quiet.querySelector(".mn_ShellBadge_unread")?.textContent).toBe("3");
        // Without Channels, More counts as before.
        await act(async () => root.render(<ShellTabBar {...props} counts={{ channels: 3 }} />));
        expect(container.querySelector('[data-tab="more"]')?.getAttribute("aria-label")).toBe("More");
    });

    it("registers Channels in the look keys", () => {
        expect(LOOK_SCREENS).toContain("channels");
    });

    it("keeps channels out of Chats and gives them their own rail entry in MatronApp", async () => {
        enableChannels();
        const client = signedInClient();
        await act(async () => root.render(<MatronApp client={client} />));
        const list = container.querySelector(".mj_ConversationListPanel");
        expect(list).not.toBeNull();
        const names = [...list!.querySelectorAll('[data-testid="conversation-name"]')].map((row) => row.textContent);
        expect(names).toContain("Documentation");
        expect(names).toContain("Release notes");
        expect(names).not.toContain("Alerts");
        expect(names).not.toContain("Digests");
        expect(
            container.querySelector('[data-testid="nav-rail"] [data-nav="channels"]')?.getAttribute("aria-label"),
        ).toBe("Channels, 3 unread");
    });

    it("shows no message bar under an open channel", async () => {
        enableChannels();
        const client = signedInClient({ channelsView: OPEN, selectedConversationId: CHANNEL });
        await act(async () => root.render(<MatronApp client={client} />));
        expect(container.querySelector(".mn_ChannelChat")).not.toBeNull();
        expect(container.querySelector(".mj_Composer")).toBeNull();
        expect(container.querySelector(".mj_ReadOnlyHint")).toBeNull();
    });

    it("keeps the message bar under an ordinary chat", async () => {
        enableChannels();
        await act(async () => root.render(<MatronApp client={signedInClient({ selectedConversationId: CHAT })} />));
        expect(container.querySelector(".mj_ChatView")).not.toBeNull();
        expect(container.querySelector(".mj_Composer")).not.toBeNull();
    });

    it("keeps pinned and archived channels out of Chats", async () => {
        enableChannels();
        const now = Date.now();
        const pin = (convo_id: string, position: number) => ({
            convo_id,
            label: convo_id === CHANNEL ? "Alerts" : "Documentation",
            emoji: "",
            position,
            device_id: null,
            created_at: now,
            updated_at: now,
        });
        const client = signedInClient({
            journalPins: [pin(CHANNEL, 0), pin(CHAT, 1)],
            archivedIds: new Set(["box-a-digests"]),
        });
        await act(async () => root.render(<MatronApp client={client} />));
        const list = container.querySelector(".mj_ConversationListPanel")!;
        expect(list.textContent).not.toContain("Alerts");
        const rail = container.querySelector('[data-testid="rail-pins"]');
        if (rail) expect(rail.textContent).not.toContain("Alerts");
        const archivedTab = [...list.querySelectorAll("button")].find((button) => button.textContent === "Archived");
        await act(async () => archivedTab?.click());
        expect(list.textContent).not.toContain("Digests");
    });
});
