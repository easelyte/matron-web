/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { projectFixture } from "../new/project/fixtures";
import { timelineFixture } from "../new/projects/fixtures";
import { ProjectsMount } from "../new/projects/ProjectsMount";
import { legacySharedFixture, sharedDetailFixture, sharedFixture } from "../new/projects/shared-fixtures";
import type { SharedMission } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 3, 15).getTime();
const timeline = timelineFixture(NOW);
const project = projectFixture(NOW);

function sharedClient(shares: SharedMission[] | "error"): MatronJournalClient {
    const client = new MatronJournalClient();
    Object.assign(client, {
        state: { ...client.getSnapshot(), phase: "signed-in", session: { username: "alice", deviceId: 1 } },
        api: {},
    });
    const stub = client as unknown as Record<string, unknown>;
    stub.fetchTimelineWeeks = jest.fn(async () => ({ weeks: timeline.weeks, next_before: null }));
    stub.fetchTimelineWeek = jest.fn(async (week: string) => timeline.pages[week]);
    stub.fetchTimelineList = jest.fn(async (kind: "quiet" | "long") => timeline[kind]);
    stub.fetchTimelineFinished = jest.fn(async () => timeline.finished);
    stub.listGrants = jest.fn(async () => []);
    stub.fetchSharedMissions = jest.fn(async () => {
        if (shares === "error") throw new Error("400");
        return shares;
    });
    stub.fetchSharedMission = jest.fn(async (id: string) => {
        const mission = (shares === "error" ? [] : shares).find((row) => row.id === id)!;
        return sharedDetailFixture(mission, NOW);
    });
    stub.timelineApi = () => ({ items: async () => ({ items: [], next_cursor: null }) });
    stub.mediaUrl = jest.fn(async () => "data:image/png;base64,");
    return client;
}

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
    localStorage.clear();
    jest.restoreAllMocks();
});

async function mount(client: MatronJournalClient): Promise<void> {
    await act(async () =>
        root.render(
            <ProjectsMount client={client} projects={project.projects} missions={project.missions} now={NOW} />,
        ),
    );
}

const $$ = (selector: string): HTMLElement[] => [...container.querySelectorAll<HTMLElement>(selector)];
const texts = (selector: string): string[] => $$(selector).map((el) => el.textContent?.trim() ?? "");

async function click(text: string, selector = "button"): Promise<void> {
    const found = $$(selector).find((el) => el.textContent?.trim() === text || el.textContent?.includes(text));
    if (!found) throw new Error(`Missing ${selector}: ${text}`);
    await act(async () => found.click());
}

const tab = (label: string): Promise<void> => click(label, "[role=tab]");

/** Comes back to the window `minutes` later, when the shares are read again. */
async function refresh(minutes: number): Promise<void> {
    const later = Date.now() + minutes * 60_000;
    jest.spyOn(Date, "now").mockReturnValue(later);
    await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
    });
}

