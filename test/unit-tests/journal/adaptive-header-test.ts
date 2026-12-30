/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../../../src/journal/client";
import { HeaderShell, MatronApp, useAdaptiveHeader } from "../../../src/journal/components";
import {
    openingTap,
    type OpeningTap,
    trackOpeningPointer,
    useDismissablePopover,
} from "../../../src/journal/use-dismissable-popover";
import type { ClientState, Conversation, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

type MountedProbe = {
    container: HTMLDivElement;
    root: Root;
};

const mountedProbes: MountedProbe[] = [];

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "test-token",
    deviceId: 1,
    userId: 2,
    username: "tester",
};

const PARENT: Conversation = {
    id: "parent",
    title: "Parent conversation",
    session_state: "running",
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 0,
};

const CHILDREN: Conversation[] = [
    {
        ...PARENT,
        id: "running-child",
        title: "Running child",
        parent_convo_id: PARENT.id,
        created_at: 2,
    },
    {
        ...PARENT,
        id: "finished-child",
        title: "Finished child",
        parent_convo_id: PARENT.id,
        session_state: "finished",
        created_at: 3,
    },
];

type ClientInternals = {
    state: ClientState;
    listeners: Set<() => void>;
};

function clientInternals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

function signedInClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    const internals = clientInternals(client);
    internals.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [PARENT, ...CHILDREN],
        selectedConversationId: undefined,
        events: [],
        pendingMessages: [],
        connection: "online",
        sessionStatus: {
            limits: [{ label: "Session", percent: 72, resets: "in 2 hours" }],
        },
    };
    jest.spyOn(client, "selectConversation").mockImplementation(async (conversationId) => {
        internals.state = {
            ...internals.state,
            selectedConversationId: conversationId,
            sessionStatus: {
                limits: [{ label: "Session", percent: 72, resets: "in 2 hours" }],
            },
        };
        internals.listeners.forEach((listener) => listener());
    });
    return client;
}

function Probe({
    close,
    open = true,
    tap = null,
}: {
    close: () => void;
    open?: boolean;
    tap?: OpeningTap | null;
}): React.ReactElement {
    const openerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const tapRef = useRef(tap);
    const [clickedOpen, setClickedOpen] = useState(false);
    useDismissablePopover(open || clickedOpen, close, { openerRef, panelRef, tapRef });
    return React.createElement(
        React.Fragment,
        null,
        React.createElement(
            "button",
            {
                ref: openerRef,
                onPointerDown: trackOpeningPointer,
                onPointerCancel: trackOpeningPointer,
                onClick: (event: React.MouseEvent) => {
                    tapRef.current = openingTap(event);
                    setClickedOpen(true);
                },
            },
            "Open",
        ),
        React.createElement("div", { ref: panelRef }, "Panel", React.createElement("span", null, "Panel child")),
    );
}

async function mountProbe(close = jest.fn(), tap?: OpeningTap, open = true): Promise<MountedProbe> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const mounted = { container, root };
    mountedProbes.push(mounted);
    await act(async () => root.render(React.createElement(Probe, { close, tap, open })));
    return mounted;
}

function headerProps(
    overrides: Partial<React.ComponentProps<typeof HeaderShell>> = {},
): React.ComponentProps<typeof HeaderShell> {
    return {
        mode: "parent",
        onBack: jest.fn(),
        backLabel: "Back",
        title: "Conversation",
        subtitle: null,
        hasSubtitle: false,
        collapse: { usageCollapsed: false, titleCollapsed: false },
        ...overrides,
    };
}

async function mountHeader(overrides: Partial<React.ComponentProps<typeof HeaderShell>> = {}): Promise<MountedProbe> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const mounted = { container, root };
    mountedProbes.push(mounted);
    await act(async () => root.render(React.createElement(HeaderShell, headerProps(overrides))));
    return mounted;
}

function AdaptiveProbe({
    el,
    onRender,
    meterCount,
}: {
    el: HTMLElement | null;
    onRender?: () => void;
    meterCount?: number;
}): React.ReactElement {
    onRender?.();
    // The usage and title bands; the controls fold has its own test.
    const { usageCollapsed, titleCollapsed } = useAdaptiveHeader(el, meterCount);
    return React.createElement("output", null, JSON.stringify({ usageCollapsed, titleCollapsed }));
}

