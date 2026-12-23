/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import * as clipboard from "../clipboard";
import { MissionMount } from "../new/mission/MissionMount";
import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import {
    boardColumns,
    closeQuestion,
    conversationGroups,
    convoDot,
    missionLink,
    shortAge,
    shownMilestones,
} from "../new/mission/model";
import { ShellHistoryContext, TrackerHeadHost } from "../new/shell/HistoryArrows";
import { MissionScreen, type MissionScreenProps } from "../new/mission/MissionScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, Milestone, MissionDetail, MissionItemRef, TrackerItem } from "../types";
import { trackerItem, trackerMission, trackerMissionDetail, trackerProject } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const MIN = 60_000;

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

function milestone(over: Partial<Milestone> = {}): Milestone {
    return {
        id: `ml_${over.num ?? 1}`,
        mission_id: "ms_1",
        num: 1,
        kind: "progress",
        title: "Poll backoff merged",
        body: "Hidden tabs poll once a minute.",
        convo_id: "c1",
        seq: 10,
        device_id: 1,
        created_by: "agent",
        created_at: NOW - 7 * 60 * MIN,
        ...over,
    };
}

function itemRef(over: Partial<MissionItemRef> = {}): MissionItemRef {
    return {
        id: `it_${over.num ?? 1}`,
        num: 1,
        kind: "question",
        state: "open",
        awaiting: "user",
        title: "Pause the heartbeat in hidden tabs too?",
        origin_convo_id: "c1",
        updated_at: NOW - 60 * MIN,
        ...over,
    };
}

function detail(over: Partial<MissionDetail> = {}): MissionDetail {
    return trackerMissionDetail({
        mission: trackerMission({
            num: 2188,
            title: "Fix hidden-tab battery drain",
            status: "The poll loop backs off while the tab is hidden.",
            status_by: "agent",
            status_updated_at: NOW - 12 * MIN,
            project_id: "pj_1",
            project_num: 7,
            open_items: 3,
        }),
        milestones: [
            milestone({ num: 11, title: "Trace shows 12 wakeups a minute", created_at: NOW - 9 * 60 * MIN }),
            milestone({ num: 12, title: "Poll backoff merged", created_at: NOW - 7 * 60 * MIN }),
            milestone({
                num: 13,
                kind: "user_input",
                title: "You: external group after Monday",
                body: "",
                created_at: NOW - 16 * MIN,
            }),
        ],
        items: [
            itemRef({ num: 101 }),
            itemRef({ num: 102, kind: "task", awaiting: "agent", title: "Stop the spinner animation" }),
            itemRef({ num: 103, kind: "decision", awaiting: "user", title: "Keep the queue on disk" }),
        ],
        conversations: [
            { id: "c1", title: "[ab] Battery drain", auto_title: "Hidden-tab trace", state: "running", box: "box-a" },
            { id: "c2", title: "[cd] Battery drain", state: "done", box: "box-b" },
        ],
        ...over,
    });
}

function render(props: Partial<MissionScreenProps> = {}): MissionScreenProps {
    const full: MissionScreenProps = {
        detail: detail(),
        project: { num: 7, title: "Reliability" },
        now: NOW,
        onBack: jest.fn(),
        onOpenProject: jest.fn(),
        onOpenItem: jest.fn(),
        onOpenConversation: jest.fn(),
        onJump: jest.fn(),
        ...props,
    };
    act(() => root.render(<MissionScreen {...full} />));
    return full;
}

it("carries the installed window's Back and Forward in its head on a phone", () => {
    const controls = { canBack: true, canForward: false, back: jest.fn(), forward: jest.fn() };
    const props: MissionScreenProps = {
        detail: detail(),
        project: { num: 7, title: "Reliability" },
        now: NOW,
        onBack: jest.fn(),
        onOpenProject: jest.fn(),
        onOpenItem: jest.fn(),
        onOpenConversation: jest.fn(),
        onJump: jest.fn(),
    };
    act(() =>
        root.render(
            <ShellHistoryContext.Provider value={{ controls, slot: "tracker", phone: true }}>
                <TrackerHeadHost>
                    <MissionScreen {...props} />
                </TrackerHeadHost>
            </ShellHistoryContext.Provider>,
        ),
    );
    expect(document.querySelector(".mn_PageHead .mn_ShellHistory")).not.toBeNull();
});

