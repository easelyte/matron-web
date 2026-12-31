/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";

import { approvalSetupFixture } from "../../../fixtures/approval-setup";
import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { fixtureScreen, fixtureTrackerItem, type FixtureItems, type FixtureState } from "../new/for-you/fixtures";
import {
    APPROVAL_SETUP_SNOOZE_MS,
    ApprovalKeySetupBanner,
    approvalSetupStorageKey,
} from "../new/for-you/ApprovalKeySetupBanner";
import { ForYouMount, itemLink } from "../new/for-you/ForYouMount";
import { ForYouScreen, type ForYouScreenProps } from "../new/for-you/ForYouScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, Session, TrackerItem } from "../types";
import { trackerItem } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DIR = "test/fixtures/design/for-you";
const ITEMS: FixtureItems = JSON.parse(readFileSync(`${DIR}/items.json`, "utf8"));
const state = (name: string): FixtureState => JSON.parse(readFileSync(`${DIR}/state-${name}.json`, "utf8"));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

function renderState(name: string, props: Partial<ForYouScreenProps> = {}): ForYouScreenProps {
    const screen = fixtureScreen(ITEMS, state(name));
    const full: ForYouScreenProps = {
        items: screen.items,
        now: screen.now,
        selectedNum: screen.selectedNum,
        initialTab: screen.tab,
        initialQuery: screen.query,
        counts: screen.counts,
        onOpen: jest.fn(),
        onAnswer: jest.fn(),
        onMenu: jest.fn(),
        ...props,
    };
    act(() => root.render(<ForYouScreen {...full} />));
    return full;
}

const rows = () => [...container.querySelectorAll<HTMLElement>(".mn_FyRow")];
const text = (selector: string) => container.querySelector(selector)?.textContent;

