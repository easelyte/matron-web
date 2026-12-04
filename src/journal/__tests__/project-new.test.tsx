/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { projectFixture } from "../new/project/fixtures";
import { addableMissions, decisionWord, fileBadge, missionDot } from "../new/project/model";
import { ProjectScreen, type ProjectScreenProps } from "../new/project/ProjectScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 0, 15, 15, 0, 0);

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

function render(props: Partial<ProjectScreenProps> = {}): ProjectScreenProps {
    const fixture = projectFixture(NOW);
    const full: ProjectScreenProps = {
        detail: fixture.detail,
        now: NOW,
        projects: fixture.projects,
        missions: fixture.missions,
        onBack: jest.fn(),
        onOpenMission: jest.fn(),
        onOpenItem: jest.fn(),
        ...props,
    };
    act(() => root.render(<ProjectScreen {...full} />));
    return full;
}

const text = (selector: string): string[] => [...document.querySelectorAll(selector)].map((el) => el.textContent ?? "");

function click(el: Element | null | undefined): void {
    expect(el).toBeTruthy();
    act(() => (el as HTMLElement).click());
}

function byText(selector: string, label: string): HTMLElement {
    const found = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent === label);
    expect(found).toBeTruthy();
    return found!;
}

describe("project model", () => {
    it("gives a mission its dot", () => {
        expect(missionDot({ activity: "running" })).toBe("running");
        expect(missionDot({ activity: "running", needs_you: 1 })).toBe("waiting");
        expect(missionDot({ activity: "waiting" })).toBe("waiting");
        expect(missionDot({ activity: "quiet" })).toBe("idle");
        expect(missionDot({ activity: "running", state: "closed" })).toBe("idle");
    });

    it("offers open missions from other projects or none for + Mission", () => {
        const { detail, missions } = projectFixture(NOW);
        expect(addableMissions(missions, detail).map((m) => m.num)).toEqual([201, 205]);
    });

    it("badges files by extension, else by media type", () => {
        expect(fileBadge({ blob_id: "a", name: "trace.png", content_type: "image/png" })).toBe("PNG");
        expect(fileBadge({ blob_id: "a", name: "notes", content_type: "text/plain" })).toBe("TEXT");
        expect(fileBadge({ blob_id: "a", name: "notes", content_type: null })).toBe("FILE");
    });

    it("words a decision's state", () => {
        expect(decisionWord({ kind: "question", resolution: "answered" })).toBe("Answered");
        expect(decisionWord({ kind: "decision", resolution: "reversed" })).toBe("Reversed");
        expect(decisionWord({ kind: "decision", resolution: null })).toBe("In force");
    });
});