async function mountAdaptiveProbe(
    el: HTMLElement | null,
    onRender?: () => void,
    meterCount?: number,
): Promise<MountedProbe & { render: (nextEl: HTMLElement | null) => Promise<void> }> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const mounted = { container, root };
    mountedProbes.push(mounted);
    const render = async (nextEl: HTMLElement | null): Promise<void> => {
        await act(async () => root.render(React.createElement(AdaptiveProbe, { el: nextEl, onRender, meterCount })));
    };
    await render(el);
    return { ...mounted, render };
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
    await act(async () => {
        for (const { container, root } of mountedProbes.splice(0)) {
            root.unmount();
            container.remove();
        }
    });
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe("useDismissablePopover", () => {
    it("closes on pointerdown outside the opener and panel", async () => {
        const close = jest.fn();
        await mountProbe(close);

        await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));

        expect(close).toHaveBeenCalledTimes(1);
    });

    it("does not close on pointerdown on the opener", async () => {
        const close = jest.fn();
        const { container } = await mountProbe(close);

        await act(async () =>
            container.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true })),
        );

        expect(close).not.toHaveBeenCalled();
    });

    it("closes on Escape and returns focus to the opener", async () => {
        const close = jest.fn();
        const { container } = await mountProbe(close);
        const opener = container.querySelector("button")!;
        const focus = jest.spyOn(opener, "focus");
        container.querySelector<HTMLElement>("div")!.focus();

        await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));

        expect(close).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(opener);
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

    it("ignores stationary document, ancestor and internal scrolls but closes when the anchor moves", async () => {
        let x = 20;
        let y = 40;
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
            x,
            y,
            left: x,
            top: y,
            right: x + 30,
            bottom: y + 20,
            width: 30,
            height: 20,
            toJSON: () => ({}),
        }));
        const close = jest.fn();
        const { container } = await mountProbe(close);
        const panelChild = container.querySelector("span")!;

        await act(async () => document.dispatchEvent(new Event("scroll")));
        await act(async () => container.dispatchEvent(new Event("scroll")));
        y += 2;
        await act(async () => document.body.dispatchEvent(new Event("scroll")));
        expect(close).not.toHaveBeenCalled();

        // A scroll inside the panel should never dismiss it, even after a layout change.
        x += 3;
        await act(async () => panelChild.dispatchEvent(new Event("scroll")));
        expect(close).not.toHaveBeenCalled();
        await act(async () => document.body.dispatchEvent(new Event("scroll")));
        expect(close).toHaveBeenCalledTimes(1);
    });

    const mouse = (type: string, x: number, y: number, pointerType = "mouse"): MouseEvent => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y });
        Object.defineProperty(event, "pointerType", { value: pointerType });
        return event;
    };

    it.each(["mouse", "touch", "pen"])("scopes the compatibility guard to a %s opening press", async (pointerType) => {
        const now = jest.spyOn(performance, "now").mockReturnValue(10);
        const close = jest.fn();
        const { container } = await mountProbe(close, undefined, false);
        const opener = container.querySelector("button")!;
        await act(async () => {
            opener.dispatchEvent(mouse("pointerdown", 100, 200, pointerType));
            // Safari's opening click need not carry pointerType, even after touch/pen input.
            opener.dispatchEvent(
                new MouseEvent("click", {
                    bubbles: true,
                    cancelable: true,
                    detail: 1,
                    clientX: 100,
                    clientY: 200,
                }),
            );
        });

        now.mockReturnValue(110);
        for (const type of ["pointerdown", "mousedown", "click"]) {
            const event = mouse(type, 100, 200);
            await act(async () => document.body.dispatchEvent(event));
            expect(event.defaultPrevented).toBe(pointerType !== "mouse");
        }
        expect(close).toHaveBeenCalledTimes(pointerType === "mouse" ? 1 : 0);
    });

    it("cancels delayed compatibility mouse events at the opening tap before focus or click", async () => {
        const now = jest.spyOn(performance, "now").mockReturnValue(10);
        const close = jest.fn();
        await mountProbe(close, { x: 100, y: 200, at: 10 });
        now.mockReturnValue(310);
        for (const type of ["pointerdown", "mousedown", "click"]) {
            const event = mouse(type, 102, 199);
            await act(async () => document.body.dispatchEvent(event));
            expect(event.defaultPrevented).toBe(true);
        }
        expect(close).not.toHaveBeenCalled();
        await act(async () => document.body.dispatchEvent(mouse("pointerdown", 20, 20)));
        expect(close).toHaveBeenCalledTimes(1);
    });

    it.each(["touch", "pen", "mouse"])("permits a real %s press at the same point", async (pointerType) => {
        const now = jest.spyOn(performance, "now").mockReturnValue(10);
        const close = jest.fn();
        await mountProbe(close, { x: 100, y: 200, at: 10 });
        now.mockReturnValue(pointerType === "mouse" ? 411 : 100);
        const event = mouse("pointerdown", 100, 200, pointerType);
        await act(async () => document.body.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
        expect(close).toHaveBeenCalledTimes(1);
    });

    it("keeps header popovers open when the live transcript scrolls", async () => {
        const close = jest.fn();
        const { container } = await mountProbe(close);
        container.classList.add("mj_ChatHeader");
        const transcript = document.createElement("div");
        transcript.className = "mj_ChatView_messagePanel";
        container.after(transcript);
        try {
            await act(async () => transcript.dispatchEvent(new Event("scroll")));
            expect(close).not.toHaveBeenCalled();
            await act(async () => transcript.dispatchEvent(new Event("pointerdown", { bubbles: true })));
            expect(close).toHaveBeenCalledTimes(1);
        } finally {
            transcript.remove();
        }
    });

    it("stays open when a resize moves the anchor and only an unrelated scroller scrolls", async () => {
        let x = 20;
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
            x,
            y: 40,
            left: x,
            top: 40,
            right: x + 30,
            bottom: 60,
            width: 30,
            height: 20,
            toJSON: () => ({}),
        }));
        const close = jest.fn();
        const { container } = await mountProbe(close);
        const transcript = document.createElement("div");
        container.after(transcript);
        try {
            // The pane narrows: the opener moves left and the transcript reflows and scrolls.
            x -= 40;
            await act(async () => transcript.dispatchEvent(new Event("scroll")));
            expect(close).not.toHaveBeenCalled();
            // A scroll of the opener's own scroller still dismisses it.
            await act(async () => document.body.dispatchEvent(new Event("scroll")));
            expect(close).toHaveBeenCalledTimes(1);
        } finally {
            transcript.remove();
        }
    });

    it("moves an in-header panel with its opener when the row's fit shows or hides an item", async () => {
        // The new look's header, 400px wide from x=0; the panel is 200px wide.
        const rects = new Map<string, () => Partial<DOMRect>>();
        let openerRight = 300;
        rects.set("header", () => ({ left: 0, right: 400, width: 400, top: 0, bottom: 60 }));
        rects.set("opener", () => ({ left: openerRight - 30, right: openerRight, width: 30, top: 20, bottom: 50 }));
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
            const own = rects.get(this.dataset.probe ?? "")?.();
            if (own) return own as DOMRect;
            // The panel: laid out at x=0, then moved by its translate.
            const shift = parseFloat(this.style.translate) || 0;
            return { left: shift, right: shift + 200, width: 200, top: 50, bottom: 150 } as DOMRect;
        });
        function InHeader(): React.ReactElement {
            const openerRef = useRef<HTMLButtonElement>(null);
            const panelRef = useRef<HTMLDivElement>(null);
            useDismissablePopover(true, jest.fn(), { openerRef, panelRef });
            return React.createElement(
                "div",
                { "data-look": "new" },
                React.createElement(
                    "div",
                    { className: "mj_ChatHeader", "data-probe": "header" },
                    React.createElement("button", { ref: openerRef, "data-probe": "opener" }, "Open"),
                    React.createElement("button", { "data-header-item": "tasks" }, "Tasks"),
                    React.createElement("div", { ref: panelRef, style: { position: "absolute" } }, "Panel"),
                ),
            );
        }
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        mountedProbes.push({ container, root });
        await act(async () => root.render(React.createElement(InHeader)));
        const panel = container.querySelector<HTMLElement>('[style*="absolute"]')!;
        expect(panel.style.translate).toBe("100px");
        // The fit moves Tasks out: the opener moves right by a button, the header keeps its size.
        openerRight = 336;
        await act(async () => {
            container.querySelector<HTMLElement>('[data-header-item="tasks"]')!.hidden = true;
        });
        expect(panel.getBoundingClientRect().left).toBe(136);
    });

    it("removes all document listeners when closed and unmounted", async () => {
        const removeEventListener = jest.spyOn(document, "removeEventListener");
        const close = jest.fn();
        const { container, root } = await mountProbe(close);

        await act(async () => root.render(React.createElement(Probe, { close, open: false })));

        expect(removeEventListener).toHaveBeenCalledWith("pointerdown", expect.any(Function));
        for (const type of ["pointerdown", "mousedown", "click"]) {
            expect(removeEventListener).toHaveBeenCalledWith(type, expect.any(Function), true);
        }
        expect(removeEventListener).toHaveBeenCalledWith("keydown", expect.any(Function));
        expect(removeEventListener).toHaveBeenCalledWith("scroll", expect.any(Function), true);

        close.mockClear();
        await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
        expect(close).not.toHaveBeenCalled();

        await act(async () => root.unmount());
        container.remove();
        mountedProbes.splice(
            mountedProbes.findIndex((mounted) => mounted.root === root),
            1,
        );
    });
});