const text = (selector: string): string[] => [...document.querySelectorAll(selector)].map((el) => el.textContent ?? "");

function click(el: Element | null): void {
    expect(el).not.toBeNull();
    act(() => (el as HTMLElement).click());
}

function button(label: string): HTMLButtonElement {
    return [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;
}

function expectBusySheet(): void {
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(button("Cancel").disabled).toBe(true);
    click(button("Cancel"));
    click(dialog.querySelector(".mn_Sheet_close"));
    act(() => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    act(() => dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
}

describe("mission model", () => {
    it("splits conversations into on it now and earlier", () => {
        const groups = conversationGroups([
            { state: "running" },
            { state: "done" },
            { state: "waiting" },
            { state: "" },
        ]);
        expect(groups.now).toHaveLength(2);
        expect(groups.earlier).toHaveLength(2);
        expect(convoDot({ state: "waiting" })).toBe("waiting");
        expect(convoDot({ state: "running" })).toBe("running");
        expect(convoDot({ state: "done" })).toBe("idle");
    });

    it("orders milestones newest first and filters to the user's inputs", () => {
        const list = detail().milestones;
        expect(shownMilestones(list, false).map((m) => m.num)).toEqual([13, 12, 11]);
        expect(shownMilestones(list, true).map((m) => m.num)).toEqual([13]);
    });

    it("gives short ages", () => {
        expect(shortAge(NOW - 10_000, NOW)).toBe("now");
        expect(shortAge(NOW - 16 * MIN, NOW)).toBe("16m");
        expect(shortAge(NOW - 7 * 60 * MIN, NOW)).toBe("7h");
        expect(shortAge(NOW - 3 * 24 * 60 * MIN, NOW)).toBe("3d");
        expect(shortAge(NOW - 21 * 24 * 60 * MIN, NOW)).toBe("3w");
        expect(shortAge(null, NOW)).toBe("");
    });

    it("splits open items by who has them and skips closed ones", () => {
        const columns = boardColumns([
            itemRef({ num: 1 }),
            itemRef({ num: 2, awaiting: "agent" }),
            itemRef({ num: 3, awaiting: null }),
            itemRef({ num: 4, state: "closed" }),
        ]);
        expect(columns.needsYou.map((i) => i.num)).toEqual([1]);
        expect(columns.withAgent.map((i) => i.num)).toEqual([2, 3]);
    });

    it("words the close question and the link", () => {
        expect(closeQuestion(0)).toBe("Close this mission?");
        expect(closeQuestion(1)).toBe("Close with 1 item still open?");
        expect(closeQuestion(3)).toBe("Close with 3 items still open?");
        expect(missionLink("https://example.com/", "alice", 12)).toBe("https://example.com/u/alice/12");
    });
});

describe("MissionScreen", () => {
    it("uses the two-column page layout starting at 1000px", () => {
        const css = readFileSync("src/journal/new/page/page.pcss", "utf8");
        expect(css).toMatch(/@container page \(min-width: 1000px\)/);
    });

    it("shows the head: project, number, needs-you count and the title", () => {
        render();
        expect(text(".mn_ProjectChip")).toEqual(["Reliability"]);
        expect(text(".mn_PageHead .mn_Num")).toEqual(["#2188"]);
        expect(text(".mn_NeedPill")).toEqual(["Needs you · 2"]);
        expect(text(".mn_PageTitle")).toEqual(["Fix hidden-tab battery drain"]);
        expect(document.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe("Overview");
    });

    it("lays the head out as one row: Back, the number before the title, then the switch", () => {
        render();
        const header = document.querySelector(".mn_PageHead")!;
        const classes = [...header.children].map((el) => el.className.split(" ").pop()!);
        expect(classes.indexOf("mn_Back")).toBeLessThan(classes.indexOf("mn_MissionNum"));
        expect(classes.indexOf("mn_MissionNum")).toBeLessThan(classes.indexOf("mn_Heading"));
        expect(classes.indexOf("mn_Heading")).toBeLessThan(classes.indexOf("mn_NeedPill"));
        expect(classes.indexOf("mn_NeedPill")).toBeLessThan(classes.indexOf("mn_Seg"));
        expect(header.querySelector(".mn_Back .mn_Back_label")!.textContent).toBe("Back");
    });

    it("puts the project breadcrumb above the title and keeps only the number and Needs you in the meta", () => {
        const props = render();
        const crumb = document.querySelector<HTMLButtonElement>(".mn_Heading > .mn_MissionCrumb")!;
        expect(crumb.nextElementSibling!.className).toContain("mn_Break_crumb");
        expect(crumb.getAttribute("aria-label")).toBe("Open project Reliability");
        expect(crumb.textContent).toBe("Reliability");
        expect(document.querySelectorAll(".mn_ProjectChip")).toHaveLength(1);
        expect(document.querySelector(".mn_PageHead > .mn_Sep")).toBeNull();
        click(crumb);
        expect(props.onOpenProject).toHaveBeenCalledWith(7);
    });

    it("shows no breadcrumb for a mission without a project", () => {
        render({ project: null });
        expect(document.querySelector(".mn_MissionCrumb")).toBeNull();
        expect(document.querySelector(".mn_Break_crumb")).toBeNull();
        expect(document.querySelector(".mn_MissionHost")!.hasAttribute("data-crumb")).toBe(false);
        expect(text(".mn_PageTitle")).toEqual(["Fix hidden-tab battery drain"]);
    });

    it("hides Back where the Projects column shows, and puts Chats before Needs you on a phone", () => {
        const css = readFileSync("src/journal/new/mission/mission.pcss", "utf8");
        expect(css).toMatch(/\[data-side="on"\] \.mn_MissionHost \.mn_Back/);
        expect(css).toMatch(/@container page \(max-width: 599px\)[^}]*\.mn_ChatsCard \{\s*order: 1;/);
    });

    it("shows the status card with its byline, or says there is none", () => {
        render();
        const status = document.querySelector(".mn_StatusCard")!;
        expect(status.querySelector(".mn_Card_by")!.textContent).toBe("Updated 12m ago by an agent");
        expect(status.textContent).toContain("The poll loop backs off while the tab is hidden.");
        act(() => root.unmount());
        root = createRoot(container);
        render({ detail: detail({ mission: trackerMission({ status: null }) }) });
        expect(document.querySelector(".mn_StatusCard")!.textContent).toContain("No status yet.");
    });

    it("groups chats and opens one on tap", () => {
        const props = render();
        const chats = document.querySelector(".mn_ChatsCard")!;
        expect(text(".mn_ChatsCard .mn_Section")).toEqual(["On it now", "Earlier"]);
        expect([...chats.querySelectorAll(".mn_ConvoRow_title")].map((el) => el.textContent)).toEqual([
            "Hidden-tab trace",
            "Battery drain",
        ]);
        expect(chats.querySelector(".mn_ConvoRow_meta")!.textContent).toBe("box-a · running");
        click(chats.querySelector(".mn_ConvoRow"));
        expect(props.onOpenConversation).toHaveBeenCalledWith("c1");
    });

    it("lists milestones newest first, filters to your inputs, and jumps on tap", () => {
        const props = render();
        expect(text(".mn_MilestoneRow_title")).toEqual([
            "You: external group after Monday",
            "Poll backoff merged",
            "Trace shows 12 wakeups a minute",
        ]);
        expect(text(".mn_MilestoneRow_age")).toEqual(["16m", "7h", "9h"]);
        click(document.querySelector('.mn_MilestonesCard [role="switch"]'));
        expect(text(".mn_MilestoneRow_title")).toEqual(["You: external group after Monday"]);
        click(document.querySelector(".mn_MilestoneRow"));
        expect(props.onJump).toHaveBeenCalledWith(expect.objectContaining({ num: 13 }));
    });

    it("keeps the inputs switch available when the last input disappears", () => {
        render();
        click(document.querySelector('[role="switch"]'));
        render({ detail: detail({ milestones: [milestone()] }) });
        click(document.querySelector('[role="switch"]'));
        expect(text(".mn_MilestoneRow_title")).toEqual(["Poll backoff merged"]);
        expect(document.querySelector('[role="switch"]')).toBeNull();
    });

    it("shows a milestone empty state with its flag", () => {
        render({ detail: detail({ milestones: [] }) });
        expect(text(".mn_MilestonesCard .mn_ScreenEmpty > span")).toEqual(["No milestones yet."]);
        expect(document.querySelector(".mn_MilestonesCard .mn_ScreenEmpty > svg")).not.toBeNull();
        expect(text(".mn_MilestonesCard .mn_Card_count")).toEqual([]);
    });

    it("pages milestones five at a time", () => {
        const many = Array.from({ length: 7 }, (_, i) => milestone({ num: i + 1, created_at: NOW - i * MIN }));
        render({ detail: detail({ milestones: many }) });
        expect(document.querySelectorAll(".mn_MilestoneRow")).toHaveLength(5);
        click(
            [...document.querySelectorAll(".mn_MilestonesCard .mn_TextButton")].find(
                (b) => b.textContent === "Show more (2)",
            )!,
        );
        expect(document.querySelectorAll(".mn_MilestoneRow")).toHaveLength(7);
        expect(text(".mn_MilestonesCard .mn_TextButton")).toEqual(["Show less"]);
    });

    it("uses a plain Needs you card without a count when nothing waits", () => {
        render({ detail: detail({ items: [] }) });
        expect(document.querySelector(".mn_NeedsCard")!.classList.contains("mn_Card_need")).toBe(false);
        expect(text(".mn_NeedsCard .mn_Card_count")).toEqual([]);
    });

    it("splits items into Needs you and the open tasks, and opens one on tap", () => {
        const props = render();
        expect(document.querySelector(".mn_NeedsCard")!.classList.contains("mn_Card_need")).toBe(true);
        expect(text(".mn_NeedsCard .mn_Card_count")).toEqual(["2"]);
        expect(text(".mn_NeedsCard .mn_Num")).toEqual(["#101", "#103"]);
        expect(text(".mn_NeedsCard .mn_NeedRow_age")).toEqual(["1h", "1h"]);
        expect(text(".mn_TasksCard .mn_MiniRow_text")).toEqual(["#102 Stop the spinner animation"]);
        click(document.querySelector(".mn_TasksCard .mn_MiniRow"));
        expect(props.onOpenItem).toHaveBeenCalledWith(102);
    });

    it("renders the same Needs you and open task rows when the items have images", () => {
        const client = new MatronJournalClient();
        const plain = detail();
        const withImages = {
            ...plain,
            items: plain.items.map((item) => ({
                ...item,
                has_image: true,
                attachments: [{ blob_ref: "image", mime: "image/png", name: "photo.png", size: 42 }],
            })),
        };
        const mount = (shown: MissionDetail): void => {
            act(() => root.render(<MissionMount client={client} detail={shown} onBack={jest.fn()} />));
        };
        const itemRows = () => [...container.querySelectorAll(".mn_NeedsCard .mn_NeedRow, .mn_TasksCard .mn_MiniRow")];
        mount(plain);
        const plainRows = itemRows().map((row) => row.cloneNode(true));
        expect(plainRows).toHaveLength(3);
        mount(withImages);
        expect(itemRows()).toHaveLength(plainRows.length);
        for (const [index, row] of itemRows().entries()) {
            expect(row.isEqualNode(plainRows[index])).toBe(true);
            expect(row.querySelector(".mj_TrackerItemRow_thumb, img")).toBeNull();
        }
    });

    it("goes back and opens the project from the meta line", () => {
        const props = render();
        click(document.querySelector(".mn_Back"));
        expect(props.onBack).toHaveBeenCalled();
        click(document.querySelector(".mn_MissionCrumb"));
        expect(props.onOpenProject).toHaveBeenCalledWith(7);
    });

    it("closes the mission with a summary, keeping it when the close fails", async () => {
        let finish!: (reason: string) => void;
        const onClose = jest
            .fn()
            .mockReturnValueOnce(
                new Promise<string>((resolve) => {
                    finish = resolve;
                }),
            )
            .mockResolvedValueOnce(null);
        render({ onClose });
        click(
            [...document.querySelectorAll(".mn_TasksCard .mn_PillButton")].find(
                (b) => b.textContent === "Close mission…",
            )!,
        );
        const dialog = document.querySelector('[role="dialog"]')!;
        expect(dialog.textContent).toContain("Close with 3 items still open?");
        const confirm = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Close mission")!;
        expect(confirm.disabled).toBe(true);
        const field = dialog.querySelector("textarea")!;
        act(() => {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
            setter.call(field, "Shipped the backoff.");
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        click(confirm);
        expectBusySheet();
        await act(async () => finish("Cannot close yet"));
        expect(onClose).toHaveBeenCalledWith("Shipped the backoff.");
        expect(document.querySelector('[role="alert"]')!.textContent).toContain("Cannot close yet");
        expect(document.querySelector("textarea")!.value).toBe("Shipped the backoff.");
        await act(async () =>
            [...document.querySelectorAll('[role="dialog"] button')]
                .find((b) => b.textContent === "Close mission")!
                .dispatchEvent(new MouseEvent("click", { bubbles: true })),
        );
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("moves the mission to another open project from the menu", async () => {
        let finish!: (reason: null) => void;
        const onMove = jest.fn().mockReturnValue(
            new Promise<null>((resolve) => {
                finish = resolve;
            }),
        );
        render({
            onClose: jest.fn(),
            onMove,
            onCopyLink: jest.fn(),
            moveTargets: [
                trackerProject({ id: "pj_1", title: "Reliability" }),
                trackerProject({ id: "pj_2", num: 8, title: "Visual refresh" }),
            ],
        });
        click(document.querySelector('[aria-label="Mission actions"]'));
        expect(text('[role="menuitem"]')).toEqual(["Close mission…", "Move to project…", "Copy link"]);
        click([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Move to project…")!);
        // The mission's own project is not a choice.
        expect(text(".mn_Choice_title")).toEqual(["Visual refresh"]);
        const confirm = button("Move");
        expect(confirm.disabled).toBe(true);
        click(document.querySelector(".mn_Choice"));
        expect(onMove).not.toHaveBeenCalled();
        expect(document.querySelector(".mn_Choice")!.getAttribute("aria-pressed")).toBe("true");
        expect(confirm.disabled).toBe(false);
        click(confirm);
        expectBusySheet();
        await act(async () => finish(null));
        expect(onMove).toHaveBeenCalledWith("pj_2");
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("offers no close or move on a closed mission, and shows how it closed", () => {
        render({
            detail: detail({
                mission: trackerMission({
                    state: "closed",
                    close_summary: "Done and shipped.",
                    handed_over: { to: "bob" },
                }),
            }),
            onClose: jest.fn(),
            onMove: jest.fn(),
            moveTargets: [trackerProject({ id: "pj_2" })],
        });
        expect(text(".mn_StateTag")).toEqual(["Handed to bob"]);
        expect(document.querySelector(".mn_ClosedCard")!.textContent).toContain("Done and shipped.");
        expect(text(".mn_MissionHost .mn_ScreenEmpty > span")).toContain("Closed");
        expect(document.querySelector(".mn_CardActions")).toBeNull();
        expect(document.querySelector('[aria-label="Mission actions"]')).toBeNull();
    });

    it("shows the board with the closed items loaded in the Done column", async () => {
        const closedItem: TrackerItem = trackerItem({
            num: 90,
            title: "Measure the wakeups",
            kind: "task",
            state: "closed",
            resolution: "done",
        });
        const loadClosedItems = jest.fn().mockResolvedValue({ items: [closedItem], cursor: null });
        render({ loadClosedItems });
        await act(async () =>
            [...document.querySelectorAll('[role="tab"]')]
                .find((b) => b.textContent === "Board")!
                .dispatchEvent(new MouseEvent("click", { bubbles: true })),
        );
        expect(text(".mn_BoardColumn .mn_Card_title")).toEqual(["Needs you", "With the agent", "Done"]);
        expect(loadClosedItems).toHaveBeenCalledWith(null);
        const done = document.querySelectorAll(".mn_BoardColumn")[2];
        expect(done.querySelector(".mn_MiniRow_text")!.textContent).toBe("#90 Measure the wakeups");
    });
    it("keeps the Done scan across tabs and guards and deduplicates pagination", async () => {
        const item = trackerItem({ id: "it_90", num: 90, state: "closed" });
        let finish!: (page: { items: TrackerItem[]; cursor: string | null }) => void;
        const loadClosedItems = jest
            .fn()
            .mockResolvedValueOnce({ items: [], cursor: "next" })
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    finish = resolve;
                }),
            )
            .mockResolvedValueOnce({ items: [item], cursor: null });
        render({ loadClosedItems });
        expect(loadClosedItems).not.toHaveBeenCalled();
        await act(async () => button("Board").click());
        expect(text(".mn_BoardColumn .mn_Empty")).toContain("None found yet.");
        click(button("Overview"));
        click(button("Board"));
        expect(loadClosedItems).toHaveBeenCalledTimes(1);
        const more = button("Show more");
        act(() => {
            more.click();
            more.click();
        });
        expect(loadClosedItems).toHaveBeenCalledTimes(2);
        expect(button("Loading…").disabled).toBe(true);
        click(button("Overview"));
        await act(async () => finish({ items: [item, item], cursor: "last" }));
        click(button("Board"));
        expect(loadClosedItems).toHaveBeenCalledTimes(2);
        expect(loadClosedItems).toHaveBeenLastCalledWith("next");
        await act(async () => button("Show more").click());
        expect(loadClosedItems).toHaveBeenLastCalledWith("last");
        expect(document.querySelectorAll(".mn_BoardColumn")[2].querySelectorAll(".mn_MiniRow")).toHaveLength(1);
    });

    it("shows copy feedback for success and failure", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(client, "getSnapshot").mockReturnValue({
            ...client.getSnapshot(),
            session: { serverUrl: "https://example.com", username: "alice" },
        } as ClientState);
        const copy = jest.spyOn(clipboard, "copyText").mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        try {
            act(() => root.render(<MissionMount client={client} detail={detail()} onBack={jest.fn()} />));
            for (const message of ["Link copied", "Couldn't copy link."]) {
                click(document.querySelector('[aria-label="Mission actions"]'));
                await act(async () => button("Copy link").click());
                expect(text(".mn_Toast_text")).toEqual([message]);
            }
        } finally {
            copy.mockRestore();
        }
    });
});

describe("TrackerPane with look.mission", () => {
    function renderPane(): void {
        const client = new MatronJournalClient();
        const shown = detail();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: [],
            missions: [],
            projects: [trackerProject({ id: "pj_1", num: 7, title: "Reliability" })],
            trackerView: { open: true, view: "missions", selectedMissionId: 2188 },
            trackerMission: shown,
        } as ClientState;
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMission").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadProjects").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
    }

    it("shows the current mission page by default", () => {
        renderPane();
        expect(container.querySelector(".mn_Page")).toBeNull();
        expect(container.querySelector(".mj_TrackerMissionHead")).not.toBeNull();
    });

    it("shows the new mission page when look.mission is new, and back when set to current", () => {
        setLook("mission", "new");
        renderPane();
        expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBe("new");
        // The page has its own head, so the tracker's title and tabs give way to it.
        expect(container.querySelector(".mj_TrackerPane")!.getAttribute("data-head")).toBe("page");
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("Fix hidden-tab battery drain");
        expect(container.querySelector(".mn_ProjectChip")!.textContent).toBe("Reliability");
        act(() => setLook("mission", "current"));
        expect(container.querySelector(".mn_Page")).toBeNull();
        expect(container.querySelector(".mj_TrackerPane_body")!.hasAttribute("data-look")).toBe(false);
        expect(container.querySelector(".mj_TrackerPane")!.hasAttribute("data-head")).toBe(false);
    });
});
