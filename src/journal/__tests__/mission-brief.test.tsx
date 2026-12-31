/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { getLook, lookStorageKey, reloadLooks } from "../look";
import { DoneTimeline } from "../new/mission/MissionBrief";
import { claudeNow, decisionWords, doneRows, missionActivity, trackSteps } from "../new/mission/model";
import {
    dueLabel,
    missionHealth,
    splitStatus,
    timelineWhen,
    withoutPrUrls,
    fixedWhen,
    prLinks,
} from "../new/page/brief-model";
import { waitingAsk } from "../new/page/waiting";
import { MissionMount } from "../new/mission/MissionMount";
import { MissionScreen, type MissionScreenProps } from "../new/mission/MissionScreen";
import type { ClientState, Milestone, MissionDetail, TrackerItem } from "../types";
import { trackerComment, trackerItem, trackerMission, trackerMissionDetail } from "./tracker-fixtures";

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
        onBack: jest.fn(),
        onOpenItem: jest.fn(),
        onOpenConversation: jest.fn(),
        onJump: jest.fn(),
        ...props,
    };
    act(() => root.render(<MissionScreen {...full} />));
}

const one = (selector: string): Element | null => container.querySelector(selector);

function openFacts(): void {
    act(() => (one('[aria-label="Mission actions"]') as HTMLButtonElement).click());
    const option = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
        (item) => item.textContent === "Health and due date…",
    );
    expect(option).toBeDefined();
    act(() => option!.click());
}

describe("mission facts", () => {
    it.each([
        ["On track", "on"],
        ["At risk", "risk"],
        ["Off track", "off"],
    ])("saves %s without sending the date", async (label, health) => {
        const save = jest.fn().mockResolvedValue(null);
        render({ detail: detail({ health: null, due: "2026-01-20" }), onEditFacts: save });
        openFacts();
        const dialog = document.querySelector('[role="dialog"]')!;
        act(() =>
            (
                [...dialog.querySelectorAll("label")].find((el) => el.textContent === label)!
                    .control as HTMLInputElement
            ).click(),
        );
        await act(async () => [...dialog.querySelectorAll("button")].find((el) => el.textContent === "Save")!.click());
        expect(save).toHaveBeenCalledWith({ health });
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("keeps a date draft after failure and can hand both values back", async () => {
        const save = jest.fn().mockResolvedValueOnce("Try again.").mockResolvedValue(null);
        render({
            detail: detail({ health: "on", health_by: "user", due: "2026-01-20", due_by: "user" }),
            onEditFacts: save,
        });
        openFacts();
        const dialog = document.querySelector('[role="dialog"]')!;
        const date = dialog.querySelector('input[type="date"]') as HTMLInputElement;
        const submit = [...dialog.querySelectorAll("button")].find((el) => el.textContent === "Save")!;
        expect(dialog.textContent!.match(/Set by you/g)).toHaveLength(2);
        expect(submit.disabled).toBe(true);
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, "2026-02-02");
            date.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => submit.click());
        expect(save).toHaveBeenLastCalledWith({ due: "2026-02-02" });
        expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Try again.");
        expect(date.value).toBe("2026-02-02");
        for (const field of ["health", "due date"]) {
            act(() =>
                (dialog.querySelector(`[aria-label="Let your agent decide ${field}"]`) as HTMLButtonElement).click(),
            );
        }
        await act(async () => submit.click());
        expect(save).toHaveBeenLastCalledWith({ health: null, due: null });
    });

    it.each([{}, { health: null, state: "closed" as const }])("omits editing for %j", (mission) => {
        render({ detail: detail(mission), onEditFacts: jest.fn(), onClose: jest.fn() });
        const menu = one('[aria-label="Mission actions"]') as HTMLButtonElement | null;
        act(() => menu?.click());
        expect(document.querySelector('[role="menu"]')?.textContent ?? "").not.toContain("Health and due date");
    });
});