describe("For you tab overflow", () => {
    const originalObserver = globalThis.ResizeObserver;
    const widths: Record<string, number> = { "needs-you": 78, "all-open": 74, done: 55, spare: 112 };
    let deliver: (width: number) => void;

    const visibleTabs = () =>
        [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map((tab) => tab.dataset.tab);
    const more = () => container.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];

    beforeEach(() => {
        globalThis.ResizeObserver = class {
            public constructor(private readonly callback: ResizeObserverCallback) {}

            public observe(target: Element): void {
                if (!target.matches(".mn_FyTabs")) return;
                deliver = (width) => {
                    const entry = { target, contentRect: { width } } as ResizeObserverEntry;
                    act(() => this.callback([entry], this as unknown as ResizeObserver));
                };
            }

            public disconnect(): void {}
        } as unknown as typeof ResizeObserver;

        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
            const width = this.matches(".mn_FyTabs_measure > *") ? (widths[this.dataset.tab ?? ""] ?? 65) : 0;
            return { width, right: width, bottom: 0 } as DOMRect;
        });
    });

    afterEach(() => {
        globalThis.ResizeObserver = originalObserver;
        jest.restoreAllMocks();
    });

    function renderTabs(props: Partial<ForYouScreenProps> = {}): void {
        renderState("empty", {
            counts: { "needs-you": 2, "all-open": 3, done: 15, spare: 4 },
            ...props,
        });
        container.querySelector<HTMLElement>(".mn_FyTabs")!.style.columnGap = "8px";
    }

    it("reserves space for More and puts whole remaining tabs in a keyboard-accessible menu", () => {
        renderTabs();
        expect(visibleTabs()).toEqual(["needs-you"]);
        deliver(343);
        expect(visibleTabs()).toEqual(["needs-you", "all-open", "done", "spare"]);
        expect(more()).toBeNull();

        deliver(275);
        expect(visibleTabs()).toEqual(["needs-you", "all-open"]);
        expect(more().getAttribute("aria-label")).toBe("More For you lists (2 hidden)");
        expect(more().textContent).toBe("More 2");

        act(() => more().click());
        const [done, spare] = menuItems();
        expect([done.textContent, spare.textContent]).toEqual(["Done 15", "Spare allowance 4"]);
        expect(document.activeElement).toBe(done);
        act(() => done.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
        expect(document.activeElement).toBe(spare);
        act(() => spare.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(menuItems()).toHaveLength(0);
        expect(more().getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(more());

        deliver(343);
        expect(visibleTabs()).toEqual(["needs-you", "all-open", "done", "spare"]);
        expect(more()).toBeNull();
    });

    it("swaps in the selected tab, keeps it on further narrowing, and focuses a selection from More", () => {
        const onTabChange = jest.fn();
        renderTabs({ initialTab: "spare", onTabChange });
        deliver(275);
        expect(visibleTabs()).toEqual(["needs-you", "spare"]);
        expect(container.querySelector('[aria-selected="true"]')?.getAttribute("data-tab")).toBe("spare");

        deliver(230);
        expect(visibleTabs()).toEqual(["spare"]);
        deliver(275);

        act(() => more().click());
        expect(menuItems().map((item) => item.textContent)).toEqual(["All open 3", "Done 15"]);
        act(() => menuItems()[1].click());
        expect(onTabChange).toHaveBeenLastCalledWith("done");
        expect(visibleTabs()).toEqual(["needs-you", "done"]);
        expect(document.activeElement).toBe(
            container.querySelector('[role="tab"][aria-selected="true"][data-tab="done"]'),
        );
    });

    it("skips reading layout while the tab strip is hidden", () => {
        renderTabs();
        const measure = jest.mocked(HTMLElement.prototype.getBoundingClientRect);
        measure.mockClear();
        deliver(0);
        expect(measure).not.toHaveBeenCalled();
        deliver(275);
        expect(visibleTabs()).toEqual(["needs-you", "all-open"]);
        measure.mockClear();
        deliver(0);
        expect(measure).not.toHaveBeenCalled();
    });
});

describe("approval key setup invitation", () => {
    const session: Session = {
        serverUrl: "https://example.com/journal",
        token: "fixture",
        deviceId: 1,
        userId: 1,
        username: "alice",
    };
    const storageKey = approvalSetupStorageKey(session);
    const heading = () => text(".mn_FyApprovalSetup h2");

    beforeEach(() => {
        jest.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function renderBanner(key = storageKey): void {
        act(() => root.render(<ApprovalKeySetupBanner key={key} storageKey={key} />));
    }

    function dismiss(): void {
        const button = container.querySelector<HTMLButtonElement>(".mn_FyApprovalSetup button")!;
        expect(button.textContent).toBe("Not Now");
        act(() => button.click());
    }

    it("places the copy between the Needs you tabs and empty state, outside the count", () => {
        renderState("empty", {
            needsYouBanner: <ApprovalKeySetupBanner storageKey={storageKey} />,
        });
        expect(heading()).toBe("Set up an approval key");
        expect(text(".mn_FyApprovalSetup p")).toBe(
            "On your iPhone or Mac, open Matron and go to Settings › Approval keys. Use Face ID or Touch ID to open " +
                "protected secrets and approve risky actions.",
        );
        expect(container.querySelectorAll(".mn_FyApprovalSetup p")).toHaveLength(1);
        expect(text(".mn_FyHeader .mn_CountBadge")).toBeUndefined();
        expect(container.querySelector(".mn_FyTabs")?.nextElementSibling?.className).toBe("mn_FyApprovalSetup");
        expect(container.querySelector(".mn_FyApprovalSetup")?.nextElementSibling?.className).toBe("mn_FyEmpty");
        for (const tab of ["all-open", "done", "spare"]) {
            act(() => container.querySelector<HTMLButtonElement>(`[data-tab="${tab}"]`)!.click());
            expect(heading()).toBeUndefined();
        }
        act(() => container.querySelector<HTMLButtonElement>('[data-tab="needs-you"]')!.click());
        expect(heading()).toBe("Set up an approval key");
    });

    it("hides the invitation from search results", () => {
        renderState("search", { needsYouBanner: <ApprovalKeySetupBanner storageKey={storageKey} /> });
        expect(heading()).toBeUndefined();
    });

    it.each([390, 1000])("shows the invitation beside detail only when the screen fits both (%i px)", (width) => {
        jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width } as DOMRect);
        renderState("list", {
            detail: <div>Item detail</div>,
            needsYouBanner: <ApprovalKeySetupBanner storageKey={storageKey} />,
        });
        expect(text(".mn_FyDetail")).toBe("Item detail");
        expect(heading()).toBe(width === 390 ? undefined : "Set up an approval key");
    });

    it("checks on entry, visible return, and account switch, then hides after enrollment elsewhere", async () => {
        const client = new MatronJournalClient();
        const update = (patch: Partial<ClientState>): void =>
            (client as unknown as { patch(update: Partial<ClientState>): void }).patch(patch);
        let eligible = true;
        const load = jest.spyOn(client, "loadApprovalKeys").mockImplementation(async () => {
            update({ approvalSetupEligible: eligible });
        });
        const status = jest.spyOn(client, "twoFactorStatus").mockResolvedValue({
            enabled: false,
            enabled_at: null,
            recovery_codes_left: 0,
            required: false,
            available: true,
        });
        const Entry = (): React.ReactElement => (
            <ForYouMount client={client} state={useSyncExternalStore(client.subscribe, client.getSnapshot)} />
        );
        update({ session, inboxItems: [] });
        await act(async () => root.render(<Entry />));
        expect(load).toHaveBeenCalledTimes(1);
        expect(status).toHaveBeenCalledTimes(1);
        expect(heading()).toBe("Set up an approval key");
        expect(text(".mn_FyApprovalSetup p + p")).toBe(
            "Turn on two-factor sign-in with an authenticator app before setting up a key.",
        );

        const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        const returnEvents = (): void => {
            window.dispatchEvent(new Event("focus"));
            document.dispatchEvent(new Event("visibilitychange"));
            jest.runOnlyPendingTimers();
        };
        await act(async () => returnEvents());
        expect(load).toHaveBeenCalledTimes(1);
        visibility.mockReturnValue("visible");
        status.mockResolvedValue({
            enabled: true,
            enabled_at: Date.now(),
            recovery_codes_left: 8,
            required: false,
            available: true,
        });
        await act(async () => returnEvents());
        expect(load).toHaveBeenCalledTimes(2);
        expect(status).toHaveBeenCalledTimes(2);
        expect(heading()).toBe("Set up an approval key");
        expect(text(".mn_FyApprovalSetup p + p")).toBeUndefined();

        eligible = false;
        await act(async () => returnEvents());
        expect(load).toHaveBeenCalledTimes(3);
        expect(status).toHaveBeenCalledTimes(2);
        expect(load).toHaveBeenLastCalledWith(true);
        expect(heading()).toBeUndefined();

        eligible = true;
        status.mockRejectedValue(new Error("Unavailable"));
        await act(async () =>
            update({ session: { ...session, userId: 2, username: "bob" }, approvalSetupEligible: undefined }),
        );
        expect(load).toHaveBeenCalledTimes(4);
        expect(status).toHaveBeenCalledTimes(3);
        expect(heading()).toBe("Set up an approval key");
        expect(text(".mn_FyApprovalSetup p + p")).toBeUndefined();
    });

    it("snoozes immediately, persists through reload, and expires at exactly 14 days", () => {
        renderState("empty", { needsYouBanner: <ApprovalKeySetupBanner storageKey={storageKey} /> });
        const button = container.querySelector<HTMLButtonElement>(".mn_FyApprovalSetup button")!;
        button.focus();
        dismiss();
        expect(heading()).toBeUndefined();
        expect(document.activeElement).toBe(container.querySelector('[data-tab="needs-you"]'));
        expect(localStorage.getItem(storageKey)).toBe(String(Date.now() + APPROVAL_SETUP_SNOOZE_MS));
        act(() => root.unmount());
        root = createRoot(container);
        renderBanner();
        expect(heading()).toBeUndefined();
        act(() => jest.advanceTimersByTime(APPROVAL_SETUP_SNOOZE_MS - 1));
        expect(heading()).toBeUndefined();
        act(() => jest.advanceTimersByTime(1));
        expect(heading()).toBe("Set up an approval key");
    });

    it("applies a dismissal from another tab and rechecks the expiry on return", () => {
        renderBanner();
        localStorage.setItem(storageKey, String(Date.now() + APPROVAL_SETUP_SNOOZE_MS));
        act(() => window.dispatchEvent(new StorageEvent("storage", { key: storageKey })));
        expect(heading()).toBeUndefined();
        jest.setSystemTime(Date.now() + APPROVAL_SETUP_SNOOZE_MS);
        act(() => window.dispatchEvent(new Event("focus")));
        expect(heading()).toBe("Set up an approval key");
    });

    it("keeps the snoozed fixture from hiding the eligible fixture in the same profile", () => {
        const snoozed = approvalSetupFixture("snoozed", session);
        renderBanner(approvalSetupStorageKey(snoozed.session ?? session));
        expect(heading()).toBeUndefined();

        const eligible = approvalSetupFixture("eligible", session);
        renderBanner(approvalSetupStorageKey(eligible.session ?? session));
        expect(heading()).toBe("Set up an approval key");
        expect(localStorage.getItem(storageKey)).toBeNull();
    });

    it.each(["eligible", "expired", "empty", "no-2fa", "revoked-only"])("shows the %s fixture", (mode) => {
        const fixture = approvalSetupFixture(mode, session);
        expect(fixture.approvalSetupEligible).toBe(true);
        renderBanner(approvalSetupStorageKey(fixture.session ?? session));
        expect(heading()).toBe("Set up an approval key");
    });

    it.each(["keyed", "disabled", "unknown", "detached", "malformed", "404", "401", "423", "offline"])(
        "hides the invitation in the %s fixture",
        (mode) => {
            expect(approvalSetupFixture(mode, session).approvalSetupEligible).toBeFalsy();
        },
    );

    it("scopes the dismissal to the normalized server and account in this browser profile", () => {
        renderBanner();
        dismiss();
        renderBanner(approvalSetupStorageKey({ ...session, userId: 2 }));
        expect(heading()).toBe("Set up an approval key");
        renderBanner(approvalSetupStorageKey({ ...session, serverUrl: "https://example.com/other-journal" }));
        expect(heading()).toBe("Set up an approval key");
        renderBanner(approvalSetupStorageKey({ ...session, serverUrl: "https://EXAMPLE.com:443/journal/" }));
        expect(heading()).toBeUndefined();
        localStorage.clear();
        act(() => root.unmount());
        root = createRoot(container);
        renderBanner();
        expect(heading()).toBe("Set up an approval key");
    });

    it("keeps the dismissal in memory across navigation if storage is blocked", () => {
        const key = approvalSetupStorageKey({ ...session, userId: 3 });
        const blocked = (): never => {
            throw new DOMException("Storage blocked", "SecurityError");
        };
        jest.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
        jest.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
        renderBanner(key);
        expect(heading()).toBe("Set up an approval key");
        dismiss();
        expect(heading()).toBeUndefined();
        act(() => root.unmount());
        root = createRoot(container);
        renderBanner(key);
        expect(heading()).toBeUndefined();
        act(() => jest.advanceTimersByTime(APPROVAL_SETUP_SNOOZE_MS));
        expect(heading()).toBe("Set up an approval key");
    });
});

describe("new For you screen", () => {
    it("renders the list state: header badge, tabs with counts, rows, selection", () => {
        renderState("list");
        expect(container.querySelector(".mn_ForYouHost")!.getAttribute("data-look")).toBe("new");
        expect(text(".mn_FyHeader_title")).toBe("For you");
        expect(text(".mn_FyHeader .mn_CountBadge")).toBe("13");
        expect([...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
            "Needs you13",
            "All open13",
            "Done24",
            "Spare allowance4",
        ]);
        expect(rows()).toHaveLength(13);
        expect(rows()[0].querySelector(".mn_FyRow_title")!.textContent).toBe("Start a session on box desktop");
        expect(rows()[0].getAttribute("class")).toContain("mn_FyRow_selected");
        expect(container.querySelector('input[type="search"]')!.getAttribute("placeholder")).toBe("Search For you");
    });

    it("shows at most one button per row and tints the recommendation", () => {
        renderState("list");
        for (const row of rows()) expect(row.querySelectorAll(".mn_PillButton").length).toBeLessThanOrEqual(1);
        const row106 = rows().find((row) => row.dataset.num === "106")!;
        expect(row106.querySelector(".mn_PillButton")!.className).toContain("mn_PillButton_recommended");
        for (const num of ["101", "105"]) {
            const button = rows()
                .find((row) => row.dataset.num === num)!
                .querySelector(".mn_PillButton");
            expect(button?.classList.contains("mn_PillButton_filled")).toBe(true);
        }
        act(() => root.unmount());
        root = createRoot(container);
        renderState("no-recommendation");
        const outline = rows()
            .find((row) => row.dataset.num === "106")!
            .querySelector(".mn_PillButton")!;
        expect(outline.className).toContain("mn_PillButton_outline");
        expect(outline.textContent).toBe("Keep it here");
    });

    it("filters by search to the one row whose opening message matches", () => {
        renderState("search");
        expect(rows().map((row) => row.dataset.num)).toEqual(["103"]);
    });

    it("shows the empty state", () => {
        renderState("empty");
        expect(text(".mn_FyEmpty_title")).toBe("Nothing needs you");
        expect(text(".mn_FyEmpty_body")).toBe("You are caught up.");
        expect(container.querySelector(".mn_FyHeader .mn_CountBadge")).toBeNull();
    });

    it("shows closed rows on Done without buttons", () => {
        renderState("list-done");
        expect(rows().length).toBeGreaterThan(0);
        expect(container.querySelectorAll(".mn_FyRow .mn_PillButton")).toHaveLength(0);
        expect(rows()[0].textContent).toContain("Closed · Seen");
    });

    it("opens a row and answers from its button", () => {
        const props = renderState("list");
        const row = rows().find((r) => r.dataset.num === "103")!;
        act(() => row.querySelector<HTMLButtonElement>(".mn_FyRow_open")!.click());
        expect(props.onOpen).toHaveBeenCalledWith(103);
        act(() => row.querySelector<HTMLButtonElement>(".mn_PillButton")!.click());
        expect(props.onAnswer).toHaveBeenCalledWith(103, "Use dev1");
    });

    it("opens the row menu on right-click with the spec's items, first focused", () => {
        const props = renderState("row-menu");
        const expected = state("row-menu").menu!;
        const row = rows().find((r) => r.dataset.num === String(expected.row_id))!;
        act(() => {
            row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 50, clientY: 50 }));
        });
        const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        expect(items.map((item) => item.textContent)).toEqual(expected.items);
        expect(document.activeElement).toBe(items[0]);
        expect(items[items.length - 1].className).toContain("destructive");
        act(() => items[1].click());
        expect(props.onMenu).toHaveBeenCalledWith(expected.row_id, "mark-done", undefined);
        expect(document.querySelector('[role="menu"]')).toBeNull();
    });

    it("switches tabs and reports it", () => {
        const onTabChange = jest.fn();
        renderState("list", { onTabChange });
        act(() => container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2].click());
        expect(onTabChange).toHaveBeenCalledWith("done");
        expect(rows().every((row) => row.textContent!.includes("Closed"))).toBe(true);
    });

    it("resizes the list with the keyboard on its divider", () => {
        renderState("list");
        const divider = container.querySelector<HTMLElement>('[role="separator"]')!;
        act(() => {
            divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
        });
        expect(divider.getAttribute("aria-valuenow")).toBe("451");
    });

    it("opens search from the header button and closes it with Cancel, clearing the query", () => {
        renderState("list");
        const search = container.querySelector<HTMLElement>(".mn_FySearch")!;
        expect(search.dataset.open).toBeUndefined();
        expect(container.querySelector('input[type="search"]')!.getAttribute("placeholder")).toBe("Search For you");
        act(() => container.querySelector<HTMLButtonElement>(".mn_FySearchToggle")!.click());
        expect(search.dataset.open).toBe("true");
        // Opened from the phone's search button, the field reads "Search" (FY-3).
        expect(container.querySelector('input[type="search"]')!.getAttribute("placeholder")).toBe("Search");
        const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
        act(() => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
            setter.call(input, "overnight");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(rows().map((row) => row.dataset.num)).toEqual(["103"]);
        act(() => container.querySelector<HTMLButtonElement>(".mn_SearchCapsule_cancel")!.click());
        expect(search.dataset.open).toBeUndefined();
        expect(rows()).toHaveLength(13);
    });

    it("starts with search open when a query is given, and says when nothing is opened", () => {
        renderState("search");
        expect(container.querySelector<HTMLElement>(".mn_FySearch")!.dataset.open).toBe("true");
        expect(text(".mn_FyDetail_none")).toBe("Select an item");
    });

    it("builds item links on the journal's /u/ path", () => {
        expect(itemLink("https://journal.example/", "alice", 12)).toBe("https://journal.example/u/alice/12");
    });
});