describe("Shared with you on Projects", () => {
    it("puts Owner · Editor · Viewer · All on the landing, the same switch as Tiles | List", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        const roles = container.querySelector(".mn_PxRoles")!;
        expect(roles.classList.contains("mn_Seg")).toBe(true);
        expect([...roles.querySelectorAll(".mn_Seg_item")].map((el) => el.textContent)).toEqual([
            "Owner",
            "Editor",
            "Viewer",
            "All",
        ]);
        // Owner is the user's own week: no shared tiles.
        expect(texts(".mn_PxCard_project").some((t) => t.startsWith("Shared by"))).toBe(false);
    });

    it("Editor groups by person under week-style headers, with the owners' tiles and only Editor shares", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        await tab("Editor");
        expect(texts("[data-shared-person] > .mn_PxHead .mn_PageTitle")).toEqual(["Priya", "Sam", "Carol"]);
        expect(texts("[data-shared-person] > .mn_PxHead .mn_PxHead_range")).toEqual([
            "1 open · 3 for you",
            "2 open · 3 for you",
            "1 open",
        ]);
        expect(texts(".mn_PxCard .mn_PxCard_title")).toEqual(["Mobile app", "Messaging", "Pricing", "Infra"]);
        expect(texts(".mn_PxCard .mn_PxCard_project")).toContain("Shared by Sam");
        // Sam's Messaging card counts only its Editor mission.
        const messaging = $$(".mn_PxCard").find((el) => el.textContent?.includes("Messaging"))!;
        expect(messaging.querySelector(".mn_PxMark_you")?.textContent).toBe("2 for you");
        expect(texts("[data-shared-finished] .mn_PxFlat_title")).toEqual(["Old plan tiers"]);
        expect(texts("[data-shared-finished] .mn_StateTag")).toEqual(["Editor"]);
        // No week is the page now.
        expect($$(".mn_PxSide .mn_PxNav_on")).toHaveLength(0);
    });

    it("Viewer shows the read-only shares, and a share in no project as a row with its tag", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        await tab("Viewer");
        expect(texts("[data-shared-person] .mn_PageTitle")).toEqual(["Priya", "Carol", "Sam", "dana"]);
        const dana = container.querySelector("[data-shared-person='dana@example.com']")!;
        expect(dana.querySelector(".mn_PxFlat_title")?.textContent).toBe("Brand colours");
        expect(dana.querySelector(".mn_StateTag")?.textContent).toBe("Viewer");
    });

    it("All mixes the owners' tiles in with the week's own", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        await tab("All");
        const cards = $$(".mn_PxGrid > .mn_PxCard");
        const shared = cards.map((card) => !!card.textContent?.includes("Shared by"));
        expect(shared.slice(0, 4)).toEqual([false, true, false, true]);
        expect(container.querySelector(".mn_PxHead .mn_PageTitle")?.textContent).toBe("This week");
    });

    it("the sidebar group lists the top 3 people and Show all; a person opens All filtered to them", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        const group = container.querySelector("[data-shared-group]")!;
        expect(group.querySelector(".mn_PxNav")?.textContent).toBe("Shared with you8");
        expect([...group.querySelectorAll(".mn_PxSideProject_title")].map((el) => el.textContent)).toEqual([
            "Priya",
            "Sam",
            "Carol",
            "Show all (8)",
        ]);
        // Built like a week: the same row and child classes.
        expect(group.querySelector(".mn_PxWeek_row .mn_PxDisc")).not.toBeNull();
        await click("Sam", ".mn_PxSideProject");
        expect(container.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("All");
        expect(container.querySelector(".mn_PxMain .mn_PageTitle")?.textContent).toBe("Shared by Sam");
        expect(texts("[data-shared-person] .mn_PageTitle")).toEqual(["Sam"]);
        expect(group.querySelector(".mn_PxSideProject_on")?.textContent).toContain("Sam");
        await click("Everyone", ".mn_TextButton");
        expect(container.querySelector(".mn_PxMain .mn_PageTitle")?.textContent).toBe("Shared with you");
        expect(texts("[data-shared-person] .mn_PageTitle")).toHaveLength(4);
    });

    it("a week picked from Editor returns to Owner; from All it stays on All", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        await tab("Editor");
        await click("This week", ".mn_PxWeek_row .mn_PxNav");
        expect(container.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("Owner");
        await tab("All");
        await click("Sam", ".mn_PxSideProject");
        await click("This week", ".mn_PxWeek_row .mn_PxNav");
        expect(container.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("All");
        expect(container.querySelector(".mn_PxMain .mn_PageTitle")?.textContent).toBe("This week");
    });

    it("an owner's project opens its Missions drill-down, and a mission opens in shared mode", async () => {
        const client = sharedClient(sharedFixture(NOW));
        await mount(client);
        await tab("Viewer");
        await click("Infra", ".mn_PxCard");
        const body = container.querySelector(".mn_PjBody[data-project-view=missions]")!;
        expect(body.querySelector("h1")?.textContent).toBe("Infra");
        expect(body.querySelector(".mn_PjSentence")?.textContent).toBe("Shared by Carol · project #33");
        expect([...body.querySelectorAll("[data-mission-state=open] strong")].map((el) => el.textContent)).toEqual([
            "Staging database move Editor",
            "Backup restore drill Viewer",
        ]);
        expect(body.querySelector("[data-mission-state=done] strong")?.textContent).toBe("Log retention policy Viewer");
        expect(container.querySelector(".mn_PjBack")?.getAttribute("aria-label")).toBe("Back to Viewer");
        expect(container.querySelector(".mn_PxSideProject_on")?.textContent).toContain("Carol");

        await click("Staging database move", "[data-mission-state] button");
        expect(client.fetchSharedMission).toHaveBeenCalledWith("ms_s06");
        const shared = $$(".mn_Card").find((card) => card.textContent?.startsWith("Shared with you"))!;
        expect(shared.textContent).toContain("Carol owns this mission.");
        expect(shared.querySelector(".mn_StateTag")?.textContent).toBe("Editor");
        // None of the owner's actions.
        expect(container.querySelector("[aria-label='Mission actions']")).toBeNull();
        expect(texts(".mn_PillButton")).not.toContain("Close mission…");
        await click("Decisions", ".mn_BriefFoot_pill");
        expect(texts(".mn_FootPanel .mn_BriefEmpty")).toEqual(["No decisions yet."]);

        await click("Back", ".mn_Back");
        expect(container.querySelector(".mn_PjBody h1")?.textContent).toBe("Infra");
        await click("", ".mn_PjBack");
        expect(container.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("Viewer");
    });

    it("an older journal: shares grouped by person, no project tiles, the tag from the grant", async () => {
        await mount(sharedClient(legacySharedFixture(NOW)));
        await tab("Editor");
        expect($$(".mn_PxCard")).toHaveLength(0);
        expect(texts("[data-shared-person] .mn_PageTitle")).toEqual(["Priya", "Sam", "Carol"]);
        expect(texts("[data-shared-person] .mn_PxFlat_title")).toContain("Launch messaging");
        expect(texts("[data-shared-person] .mn_StateTag").every((t) => t === "Editor")).toBe(true);
        expect($$(".mn_NeedPill")).toHaveLength(0);
    });

    it("no shares, or a journal that cannot list them: the switch stays, the sidebar group does not", async () => {
        for (const shares of [[], "error"] as const) {
            await mount(sharedClient(shares as SharedMission[] | "error"));
            expect(container.querySelector(".mn_PxRoles")).not.toBeNull();
            expect(container.querySelector("[data-shared-group]")).toBeNull();
            await tab("Editor");
            expect(container.querySelector(".mn_PxEmpty")?.textContent).toContain("Nothing shared");
            act(() => root.unmount());
            root = createRoot(container);
        }
    });

    it("switching tabs keeps the week you were on", async () => {
        await mount(sharedClient(sharedFixture(NOW)));
        await click("Last week", ".mn_PxWeek_row .mn_PxNav");
        expect(container.querySelector(".mn_PxNav_on")?.textContent).toContain("Last week");
        await tab("Editor");
        await tab("Owner");
        expect(container.querySelector(".mn_PxNav_on")?.textContent).toContain("Last week");
        // From a list page, a person in the sidebar comes back to that week too.
        await click("All projects", ".mn_PxNav");
        await click("Sam", ".mn_PxSideProject");
        await tab("All");
        expect(container.querySelector(".mn_PxNav_on")?.textContent).toContain("Last week");
    });

    it("a share revoked while its page is open: the page closes and stays closed", async () => {
        const shares = sharedFixture(NOW);
        const client = sharedClient(shares);
        const list = (client as unknown as { fetchSharedMissions: jest.Mock }).fetchSharedMissions;
        await mount(client);
        await tab("Viewer");
        await click("Infra", ".mn_PxCard");
        expect(container.querySelector(".mn_PjBody h1")?.textContent).toBe("Infra");
        // Carol ends her shares; the next read drops them.
        list.mockResolvedValue(shares.filter((m) => m.owner.name !== "Carol"));
        await refresh(10);
        expect(container.querySelector(".mn_PjBody")).toBeNull();
        // Shared again later: the page does not reopen by itself.
        list.mockResolvedValue(shares);
        await refresh(20);
        expect(container.querySelector(".mn_PjBody")).toBeNull();
    });

    it("starts no Projects reads while signing out, even with a pending list read", async () => {
        const client = sharedClient(sharedFixture(NOW));
        let revoked!: () => void;
        const revokeDevice = jest.fn(() => new Promise<void>((resolve) => (revoked = resolve)));
        let cleaned!: () => void;
        const reset = jest.fn(() => new Promise<void>((resolve) => (cleaned = resolve)));
        Object.assign(client, {
            api: { revokeDevice },
            database: { reset, close: jest.fn() },
        });
        const list = jest.mocked(client.fetchSharedMissions);
        let finishList!: (shares: SharedMission[]) => void;
        list.mockImplementationOnce(() => new Promise((resolve) => (finishList = resolve)));
        await mount(client);
        expect(list).toHaveBeenCalledTimes(1);
        let signingOut!: Promise<void>;
        await act(async () => {
            signingOut = client.signOut();
        });
        expect(revokeDevice).toHaveBeenCalledTimes(1);
        await refresh(10);
        expect(list).toHaveBeenCalledTimes(1);
        await act(async () => revoked());
        expect(reset).toHaveBeenCalledTimes(1);
        await act(async () => finishList(sharedFixture(NOW)));
        await mount(client);
        await refresh(20);
        expect(list).toHaveBeenCalledTimes(1);
        expect(client.fetchTimelineWeeks).toHaveBeenCalledTimes(1);
        expect(container.querySelector("[data-shared-group]")).toBeNull();
        expect(() => MatronJournalClient.prototype.timelineApi.call(client)).toThrow("Not signed in.");
        await act(async () => {
            cleaned();
            await signingOut;
        });
    });

    it("a shared mission is read once per mission, not again when the list refreshes", async () => {
        const client = sharedClient(sharedFixture(NOW));
        const list = (client as unknown as { fetchSharedMissions: jest.Mock }).fetchSharedMissions;
        await mount(client);
        await tab("Viewer");
        await click("Infra", ".mn_PxCard");
        await click("Staging database move", "[data-mission-state] button");
        expect(client.fetchSharedMission).toHaveBeenCalledTimes(1);
        list.mockResolvedValue(sharedFixture(NOW));
        await refresh(10);
        expect(list.mock.calls.length).toBeGreaterThan(1);
        expect(client.fetchSharedMission).toHaveBeenCalledTimes(1);
        expect($$(".mn_Card").some((card) => card.textContent?.startsWith("Shared with you"))).toBe(true);
    });
});

