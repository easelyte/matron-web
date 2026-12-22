/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The new tasks look (`look.tasks`): item detail and rows outside For you, through DetailVariantContext. */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { ShellHistoryContext, TrackerHeadHost } from "../new/shell/HistoryArrows";
import { makeTasksLook } from "../tasks-look";
import { LatestBriefingCard } from "../tracker/BriefingCard";
import { DetailVariantContext, type DetailVariant } from "../tracker/detail-variant";
import { AttachmentChip } from "../tracker/ItemAttachments";
import { ItemDetail } from "../tracker/ItemDetail";
import { ItemSkin } from "../tracker/ItemSkin";
import { ItemRow } from "../tracker/ItemRow";
import { ItemsInbox } from "../tracker/ItemsInbox";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        root = createRoot(container!);
        root.render(element);
    });
    return container;
}

afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

function client(): MatronJournalClient {
    return {
        seen: fakeSeen(),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        loadInbox: jest.fn().mockResolvedValue(undefined),
        loadItem: jest.fn().mockResolvedValue(undefined),
        loadBriefing: jest.fn().mockResolvedValue(undefined),
        loadProjects: jest.fn().mockResolvedValue(undefined),
        openTrackerItem: jest.fn(),
        openTrackerLink: jest.fn(),
        closeTrackerView: jest.fn(),
        openTrackerView: jest.fn(),
        markItemSeen: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockReturnValue(null),
        mediaUrl: jest.fn().mockResolvedValue("blob:x"),
        getSnapshot: jest.fn().mockReturnValue({ selectedConversationId: "c1", conversations: [], agents: [] }),
        subscribe: jest.fn().mockReturnValue(() => undefined),
    } as unknown as MatronJournalClient;
}

const within = (variant: DetailVariant, element: React.ReactElement): React.ReactElement => (
    <DetailVariantContext.Provider value={variant}>{element}</DetailVariantContext.Provider>
);

describe("item thread jump to latest", () => {
    it.each(["current", "new"] as const)("tracks the scroll position in the %s look", async (variant) => {
        const element = await mount(
            within(
                variant,
                <ItemSkin>
                    <ItemDetail item={trackerItem()} comments={[]} client={client()} onBack={() => undefined} />
                </ItemSkin>,
            ),
        );
        const scroll = element.querySelector<HTMLDivElement>(".mj_TrackerDetail_scroll")!;
        const jump = () => element.querySelector<HTMLButtonElement>(".mj_JumpToBottom");
        Object.defineProperties(scroll, {
            scrollHeight: { value: 1200 },
            clientHeight: { value: 400 },
        });
        scroll.scrollTo = jest.fn((options?: ScrollToOptions | number) => {
            scroll.scrollTop = (typeof options === "object" ? (options.top ?? 0) : 0) - 400;
            scroll.dispatchEvent(new Event("scroll"));
        });
        const move = async (top: number): Promise<void> => {
            await act(async () => {
                scroll.scrollTop = top;
                scroll.dispatchEvent(new Event("scroll"));
            });
        };
        await move(800);
        expect(jump()).toBeNull();
        await move(100);
        if (variant === "current") {
            expect(jump()).toBeNull();
            return;
        }
        expect(jump()).not.toBeNull();
        await act(async () => jump()!.click());
        expect(scroll.scrollTo).toHaveBeenCalledWith({ top: 1200, behavior: "smooth" });
        expect(jump()).toBeNull();
        await move(200);
        expect(jump()).not.toBeNull();
        await move(800);
        expect(jump()).toBeNull();
    });

    it.each([false, true])("reads the item scroll height after resize delivery (%s)", async (openAtLatest) => {
        const original = globalThis.ResizeObserver;
        let deliver: (() => void) | undefined;
        const disconnect = jest.fn();
        globalThis.ResizeObserver = class {
            public constructor(private readonly callback: ResizeObserverCallback) {}
            public observe(target: Element): void {
                if (target.classList.contains("mj_TrackerDetail_scroll")) {
                    deliver = () => this.callback([], this as unknown as ResizeObserver);
                }
            }
            public disconnect = disconnect;
        } as unknown as typeof ResizeObserver;

        let nextFrame: FrameRequestCallback | undefined;
        const request = jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
            nextFrame = callback;
            return 1;
        });
        const cancel = jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
        try {
            const element = await mount(
                within(
                    "new",
                    <ItemSkin>
                        <ItemDetail
                            item={trackerItem()}
                            comments={openAtLatest ? [trackerComment({ author: "agent" })] : []}
                            client={client()}
                            onBack={() => undefined}
                            openAtLatest={openAtLatest}
                        />
                    </ItemSkin>,
                ),
            );
            const scroll = element.querySelector<HTMLDivElement>(".mj_TrackerDetail_scroll")!;
            const height = jest.fn(() => 1200);
            Object.defineProperties(scroll, {
                scrollHeight: { get: height },
                clientHeight: { value: 400 },
            });
            expect(request).toHaveBeenCalledTimes(openAtLatest ? 1 : 0);
            request.mockClear();
            await act(async () => {
                deliver!();
                deliver!();
            });
            expect(height).not.toHaveBeenCalled();
            expect(request).toHaveBeenCalledTimes(openAtLatest ? 0 : 1);

            await act(async () => nextFrame!(0));
            expect(height).toHaveBeenCalledTimes(1);
            const jump = element.querySelector(".mj_JumpToBottom");
            if (openAtLatest) {
                expect(scroll.scrollTop).toBe(800);
                expect(jump).toBeNull();
            } else {
                expect(jump).not.toBeNull();
            }

            deliver!();
            await act(async () => root?.unmount());
            root = undefined;
            expect(disconnect).toHaveBeenCalled();
            expect(cancel).toHaveBeenCalledWith(1);
        } finally {
            globalThis.ResizeObserver = original;
            request.mockRestore();
            cancel.mockRestore();
        }
    });
});

