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
import { claudeNow, dueLabel, fixedWhen, missionActivity, missionHealth, splitStatus } from "../new/mission/model";
import { MissionScreen, type MissionScreenProps } from "../new/mission/MissionScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, MissionDetail } from "../types";
import { trackerMission, trackerMissionDetail, trackerProject } from "./tracker-fixtures";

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
        // Reference definitions go with both halves, so a link in either still resolves.
        expect(
            splitStatus("See [trace][t].\n\nThen [pr][p].\n\n[t]: https://a.example\n[p]: https://b.example"),
        ).toEqual({
            lead: "See [trace][t].\n\n[t]: https://a.example\n[p]: https://b.example",
            rest: "Then [pr][p].\n\n[t]: https://a.example\n[p]: https://b.example",
        });
        // A blank line inside a fence stays in one half; a status that opens with a list has no lead.
        const fenced = "Lead.\n\n```\na\n\nb\n```\n\nAfter.";
        expect(splitStatus(fenced)).toEqual({ lead: "Lead.", rest: "```\na\n\nb\n```\n\nAfter." });
        expect(splitStatus("- one\n- two\n\nThen.")).toEqual({ lead: null, rest: "- one\n- two\n\nThen." });
        expect(splitStatus("See [trace][t].\n\n[t]:\n  https://a.example")).toEqual({
            lead: "See [trace][t].\n\n[t]:\n  https://a.example",
            rest: null,
        });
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
