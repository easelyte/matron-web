/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { getLook, reloadLooks, setAllLooks, setLook } from "../look";
import { DoneTimeline } from "../new/mission/MissionBrief";
import {
    claudeNow,
    decisionWords,
    doneRows,
    dueLabel,
    fixedWhen,
    missionActivity,
    missionHealth,
    prLinks,
    splitStatus,
    timelineWhen,
    withoutPrUrls,
} from "../new/mission/model";
import { MissionScreen, type MissionScreenProps } from "../new/mission/MissionScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, Milestone, MissionDetail, TrackerItem } from "../types";
import { trackerItem, trackerMission, trackerMissionDetail, trackerProject } from "./tracker-fixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A Thursday, midday local time.
const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();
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
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    reloadLooks({ fresh: true });
});

function detail(mission: Partial<MissionDetail["mission"]> = {}, over: Partial<MissionDetail> = {}): MissionDetail {
    return trackerMissionDetail({
        mission: trackerMission({
            num: 2188,
            title: "Fix hidden-tab battery drain",
            status: "The backoff is merged.\n\nHidden tabs poll once a minute. One animation still fires.",
            status_by: "agent",
            status_updated_at: NOW - 12 * MIN,
            last_activity_at: NOW - 100 * MIN,
            needs_you: 1,
            ...mission,
        }),
        conversations: [
            { id: "c1", title: "[ab] Battery drain", auto_title: "Hidden-tab trace", state: "running", box: "box-a" },
            { id: "c2", title: "[cd] Battery drain", state: "done", box: "box-b" },
        ],
        ...over,
    });
}

function render(props: Partial<MissionScreenProps> = {}): void {
    const full: MissionScreenProps = {
        detail: detail(),
        project: { num: 7, title: "Reliability" },
        now: NOW,
        layout: "brief",
        onBack: jest.fn(),
        onOpenItem: jest.fn(),
        onOpenConversation: jest.fn(),
        onJump: jest.fn(),
        ...props,
    };
    act(() => root.render(<MissionScreen {...full} />));
}

const one = (selector: string): Element | null => container.querySelector(selector);