it.each([true, false])("can leave an empty shared project with offers enabled = %s", async (enabled) => {
    const client = sharedClient([]);
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: enabled });
    const read = jest.spyOn(client, "listGrants").mockResolvedValue([
        {
            id: "gr_project",
            direction: "in",
            subject_kind: "project",
            level: "read",
            state: "active",
            owner: { user_id: 2, name: "Sam" },
            project: { id: "pj_checklist", num: 12, title: "Release checklist" },
        },
    ]);
    const leave = jest.spyOn(client, "revokeGrant").mockImplementation(async () => {
        read.mockResolvedValue([]);
    });
    await mount(client);
    await tab("Viewer");
    expect(read).toHaveBeenCalledWith("in");
    expect(container.textContent).toContain("No missions yet");
    await click("Release checklist");
    expect(container.querySelector(".mn_PageHead h1")?.textContent).toBe("Release checklist");
    expect(container.querySelector(".mn_PjSharedCaption")?.textContent).toBe("Shared by Sam, project #12");
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Project actions"]')!;
    await act(async () => trigger.click());
    const control = (selector: string) =>
        [...document.querySelectorAll<HTMLElement>(selector)].find(
            (button) => button.textContent?.trim() === "Stop seeing this project",
        )!;
    await act(async () => control('[role="menuitem"]').click());
    await act(async () => control('[role="dialog"] button').click());
    expect(leave).toHaveBeenCalledWith("gr_project");
    expect(container.textContent).not.toContain("Release checklist");
});

