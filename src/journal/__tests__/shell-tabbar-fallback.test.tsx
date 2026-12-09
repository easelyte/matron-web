/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new frame's phone tab bar loads in its own chunk. If that chunk cannot be fetched, the frame
 * keeps the rail on phones (data-tabbar="failed"), fetches the chunk again when the browser comes
 * back online, and brings the tab bar back. Preloading the new frame fetches it at once.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { setAllLooks, setLook } from "../look";
import { preloadShellChunks } from "../deferred-ui";
import type { ClientState, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

/** Both new shell components share the chunk, which fails while `fail` is set. */
const mockChunk = { fail: true, fetches: 0 };
jest.mock("../new/shell/ShellTabBar", () => {
    const actual = jest.requireActual("../new/shell/ShellTabBar");
    return {
        __esModule: true,
        get ShellTabBar() {
            mockChunk.fetches += 1;
            if (mockChunk.fail) throw new Error("ChunkLoadError: Loading chunk failed");
            return actual.ShellTabBar;
        },
        get NewNavRail() {
            if (mockChunk.fail) throw new Error("ChunkLoadError: Loading chunk failed");
            return actual.NewNavRail;
        },
    };
});

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

function signedInClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [],
        selectedConversationId: undefined,
        events: [],
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
    };
    return client;
}

let root: Root;
let container: HTMLDivElement;
let consoleError: jest.SpyInstance;

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});

beforeEach(() => {
    window.history.replaceState(null, "", "/");
    sessionStorage.clear();
    localStorage.clear();
    mockChunk.fail = true;
    // React reports the failed chunk caught by its boundary.
    consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    setAllLooks("current");
    consoleError.mockRestore();
});

const wrapper = (): HTMLElement => container.querySelector<HTMLElement>(".mj_App_wrapper")!;
const tabBar = (): HTMLElement | null => container.querySelector('[data-testid="shell-tab-bar"]');

describe("the new frame's tab bar chunk", () => {
    it("is fetched when preloading the new shell", async () => {
        setLook("shell", "new");
        const before = mockChunk.fetches;
        await act(async () => preloadShellChunks());
        expect(mockChunk.fetches).toBe(before + 1);
    });

    it("leaves a phone with the rail when it cannot be fetched", async () => {
        setLook("shell", "new");
        await act(async () => root.render(<MatronApp client={signedInClient()} />));
        expect(tabBar()).toBeNull();
        expect(wrapper().dataset.shell).toBe("new");
        expect(wrapper().dataset.tabbar).toBe("failed");
        const chats = container.querySelector('[data-testid="nav-rail"] button[data-nav="conversations"]');
        expect(chats?.getAttribute("aria-label")).toBe("Chats");
        expect(container.querySelector(".mn_CoordinatorGlyph")).toBeNull();
    });

    it("mounts the installed status sample even when the tab bar chunk fails", async () => {
        const original = Object.getOwnPropertyDescriptor(navigator, "standalone");
        Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
        try {
            setLook("shell", "new");
            await act(async () => root.render(<MatronApp client={signedInClient()} />));
            expect(wrapper().dataset.tabbar).toBe("failed");
            expect(document.querySelector(".mn_ShellStatusEdge")?.parentElement).toBe(document.body);
        } finally {
            if (original) Object.defineProperty(navigator, "standalone", original);
            else Reflect.deleteProperty(navigator, "standalone");
        }
    });

    it("is fetched again when the browser comes back online, and the tab bar returns", async () => {
        setLook("shell", "new");
        await act(async () => root.render(<MatronApp client={signedInClient()} />));
        expect(wrapper().dataset.tabbar).toBe("failed");
        const before = mockChunk.fetches;

        mockChunk.fail = false;
        await act(async () => window.dispatchEvent(new Event("online")));
        expect(mockChunk.fetches).toBe(before + 1);
        expect(tabBar()).not.toBeNull();
        expect(wrapper().dataset.tabbar).toBe("on");
        expect(container.querySelector(".mn_CoordinatorGlyph")).not.toBeNull();
    });
});