describe("For you look switch in the tracker pane", () => {
    const item = {
        id: "it_1",
        num: 7,
        kind: "question",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: 0,
        title: "Pick a box for the nightly build",
        body: "box-a is free overnight.",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "c1",
        origin_device_id: 3,
        created_by: "agent",
        created_at: Date.now(),
        updated_at: Date.now(),
        closed_at: null,
        mission_id: null,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
        actions: ["Use box-a", "Use box-b"],
    } as unknown as TrackerItem;

    function render(extra: Partial<ClientState> = {}): void {
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: [item],
            missions: [],
            ...extra,
        };
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadItem").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
    }

    it("shows the current For you by default", () => {
        render();
        expect(container.querySelector(".mn_ForYou")).toBeNull();
        expect(container.querySelector(".mj_TrackerList")).not.toBeNull();
    });

    it("shows the new For you when look.for-you is new, and back when set to current", () => {
        setLook("for-you", "new");
        render();
        expect(container.querySelector(".mn_ForYou")).not.toBeNull();
        expect(container.querySelector(".mj_TrackerList")).toBeNull();
        expect(container.querySelector(".mn_FyRow_title")!.textContent).toBe("Pick a box for the nightly build");
        expect(container.querySelector(".mn_FyRow .mn_PillButton")!.textContent).toBe("Use box-a");
        act(() => setLook("for-you", "current"));
        expect(container.querySelector(".mn_ForYou")).toBeNull();
        expect(container.querySelector(".mj_TrackerList")).not.toBeNull();
    });

    it("shows the opened item beside the list, keeping the list and the selection", () => {
        setLook("for-you", "new");
        const opened = fixtureTrackerItem(ITEMS, 106)!;
        render({
            inboxItems: [opened.item],
            trackerView: { view: "inbox", selectedItemId: 106 },
            trackerItem: { item: opened.item, comments: opened.comments },
        } as Partial<ClientState>);
        const detail = container.querySelector(".mn_FyDetail")!;
        expect(detail.querySelector(".mj_TrackerItemTitle")!.textContent).toBe(
            "Cover offline mode in this mission, or split it out?",
        );
        expect(detail.querySelectorAll(".mj_TrackerComment")).toHaveLength(2);
        const kind = detail.querySelector(".mj_TrackerItemHead_kind")!;
        expect(kind.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Question");
        expect(kind.querySelector(".mj_TrackerItemHead_kindWord")?.getAttribute("aria-hidden")).toBe("true");
        expect(container.querySelector(".mn_ForYou")!.getAttribute("data-has-detail")).toBe("true");
        expect(container.querySelector(".mn_FyRow_selected")!.getAttribute("data-num")).toBe("106");
        // The new look's detail markup: the field table, an avatar per agent message, the reply
        // placeholder naming who it goes to.
        // The header names the owner chat (plain text: it is not in the conversation list).
        expect([...detail.querySelectorAll(".mj_TrackerFields dt")].map((dt) => dt.textContent)).toEqual([
            "Mission",
            "Origin",
        ]);
        expect(detail.querySelector(".mj_TrackerDetail_head span.mn_FyOwnerChat")!.textContent).toBe("Conversation");
        expect(detail.querySelector(".mj_TrackerContext")).toBeNull();
        expect(detail.querySelectorAll(".mj_TrackerAvatar").length).toBeGreaterThanOrEqual(2);
        expect(detail.querySelector("textarea")!.getAttribute("placeholder")).toBe("Reply to build-1…");
    });

    it("lays the detail pane out as header, one scrolling thread, then the reply bar", () => {
        setLook("for-you", "new");
        const opened = fixtureTrackerItem(ITEMS, 106)!;
        render({
            inboxItems: [opened.item],
            trackerView: { view: "inbox", selectedItemId: 106 },
            trackerItem: { item: opened.item, comments: opened.comments },
        } as Partial<ClientState>);
        const pane = container.querySelector(".mn_FyDetail")!;
        const item = pane.querySelector(".mj_TrackerDetail")!;
        // The item is the pane's only child, and its parts run in the order the column pins them.
        expect(pane.children).toHaveLength(1);
        expect(pane.firstElementChild).toBe(item);
        const parts = [...item.children].map((child) => child.className);
        const head = parts.indexOf("mj_TrackerDetail_head");
        const thread = parts.indexOf("mj_TrackerDetail_scroll");
        const bar = parts.indexOf("mj_TrackerComposer");
        expect(head).toBeGreaterThanOrEqual(0);
        expect(thread).toBeGreaterThan(head);
        expect(bar).toBeGreaterThan(thread);
        // The bar is outside the thread, so scrolling the thread never moves it.
        expect(item.querySelector(".mj_TrackerDetail_scroll .mj_TrackerComposer")).toBeNull();
        expect(item.querySelector(".mj_TrackerDetail_scroll")!.contains(item.querySelector("textarea"))).toBe(false);
    });

    it("names an approval as one in the new look's detail header", () => {
        setLook("for-you", "new");
        const opened = fixtureTrackerItem(ITEMS, 101)!;
        render({
            inboxItems: [opened.item],
            trackerView: { view: "inbox", selectedItemId: 101 },
            trackerItem: { item: opened.item, comments: opened.comments },
        } as Partial<ClientState>);
        expect(container.querySelector(".mj_TrackerItemHead_kind")!.textContent).toContain("#101 · Approval");
    });

    it("keeps today's detail markup in the current look", () => {
        const opened = fixtureTrackerItem(ITEMS, 106)!;
        render({
            inboxItems: [opened.item],
            trackerView: { view: "inbox", selectedItemId: 106 },
            trackerItem: { item: opened.item, comments: opened.comments },
        } as Partial<ClientState>);
        expect(container.querySelector(".mn_ForYou")).toBeNull();
        expect(container.querySelector(".mj_TrackerContext")).not.toBeNull();
        expect(container.querySelector(".mj_TrackerFields")).toBeNull();
        expect(container.querySelector(".mj_TrackerAvatar")).toBeNull();
        expect(container.querySelector("textarea")!.getAttribute("placeholder")).toBe("Reply…");
    });
});