describe("brief model", () => {
    it("splits the status into the lead and the rest", () => {
        expect(splitStatus("One.\n\nTwo.\n \nThree.")).toEqual({ lead: "One.", rest: "Two.\n \nThree." });
        expect(splitStatus("Only a lead.\nStill the lead.")).toEqual({
            lead: "Only a lead.\nStill the lead.",
            rest: null,
        });
        expect(splitStatus("One.\r\n\r\nTwo.")).toEqual({ lead: "One.", rest: "Two." });
        // A status that defines references stays whole: either half could need them.
        const linked = "See [trace][t].\n\nThen more.\n\n[t]: https://a.example";
        expect(splitStatus(linked)).toEqual({ lead: null, rest: linked });
        expect(splitStatus("See note[^n].\n\nMore.\n\n[^n]: A note.")).toMatchObject({ lead: null });
        expect(splitStatus("    code first\n\nThen.")).toEqual({ lead: null, rest: "    code first\n\nThen." });
        // A blank line inside a fence stays in one half; a status that opens with a list has no lead.
        const fenced = "Lead.\n\n```\na\n\nb\n```\n\nAfter.";
        expect(splitStatus(fenced)).toEqual({ lead: "Lead.", rest: "```\na\n\nb\n```\n\nAfter." });
        expect(splitStatus("- one\n- two\n\nThen.")).toEqual({ lead: null, rest: "- one\n- two\n\nThen." });
        expect(splitStatus("  \n\n ")).toBeNull();
        expect(splitStatus(null)).toBeNull();
    });

    it("reads the activity from the rollup, else from the chats, and none when closed", () => {
        const running = [{ state: "running" }];
        expect(missionActivity({ state: "open", activity: "quiet" }, running)).toBe("quiet");
        expect(missionActivity({ state: "open", activity: "unknown" }, running)).toBe("running");
        expect(missionActivity({ state: "open" }, [{ state: "waiting" }, { state: "done" }])).toBe("waiting");
        expect(missionActivity({ state: "open" }, [{ state: "done" }])).toBe("idle");
        expect(missionActivity({ state: "closed", activity: "running" }, running)).toBeNull();
    });

    it("gives fixed times, never a running age", () => {
        expect(fixedWhen(NOW - 100 * MIN, NOW)).toMatch(/^10:20/);
        expect(fixedWhen(NOW - 24 * 60 * MIN, NOW)).toBe("Yesterday");
        expect(fixedWhen(NOW - 3 * 24 * 60 * MIN, NOW)).toBe("Mon");
        expect(fixedWhen(NOW - 30 * 24 * 60 * MIN, NOW)).toBe("Dec 16");
        expect(fixedWhen(null, NOW)).toBe("");
    });

    it("words Claude now for each activity", () => {
        expect(claudeNow(detail(), NOW)).toEqual({
            activity: "running",
            doing: "working in Hidden-tab trace",
            since: expect.stringMatching(/^last active 10:20/),
            updated: "updated 12m ago",
        });
        const waiting = detail({ activity: "waiting" });
        expect(claudeNow(waiting, NOW)).toMatchObject({
            doing: "waiting on you",
            since: expect.stringMatching(/^last active/),
        });
        expect(claudeNow(detail({ activity: "waiting", needs_you: 0 }), NOW)?.doing).toBe("waiting for a reply");
        expect(claudeNow(detail({ activity: "idle", status: null, last_activity_at: null }), NOW)).toEqual({
            activity: "idle",
            doing: "idle",
            since: null,
            updated: null,
        });
        expect(claudeNow(detail({ state: "closed" }), NOW)).toBeNull();
    });

    it("reads health and due only when the journal sends known values", () => {
        expect(missionHealth({ health: "risk" })).toBe("risk");
        expect(missionHealth({ health: "great" as never })).toBeNull();
        expect(missionHealth({})).toBeNull();
        expect(dueLabel("2026-01-22")).toBe("Due Jan 22");
        expect(dueLabel("soon")).toBeNull();
        expect(dueLabel(null)).toBeNull();
    });
});

describe("MissionScreen, brief layout", () => {
    it("leads with where it stands in place of the Status card", () => {
        render();
        expect(one(".mn_MissionHost")!.getAttribute("data-layout")).toBe("brief");
        expect(one(".mn_StatusCard")).toBeNull();
        expect(one(".mn_BriefLead_big")!.textContent).toBe("The backoff is merged.");
        expect(one(".mn_BriefLead_para")!.textContent).toBe(
            "Hidden tabs poll once a minute. One animation still fires.",
        );
        expect(one(".mn_BriefNow")!.textContent).toMatch(
            /^Claude now: working in Hidden-tab trace· last active 10:20.*· updated 12m ago$/,
        );
        expect(one(".mn_BriefNow")!.getAttribute("data-activity")).toBe("running");
    });

    it("drops the number and the needs-you pill from the head, and draws no marks without data", () => {
        render();
        expect(one(".mn_PageTitle")!.textContent).toBe("Fix hidden-tab battery drain");
        expect(one(".mn_MissionNum")).toBeNull();
        expect(one(".mn_NeedPill")).toBeNull();
        expect(one(".mn_BriefMarks")).toBeNull();
        // The Board tab stays.
        expect([...container.querySelectorAll(".mn_Seg_item")].map((el) => el.textContent)).toEqual([
            "Overview",
            "Board",
        ]);
    });

    it("shows the health dot and the quiet due date when the mission has them", () => {
        render({ detail: detail({ health: "off", due: "2026-01-22" }) });
        expect(one(".mn_BriefHealth")!.getAttribute("data-health")).toBe("off");
        expect(one(".mn_BriefHealth")!.textContent).toBe("Off track");
        expect(one(".mn_BriefDue")!.textContent).toBe("Due Jan 22");
        render({ detail: detail({ due: "2026-01-22" }) });
        expect(one(".mn_BriefHealth")).toBeNull();
        expect(one(".mn_BriefDue")).not.toBeNull();
    });

    it("says there is no status yet, and has no Claude now line once closed", () => {
        render({ detail: detail({ status: null, state: "closed", close_summary: "Shipped." }) });
        expect(one(".mn_BriefLead_empty")!.textContent).toBe("No status yet.");
        expect(one(".mn_BriefNow")).toBeNull();
        expect(one(".mn_ClosedCard")).not.toBeNull();
    });

    it("keeps the cards layout unchanged by default", () => {
        render({ layout: undefined });
        expect(one(".mn_MissionHost")!.hasAttribute("data-layout")).toBe(false);
        expect(one(".mn_StatusCard")).not.toBeNull();
        expect(one(".mn_BriefLead")).toBeNull();
        expect(one(".mn_MissionNum")!.textContent).toBe("#2188");
    });

    it("sets the brief in the five roles and their gaps, with no 11 (brief.pcss)", () => {
        const css = readFileSync("src/journal/new/mission/brief.pcss", "utf8");
        expect(css).not.toMatch(/--matron-type-(label|title|page|item-title)\b/);
        for (const role of ["bar", "row-title", "body", "meta"]) expect(css).toContain(`--matron-type-${role})`);
    });
});