it("coalesces shared frames into one trailing read across five seconds", async () => {
    jest.useFakeTimers();
    try {
        const client = sharedClient([]);
        jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
        jest.spyOn(client, "listGrants").mockResolvedValue([]);
        const listeners = jest.spyOn(client, "addLiveListener");
        await mount(client);
        const notify = listeners.mock.calls.find(([listener]) => !!listener.frame)?.[0].frame!;
        const frame = { kind: "shared", event: "mission_added", mission_id: "ms_sample" } as const;
        await act(async () => {
            notify(frame);
            notify(frame);
            jest.advanceTimersByTime(4_999);
        });
        expect(client.fetchSharedMissions).toHaveBeenCalledTimes(1);
        await act(async () => {
            jest.advanceTimersByTime(1);
        });
        expect(client.fetchSharedMissions).toHaveBeenCalledTimes(2);
    } finally {
        jest.useRealTimers();
    }
});

it("folds a shared project's Done list after twenty missions", async () => {
    const sample = sharedFixture(NOW).find((mission) => mission.owner_project)!;
    const client = sharedClient(
        Array.from({ length: 22 }, (_, index) => ({
            ...sample,
            id: `ms_finished_${index}`,
            state: "closed",
            closed_at: NOW - index,
        })),
    );
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    jest.spyOn(client, "listGrants").mockResolvedValue([
        {
            id: "gr_project",
            direction: "in",
            subject_kind: "project",
            level: "read",
            state: "active",
            owner: sample.owner,
            project: sample.owner_project!,
        },
    ]);
    await mount(client);
    await tab("Viewer");
    await click(sample.owner_project!.title, ".mn_PxCard");
    expect($$('[data-mission-state="done"] button strong')).toHaveLength(20);
    await click("Show 2 more");
    expect($$('[data-mission-state="done"] button strong')).toHaveLength(22);
});