describe("For you row order in the new look", () => {
    const base = {
        kind: "question",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: 0,
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "c1",
        created_by: "agent",
        closed_at: null,
        mission_id: null,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
        actions: [],
    };
    const at = (minutes: number): number => Date.UTC(2026, 0, 1) + minutes * 60_000;
    const make = (num: number, fields: Record<string, unknown>): TrackerItem =>
        ({
            ...base,
            id: `it_${num}`,
            num,
            title: `Item ${num}`,
            created_at: at(num),
            ...fields,
        }) as unknown as TrackerItem;

    // Oldest first, as the inbox arrives: the list must show the most recently updated first,
    // which is not the newest filed (#3 was filed last but #1 was updated since).
    const inbox = [
        make(1, { updated_at: at(50) }),
        make(2, { updated_at: at(10) }),
        make(3, { updated_at: at(30) }),
        make(4, { awaiting: "agent", updated_at: at(40) }),
        make(5, { kind: "task", awaiting: "agent", labels: ["spare-allowance"], rank: 2, updated_at: at(60) }),
        make(6, { kind: "task", awaiting: "agent", labels: ["spare-allowance"], rank: 1, updated_at: at(5) }),
    ];

    const shownNums = (): number[] =>
        [...container.querySelectorAll(".mn_FyRow")].map((row) => Number(row.getAttribute("data-num")));
    const openTab = (tab: string): void =>
        act(() => container.querySelector<HTMLButtonElement>(`.mn_FyTab[data-tab="${tab}"]`)!.click());

    it("shows a dismissed notice as Closed · Cancelled in the live Done tab", () => {
        setLook("for-you", "new");
        const client = new MatronJournalClient();
        const dismissed = trackerItem({
            num: 42,
            kind: "notice",
            state: "closed",
            awaiting: null,
            resolution: "cancelled",
        });
        const state = {
            ...client.getSnapshot(),
            inboxItems: [],
            inboxDone: { items: [dismissed], nextCursor: null, loading: false },
            trackerView: { open: true, view: "inbox" as const },
        };
        act(() => root.render(<ForYouMount client={client} state={state} />));
        openTab("done");
        expect(shownNums()).toEqual([42]);
        expect(text(".mn_FyRow_status")).toBe("Closed · Cancelled");
        expect(container.querySelector(".mn_FyRow_button")).toBeNull();
    });

    it("lists each tab as the current look does: last updated first, the backlog in rank order", () => {
        setLook("for-you", "new");
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: inbox,
            missions: [],
        };
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));

        expect(shownNums()).toEqual([1, 3, 2]);
        openTab("all-open");
        expect(shownNums()).toEqual([1, 4, 3, 2]);
        openTab("spare");
        expect(shownNums()).toEqual([6, 5]);
    });

    it("an item opened from a project says it is loading; with no item, the inbox is For you", () => {
        setLook("for-you", "new");
        const client = new MatronJournalClient();
        const show = (trackerView: ClientState["trackerView"]): void => {
            (client as unknown as { state: ClientState }).state = {
                ...client.getSnapshot(),
                phase: "signed-in",
                inboxItems: inbox,
                missions: [],
                trackerView,
            };
            act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        };
        for (const load of ["loadInbox", "loadMissions", "loadItem", "loadProject"] as const)
            jest.spyOn(client, load).mockResolvedValue(undefined as never);
        show({ open: true, view: "inbox", selectedItemId: 2, selectedProjectId: 7 });
        expect(text(".mj_TrackerPane_body")).toBe("Loading…");
        show({ open: true, view: "inbox", selectedProjectId: 7 });
        expect(shownNums()).toEqual([1, 3, 2]);
    });
});