describe("rows and cards in the new tasks look", () => {
    it.each(["current", "new"] as const)("carries the new look only in the new variant (%s)", async (variant) => {
        const element = await mount(
            within(
                variant,
                <>
                    <ItemRow item={trackerItem({ num: 3, title: "Ship it" })} onOpen={() => undefined} />
                    <ItemsInbox
                        items={[trackerItem({ num: 4, awaiting: "user" })]}
                        client={client()}
                        onOpenItem={() => undefined}
                    />
                    <LatestBriefingCard client={client()} briefing={{ error: "offline" } as never} />
                </>,
            ),
        );
        const look = (selector: string): string | null | undefined =>
            element.querySelector(selector)?.getAttribute("data-look");
        const expected = variant === "new" ? "new" : null;
        expect(look(".mj_TrackerItemRow")).toBe(expected);
        expect(look(".mj_TrackerList")).toBe(expected);
        expect(look(".mj_BriefingCard")).toBe(expected);
    });

    it("shows a lazy blob thumbnail and falls back when it cannot decode", async () => {
        const create = URL.createObjectURL;
        const revoke = URL.revokeObjectURL;
        URL.createObjectURL = jest.fn().mockReturnValue("blob:test/preview");
        const revokePreview = jest.fn();
        URL.revokeObjectURL = revokePreview;
        const media = { itemThumbnail: jest.fn().mockResolvedValue(new Blob(["image"])) };
        const item = trackerItem({
            has_image: true,
            attachments: [
                { blob_ref: "notes", mime: "text/plain", name: "notes.txt", size: 12 },
                { blob_ref: "image", mime: "image/png", name: "photo.png", size: 42 },
            ],
        });
        const render = () => (
            <>
                {within("new", <ItemRow item={item} client={media} onOpen={jest.fn()} />)}
                {within("current", <ItemRow item={item} client={media} onOpen={jest.fn()} />)}
            </>
        );
        try {
            const element = await mount(render());
            const [modern, legacy] = element.querySelectorAll(".mj_TrackerItemRow_thumb");
            const img = modern.querySelector("img")!;
            expect(img.getAttribute("src")).toBe("blob:test/preview");
            expect(img.getAttribute("loading")).toBe("lazy");
            expect(img.draggable).toBe(false);
            expect(media.itemThumbnail).toHaveBeenCalledWith("image", expect.any(AbortSignal));
            expect(legacy.querySelector("svg")).not.toBeNull();
            await act(async () => root?.render(render()));
            act(() => img.dispatchEvent(new Event("error")));
            expect(modern.querySelector("img")).toBeNull();
            expect(modern.querySelector("svg")).not.toBeNull();
            expect(media.itemThumbnail).toHaveBeenCalledTimes(1);
        } finally {
            await act(async () => root?.render(null));
            URL.createObjectURL = create;
            URL.revokeObjectURL = revoke;
        }
        expect(revokePreview).toHaveBeenCalledWith("blob:test/preview");
        expect(media.itemThumbnail.mock.calls[0][1].aborted).toBe(true);
    });

    it("puts the new look on a consent row's wrapper, which holds its answers", async () => {
        const element = await mount(
            within(
                "new",
                <ItemRow
                    item={trackerItem({
                        num: 5,
                        kind: "question",
                        awaiting: "user",
                        consent: true,
                        actions: ["Approve", "Decline"],
                    } as never)}
                    onOpen={() => undefined}
                    onAnswer={() => undefined}
                />,
            ),
        );
        const wrap = element.querySelector(".mj_TrackerItemRow_answerWrap");
        if (wrap) expect(wrap.getAttribute("data-look")).toBe("new");
        else expect(element.querySelector(".mj_TrackerItemRow")!.getAttribute("data-look")).toBe("new");
    });

    it("draws a file as a card", async () => {
        const attachment = { blob_ref: "b1", mime: "application/zip", name: "logs.zip", size: 2048 };
        const card = await mount(within("new", <AttachmentChip client={client()} attachment={attachment} />));
        const chip = card.querySelector(".mj_TrackerAttachmentChip_card");
        expect(chip?.getAttribute("data-look")).toBe("new");
        expect(chip?.querySelector(".mj_TrackerAttachmentChip_badge")?.textContent).toBe("ZIP");
    });
});