const emptyGrant = {
    id: "gr_sample",
    direction: "in",
    subject_kind: "project",
    level: "read",
    state: "active",
    owner: { user_id: 2, name: "Sam" },
    project: { id: "pj_sample", num: 12, title: "Release checklist" },
} as const;

it("hides stale access and shows Retry from the open project when grants fail", async () => {
    const mission = {
        ...sharedFixture(NOW)[0],
        owner: emptyGrant.owner,
        owner_project: { ...emptyGrant.project, media: null },
    };
    const client = sharedClient([mission]);
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    const read = jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant]);
    await mount(client);
    await tab("Viewer");
    await click("Release checklist");
    jest.mocked(client.fetchSharedMissions).mockResolvedValue([]);
    read.mockRejectedValue(new Error("offline"));
    await refresh(10);
    expect(container.textContent).not.toContain(mission.title);
    expect(texts("button")).toContain("Retry");
    read.mockResolvedValue([{ ...emptyGrant, project: null }]);
    await click("Retry");
    expect(container.textContent).not.toContain("Release checklist");
});

it("keeps the next project open after a slow leave", async () => {
    const client = sharedClient([]);
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    const other = { ...emptyGrant, id: "gr_other", project: { id: "pj_other", num: 13, title: "Visual refresh" } };
    const read = jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant, other]);
    let finish!: () => void;
    jest.spyOn(client, "revokeGrant").mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await mount(client);
    await tab("Viewer");
    await click("Release checklist");
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Project actions"]')!.click());
    const stop = (selector: string) =>
        [...document.querySelectorAll<HTMLElement>(selector)].find(
            (el) => el.textContent === "Stop seeing this project",
        )!;
    await act(async () => stop('[role="menuitem"]').click());
    await act(async () => stop('[role="dialog"] button').click());
    await click("Sam", ".mn_PxSideProject");
    await click("Visual refresh", ".mn_PxCard");
    read.mockResolvedValue([other]);
    await act(async () => finish());
    expect(container.querySelector(".mn_PageHead h1")?.textContent).toBe("Visual refresh");
});