it("names Accept and Decline with their project offer headlines", () => {
    const offer = fixtureScreen(ITEMS, state("list")).items[0];
    const titles = [
        "Sam wants to share the whole project “Release checklist” with you.",
        "Priya wants to share the whole project “Visual refresh” with you.",
    ];
    renderState("list", {
        items: titles.map((title, index) => ({
            ...offer,
            title,
            num: index + 1,
            kind: "approval",
            needsYou: true,
            projectShare: true,
            consentAnswers: ["Accept", "Decline"],
        })),
        initialTab: "needs-you",
        initialQuery: "",
        selectedNum: null,
    });
    const buttons = [...container.querySelectorAll<HTMLButtonElement>(".mn_FyPeopleCardActions button")];
    expect(buttons.map((button) => button.textContent)).toEqual(["Accept", "Decline", "Accept", "Decline"]);
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(
        rows().flatMap((row) => {
            const headline = row.querySelector(".mn_FyRow_title")?.textContent?.trim();
            return [`Accept: ${headline}`, `Decline: ${headline}`];
        }),
    );
});

it("shows a waiting project offer whole, with only Decline, once sharing projects is off", () => {
    setLook("for-you", "new");
    const client = new MatronJournalClient();
    const headline = "alice wants to share the whole project “Community orchard” with you.";
    const offer = {
        id: "it_offer",
        num: 6,
        kind: "question",
        state: "open",
        awaiting: "user",
        title: "alice wants to share the whole project “Community orchard” with you",
        body: `${headline}\n\nYou will see its 3 missions, and new ones as they are added.`,
        consent: "share",
        labels: ["consent"],
        actions: ["Accept", "Decline"],
        links: [],
        attachments: [],
        comment_count: 0,
        created_at: 1,
        updated_at: 1,
    } as unknown as TrackerItem;
    const state = {
        ...client.getSnapshot(),
        projectShareEnabled: false,
        inboxItems: [offer],
        trackerView: { open: true, view: "inbox" as const },
    };
    act(() => root.render(<ForYouMount client={client} state={state} />));
    expect(container.querySelector(".mn_FyRow_title")?.textContent).toBe(headline);
    expect(container.querySelector(".mn_FyRow_whole")).not.toBeNull();
    const labels = [...container.querySelectorAll(".mn_FyRow button")].map((button) => button.textContent);
    expect(labels).toContain("Decline");
    expect(labels).not.toContain("Accept");
    expect(container.textContent).toContain("Sharing whole projects is off");
});
