/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The number on the Chats entry: the journal works it out (`people_chat_unread_v1`) and the app
 * only shows it, on the rail and the phone tab bar, with the Coordinator's unread badge.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { MatronJournalClient } from "../client";
import { MatronApp } from "../components";
import { JournalConnection } from "../connection";
import { decodeServerFrame } from "../frame-decode";
import { setLook } from "../look";
import type { ClientState, Conversation, JournalControlFrame, ServerFrame, Session } from "../types";
import { trackerItem } from "./tracker-fixtures";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const FEATURE = "people_chat_unread_v1";

type Internals = {
    state: ClientState;
    handleReady(hello?: JournalControlFrame): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
};

function signedInClient(over: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as Internals).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [
            { id: "c1", title: "Chat", unread_count: 7, last_seq: 5, created_at: 1, read_up_to_seq: 3 } as Conversation,
        ],
        events: [],
        pendingMessages: [],
        connection: "online",
        userSettings: { notices: true, display_mode: "standard" },
        ...over,
    };
    return client;
}
const inner = (client: MatronJournalClient): Internals => client as unknown as Internals;
const hello = (count?: number, flag = true): JournalControlFrame => ({
    kind: "control",
    op: "hello_ok",
    features: flag ? { [FEATURE]: true } : {},
    ...(count === undefined ? {} : { people_chat_unread: count }),
});
const frame = (count: unknown): ServerFrame => ({ kind: "people_chat_unread", count }) as ServerFrame;

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
});
beforeEach(() => {
    window.history.replaceState(null, "", "/");
    sessionStorage.clear();
    localStorage.clear();
});

describe("the number from the journal", () => {
    it("offers the feature in hello", async () => {
        class FakeSocket {
            public static OPEN = 1;
            public static last?: FakeSocket;
            public readyState = 0;
            public sent: { features?: string[] }[] = [];
            public onopen?: () => void;
            public constructor() {
                FakeSocket.last = this;
            }
            public send(data: string): void {
                this.sent.push(JSON.parse(data));
            }
            public close(): void {}
        }
        const saved = globalThis.WebSocket;
        (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;
        try {
            const connection = new JournalConnection(SESSION.serverUrl, SESSION.token, {
                cursor: jest.fn().mockResolvedValue(4),
                onFrame: jest.fn(),
                onReady: jest.fn(),
                onSnapshotRequired: jest.fn(),
                onRevoked: jest.fn(),
                onState: jest.fn(),
            });
            connection.start();
            FakeSocket.last!.readyState = FakeSocket.OPEN;
            FakeSocket.last!.onopen?.();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(FakeSocket.last!.sent[0].features).toContain(FEATURE);
            connection.stop();
        } finally {
            (globalThis as { WebSocket: unknown }).WebSocket = saved;
        }
    });

    it("comes with hello_ok, follows the live frame, and is taken again on reconnect", async () => {
        const client = signedInClient();
        await inner(client).handleReady(hello(2));
        expect(client.getSnapshot().peopleChatUnread).toBe(2);
        await inner(client).handleFrame(frame(3));
        expect(client.getSnapshot().peopleChatUnread).toBe(3);
        await inner(client).handleFrame(frame(0));
        expect(client.getSnapshot().peopleChatUnread).toBe(0);
        await inner(client).handleReady(hello(1));
        expect(client.getSnapshot().peopleChatUnread).toBe(1);
    });

    it("is nothing without the feature, whatever else arrives", async () => {
        const client = signedInClient();
        await inner(client).handleReady(hello(2));
        await inner(client).handleReady(hello(5, false));
        expect(client.getSnapshot().peopleChatUnread).toBe(0);
        await inner(client).handleFrame(frame(4));
        expect(client.getSnapshot().peopleChatUnread).toBe(0);
    });

    it("ignores a count that is not a whole number of chats", async () => {
        const client = signedInClient();
        await inner(client).handleReady(hello(2));
        for (const count of [-1, 1.5, "3", undefined]) await inner(client).handleFrame(frame(count));
        expect(client.getSnapshot().peopleChatUnread).toBe(2);
    });

    it("decodes the frame as a known kind", () => {
        expect(decodeServerFrame({ kind: "people_chat_unread", count: 2 })).toEqual({
            ok: true,
            frame: { kind: "people_chat_unread", count: 2 },
        });
    });
});

describe.each([
    ["new", "Chats"],
    ["current", "Conversations"],
] as const)("the rail in the %s frame", (look, label) => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        setLook("shell", look);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        setLook("shell", "current");
    });
    const render = async (over: Partial<ClientState>): Promise<void> => {
        await act(async () => root.render(<MatronApp client={signedInClient(over)} />));
    };
    const chats = (): HTMLElement => container.querySelector('button[data-nav="conversations"]')!;
    const forYou = (): HTMLElement => container.querySelector('button[data-nav="decisions"]')!;

    it("badges Chats as unread, beside For you's count", async () => {
        await render({ peopleChatUnread: 2, inboxItems: [trackerItem({ state: "open", awaiting: "user" })] });
        const badge = chats().querySelector(".mj_NavRail_badge")!;
        expect(badge.textContent).toBe("2");
        expect(badge.className).toBe("mj_NavRail_badge mn_ShellBadge_unread");
        expect(forYou().querySelector(".mj_NavRail_badge")!.className).toBe("mj_NavRail_badge");
        expect(chats().getAttribute("aria-label")).toBe(`${label}, 2 unread`);
        expect(forYou().getAttribute("aria-label")).toBe("For you, 1 need you");
    });

    it("caps the number as For you does", async () => {
        await render({ peopleChatUnread: 120 });
        expect(chats().querySelector(".mj_NavRail_badge")?.textContent).toBe("99+");
    });

    it.each([0, undefined])("shows no number for %s, unread messages or not", async (count) => {
        await render({ peopleChatUnread: count });
        expect(chats().querySelector(".mj_NavRail_badge")).toBeNull();
        expect(chats().getAttribute("aria-label")).toBe(label);
    });
});

describe("the phone tab bar", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(() => {
        setLook("shell", "new");
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        setLook("shell", "current");
    });
    const tab = (name: string): HTMLElement => container.querySelector(`button[data-tab="${name}"]`)!;

    it("badges Chats as unread, like the Coordinator, and drops it at 0", async () => {
        const client = signedInClient({
            peopleChatUnread: 2,
            inboxItems: [trackerItem({ state: "open", awaiting: "user" })],
        });
        await act(async () => root.render(<MatronApp client={client} />));
        const badge = tab("chats").querySelector(".mn_ShellBadge")!;
        expect(badge.textContent).toBe("2");
        expect(badge.className).toBe("mn_ShellBadge mn_ShellBadge_unread");
        expect(tab("for-you").querySelector(".mn_ShellBadge")!.className).toBe("mn_ShellBadge mn_ShellBadge_needs-you");
        expect(tab("chats").getAttribute("aria-label")).toBe("Chats, 2 unread");
        await act(async () => inner(client).handleReady(hello(0)));
        expect(tab("chats").querySelector(".mn_ShellBadge")).toBeNull();
        expect(tab("chats").getAttribute("aria-label")).toBe("Chats");
    });
});