it("lists a whole project by project access and keeps its individually editable mission discoverable", async () => {
    const sample = sharedFixture(NOW).find((row) => row.owner_project)!;
    const owner_project = { ...emptyGrant.project, media: null };
    const rows = [
        { ...sample, owner: emptyGrant.owner, owner_project, state: "open", access: "read" },
        {
            ...sample,
            id: "ms_individual",
            title: "Individually editable",
            owner: emptyGrant.owner,
            owner_project,
            state: "open",
            access: "contribute",
        },
    ] as SharedMission[];
    const client = sharedClient(rows);
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant]);
    await mount(client);
    await tab("Editor");
    expect(texts(".mn_PxCard_title")).not.toContain("Release checklist");
    expect(texts(".mn_PxFlat_title")).toContain("Individually editable");
    await tab("Viewer");
    await click("Release checklist", ".mn_PxCard");
    expect($$('[data-mission-state="open"] strong')).toHaveLength(2);
});

it("drops a newly private project summary even if reading missions fails", async () => {
    const client = sharedClient([]);
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    const read = jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant]);
    await mount(client);
    await tab("Viewer");
    await click("Release checklist");
    expect(container.querySelector(".mn_PageHead h1")?.textContent).toBe("Release checklist");
    jest.mocked(client.fetchSharedMissions).mockRejectedValue(new Error("offline"));
    read.mockResolvedValue([{ ...emptyGrant, project: null }]);
    await refresh(10);
    expect(container.textContent).not.toContain("Release checklist");
});

it("reads the shares again on return when one changed while the screen was away", async () => {
    const client = sharedClient([]);
    await mount(client);
    expect(client.fetchSharedMissions).toHaveBeenCalledTimes(1);
    await act(async () => root.render(null));
    const shared = sharedFixture(NOW);
    jest.mocked(client.fetchSharedMissions).mockResolvedValue(shared);
    (client as unknown as { emitLive(call: (l: { frame?(f: object): void }) => void): void }).emitLive((listener) =>
        listener.frame?.({ kind: "shared", event: "mission_added", mission_id: shared[0].id }),
    );
    await mount(client);
    expect(client.fetchSharedMissions).toHaveBeenCalledTimes(2);
});

it("opens on the tab with something in it for an account with nothing of its own", async () => {
    const client = sharedClient([]);
    Object.assign(client, { state: { ...client.getSnapshot(), projects: [] } });
    jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant]);
    await act(async () => root.render(<ProjectsMount client={client} projects={[]} missions={[]} now={NOW} />));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Viewer");
    expect(texts(".mn_PxCard_title")).toContain("Release checklist");
    // A tab the user picks stays picked.
    await tab("Owner");
    await act(async () => root.render(<ProjectsMount client={client} projects={[]} missions={[]} now={NOW + 1} />));
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Owner");
});

it("keeps the Owner tab for an account with projects of its own", async () => {
    const client = sharedClient([]);
    jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant]);
    await mount(client);
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Owner");
});

it("opens the shared project its card asked for", async () => {
    const client = sharedClient([]);
    jest.spyOn(client, "listGrants").mockResolvedValue([emptyGrant]);
    client.openShare(emptyGrant.id);
    await mount(client);
    expect(container.querySelector(".mn_PageHead h1")?.textContent).toBe("Release checklist");
    expect(client.shareWanted).toBeNull();
});

it("opens the shared mission an accept asked for", async () => {
    const mission = {
        ...sharedFixture(NOW)[0],
        grant: { id: "gr_mission", subject_kind: "mission" as const, level: "read" as const, state: "active" as const },
    };
    const client = sharedClient([mission as never]);
    client.openShare("gr_mission");
    await mount(client);
    expect(container.querySelector(".mn_PageHead h1, h1")?.textContent).toContain(mission.title);
    expect(client.shareWanted).toBeNull();
});