describe("the item detail outside For you", () => {
    const state = (over: Partial<ClientState> = {}): ClientState =>
        ({
            trackerView: { open: true, view: "inbox", selectedItemId: 7 },
            trackerItem: { item: trackerItem({ num: 7, title: "Pick a colour" }), comments: [] },
            inboxItems: [],
            agents: [],
            conversations: [],
            ...over,
        }) as unknown as ClientState;

    it("wears the item skin with the tasks look on, and not with it off", async () => {
        const plain = await mount(<TrackerPane client={client()} state={state()} />);
        expect(plain.querySelector(".mn_ItemSkin")).toBeNull();
        expect(plain.querySelector(".mj_TrackerFields")).toBeNull();
        await act(async () => root?.unmount());
        setLook("tasks", "new");
        const skinned = await mount(<TrackerPane client={client()} state={state()} />);
        // Once the look's chunk is here.
        await act(async () => undefined);
        const skin = skinned.querySelector(".mn_ItemSkin");
        expect(skin?.getAttribute("data-look")).toBe("new");
        expect(skin?.querySelector(".mn_FyDetail > .mj_TrackerDetail")).not.toBeNull();
    });

    it("leaves the detail to the new For you where that look is on", async () => {
        setLook("for-you", "new");
        setLook("tasks", "new");
        const element = await mount(<TrackerPane client={client()} state={state()} />);
        await act(async () => undefined);
        expect(element.querySelector(".mn_FyDetail .mj_TrackerDetail")).not.toBeNull();
        expect(element.querySelector(".mn_ItemSkin")).toBeNull();
    });
});