describe("useAdaptiveHeader", () => {
    type ObserverCallback = ResizeObserverCallback;
    type ObserverRecord = {
        callback: ObserverCallback;
        disconnect: jest.Mock;
        observe: jest.Mock;
    };

    let observers: ObserverRecord[];
    let frames: Map<number, FrameRequestCallback>;
    let nextFrame: number;

    beforeEach(() => {
        observers = [];
        frames = new Map();
        nextFrame = 1;
        class MockResizeObserver {
            public readonly disconnect = jest.fn();
            public readonly observe = jest.fn();

            public constructor(callback: ObserverCallback) {
                observers.push({ callback, disconnect: this.disconnect, observe: this.observe });
            }
        }
        globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
        jest.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
            const handle = nextFrame++;
            frames.set(handle, callback);
            return handle;
        });
        jest.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((handle) => {
            frames.delete(handle);
        });
    });

    const resize = (observer: ObserverRecord, target: Element, width: number): void => {
        observer.callback(
            [
                {
                    target,
                    borderBoxSize: [{ inlineSize: width, blockSize: 0 }],
                    contentBoxSize: [],
                    devicePixelContentBoxSize: [],
                    contentRect: { width } as DOMRectReadOnly,
                },
            ],
            {} as ResizeObserver,
        );
    };

    const flushFrames = async (): Promise<void> => {
        const queued = [...frames.values()];
        frames.clear();
        await act(async () => queued.forEach((callback) => callback(performance.now())));
    };

    it("maps observed widths to usage and title collapse flags", async () => {
        const el = document.createElement("div");
        const probe = await mountAdaptiveProbe(el);
        const observer = observers[0];

        expect(observer.observe).toHaveBeenCalledWith(el);
        expect(probe.container.textContent).toBe('{"usageCollapsed":false,"titleCollapsed":false}');

        resize(observer, el, 900);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":false,"titleCollapsed":false}');

        resize(observer, el, 560);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":true,"titleCollapsed":false}');

        resize(observer, el, 400);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":true,"titleCollapsed":true}');
    });

    it("uses a wider usage-collapse threshold when >4 meters add a 3rd column", async () => {
        // 6 meters (ctx+5h+fbl+wk+cpu+ram) → the 3-column grid needs a wider pane, so the
        // usage collapses below 960 instead of 720; the title band still flips at 560.
        const el = document.createElement("div");
        const probe = await mountAdaptiveProbe(el, undefined, 6);
        const observer = observers[0];

        resize(observer, el, 1000);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":false,"titleCollapsed":false}');

        // 800 clears the 4-bar 720 threshold but NOT the 6-bar 960 one → usage collapses.
        resize(observer, el, 800);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":true,"titleCollapsed":false}');
    });

    it("keeps the 720 usage-collapse threshold for the 4-bar grid", async () => {
        const el = document.createElement("div");
        const probe = await mountAdaptiveProbe(el, undefined, 4);
        const observer = observers[0];

        // 800 > 720 → the 4-bar grid stays expanded where the 6-bar grid would collapse.
        resize(observer, el, 800);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":false,"titleCollapsed":false}');

        resize(observer, el, 700);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":true,"titleCollapsed":false}');
    });

    it("folds the controls beside the title below the width the usage form leaves room for", async () => {
        function FoldProbe({ el, meterCount }: { el: HTMLElement; meterCount: number }): React.ReactElement {
            return React.createElement("output", null, String(useAdaptiveHeader(el, meterCount).controlsFolded));
        }
        const mountFold = async (meterCount: number): Promise<MountedProbe> => {
            const container = document.createElement("div");
            document.body.append(container);
            const root = createRoot(container);
            const mounted = { container, root };
            mountedProbes.push(mounted);
            await act(async () => root.render(React.createElement(FoldProbe, { el, meterCount })));
            return mounted;
        };
        const el = document.createElement("div");

        const four = await mountFold(4);
        const fourObserver = observers[observers.length - 1];
        resize(fourObserver, el, 1100);
        await flushFrames();
        expect(four.container.textContent).toBe("false");
        resize(fourObserver, el, 858);
        await flushFrames();
        expect(four.container.textContent).toBe("true");

        const six = await mountFold(6);
        const sixObserver = observers[observers.length - 1];
        resize(sixObserver, el, 1100);
        await flushFrames();
        expect(six.container.textContent).toBe("true");
        resize(sixObserver, el, 1250);
        await flushFrames();
        expect(six.container.textContent).toBe("false");
        // Below 960 the six-meter grid collapses to two bars, which leaves room again until 840.
        resize(sixObserver, el, 900);
        await flushFrames();
        expect(six.container.textContent).toBe("false");
        resize(sixObserver, el, 800);
        await flushFrames();
        expect(six.container.textContent).toBe("true");
    });

    it("coalesces resize callbacks into one frame and renders only when flags flip", async () => {
        const el = document.createElement("div");
        const onRender = jest.fn();
        await mountAdaptiveProbe(el, onRender);
        const observer = observers[0];

        // Both wide enough for every band to stay expanded (above the 1060 controls fold).
        resize(observer, el, 1200);
        resize(observer, el, 1150);
        expect(frames.size).toBe(1);
        await flushFrames();
        expect(onRender).toHaveBeenCalledTimes(1);

        resize(observer, el, 600);
        await flushFrames();
        expect(onRender).toHaveBeenCalledTimes(2);

        // Same band as 600 (usage collapsed, title full) → no flag flip, no re-render.
        resize(observer, el, 580);
        await flushFrames();
        expect(onRender).toHaveBeenCalledTimes(2);
    });

    it("fails soft for a null element or missing ResizeObserver", async () => {
        const nullProbe = await mountAdaptiveProbe(null);
        expect(nullProbe.container.textContent).toBe('{"usageCollapsed":false,"titleCollapsed":false}');
        expect(observers).toHaveLength(0);

        delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
        const elProbe = await mountAdaptiveProbe(document.createElement("div"));
        expect(elProbe.container.textContent).toBe('{"usageCollapsed":false,"titleCollapsed":false}');
        expect(observers).toHaveLength(0);
    });

    it("disconnects the old observer and observes a new element when identity changes", async () => {
        const firstEl = document.createElement("div");
        const secondEl = document.createElement("div");
        const probe = await mountAdaptiveProbe(firstEl);
        const firstObserver = observers[0];
        resize(firstObserver, firstEl, 400);

        await probe.render(secondEl);

        expect(firstObserver.disconnect).toHaveBeenCalledTimes(1);
        expect(globalThis.cancelAnimationFrame).toHaveBeenCalled();
        expect(observers).toHaveLength(2);
        expect(observers[1].observe).toHaveBeenCalledWith(secondEl);

        resize(observers[1], secondEl, 560);
        await flushFrames();
        expect(probe.container.textContent).toBe('{"usageCollapsed":true,"titleCollapsed":false}');
    });

    it.each([
        ["quiet", "high", null],
        ["standard", "high", null],
        ["developer", "high", "opus-5-5 · High"],
        ["developer", null, "opus-5-5"],
    ] as const)("shows the compact subtitle for %s with effort %s", async (mode, effort, shortModel) => {
        const client = signedInClient();
        const internals = clientInternals(client);
        internals.state = {
            ...internals.state,
            selectedConversationId: PARENT.id,
            sessionStatus: { model: "claude-opus-5-5", effort, extras: ["browser"] },
            userSettings: { notices: true, display_mode: mode },
        };
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        mountedProbes.push({ container, root });
        await act(async () => root.render(React.createElement(MatronApp, { client })));

        const body = container.querySelector<HTMLElement>(".mj_ChatView_body")!;
        const observer = observers.find((observer) => observer.observe.mock.calls.some(([target]) => target === body))!;
        resize(observer, body, 400);
        await flushFrames();

        const compact = container.querySelector(".mj_HeaderTitleDisclosure")!;
        const indicator = compact.querySelector('[aria-label="Browser tools on"]');
        expect(indicator).not.toBeNull();
        expect(indicator?.getAttribute("title")).toBe("Browser tools on");
        expect(indicator?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
        expect(indicator?.textContent).toBe("");
        expect(compact.textContent).not.toContain("Browser tools");
        // The short model is a Developer-mode detail, like the model and folder of the full line.
        expect(compact.querySelector(".mj_HeaderModelShort")?.textContent ?? null).toBe(shortModel);

        await act(async () => compact.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        expect(container.querySelector('.mj_TitlePopover [aria-label="Browser tools on"]')?.textContent).toBe(
            "Browser tools",
        );

        resize(observer, body, 900);
        await flushFrames();
        expect(container.querySelector('.mj_ChatHeader [aria-label="Browser tools on"]')?.textContent).toBe(
            "Browser tools",
        );
    });

    it("reattaches after the full app returns home and remounts a conversation", async () => {
        const client = signedInClient();
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        mountedProbes.push({ container, root });
        // The transcript watches its own size too; count only the header's observers.
        const headerObservers = (): ObserverRecord[] =>
            observers.filter((observer) =>
                observer.observe.mock.calls.some(([target]) =>
                    (target as Element).classList.contains("mj_ChatView_body"),
                ),
            );

        await act(async () => root.render(React.createElement(MatronApp, { client })));
        expect(container.querySelector(".mj_ChatView_body")).toBeNull();
        expect(headerObservers()).toHaveLength(0);

        await act(async () => client.selectConversation(PARENT.id));
        const firstBody = container.querySelector<HTMLElement>(".mj_ChatView_body")!;
        expect(firstBody).not.toBeNull();
        expect(headerObservers()).toHaveLength(1);
        expect(headerObservers()[0].observe).toHaveBeenCalledWith(firstBody);
        expect(container.textContent).toContain("Finished child");

        resize(headerObservers()[0], firstBody, 560);
        await flushFrames();
        expect(container.querySelector(".mj_UsageCluster_collapsed")).not.toBeNull();

        await act(async () => client.clearSelection());
        expect(container.querySelector(".mj_ChatView_body")).toBeNull();
        expect(headerObservers()[0].disconnect).toHaveBeenCalledTimes(1);

        await act(async () => client.selectConversation(PARENT.id));
        const secondBody = container.querySelector<HTMLElement>(".mj_ChatView_body")!;
        expect(secondBody).not.toBe(firstBody);
        expect(headerObservers()).toHaveLength(2);
        expect(headerObservers()[1].observe).toHaveBeenCalledWith(secondBody);

        resize(headerObservers()[1], secondBody, 560);
        await flushFrames();
        expect(container.querySelector(".mj_UsageCluster_collapsed")).not.toBeNull();
    });
});

