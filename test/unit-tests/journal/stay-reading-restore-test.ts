/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../../../src/journal/client";
import { MatronApp } from "../../../src/journal/components";
import type { ClientState, Conversation, JournalEvent, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "tester",
};

const conversation = (id: string): Conversation => ({
    id,
    title: id,
    session_state: "running",
    last_seq: 0,
    unread_count: 0,
    snippet: "",
    created_at: 0,
    read_up_to_seq: 0,
});

const rows = (convo: string): JournalEvent[] =>
    Array.from({ length: 30 }, (_, index) => ({
        seq: index + 1,
        convo_id: convo,
        ts: 1_000 + index,
        sender: index % 2 ? "agent:test" : "user:tester",
        type: "text",
        payload: { body: `line ${index + 1}` },
    }));

interface ClientInternals {
    state: ClientState;
    patch(update: Partial<ClientState>): void;
}

const ROW = 100;
const VIEWPORT = 500;
const PANEL = "mj_ChatView_messagePanel";

describe("stay where you are reading: going back to a conversation", () => {
    let root: Root;
    let container: HTMLDivElement;
    const restore: (() => void)[] = [];
    let frames: Map<number, FrameRequestCallback>;

    const define = (target: object, name: string, descriptor: PropertyDescriptor): void => {
        const previous = Object.getOwnPropertyDescriptor(target, name);
        Object.defineProperty(target, name, { configurable: true, ...descriptor });
        restore.push(() => {
            if (previous) Object.defineProperty(target, name, previous);
            else delete (target as Record<string, unknown>)[name];
        });
    };

    /** A minimal layout: rows 100 px, spacers their style height, the message panel 500 px tall. */
    const withLayout = (): void => {
        const heightOf = (element: HTMLElement): number =>
            element.classList.contains("mj_TimelineSpacer") ? parseFloat(element.style.height) || 0 : ROW;
        const content = (panel: HTMLElement): number =>
            Array.from(panel.querySelectorAll<HTMLElement>("ol > li"), heightOf).reduce((sum, h) => sum + h, 0);
        const tops = new WeakMap<HTMLElement, number>();
        define(HTMLElement.prototype, "offsetHeight", {
            get(this: HTMLElement) {
                return this.tagName === "LI" ? heightOf(this) : 0;
            },
        });
        define(HTMLElement.prototype, "offsetTop", {
            get(this: HTMLElement) {
                if (this.tagName !== "LI") return 0;
                let top = 0;
                for (let node = this.previousElementSibling; node; node = node.previousElementSibling) {
                    top += heightOf(node as HTMLElement);
                }
                return top;
            },
        });
        define(HTMLElement.prototype, "clientHeight", {
            get(this: HTMLElement) {
                return this.classList.contains(PANEL) ? VIEWPORT : 0;
            },
        });
        define(HTMLElement.prototype, "scrollHeight", {
            get(this: HTMLElement) {
                return this.classList.contains(PANEL) ? content(this) : 0;
            },
        });
        define(HTMLElement.prototype, "scrollTop", {
            get(this: HTMLElement) {
                return tops.get(this) ?? 0;
            },
            set(this: HTMLElement, value: number) {
                if (!this.classList.contains(PANEL)) return;
                tops.set(this, Math.max(0, Math.min(value, content(this) - VIEWPORT)));
            },
        });
    };

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    beforeEach(() => {
        frames = new Map();
        let next = 1;
        jest.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
            frames.set(next, callback);
            return next++;
        });
        jest.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((handle) => {
            frames.delete(handle);
        });
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        while (restore.length) restore.pop()!();
        jest.restoreAllMocks();
    });

    const flushFrames = async (): Promise<void> => {
        for (let round = 0; round < 5 && frames.size; round++) {
            const queued = [...frames.values()];
            frames.clear();
            await act(async () => queued.forEach((callback) => callback(performance.now())));
        }
    };

    it("puts the reader back in A after A, B, A, and a send from there keeps the place", async () => {
        withLayout();
        const client = new MatronJournalClient();
        (client as unknown as ClientInternals).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            session: SESSION,
            conversations: [conversation("a"), conversation("b")],
            selectedConversationId: "a",
            events: rows("a"),
            pendingMessages: [],
            connection: "online",
        };
        const patch = (update: Partial<ClientState>): Promise<void> =>
            act(async () => (client as unknown as ClientInternals).patch(update));
        await act(async () => root.render(React.createElement(MatronApp, { client })));
        await flushFrames();
        const panel = (): HTMLElement => container.querySelector<HTMLElement>(`.${PANEL}`)!;
        const scrollUp = async (): Promise<void> => {
            await act(async () => {
                panel().scrollTop = 0;
                panel().dispatchEvent(new Event("scroll"));
            });
            await flushFrames();
        };

        await scrollUp();
        expect(container.querySelector(".mj_JumpToBottom")).not.toBeNull();
        await patch({ selectedConversationId: "b", events: [] });
        await patch({ events: rows("b") });
        await flushFrames();
        await scrollUp();
        // Back to A: its rows load a moment after the switch.
        await patch({ selectedConversationId: "a", events: [] });
        await patch({ events: rows("a") });
        await flushFrames();

        expect(panel().scrollTop).toBeLessThan(panel().scrollHeight - VIEWPORT);
        expect(container.querySelector(".mj_JumpToBottom")).not.toBeNull();
        await patch({ sendTick: client.getSnapshot().sendTick + 1, sendAfterSeq: 30 });
        expect(container.querySelector(".mj_JumpToBottom_pill")).not.toBeNull();
    });
});