describe("the tasks look's detail drops two parts For you's detail keeps", () => {
    const controls = { canBack: true, canForward: true, back: jest.fn(), forward: jest.fn() };
    // A question opened from another chat, on a phone, where the detail's head carries the arrows.
    const question = trackerItem({ num: 8, kind: "question", awaiting: "user", origin_convo_id: "c9" });
    const onPhone = (element: React.ReactElement): React.ReactElement => (
        <ShellHistoryContext.Provider value={{ controls, slot: "tracker", phone: true }}>
            <TrackerHeadHost>{element}</TrackerHeadHost>
        </ShellHistoryContext.Provider>
    );
    const parts = (element: HTMLElement): Record<string, boolean> => ({
        kindWord: element.querySelector(".mj_TrackerItemHead_kindWord") !== null,
        arrows: element.querySelector(".mj_TrackerDetail_head .mn_ShellHistory") !== null,
        // The origin: the owner chat in the header, and the Origin fact when the box is known.
        origin:
            element.querySelector(".mj_TrackerDetail_head .mn_FyOwnerChat") !== null ||
            [...element.querySelectorAll(".mj_TrackerFields dt")].some((dt) => dt.textContent === "Origin"),
    });

    it("keeps the kind word, the arrows and the origin row in For you's detail", async () => {
        const element = await mount(
            onPhone(
                within(
                    "new",
                    <div className="mn_FyDetail">
                        <ItemDetail item={question} comments={[]} client={client()} onBack={() => undefined} />
                    </div>,
                ),
            ),
        );
        expect(parts(element)).toEqual({ kindWord: true, arrows: true, origin: true });
    });

    it("drops the kind word and the origin row with look.tasks on, in the tracker and in the item skin", async () => {
        setLook("tasks", "new");
        const state = {
            trackerView: { open: true, view: "inbox", selectedItemId: 8 },
            trackerItem: { item: question, comments: [] },
            inboxItems: [],
            agents: [],
            conversations: [],
        } as unknown as ClientState;
        const pane = await mount(onPhone(<TrackerPane client={client()} state={state} />));
        await act(async () => undefined);
        expect(pane.querySelector(".mn_ItemSkin .mj_TrackerDetail")).not.toBeNull();
        expect(parts(pane)).toEqual({ kindWord: false, arrows: true, origin: false });
        await act(async () => root?.unmount());
        const skin = await mount(
            onPhone(
                within(
                    "new",
                    <ItemSkin>
                        <ItemDetail item={question} comments={[]} client={client()} onBack={() => undefined} />
                    </ItemSkin>,
                ),
            ),
        );
        expect(parts(skin)).toEqual({ kindWord: false, arrows: true, origin: false });
    });

    it("keeps the installed window's Back and Forward in the detail's head on a phone, not in a top bar with nothing else", async () => {
        setLook("tasks", "new");
        const state = {
            trackerView: { open: true, view: "inbox", selectedItemId: 8 },
            trackerItem: { item: question, comments: [] },
            inboxItems: [],
            agents: [],
            conversations: [],
        } as unknown as ClientState;
        const pane = await mount(onPhone(<TrackerPane client={client()} state={state} />));
        await act(async () => undefined);
        expect(pane.querySelector(".mn_ItemSkin .mj_TrackerDetail_head .mn_ShellHistory")).not.toBeNull();
        // The top bar, which the shell hides beside a detail's head, does not take them.
        expect(pane.querySelector(".mj_TrackerPane_top .mn_ShellHistory")).toBeNull();
        expect(pane.querySelectorAll(".mn_ShellHistory")).toHaveLength(1);
    });
});

describe("the tasks look's switch and chunk", () => {
    function Probe({ use }: { use: () => boolean }): React.ReactElement {
        return <span data-on={String(use())} />;
    }
    const on = (element: HTMLElement): string | null | undefined =>
        element.querySelector("span")?.getAttribute("data-on");

    it("fetches nothing and stays off with the switch off", async () => {
        const load = jest.fn(() => Promise.resolve(() => null));
        const element = await mount(<Probe use={makeTasksLook(load)} />);
        expect(load).not.toHaveBeenCalled();
        expect(on(element)).toBe("false");
    });

    it("turns on once its chunk is here", async () => {
        setLook("tasks", "new");
        const load = jest.fn(() => Promise.resolve(() => null));
        const element = await mount(<Probe use={makeTasksLook(load)} />);
        expect(load).toHaveBeenCalledTimes(1);
        expect(on(element)).toBe("true");
    });

    it("reuses a skin preloaded before the signed-in tree mounts", async () => {
        setLook("tasks", "new");
        const load = jest.fn(() => Promise.resolve(() => null));
        const use = makeTasksLook(load);
        await use.preload();
        const element = await mount(<Probe use={use} />);
        expect(load).toHaveBeenCalledTimes(1);
        expect(on(element)).toBe("true");
    });

    it("keeps today's look when its chunk cannot be fetched", async () => {
        setLook("tasks", "new");
        const load = jest.fn(() => Promise.reject(new Error("offline")));
        const element = await mount(<Probe use={makeTasksLook(load)} />);
        expect(load).toHaveBeenCalled();
        expect(on(element)).toBe("false");
    });
});