describe("HeaderShell", () => {
    it("keeps exactly one level-one title heading at every width", async () => {
        // v4: exactly one h1 title at all widths. At <560 the h1 is the disclosure's
        // stable `before` slot (with a full-title tooltip) + a focusable details
        // trigger; at full width it's the flush-left cluster heading.
        const mounted = await mountHeader({
            title: "Stable conversation title",
            collapse: { usageCollapsed: false, titleCollapsed: true },
        });
        const headings = mounted.container.querySelectorAll('[role="heading"][aria-level="1"]');

        expect(headings).toHaveLength(1);
        expect(headings[0].textContent).toBe("Stable conversation title");
        expect(headings[0].closest(".mj_HeaderTitleCluster")).not.toBeNull();
        expect(headings[0].getAttribute("title")).toBe("Stable conversation title");
        expect(mounted.container.querySelector(".mj_HeaderTitleDisclosure")).not.toBeNull();

        await act(async () =>
            mounted.root.render(
                React.createElement(
                    HeaderShell,
                    headerProps({
                        title: "Stable conversation title",
                        collapse: { usageCollapsed: false, titleCollapsed: false },
                    }),
                ),
            ),
        );

        const expandedHeadings = mounted.container.querySelectorAll('[role="heading"][aria-level="1"]');
        expect(expandedHeadings).toHaveLength(1);
        expect(expandedHeadings[0].textContent).toBe("Stable conversation title");
        // Full width → no collapsed disclosure or tooltip.
        expect(mounted.container.querySelector(".mj_HeaderTitleDisclosure")).toBeNull();
        expect(expandedHeadings[0].getAttribute("title")).toBeNull();
    });

    it("refreshes the collapsed usage reset label on the minute clock", async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date("2026-07-24T12:00:00Z"));
        const { container } = await mountHeader({
            limits: [{ label: "ctx", percent: 72, resets_at: "2026-07-24T12:03:00Z" }],
            collapse: { usageCollapsed: true, titleCollapsed: false },
        });
        const collapsedUsage = container.querySelector(".mj_UsageCluster_collapsed");

        expect(collapsedUsage?.getAttribute("aria-label")).toBe("Usage — worst limit 72%, resets 12:03pm");

        await act(async () => jest.advanceTimersByTime(180_000));

        expect(collapsedUsage?.getAttribute("aria-label")).toBe("Usage — worst limit 72%, resets now");
    });

    it("pins the collapsed stack to ctx + 5h by id, not by grid position", async () => {
        // Host cpu/ram sort to the front of the grid, so the
        // collapsed pair must be chosen by id — a positional limits[0]/limits[1] pick would
        // wrongly collapse to cpu/ram. Order here mirrors the reordered grid output.
        const { container } = await mountHeader({
            limits: [
                { id: "host_cpu", label: "Host CPU", percent: 34 },
                { id: "host_ram", label: "Host RAM", percent: 55 },
                { id: "context", label: "context", percent: 72, used: 144_000, limit: 200_000 },
                { id: "session", label: "Session", percent: 41 },
                { id: "week_fable", label: "Week (Fable)", percent: 22 },
                { id: "week_all", label: "Week (all models)", percent: 63 },
            ],
            collapse: { usageCollapsed: true, titleCollapsed: false },
        });
        // Collapsed trigger keeps exactly two rows: the id-matched ctx + 5h session — NOT
        // cpu/ram, even though those now lead the array.
        const trigger = container.querySelector(".mj_UsageCluster_collapsed")!;
        const tags = [...trigger.querySelectorAll(".mj_UsageLabel")].map((n) => n.textContent);
        expect(tags).toEqual(["ctx", "5h"]);
    });

    it("renders the full subtitle when expanded and swaps to the compact subtitle at <560", async () => {
        // No subtitle content → no meta row.
        const empty = await mountHeader();
        expect(empty.container.querySelector(".mj_HeaderMeta")).toBeNull();

        // >=560: full subtitle in .mj_HeaderMeta.
        const full = await mountHeader({
            hasSubtitle: true,
            subtitle: React.createElement("span", { className: "mj_HeaderModel" }, "claude-sonnet-4-5"),
            subtitleCompact: React.createElement("span", { className: "mj_HeaderMetaCompact" }, "sonnet-4-5"),
            collapse: { usageCollapsed: false, titleCollapsed: false },
        });
        expect(full.container.querySelector(".mj_HeaderMeta")?.textContent).toContain("claude-sonnet-4-5");
        expect(full.container.querySelector(".mj_HeaderMetaCompact")).toBeNull();

        // <560: compact subtitle only.
        const compact = await mountHeader({
            hasSubtitle: true,
            subtitle: React.createElement("span", { className: "mj_HeaderModel" }, "claude-sonnet-4-5"),
            subtitleCompact: React.createElement("span", { className: "mj_HeaderMetaCompact" }, "sonnet-4-5"),
            collapse: { usageCollapsed: true, titleCollapsed: true },
        });
        expect(compact.container.querySelector(".mj_HeaderMeta")).toBeNull();
        expect(compact.container.querySelector(".mj_HeaderMetaCompact")?.textContent).toContain("sonnet-4-5");
    });

    it("hides rightControls at <560 when hideControlsWhenCompact is set", async () => {
        const props = {
            rightControls: React.createElement("button", { "aria-label": "Compact conversation" }, "Compact"),
            hideControlsWhenCompact: true,
        };
        const wide = await mountHeader({ ...props, collapse: { usageCollapsed: false, titleCollapsed: false } });
        expect(wide.container.querySelector('[aria-label="Compact conversation"]')).not.toBeNull();

        const narrow = await mountHeader({ ...props, collapse: { usageCollapsed: true, titleCollapsed: true } });
        expect(narrow.container.querySelector('[aria-label="Compact conversation"]')).toBeNull();
    });

    it("moves focus into a populated usage panel and restores it on expansion", async () => {
        const mounted = await mountHeader({
            limits: [{ label: "ctx", percent: 72 }],
            collapse: { usageCollapsed: true, titleCollapsed: false },
        });
        const trigger = mounted.container.querySelector<HTMLButtonElement>(".mj_UsageCluster_collapsed")!;

        await act(async () => trigger.click());
        const panel = mounted.container.querySelector<HTMLElement>(".mj_UsagePopover")!;
        expect(document.activeElement).toBe(panel);

        await act(async () =>
            mounted.root.render(
                React.createElement(
                    HeaderShell,
                    headerProps({
                        limits: [{ label: "ctx", percent: 72 }],
                        collapse: { usageCollapsed: false, titleCollapsed: false },
                    }),
                ),
            ),
        );

        const header = mounted.container.querySelector<HTMLElement>(".mj_ChatHeader");
        expect(header?.tabIndex).toBe(-1);
        expect(document.activeElement).toBe(header);
        expect(document.activeElement).not.toBe(document.body);
    });

    it("restores focus to the header when the collapsed usage trigger unmounts with focus held", async () => {
        const mounted = await mountHeader({
            limits: [{ label: "ctx", percent: 72 }],
            collapse: { usageCollapsed: true, titleCollapsed: false },
        });

        await act(async () =>
            mounted.container.querySelector<HTMLButtonElement>(".mj_UsageCluster_collapsed")!.click(),
        );
        expect(document.activeElement).toBe(mounted.container.querySelector(".mj_UsagePopover"));

        // Losing all limits unmounts the whole disclosure while focus was inside it.
        await act(async () =>
            mounted.root.render(
                React.createElement(
                    HeaderShell,
                    headerProps({
                        limits: [],
                        collapse: { usageCollapsed: true, titleCollapsed: false },
                    }),
                ),
            ),
        );

        const header = mounted.container.querySelector<HTMLElement>(".mj_ChatHeader");
        expect(header?.tabIndex).toBe(-1);
        expect(document.activeElement).toBe(header);
        expect(document.activeElement).not.toBe(document.body);
    });

    describe("usage popover toggle (tapping the bars)", () => {
        const LIMITS = [
            { label: "ctx", percent: 22 },
            { label: "Session", percent: 36 },
        ];
        const collapsed = { usageCollapsed: true, titleCollapsed: false };
        const popover = (m: MountedProbe): HTMLElement | null => m.container.querySelector(".mj_UsagePopover");
        const triggerOf = (m: MountedProbe): HTMLButtonElement =>
            m.container.querySelector<HTMLButtonElement>(".mj_UsageCluster_collapsed")!;
        // React reads pointerType off the native event; jsdom has no PointerEvent, so tag a MouseEvent.
        const pointer = (type: string, pointerType: string): MouseEvent => {
            const event = new MouseEvent(type, { bubbles: true });
            Object.defineProperty(event, "pointerType", { value: pointerType });
            return event;
        };

        it("closes on a second click and returns focus to the trigger", async () => {
            const m = await mountHeader({ limits: LIMITS, collapse: collapsed });
            await act(async () => triggerOf(m).click());
            expect(popover(m)).not.toBeNull();
            expect(triggerOf(m).getAttribute("aria-expanded")).toBe("true");

            await act(async () => triggerOf(m).click());
            expect(popover(m)).toBeNull();
            expect(triggerOf(m).getAttribute("aria-expanded")).toBe("false");
            expect(document.activeElement).toBe(triggerOf(m));
        });

        it("closes on a second TAP: the tap blurs the panel before it clicks, and must not reopen", async () => {
            const m = await mountHeader({ limits: LIMITS, collapse: collapsed });
            const disclosure = m.container.querySelector<HTMLElement>(".mj_HeaderUsageDisclosure")!;
            const tap = async (): Promise<void> => {
                // iOS order: pointerenter/pointerdown (touch), compat mouseover, focus leaves the
                // panel (the trigger does not take focus on iOS), then click.
                await act(async () => {
                    triggerOf(m).dispatchEvent(pointer("pointerover", "touch"));
                    triggerOf(m).dispatchEvent(pointer("pointerdown", "touch"));
                    disclosure.dispatchEvent(
                        new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }),
                    );
                });
                await act(async () => {
                    (document.activeElement as HTMLElement | null)?.blur();
                });
                await act(async () => triggerOf(m).click());
            };

            await tap();
            expect(popover(m)).not.toBeNull();
            await tap();
            expect(popover(m)).toBeNull();
            // And a third tap opens it again: the toggle has no stuck state.
            await tap();
            expect(popover(m)).not.toBeNull();
        });

        it("a touch never hover-opens it", async () => {
            const m = await mountHeader({ limits: LIMITS, collapse: collapsed });
            const disclosure = m.container.querySelector<HTMLElement>(".mj_HeaderUsageDisclosure")!;
            await act(async () => {
                disclosure.dispatchEvent(pointer("pointerover", "touch"));
                disclosure.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }));
            });
            expect(popover(m)).toBeNull();
        });

        it("closes on Escape and on an outside tap; Escape returns focus to the trigger", async () => {
            const m = await mountHeader({ limits: LIMITS, collapse: collapsed });
            await act(async () => triggerOf(m).click());
            expect(document.activeElement).toBe(popover(m));
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            });
            expect(popover(m)).toBeNull();
            expect(document.activeElement).toBe(triggerOf(m));

            await act(async () => triggerOf(m).click());
            expect(popover(m)).not.toBeNull();
            await act(async () => {
                document.body.dispatchEvent(pointer("pointerdown", "touch"));
            });
            expect(popover(m)).toBeNull();
        });
    });

    it("hover-opens the collapsed usage disclosure without stealing focus, and closes on mouse-leave", async () => {
        const mounted = await mountHeader({
            limits: [{ label: "ctx", percent: 72 }],
            collapse: { usageCollapsed: true, titleCollapsed: false },
        });
        // Simulate focus living elsewhere (e.g. the composer).
        const outside = document.createElement("input");
        document.body.append(outside);
        outside.focus();
        expect(document.activeElement).toBe(outside);

        const disclosure = mounted.container.querySelector<HTMLElement>(".mj_HeaderUsageDisclosure")!;
        // React derives onMouseEnter/Leave from native mouseover/mouseout + relatedTarget.
        await act(async () =>
            disclosure.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body })),
        );
        // Popover is open but focus stayed on the outside input (hover must not steal it).
        expect(mounted.container.querySelector(".mj_UsagePopover")).not.toBeNull();
        expect(document.activeElement).toBe(outside);

        await act(async () =>
            disclosure.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })),
        );
        expect(mounted.container.querySelector(".mj_UsagePopover")).toBeNull();
        expect(document.activeElement).toBe(outside);
        outside.remove();
    });

    it("exposes run-state to assistive tech and a focusable details disclosure when compact", async () => {
        const mounted = await mountHeader({
            title: "Deploy run",
            hasSubtitle: true,
            subtitle: React.createElement("span", { className: "mj_HeaderModel" }, "claude-sonnet-4-5"),
            subtitleCompact: React.createElement(
                "span",
                { className: "mj_HeaderMetaCompact" },
                React.createElement("span", { className: "mj_SrOnly" }, "running"),
                React.createElement("span", { className: "mj_HeaderModelShort" }, "sonnet-4-5"),
            ),
            collapse: { usageCollapsed: true, titleCollapsed: true },
        });
        // Run-state is present as real (non-aria-hidden) text for screen readers.
        const srStatus = mounted.container.querySelector(".mj_SrOnly");
        expect(srStatus?.textContent).toBe("running");
        expect(srStatus?.getAttribute("aria-hidden")).toBeNull();

        // The details trigger is a real, focusable button; clicking it reveals the popover.
        const trigger = mounted.container.querySelector<HTMLButtonElement>(".mj_HeaderTitleDisclosure")!;
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        await act(async () => trigger.click());
        const popover = mounted.container.querySelector(".mj_TitlePopover");
        expect(popover?.textContent).toContain("Deploy run");
        expect(popover?.textContent).toContain("claude-sonnet-4-5");
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
    });
});