describe("step track", () => {
    const plan = [
        { title: "Check the trace", due: "2026-01-16" },
        { title: "Roll out", due: "2026-01-23" },
    ];
    const milestone = (num: number): Milestone => ({
        id: `ml_${num}`,
        num,
        mission_id: "ms_sample",
        convo_id: "c1",
        seq: num,
        device_id: 1,
        kind: "progress",
        title: `Step ${num}`,
        body: "",
        created_by: "agent",
        created_at: NOW - num * MIN,
    });

    it("requires a nonempty plan on an open mission", () => {
        for (const mission of [{}, { plan: null }, { plan: [] }, { state: "closed" as const, plan }]) {
            expect(trackSteps(detail(mission), NOW)).toBeNull();
        }
    });

    it("allows all eight future steps without progress or waiting items", () => {
        const future = [...plan, ...Array.from({ length: 6 }, () => ({ title: "Review" }))];
        const steps = trackSteps(
            detail(
                {
                    plan: future,
                    activity: "idle",
                    body: "First line\nExtra detail.",
                    due: "2026-01-24",
                },
                { milestones: [], items: [] },
            ),
            NOW,
        );
        expect(steps).toMatchObject({
            done: [],
            doneCount: 0,
            current: "Idle",
            waiting: undefined,
            future: [
                { title: "Check the trace", day: "Fri" },
                { title: "Roll out", day: "Jan 23" },
                ...future.slice(2).map(({ title }) => ({ title, day: null })),
            ],
            end: { title: "First line", due: "Due Jan 24" },
        });
        expect(trackSteps(detail({ plan, body: "x".repeat(141) }), NOW)?.end.title).toBe("Done");
    });

    it("keeps the newest three progress milestones in chronological order", () => {
        const rows = [
            milestone(4),
            milestone(1),
            { ...milestone(5), kind: "user_input" as const },
            milestone(3),
            milestone(2),
        ];
        const steps = trackSteps(detail({ plan }, { milestones: rows }), NOW);
        expect(steps?.doneCount).toBe(4);
        expect(steps?.done.map(({ milestone, day }) => [milestone.num, day])).toEqual([
            [3, "Thu"],
            [2, "Thu"],
            [1, "Thu"],
        ]);
        // A weekday only names the last seven days; older steps show their date.
        const later = trackSteps(detail({ plan }, { milestones: rows }), NOW + 7 * 86_400_000);
        expect(later?.done.map(({ day }) => day)).toEqual(["Jan 15", "Jan 15", "Jan 15"]);
    });

    it("jumps to progress, opens the first waiting item, and takes the fold to the timeline", () => {
        const rows = [milestone(1), milestone(2), milestone(3), milestone(4)];
        const waiting = [
            trackerItem({ id: "it_first", num: 15, awaiting: "user", title: "Approve?" }),
            trackerItem({ id: "it_second", num: 16, awaiting: "user" }),
        ];
        const onJump = jest.fn();
        const onOpenItem = jest.fn();
        render({ detail: detail({ plan }, { milestones: rows, items: waiting }), onJump, onOpenItem });
        const track = one(".mn_Track")!;
        expect([...track.querySelectorAll("li")].at(-1)?.getAttribute("data-step")).toBe("end");
        const actions = [...track.querySelectorAll("button")];
        act(() => actions.find((button) => button.title === "Step 1")!.click());
        expect(onJump).toHaveBeenCalledWith(rows[0]);
        act(() => actions.find((button) => button.title === "Approve?")!.click());
        expect(onOpenItem).toHaveBeenCalledWith(15);
        act(() => actions.find((button) => button.title === "1 earlier")!.click());
        expect(document.activeElement).toBe(one(".mn_DoneSection"));
    });
});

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

    it("words the now line for each activity", () => {
        expect(claudeNow(detail(), NOW)).toEqual({
            activity: "running",
            convoId: "c1",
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
            /^Your agent now: working in Hidden-tab trace ·last active 10:20.* ·updated 12m ago$/,
        );
        expect(one(".mn_BriefNow")!.getAttribute("data-activity")).toBe("running");
    });

    it("names the running chat's agent on the now line where it is known", () => {
        const agentKind = jest.fn().mockReturnValue("codex");
        render({ agentKind });
        expect(agentKind).toHaveBeenCalledWith("c1");
        expect(one(".mn_BriefNow")!.textContent).toMatch(/^Codex now: working in/);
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

    it("sets the brief in the five roles and their gaps, with no 11 (brief.pcss)", () => {
        const css = ["mission", "page"]
            .map((dir) => readFileSync(`src/journal/new/${dir}/brief.pcss`, "utf8"))
            .join("\n");
        expect(css).not.toMatch(/--matron-type-(label|title|page|item-title)\b/);
        for (const role of ["bar", "row-title", "body", "meta"]) expect(css).toContain(`--matron-type-${role})`);
    });
});

it("treats a retired mission look in storage or the URL as an unknown value", () => {
    window.localStorage.setItem(lookStorageKey("mission"), "next");
    reloadLooks({ fresh: true });
    expect(getLook("mission")).toBe("current");

    window.localStorage.setItem(lookStorageKey("mission"), "new");
    window.history.replaceState(null, "", "/?look.mission=next");
    reloadLooks({ fresh: true });
    expect(getLook("mission")).toBe("new");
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

const waitingRef = (over: Partial<MissionDetail["items"][number]> = {}): MissionDetail["items"][number] => ({
    id: "it_1",
    num: 1,
    kind: "question",
    state: "open",
    awaiting: "user",
    title: "Pause the heartbeat too?",
    origin_convo_id: "c1",
    updated_at: NOW - 60 * MIN,
    ...over,
});

const asked = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({
        title: "Pause the heartbeat too?",
        actions: ["Pause it", "Keep it"],
        recommended_action: "Keep it",
        recommended_reason: "A reconnect still takes 4 s.",
        ...over,
    });

describe("Waiting on you", () => {
    it("offers the live set of answers with the agent's pick and reason", () => {
        expect(waitingAsk(waitingRef(), asked(), [])).toEqual({
            num: 1,
            title: "Pause the heartbeat too?",
            options: ["Pause it", "Keep it"],
            notice: false,
            recommended: "Keep it",
            reason: "A reconnect still takes 4 s.",
            replyTo: undefined,
        });
        // A pick without a reason, and none at all.
        expect(waitingAsk(waitingRef(), asked({ recommended_reason: null }), [])).toMatchObject({
            recommended: "Keep it",
            reason: null,
        });
        expect(waitingAsk(waitingRef(), asked({ recommended_action: null }), [])).toMatchObject({
            options: ["Pause it", "Keep it"],
            recommended: null,
            reason: null,
        });
    });

    it("answers a follow-up's newer set, and none that is answered, ticked, unread or signed", () => {
        const followUp = trackerComment({
            id: "cm_9",
            author: "agent",
            actions: ["Now", "Later"],
            recommended_action: "Later",
            recommended_reason: "After the release.",
            body: "Ship the patch now?",
        });
        expect(waitingAsk(waitingRef(), asked(), [followUp])).toMatchObject({
            // The follow-up's own question, under the item's title: the answers are read against it.
            title: "Ship the patch now?",
            from: "Pause the heartbeat too?",
            options: ["Now", "Later"],
            replyTo: "cm_9",
            recommended: "Later",
            reason: "After the release.",
        });
        const none = (item: TrackerItem, thread: Parameters<typeof waitingAsk>[2] = []) =>
            waitingAsk(waitingRef(), item, thread).options;
        expect(none(asked({ chosen_action: "Keep it" }))).toEqual([]);
        expect(none(asked({ multi_select: true }))).toEqual([]);
        expect(none(asked(), null)).toEqual([]);
        expect(none(asked({ step_up: true }))).toEqual([]);
        expect(none(asked({ labels: ["consent"] }))).toEqual([]);
        expect(none(asked({ awaiting: "agent" }))).toEqual([]);
        expect(none(asked({ kind: "task" }))).toEqual([]);
        // Not read yet: the ref's title alone.
        expect(waitingAsk(waitingRef({ title: "From the list" }), null, null)).toMatchObject({
            title: "From the list",
            options: [],
        });
        expect(
            waitingAsk(waitingRef({ kind: "notice" }), asked({ kind: "notice", actions: undefined }), []),
        ).toMatchObject({ notice: true, options: ["Seen"], recommended: null });
    });

    it("says which agent would pick where the ask names it", () => {
        const items = [waitingRef()];
        const asks = new Map([[1, { ...waitingAsk(items[0], asked(), []), by: "Codex" }]]);
        render({ detail: detail({}, { items }), asks, onAnswer: jest.fn() });
        expect(one(".mn_WaitAsk_rec")!.textContent).toMatch(/^Codex would pick Keep it\./);
    });

    it("is the page's one card, before the timeline, with the pick tinted and Reply", () => {
        const onAnswer = jest.fn();
        const onOpenItem = jest.fn();
        const items = [
            waitingRef(),
            waitingRef({ id: "it_2", num: 2, title: "Ship it?" }),
            waitingRef({ id: "it_3", num: 3, kind: "notice" }),
        ];
        const asks = new Map([
            [1, waitingAsk(items[0], asked(), [])],
            [3, waitingAsk(items[2], asked({ kind: "notice" }), [])],
        ]);
        render({ detail: detail({}, { items }), asks, onAnswer, onOpenItem });
        const card = one(".mn_WaitCard")!;
        expect(card.querySelector(".mn_BriefH")!.textContent).toBe("Waiting on you3");
        // Waiting comes first in the markup, so it is first to reach on a phone.
        expect(card.compareDocumentPosition(one(".mn_DoneSection")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(container.querySelectorAll(".mn_Card")).toHaveLength(0);
        expect(one(".mn_NeedsCard")).toBeNull();
        expect(one(".mn_ChatsCard")).toBeNull();
        const [first, second, notice] = card.querySelectorAll(".mn_WaitAsk");
        expect(first.querySelector(".mn_WaitAsk_rec")!.textContent).toBe(
            "Your agent would pick Keep it. A reconnect still takes 4 s.",
        );
        const buttons = [...first.querySelectorAll(".mn_PillButton")];
        expect(buttons.map((b) => [b.textContent, b.classList[1]])).toEqual([
            ["Pause it", "mn_PillButton_outline"],
            ["Keep it", "mn_PillButton_recommended"],
        ]);
        expect(notice.querySelector(".mn_PillButton_filled")?.textContent).toBe("Seen");
        act(() => (buttons[1] as HTMLElement).click());
        expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ num: 1 }), "Keep it");
        // Not read yet: no buttons, Open instead of Reply.
        expect(second.querySelectorAll(".mn_PillButton")).toHaveLength(0);
        expect(second.querySelector(".mn_WaitAsk_rec")).toBeNull();
        act(() => (second.querySelector(".mn_WaitAsk_reply") as HTMLElement).click());
        expect(second.querySelector(".mn_WaitAsk_reply")!.textContent).toBe("Open");
        expect(onOpenItem).toHaveBeenCalledWith(2);
    });

    it("has no card when nothing waits", () => {
        render({ detail: detail({}, { items: [] }) });
        expect(one(".mn_WaitCard")).toBeNull();
    });

    it("reads each waiting item, answers with one key per tap until it lands, and hides the answered", async () => {
        const client = new MatronJournalClient();
        const read = jest.spyOn(client, "readItem").mockImplementation(async (num) =>
            num === 3
                ? { item: asked({ id: "it_3", num: 3, kind: "notice", actions: undefined }), comments: [] }
                : {
                      item: asked(),
                      comments: [trackerComment({ id: "cm_9", author: "agent", actions: ["Now", "Later"] })],
                  },
        );
        const answer = jest.spyOn(client, "answerConsentItem").mockResolvedValueOnce(false).mockResolvedValue(true);
        const seen = jest.spyOn(client, "markItemSeen").mockResolvedValue(true);
        const reload = jest.spyOn(client, "loadMission").mockResolvedValue(undefined);
        const snapshot = jest.spyOn(client, "getSnapshot");
        snapshot.mockReturnValue({
            ...client.getSnapshot(),
            trackerView: { open: true, view: "missions", selectedMissionId: 2188 },
        } as ClientState);
        const items = [waitingRef(), waitingRef({ id: "it_3", num: 3, kind: "notice", title: "Trace is clean" })];
        const shown = detail({}, { items });
        act(() => root.render(<MissionMount client={client} detail={shown} now={NOW} onBack={jest.fn()} />));
        await act(async () => undefined);
        expect(read.mock.calls.map(([num]) => num)).toEqual([1, 3]);
        const tap = async (label: string) => {
            const target = [...container.querySelectorAll(".mn_WaitCard .mn_PillButton")].find(
                (b) => b.textContent === label,
            ) as HTMLElement;
            await act(async () => target.click());
        };
        await tap("Later");
        await tap("Later");
        expect(answer).toHaveBeenCalledTimes(2);
        const [first, again] = answer.mock.calls;
        expect(first.slice(0, 2)).toEqual([1, "Later"]);
        expect(first[3]).toBe("cm_9");
        // The failed tap's key is reused, so a retry is not a second answer.
        expect(again[2]).toBe(first[2]);
        const firstAsk = container.querySelectorAll(".mn_WaitAsk")[0];
        expect(firstAsk.querySelectorAll(".mn_PillButton")).toHaveLength(0);
        // Each settled answer reads the mission again, the refused one too.
        expect(reload).toHaveBeenCalledTimes(2);
        expect(reload).toHaveBeenCalledWith(2188);
        // Another mission opened meanwhile: this one is not read over it.
        snapshot.mockReturnValue({
            ...client.getSnapshot(),
            trackerView: { open: true, view: "missions", selectedMissionId: 9 },
        } as ClientState);
        await tap("Seen");
        expect(seen).toHaveBeenCalledWith(3, expect.any(String));
        expect(reload).toHaveBeenCalledTimes(2);
        // The item changes: read again, and its answers come back.
        const moved = detail({}, { items: [waitingRef({ updated_at: NOW })] });
        act(() => root.render(<MissionMount client={client} detail={moved} now={NOW} onBack={jest.fn()} />));
        await act(async () => undefined);
        expect(read).toHaveBeenCalledTimes(3);
        expect(container.querySelectorAll(".mn_WaitAsk")[0].querySelectorAll(".mn_PillButton")).toHaveLength(2);
    });
});

describe("Pill footer", () => {
    const pill = (label: string) =>
        [...container.querySelectorAll(".mn_BriefFoot_pill")].find((b) => b.textContent?.startsWith(label)) as
            HTMLElement | undefined;

    it("lists Chats, Items, Files, Decisions and About with counts, and Close mission quietly", async () => {
        const onOpenFiles = jest.fn();
        const loadClosedItems = jest.fn().mockResolvedValue({ items: [decision()], cursor: null });
        render({
            detail: detail({}, { items: [waitingRef({ kind: "decision" })] }),
            onOpenFiles,
            loadClosedItems,
            onClose: jest.fn().mockResolvedValue(null),
        });
        await act(async () => undefined);
        expect([...container.querySelectorAll(".mn_BriefFoot_pill")].map((b) => b.textContent)).toEqual([
            "Chats2",
            "Items1",
            "Files",
            "Decisions2",
            "About",
        ]);
        act(() => pill("Files")!.click());
        expect(onOpenFiles).toHaveBeenCalled();
        act(() => (one(".mn_BriefFoot_close") as HTMLElement).click());
        expect(document.querySelector(".mn_Sheet, [role='dialog']")).not.toBeNull();
    });

    it("reads files on demand, retries a failure, and pages inside the mission", async () => {
        const row = { blob_id: "blob-a", name: "trace.txt", source: { item_num: 12 } };
        const fetchMissionFiles = jest
            .fn()
            .mockRejectedValueOnce(new Error("Unavailable"))
            .mockResolvedValueOnce({ rows: [row], total: 2, next_before: "older" })
            .mockResolvedValueOnce({ rows: [{ ...row, blob_id: "blob-b", name: "notes.txt" }], total: 2 });
        const onOpenFiles = jest.fn();
        const onOpenItem = jest.fn();
        render({ filesClient: { fetchMissionFiles } as unknown as MatronJournalClient, onOpenFiles, onOpenItem });
        expect(fetchMissionFiles).not.toHaveBeenCalled();
        await act(async () => pill("Files")!.click());
        const panel = one(".mn_FootPanel")!;
        expect(panel.textContent).toContain("Couldn't load files.");
        await act(async () => panel.querySelector("button")!.click());
        expect(pill("Files")!.textContent).toBe("Files2");
        expect(panel.textContent).toContain("trace.txt");
        await act(async () => panel.querySelector<HTMLButtonElement>(".mn_BriefMore")!.click());
        expect(fetchMissionFiles.mock.calls.map((call) => call[1])).toEqual([undefined, undefined, "older"]);
        expect(panel.textContent).toContain("notes.txt");
        act(() => panel.querySelector<HTMLButtonElement>(".mn_PjFiles button")!.click());
        expect(onOpenItem).toHaveBeenCalledWith(12);
        expect(onOpenFiles).not.toHaveBeenCalled();
    });

    it("keeps every use of a repeated attachment within and across pages", async () => {
        const row = { blob_id: "blob-a", name: "trace.txt", source: { item_num: 12 }, posted_at: NOW };
        const fetchMissionFiles = jest
            .fn()
            .mockResolvedValueOnce({ rows: [row, row], total: 4, next_before: "older" })
            .mockResolvedValueOnce({ rows: [row, { ...row, posted_at: NOW - 1 }], total: 4 });
        const errors = jest.spyOn(console, "error");
        try {
            render({ filesClient: { fetchMissionFiles } as unknown as MatronJournalClient });
            await act(async () => pill("Files")!.click());
            const panel = one(".mn_FootPanel")!;
            expect(panel.querySelectorAll(".mn_PjFiles button")).toHaveLength(2);
            await act(async () => panel.querySelector<HTMLButtonElement>(".mn_BriefMore")!.click());
            expect(panel.querySelectorAll(".mn_PjFiles button")).toHaveLength(4);
            expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
        } finally {
            errors.mockRestore();
        }
    });

    it("opens the project's files if the mission files route is unavailable", async () => {
        const fetchMissionFiles = jest.fn().mockRejectedValue(new JournalApiError("Not found", 404));
        const onOpenFiles = jest.fn();
        render({ filesClient: { fetchMissionFiles } as unknown as MatronJournalClient, onOpenFiles });
        await act(async () => pill("Files")!.click());
        expect(onOpenFiles).toHaveBeenCalledTimes(1);
        expect(one(".mn_FootPanel")).toBeNull();
        act(() => pill("Files")!.click());
        expect(fetchMissionFiles).toHaveBeenCalledTimes(1);
        expect(onOpenFiles).toHaveBeenCalledTimes(2);
    });

    it("opens the chats, decisions and about panels in turn, and Items opens the board", async () => {
        const onOpenConversation = jest.fn();
        const loadClosedItems = jest.fn().mockResolvedValue({ items: [decision()], cursor: "more" });
        render({ onOpenConversation, loadClosedItems });
        await act(async () => undefined);
        // More closed pages to read: no decisions count yet.
        expect(pill("Decisions")!.textContent).toBe("Decisions");
        act(() => pill("Chats")!.click());
        expect(pill("Chats")!.getAttribute("aria-expanded")).toBe("true");
        const panel = document.getElementById(pill("Chats")!.getAttribute("aria-controls")!)!;
        expect(panel.querySelectorAll(".mn_ConvoRow")).toHaveLength(2);
        act(() => (panel.querySelector(".mn_ConvoRow") as HTMLElement).click());
        expect(onOpenConversation).toHaveBeenCalledWith("c1");
        act(() => pill("Decisions")!.click());
        expect(pill("Chats")!.getAttribute("aria-expanded")).toBe("false");
        expect(one(".mn_FootPanel .mn_DecList_title")!.textContent).toBe("Decided: Keep the heartbeat");
        act(() => pill("About")!.click());
        expect(one(".mn_FootPanel")!.getAttribute("aria-label")).toBe("About this mission");
        act(() => pill("About")!.click());
        expect(one(".mn_FootPanel")).toBeNull();
        act(() => pill("Items")!.click());
        expect(one(".mn_Board")).not.toBeNull();
    });

    it("says the decisions are loading, retries a failed read, and offers earlier ones", async () => {
        const loadClosedItems = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({
                items: [trackerItem({ id: "it_5", num: 5, kind: "task", state: "closed" })],
                cursor: "next",
            })
            .mockResolvedValue({ items: [decision()], cursor: null });
        render({ loadClosedItems });
        act(() => pill("Decisions")!.click());
        expect(one(".mn_FootPanel .mn_BriefEmpty")!.textContent).toBe("Loading…");
        await act(async () => undefined);
        const retry = () => one(".mn_FootPanel .mn_DoneDecisions button") as HTMLElement;
        expect(retry().textContent).toBe("Try again");
        // A failed read does not claim there are none.
        expect(one(".mn_FootPanel")!.textContent).not.toContain("No decisions");
        await act(async () => retry().click());
        // Only a task on the first page: the decision may be on the next.
        expect(one(".mn_FootPanel .mn_BriefEmpty")!.textContent).toBe("None so far.");
        expect(retry().textContent).toBe("Earlier decisions");
        await act(async () => retry().click());
        expect(loadClosedItems).toHaveBeenLastCalledWith("next");
        expect(one(".mn_FootPanel .mn_DecList_title")!.textContent).toBe("Decided: Keep the heartbeat");
        expect(pill("Decisions")!.textContent).toBe("Decisions1");
    });

    it("has no Files pill without a project, and no Close once closed", () => {
        render({ detail: detail({ state: "closed" }), onClose: jest.fn() });
        expect(pill("Files")).toBeUndefined();
        expect(one(".mn_BriefFoot_close")).toBeNull();
    });
});