describe("look.mission=next", () => {
    it("is a value only the staged mission page takes", () => {
        window.history.replaceState(null, "", "/?look.mission=next&look.chats=next");
        reloadLooks({ fresh: true });
        expect(getLook("mission")).toBe("next");
        expect(getLook("chats")).toBe("current");
        setLook("chats", "next");
        expect(getLook("chats")).toBe("current");
        setAllLooks("new");
        expect(getLook("mission")).toBe("new");
    });

    it("mounts the new mission page in its brief layout", () => {
        setLook("mission", "next");
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: [],
            missions: [],
            projects: [trackerProject({ id: "pj_1", num: 7, title: "Reliability" })],
            trackerView: { open: true, view: "missions", selectedMissionId: 2188 },
            trackerMission: detail({ project_id: "pj_1", project_num: 7 }),
        } as ClientState;
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMission").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadProjects").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        expect(one(".mj_TrackerPane_body")!.getAttribute("data-look")).toBe("new");
        expect(one(".mj_TrackerPane")!.getAttribute("data-head")).toBe("page");
        expect(one(".mn_MissionHost")!.getAttribute("data-layout")).toBe("brief");
    });
});

function milestone(over: Partial<Milestone> = {}): Milestone {
    return {
        id: `ml_${over.num ?? 1}`,
        mission_id: "ms_1",
        num: 1,
        kind: "progress",
        title: "Poll backoff merged",
        body: "Hidden tabs poll once a minute. https://github.com/example/app/pull/405",
        convo_id: "c1",
        seq: 10,
        device_id: 1,
        created_by: "agent",
        created_at: NOW - 30 * MIN,
        ...over,
    };
}

function decision(over: Partial<TrackerItem> = {}): TrackerItem {
    return trackerItem({
        id: "it_9",
        num: 9,
        kind: "decision",
        state: "closed",
        resolution: "decided",
        title: "Keep the heartbeat",
        chosen_action: "Timers only",
        closed_at: NOW - 26 * 60 * MIN,
        ...over,
    });
}