describe("ProjectScreen", () => {
    it("shows the head: title, needs-you pill, pulse and sessions lines", () => {
        render();
        expect(text(".mn_PageTitle")).toEqual(["App reliability"]);
        expect(text(".mn_PageTitleRow .mn_NeedPill")).toEqual(["Needs you · 5"]);
        expect(text(".mn_PjPulse_part")).toEqual(["2 running", "2 waiting", "1 idle", "1 closed"]);
        expect(document.querySelector(".mn_PjPulse_meta")!.textContent).toMatch(/^5 sessions on 2 boxes/);
        expect(document.querySelector(".mn_StatusCard")!.textContent).toContain(
            "Restarts are safe and the battery fix is almost in.",
        );
    });

    it("shows three items that need you, then all of them", () => {
        const props = render();
        expect(text(".mn_PjNeedsCard .mn_Num")).toEqual(["#301", "#302", "#311"]);
        click(byText(".mn_PjNeedsCard .mn_TextButton", "Show all 5"));
        expect(document.querySelectorAll(".mn_PjNeedsCard .mn_NeedRow")).toHaveLength(5);
        expect(text(".mn_PjNeedsCard .mn_TextButton")).toEqual(["Show fewer"]);
        click(document.querySelector(".mn_PjNeedsCard .mn_NeedRow"));
        expect(props.onOpenItem).toHaveBeenCalledWith(301);
    });

    it("lists open missions with their status, and the closed ones behind a fold", () => {
        const props = render();
        const card = document.querySelector(".mn_PjMissionsCard")!;
        expect(card.querySelector(".mn_Card_count")!.textContent).toBe("3 open · 1 closed");
        expect(text(".mn_PjMission_title")).toEqual([
            "Fix hidden-tab battery drain",
            "Restarts without dropped turns",
            "Compare the two test runners",
        ]);
        expect(text(".mn_PjMission_age")).toEqual(["12m", "18m", "40m"]);
        expect(text(".mn_PjMission_sessions")[0]).toBe("2 chats · waiting");
        click(byText(".mn_PjMissionsCard .mn_TextButton", "Closed (1)"));
        expect(text(".mn_PjMission_title")).toContain("Release notes draft");
        click(document.querySelector(".mn_PjMission"));
        expect(props.onOpenMission).toHaveBeenCalledWith(188);
    });

    it("groups the Latest feed by day, and a row opens its mission or item", () => {
        const props = render();
        const days = text(".mn_PjLatestCard .mn_Section");
        expect(days[0]).toBe("Today");
        click(byText(".mn_PjFeed_title", "Poll backoff merged; only the animation is left").closest("button"));
        expect(props.onOpenMission).toHaveBeenCalledWith(188);
        click(byText(".mn_PjFeed_title", "Pause the websocket heartbeat in hidden tabs too?").closest("button"));
        expect(props.onOpenItem).toHaveBeenCalledWith(301);
        // The user's own input carries its own dot.
        expect(
            byText(".mn_PjFeed_title", "Keep the queue on disk, not in memory")
                .closest(".mn_PjFeed")!
                .querySelector(".mn_PjFeed_dot_you"),
        ).not.toBeNull();
    });

    it("shows files as tiles, and hands a tap to the file hook", () => {
        const onOpenFile = jest.fn();
        render({ onOpenFile });
        expect(text(".mn_PjFile_name")).toEqual(["trace-chart.png", "soak-report.md", "release-notes.pdf"]);
        expect(text(".mn_PjFile_badge")).toEqual(["PNG", "MD", "PDF"]);
        expect(text(".mn_PjFile_origin")).toEqual(["#188 · 5h", "#191 · 1d", "chat · 2d"]);
        click(document.querySelectorAll(".mn_PjFile")[1]);
        expect(onOpenFile).toHaveBeenCalledWith(expect.objectContaining({ name: "soak-report.md" }));
    });

    it("without a file hook, a file on an item opens the item and a chat file is not a button target", () => {
        const props = render();
        const tiles = document.querySelectorAll<HTMLButtonElement>(".mn_PjFile");
        click(tiles[0]);
        expect(props.onOpenItem).toHaveBeenCalledWith(303);
        expect(tiles[1].disabled).toBe(true);
    });

    it("loads the thumbnail of an image file", async () => {
        const thumbUrl = jest.fn().mockResolvedValue("blob:thumb");
        await act(async () => {
            render({ thumbUrl });
        });
        expect(thumbUrl).toHaveBeenCalledWith("fixture-trace");
        expect(thumbUrl).toHaveBeenCalledTimes(1);
        expect(document.querySelector(".mn_PjFile_thumb img")!.getAttribute("src")).toBe("blob:thumb");
    });

    it("folds decisions, sessions and the description", () => {
        render();
        expect(text(".mn_PjFold_title")).toEqual(["Decisions", "Sessions on it now", "About this project"]);
        expect(text(".mn_PjFold_count")).toEqual(["2", "5"]);
        expect(text(".mn_PjFold .mn_MiniRow_status")).toEqual(["In force · 22h", "Answered · 16m"]);
        expect(text(".mn_PjBox")).toEqual(["box-a 3", "box-b 2"]);
    });

    it("offers the actions menu in order, with no actions on a closed project", () => {
        render({
            onAddMission: jest.fn(),
            onAskCoordinator: jest.fn(),
            onRename: jest.fn(),
            onMerge: jest.fn(),
            onCloseProject: jest.fn(),
        });
        click(document.querySelector('[aria-label="Project actions"]'));
        expect(text('[role="menuitem"]')).toEqual([
            "Add a mission",
            "Ask the Coordinator about this",
            "Rename…",
            "Merge into…",
            "Close project…",
        ]);
        act(() => root.unmount());
        root = createRoot(container);
        const fixture = projectFixture(NOW);
        render({
            detail: { ...fixture.detail, project: { ...fixture.detail.project, state: "closed" } },
            onRename: jest.fn(),
            onCloseProject: jest.fn(),
        });
        expect(document.querySelector('[aria-label="Project actions"]')).toBeNull();
        expect(text(".mn_StateTag")).toEqual(["Closed"]);
    });

    it("adds a mission from + Mission", async () => {
        const onAddMission = jest.fn().mockResolvedValue(null);
        render({ onAddMission });
        click(byText(".mn_PillButton", "+ Mission"));
        expect(text(".mn_Choice_title")).toEqual(["#201 Dense-row mock-ups", "#205 Retire the old status page"]);
        await act(async () => (document.querySelectorAll(".mn_Choice")[1] as HTMLElement).click());
        expect(onAddMission).toHaveBeenCalledWith("ms_205");
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("renames the project, showing why when it fails", async () => {
        const onRename = jest.fn().mockResolvedValueOnce("Couldn't rename.").mockResolvedValueOnce(null);
        render({ onRename });
        click(document.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Rename…"));
        const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
        expect(input.value).toBe("App reliability");
        const rename = byText('[role="dialog"] button', "Rename") as HTMLButtonElement;
        expect(rename.disabled).toBe(true);
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "App health");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => byText('[role="dialog"] button', "Rename").click());
        expect(onRename).toHaveBeenCalledWith("App health");
        expect(document.querySelector('[role="alert"]')!.textContent).toBe("Couldn't rename.");
        await act(async () => byText('[role="dialog"] button', "Rename").click());
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("closes the project after confirming", async () => {
        const onCloseProject = jest.fn().mockResolvedValue(null);
        render({ onCloseProject });
        click(document.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Close project…"));
        expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
            "Close “App reliability”? Its missions stay as they are.",
        );
        await act(async () => byText('[role="dialog"] button', "Close project").click());
        expect(onCloseProject).toHaveBeenCalledWith("");
    });

    it("merges into another open project", async () => {
        const onMerge = jest.fn().mockResolvedValue(null);
        render({ onMerge });
        click(document.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Merge into…"));
        expect(text(".mn_Choice_title")).toEqual(["Visual refresh", "Release train"]);
        await act(async () => (document.querySelector(".mn_Choice") as HTMLElement).click());
        expect(onMerge).toHaveBeenCalledWith("pj_refresh");
    });

    it("asks the Coordinator, and says so", async () => {
        const onAskCoordinator = jest.fn().mockResolvedValue(true);
        render({ onAskCoordinator });
        click(document.querySelector('[aria-label="Project actions"]'));
        await act(async () => byText('[role="menuitem"]', "Ask the Coordinator about this").click());
        expect(onAskCoordinator).toHaveBeenCalled();
        expect(document.querySelector(".mn_PjNote")!.textContent).toBe("Asked the Coordinator.");
    });
});

describe("client project actions", () => {
    function signedIn(): { client: MatronJournalClient; api: Record<string, jest.Mock> } {
        const client = new MatronJournalClient();
        const api = {
            patchProject: jest.fn().mockResolvedValue({ project: {} }),
            closeProject: jest.fn().mockResolvedValue({ project: {} }),
        };
        (client as unknown as { api: unknown }).api = api;
        jest.spyOn(client, "loadProjects").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadProject").mockResolvedValue(undefined as never);
        return { client, api };
    }

    it("renames through PATCH /projects/:id, refusing a blank name", async () => {
        const { client, api } = signedIn();
        expect(await client.renameTrackerProject("pj_1", "  ")).toBe("A project needs a name.");
        expect(api.patchProject).not.toHaveBeenCalled();
        expect(await client.renameTrackerProject("pj_1", " New name ")).toBeNull();
        expect(api.patchProject).toHaveBeenCalledWith("pj_1", { title: "New name" });
    });

    it("closes through POST /projects/:id/close with a summary", async () => {
        const { client, api } = signedIn();
        expect(await client.closeTrackerProject("pj_1", "")).toBeNull();
        expect(api.closeProject).toHaveBeenCalledWith("pj_1", "Closed.");
        await client.closeTrackerProject("pj_1", " Shipped. ");
        expect(api.closeProject).toHaveBeenLastCalledWith("pj_1", "Shipped.");
    });

    it("reports a refusal", async () => {
        const { client, api } = signedIn();
        api.closeProject.mockRejectedValue(new Error("open missions"));
        expect(await client.closeTrackerProject("pj_1", "x")).toMatch(/open missions/);
    });
});

describe("TrackerPane with look.projects", () => {
    function renderPane(): void {
        const fixture = projectFixture(NOW);
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: [],
            missions: fixture.missions,
            projects: fixture.projects,
            trackerView: { open: true, view: "missions", selectedProjectId: fixture.detail.project.num },
            trackerProject: fixture.detail,
        } as ClientState;
        for (const name of ["loadInbox", "loadMissions", "loadProjects", "loadProject", "loadBriefing"] as const)
            jest.spyOn(client, name).mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
    }

    it("shows the current project page by default", () => {
        renderPane();
        expect(container.querySelector(".mn_ProjectHost")).toBeNull();
        expect(container.querySelector(".mj_ProjectPage")).not.toBeNull();
    });

    it("shows the new project page when look.projects is new, and back when set to current", () => {
        setLook("projects", "new");
        renderPane();
        expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBe("new");
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("App reliability");
        act(() => setLook("projects", "current"));
        expect(container.querySelector(".mn_ProjectHost")).toBeNull();
        expect(container.querySelector(".mj_ProjectPage")).not.toBeNull();
    });
});