describe("Done so far", () => {
    it("finds pull requests once each and drops their addresses from the sub-line", () => {
        expect(
            prLinks(
                "Merged https://github.com/example/app/pull/405 and https://github.com/example/app/pull/405.",
                "See https://github.com/example/web/pull/7/files",
            ),
        ).toEqual([
            { url: "https://github.com/example/app/pull/405", repo: "example/app", num: 405 },
            { url: "https://github.com/example/web/pull/7/files", repo: "example/web", num: 7 },
        ]);
        expect(prLinks("See https://github.com/example/app/pull/42#issuecomment-1.")).toEqual([
            { url: "https://github.com/example/app/pull/42#issuecomment-1", repo: "example/app", num: 42 },
        ]);
        expect(withoutPrUrls("See https://github.com/example/app/pull/42#issuecomment-1.")).toBe("See.");
        expect(prLinks("**https://github.com/example/app/pull/42/files**")[0].url).toBe(
            "https://github.com/example/app/pull/42/files",
        );
        expect(prLinks("`https://github.com/example/app/pull/42/files`")[0].url).toBe(
            "https://github.com/example/app/pull/42/files",
        );
        expect(prLinks("https://github.com/example/app/pull/12")).toEqual([
            { url: "https://github.com/example/app/pull/12", repo: "example/app", num: 12 },
        ]);
        expect(withoutPrUrls("Hidden tabs poll once a minute. https://github.com/example/app/pull/405")).toBe(
            "Hidden tabs poll once a minute.",
        );
    });

    it("merges milestones and closed decisions newest first, without cancelled ones or other kinds", () => {
        const rows = doneRows(
            [milestone({ num: 1, created_at: NOW - 60 * MIN }), milestone({ num: 2, created_at: NOW - 10 * MIN })],
            [
                decision(),
                decision({ id: "it_10", num: 10, resolution: "cancelled" }),
                decision({ id: "it_11", num: 11, kind: "task" }),
                decision({ id: "it_12", num: 12, state: "open", closed_at: null }),
            ],
            false,
        );
        expect(rows.map((row) => (row.kind === "decision" ? `d${row.item.num}` : `m${row.milestone.num}`))).toEqual([
            "m2",
            "m1",
            "d9",
        ]);
        expect(rows[0].prs).toHaveLength(1);
        const inputs = doneRows([milestone({ kind: "user_input" }), milestone({ num: 2 })], [decision()], true);
        expect(inputs.map((row) => row.kind)).toEqual(["milestone"]);
    });

    it("words a decision and its date", () => {
        expect(decisionWords(decision())).toEqual({
            title: "Decided: Keep the heartbeat",
            by: "You chose Timers only",
        });
        expect(decisionWords(decision({ resolution: "reversed", chosen_action: null }))).toEqual({
            title: "Reversed: Keep the heartbeat",
            by: null,
        });
        expect(
            decisionWords(decision({ multi_select: true, chosen_action: "Docs", chosen_actions: ["Docs", "Billing"] }))
                .by,
        ).toBe("You chose Docs, Billing");
        expect(timelineWhen(NOW - 30 * MIN, NOW)).toMatch(/^Today 11:30/);
        expect(timelineWhen(NOW - 26 * 60 * MIN, NOW)).toBe("Yesterday");
    });

    it("draws the rows, jumps to a milestone's chat, opens a decision, and pages five at a time", () => {
        const onJump = jest.fn();
        const onOpenItem = jest.fn();
        const many = Array.from({ length: 6 }, (_, i) =>
            milestone({ id: `ml_${i}`, num: i + 1, created_at: NOW - (i + 1) * MIN, body: "" }),
        );
        act(() =>
            root.render(
                <DoneTimeline
                    milestones={many}
                    closed={[decision()]}
                    now={NOW}
                    onJump={onJump}
                    onOpenItem={onOpenItem}
                />,
            ),
        );
        expect(container.querySelectorAll(".mn_DoneRow")).toHaveLength(5);
        act(() => (container.querySelector(".mn_DoneRow_open") as HTMLElement).click());
        expect(onJump).toHaveBeenCalledWith(many[0]);
        act(() => (container.querySelector(".mn_BriefMore") as HTMLElement).click());
        expect(container.querySelectorAll(".mn_DoneRow")).toHaveLength(7);
        const row = container.querySelector('.mn_DoneRow[data-kind="decision"]')!;
        expect(row.textContent).toContain("Decided: Keep the heartbeat");
        act(() => (row.querySelector(".mn_DoneRow_open") as HTMLElement).click());
        expect(onOpenItem).toHaveBeenCalledWith(9);
    });

    it("shows a pull request as one link line, outside the row's button", () => {
        act(() =>
            root.render(
                <DoneTimeline
                    milestones={[milestone()]}
                    closed={null}
                    now={NOW}
                    onJump={jest.fn()}
                    onOpenItem={jest.fn()}
                />,
            ),
        );
        const pr = container.querySelector<HTMLAnchorElement>(".mn_DonePr")!;
        expect(pr.href).toBe("https://github.com/example/app/pull/405");
        expect(pr.textContent).toBe("PR #405example/app");
        expect(pr.closest("button")).toBeNull();
        expect(container.querySelector(".mn_DoneRow_sub")!.textContent).toBe("Hidden tabs poll once a minute.");
    });

    it("filters to your inputs, and says when there is nothing", () => {
        act(() =>
            root.render(
                <DoneTimeline
                    milestones={[milestone({ kind: "user_input", title: "You: timers only" }), milestone({ num: 2 })]}
                    closed={[decision()]}
                    now={NOW}
                    onJump={jest.fn()}
                    onOpenItem={jest.fn()}
                />,
            ),
        );
        act(() => (container.querySelector('[role="switch"]') as HTMLElement).click());
        expect([...container.querySelectorAll(".mn_DoneRow_title")].map((el) => el.textContent)).toEqual([
            "You: timers only",
        ]);
        act(() =>
            root.render(
                <DoneTimeline
                    key="fresh"
                    milestones={[]}
                    closed={[]}
                    now={NOW}
                    onJump={jest.fn()}
                    onOpenItem={jest.fn()}
                />,
            ),
        );
        expect(container.querySelector(".mn_BriefEmpty")!.textContent).toBe("Nothing done yet.");
    });

    it("reads the closed decisions once on open in the brief, in place of the Milestones card", async () => {
        const loadClosedItems = jest.fn().mockResolvedValue({ items: [decision()], cursor: null });
        render({ detail: detail({}, { milestones: [milestone()] }), loadClosedItems });
        await act(async () => undefined);
        expect(loadClosedItems).toHaveBeenCalledTimes(1);
        expect(loadClosedItems).toHaveBeenCalledWith(null);
        expect(container.querySelector(".mn_MilestonesCard")).toBeNull();
        expect(container.querySelector('.mn_DoneRow[data-kind="decision"]')).not.toBeNull();
        // The Board's Done column reuses the same read.
        act(() => (container.querySelectorAll(".mn_Seg_item")[1] as HTMLElement).click());
        await act(async () => undefined);
        expect(loadClosedItems).toHaveBeenCalledTimes(1);
    });

    it("offers earlier decisions and a retry, and reads them again when an item closes", async () => {
        const loadClosedItems = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({ items: [decision()], cursor: "next" })
            .mockResolvedValueOnce({ items: [decision({ id: "it_8", num: 8, title: "Older" })], cursor: null })
            .mockResolvedValue({ items: [decision()], cursor: null });
        const items = [
            {
                id: "it_1",
                num: 1,
                kind: "question" as const,
                state: "open" as const,
                awaiting: "user" as const,
                title: "Q",
                origin_convo_id: "c1",
                updated_at: NOW,
            },
        ];
        render({ detail: detail({}, { milestones: [], items }), loadClosedItems });
        await act(async () => undefined);
        expect(container.querySelector(".mn_DoneDecisions")!.textContent).toBe(
            "Couldn't load the decisions. Try again",
        );
        act(() => (container.querySelector(".mn_DoneDecisions button") as HTMLElement).click());
        await act(async () => undefined);
        expect(loadClosedItems).toHaveBeenLastCalledWith(null);
        act(() => (container.querySelector(".mn_DoneDecisions button") as HTMLElement).click());
        await act(async () => undefined);
        expect(loadClosedItems).toHaveBeenLastCalledWith("next");
        expect(container.querySelectorAll('.mn_DoneRow[data-kind="decision"]')).toHaveLength(2);
        expect(container.querySelector(".mn_DoneDecisions")).toBeNull();
        render({ detail: detail({}, { milestones: [], items: [] }), loadClosedItems });
        await act(async () => undefined);
        expect(loadClosedItems).toHaveBeenCalledTimes(4);
        expect(loadClosedItems).toHaveBeenLastCalledWith(null);
    });
});
