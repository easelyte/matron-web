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
import { reloadLooks, setLook } from "../look";
import { projectFixture, projectSummaryFixture } from "../new/project/fixtures";
import { addableMissions, decisionWord, fileBadge, missionDot } from "../new/project/model";
import { ShellHistoryContext, TrackerHeadHost } from "../new/shell/HistoryArrows";
import { ProjectMount } from "../new/project/ProjectMount";
import { ProjectSections } from "../new/project/ProjectSections";
import { ProjectScreen, type ProjectScreenProps } from "../new/project/ProjectScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, ProjectDetail, TimelineProjectHistoryPage, TimelineProjectSummary } from "../types";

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
    it("keeps Back's label in the head and hides the link where the Projects column shows", () => {
        render();
        expect(text(".mn_PageHead .mn_Back_label")).toEqual(["Projects"]);
        const css = readFileSync("src/journal/new/project/project.pcss", "utf8");
        expect(css).toMatch(/\[data-side="on"\] \.mn_ProjectHost \.mn_Back \{\s*display: none;/);
    });

    it("hides desktop-only cards and folds on phone widths", () => {
        const css = readFileSync("src/journal/new/project/project.pcss", "utf8");
        expect(css).toMatch(
            /@container page \(max-width: 599px\) \{[^}]*\[data-look="new"\] \.mn_ProjectHost \.mn_PjLatestCard,\s*\[data-look="new"\] \.mn_ProjectHost \.mn_PjFolds \{\s*display: none;/,
        );
    });

    it("shows the head: title, needs-you pill, pulse and sessions lines", () => {
        render();
        expect(text(".mn_PageTitle")).toEqual(["App reliability"]);
        expect(text(".mn_PageHead .mn_NeedPill")).toEqual(["Needs you · 5"]);
        expect(text(".mn_PjPulse_part")).toEqual(["2 running", "2 waiting", "1 idle", "1 closed"]);
        expect(document.querySelector(".mn_PjPulse_meta")!.textContent).toMatch(/^5 sessions on 2 boxes/);
        expect(document.querySelector(".mn_StatusCard")!.textContent).toContain(
            "Restarts are safe and the battery fix is almost in.",
        );
    });

    it("shows the empty project panels with a status, label and glyph", () => {
        const { detail } = projectFixture(NOW);
        render({
            detail: {
                ...detail,
                project: { ...detail.project, status: null, body: "" },
                missions: [],
                needs_you: [],
                recent_milestones: [],
                sessions_by_box: {},
                decisions: undefined,
                files: undefined,
                milestones: undefined,
            },
        });
        expect(text(".mn_ScreenEmpty > span")).toEqual([
            "No status yet.",
            "Nothing waiting.",
            "Nothing has happened on this project yet.",
            "No open missions.",
            "No files yet",
            "No sessions are working on it.",
        ]);
        expect(document.querySelectorAll(".mn_ScreenEmpty > svg")).toHaveLength(6);
        expect(document.querySelector(".mn_PjNeedsCard")!.classList.contains("mn_Card_need")).toBe(false);
        expect(text(".mn_PjNeedsCard .mn_Card_count")).toEqual([]);
        expect(text(".mn_PjMissionsCard .mn_Card_count")).toEqual([]);
    });

    it("shows three items that need you, then all of them", () => {
        const props = render();
        expect(document.querySelector(".mn_PjNeedsCard")!.classList.contains("mn_Card_need")).toBe(true);
        expect(text(".mn_PjNeedsCard .mn_Card_count")).toEqual(["5"]);
        expect(text(".mn_PjNeedsCard .mn_Num")).toEqual(["#301", "#302", "#311"]);
        click(byText(".mn_PjNeedsCard .mn_TextButton", "Show all 5"));
        expect(document.querySelectorAll(".mn_PjNeedsCard .mn_NeedRow")).toHaveLength(5);
        expect(text(".mn_PjNeedsCard .mn_TextButton")).toEqual(["Show fewer"]);
        click(document.querySelector(".mn_PjNeedsCard .mn_NeedRow"));
        expect(props.onOpenItem).toHaveBeenCalledWith(301);
    });

    it("shows only the closed count when all missions are closed", () => {
        const { detail } = projectFixture(NOW);
        render({ detail: { ...detail, missions: detail.missions.filter((mission) => mission.state !== "open") } });
        expect(text(".mn_PjMissionsCard .mn_Card_count")).toEqual(["1 closed"]);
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
            "Ask the Coordinator about this",
            "Rename…",
            "Merge into…",
            "Close project…",
        ]);
        expect(document.querySelector('[role="menu"]')?.classList.contains("mn_Menu_wide")).toBe(true);
        expect(document.querySelectorAll('[role="menuitem"] svg')).toHaveLength(4);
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

    it("puts Add a mission only in the phone menu", () => {
        const width = window.innerWidth;
        Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
        try {
            render({ onAddMission: jest.fn(), onRename: jest.fn() });
            expect(document.querySelector(".mn_PjAdd")).toBeNull();
            click(document.querySelector('[aria-label="Project actions"]'));
            expect(text('[role="menuitem"]')).toEqual(["Add a mission", "Rename…"]);
        } finally {
            Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
        }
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

    it("returns focus to the menu trigger when Escape dismisses a confirmation", () => {
        render({ onRename: jest.fn() });
        const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Project actions"]')!;
        click(trigger);
        click(byText('[role="menuitem"]', "Rename…"));
        const dialog = document.querySelector('[role="dialog"]')!;
        act(() => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(document.activeElement).toBe(trigger);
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
        click(document.querySelector(".mn_Choice"));
        expect(onMerge).not.toHaveBeenCalled();
        expect(text(".mn_SheetText")).toEqual([
            "Merge “App reliability” into “Visual refresh”? Its missions move and App reliability closes.",
        ]);
        click(byText('[role="dialog"] button', "Back"));
        expect(text(".mn_Choice_title")).toEqual(["Visual refresh", "Release train"]);
        click(document.querySelector(".mn_Choice"));
        await act(async () => byText(".mn_PillButton_danger", "Merge").click());
        expect(onMerge).toHaveBeenCalledWith("pj_refresh");
    });

    it("shows loading and retry instead of an empty mission list", () => {
        const onRetryMissions = jest.fn();
        const props = render({ missions: undefined, onAddMission: jest.fn(), onRetryMissions });
        click(byText(".mn_PillButton", "+ Mission"));
        expect(text(".mn_Choices")).toEqual(["Loading…"]);
        render({ ...props, missionsError: "Could not load missions." });
        expect(text('[role="alert"]')).toEqual(["Could not load missions."]);
        click(byText('[role="dialog"] button', "Try again"));
        expect(onRetryMissions).toHaveBeenCalledTimes(1);
        render({ ...props, missions: [] });
        expect(text(".mn_Choices")).toEqual(["No open mission outside this project."]);
    });

    it.each(["add", "rename", "merge", "close"])("keeps the %s sheet open while busy", async (kind) => {
        let finish!: (error: string) => void;
        const action = jest.fn(
            () =>
                new Promise<string>((resolve) => {
                    finish = resolve;
                }),
        );
        render({ onAddMission: action, onRename: action, onMerge: action, onCloseProject: action });
        if (kind === "add") {
            click(byText(".mn_PillButton", "+ Mission"));
            click(document.querySelector(".mn_Choice"));
        } else {
            click(document.querySelector('[aria-label="Project actions"]'));
            click(
                byText(
                    '[role="menuitem"]',
                    kind === "rename" ? "Rename…" : kind === "merge" ? "Merge into…" : "Close project…",
                ),
            );
            if (kind === "rename") {
                const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
                act(() => {
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "New name");
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                });
            }
            if (kind === "merge") click(document.querySelector(".mn_Choice"));
            click(
                byText(
                    '[role="dialog"] button',
                    kind === "rename" ? "Rename" : kind === "merge" ? "Merge" : "Close project",
                ),
            );
        }
        const dialog = document.querySelector('[role="dialog"]')!;
        expect(
            (byText('[role="dialog"] button', kind === "merge" ? "Back" : "Cancel") as HTMLButtonElement).disabled,
        ).toBe(true);
        if (kind === "merge") expect(text(".mn_PillButton_danger")).toEqual(["Merging…"]);
        click(dialog.querySelector('[aria-label="Close"]'));
        act(() => {
            dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        expect(document.querySelector('[role="dialog"]')).toBe(dialog);
        expect(action).toHaveBeenCalledTimes(1);
        await act(async () => finish("Try later."));
        expect(text('[role="alert"]')).toEqual(["Try later."]);
        click(dialog.querySelector('[aria-label="Close"]'));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("does not fetch images until near view and caps concurrent fetches", async () => {
        const original = globalThis.IntersectionObserver;
        const callbacks: IntersectionObserverCallback[] = [];
        const disconnect = jest.fn();
        const observer = jest.fn((callback: IntersectionObserverCallback) => {
            callbacks.push(callback);
            return { observe: jest.fn(), disconnect };
        });
        globalThis.IntersectionObserver = observer as unknown as typeof IntersectionObserver;
        const pending: ((url: string) => void)[] = [];
        const thumbUrl = jest.fn(() => new Promise<string>((resolve) => pending.push(resolve)));
        try {
            const { detail } = projectFixture(NOW);
            const files = detail.files!;
            const rows = Array.from({ length: 5 }, (_, index) => ({ ...files.rows[0], blob_id: `image-${index}` }));
            render({ detail: { ...detail, files: { ...files, rows } }, thumbUrl });
            expect(thumbUrl).not.toHaveBeenCalled();
            expect(observer).toHaveBeenCalledWith(
                expect.any(Function),
                expect.objectContaining({ rootMargin: expect.any(String) }),
            );
            const notify = (callback: IntersectionObserverCallback, isIntersecting: boolean): void =>
                callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
            act(() => callbacks.forEach((cb) => notify(cb, false)));
            expect(thumbUrl).not.toHaveBeenCalled();
            act(() => callbacks.forEach((cb) => notify(cb, true)));
            expect(thumbUrl).toHaveBeenCalledTimes(3);
            await act(async () => pending[0]("blob:thumb"));
            expect(thumbUrl).toHaveBeenCalledTimes(4);
            expect(document.querySelector(".mn_PjFile_thumb img")?.getAttribute("loading")).toBe("lazy");
            expect(document.querySelector(".mn_PjFile_thumb img")?.getAttribute("decoding")).toBe("async");
            await act(async () => pending.slice(1).forEach((resolve) => resolve("blob:thumb")));
            expect(thumbUrl).toHaveBeenCalledTimes(5);
            await act(async () => pending[4]("blob:thumb"));
            expect(disconnect).toHaveBeenCalled();
        } finally {
            globalThis.IntersectionObserver = original;
        }
    });

    it("asks the Coordinator, and says so", async () => {
        jest.useFakeTimers();
        try {
            let finish!: (ok: boolean) => void;
            const onAskCoordinator = jest.fn(
                () =>
                    new Promise<boolean>((resolve) => {
                        finish = resolve;
                    }),
            );
            render({ onAskCoordinator });
            click(document.querySelector('[aria-label="Project actions"]'));
            click(byText('[role="menuitem"]', "Ask the Coordinator about this"));
            expect(text(".mn_PjNote")).toEqual(["Asking…"]);
            click(document.querySelector('[aria-label="Project actions"]'));
            click(byText('[role="menuitem"]', "Asking…"));
            expect(onAskCoordinator).toHaveBeenCalledTimes(1);
            await act(async () => finish(true));
            expect(document.querySelector(".mn_Toast_text")?.textContent).toBe("Asked the Coordinator.");
            act(() => jest.advanceTimersByTime(4200));
            expect(document.querySelector(".mn_Toast")).toBeNull();
            click(document.querySelector('[aria-label="Project actions"]'));
            click(byText('[role="menuitem"]', "Asked the Coordinator"));
            expect(onAskCoordinator).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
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

    it("applies the PATCH project before the refetches finish", async () => {
        const { client, api } = signedIn();
        const { detail, projects } = projectFixture(NOW);
        const project = { ...detail.project, title: "New name" };
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            trackerProject: detail,
            projects,
        };
        api.patchProject.mockResolvedValue({ project });
        let finish!: () => void;
        jest.mocked(client.loadProjects).mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                }),
        );
        const rename = client.renameTrackerProject(project.id, project.title);
        await Promise.resolve();
        expect(client.getSnapshot().trackerProject?.project).toEqual(project);
        expect(client.getSnapshot().projects?.find((entry) => entry.id === project.id)).toEqual(project);
        expect(client.loadProject).toHaveBeenCalledWith(project.num);
        finish();
        expect(await rename).toBeNull();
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

it("carries the installed window's Back and Forward in its head on a phone", () => {
    const fixture = projectFixture(NOW);
    const controls = { canBack: true, canForward: false, back: jest.fn(), forward: jest.fn() };
    act(() =>
        root.render(
            <ShellHistoryContext.Provider value={{ controls, slot: "tracker", phone: true }}>
                <TrackerHeadHost>
                    <ProjectScreen
                        detail={fixture.detail}
                        now={NOW}
                        onBack={jest.fn()}
                        onOpenMission={jest.fn()}
                        onOpenItem={jest.fn()}
                    />
                </TrackerHeadHost>
            </ShellHistoryContext.Provider>,
        ),
    );
    expect(document.querySelector(".mn_PageHead .mn_ShellHistory")).not.toBeNull();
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

    it("shows the new project page when look.projects is new, and back when set to current", async () => {
        setLook("projects", "new");
        renderPane();
        expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBe("new");
        // The new Projects layout is a deferred chunk; its loading fallback has no live detail.
        for (let i = 0; i < 20 && !container.querySelector(".mn_PageTitle"); i++) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        }
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("App reliability");
        act(() => setLook("projects", "current"));
        expect(container.querySelector(".mn_ProjectHost")).toBeNull();
        expect(container.querySelector(".mj_ProjectPage")).not.toBeNull();
    });
});

describe("project summary", () => {
    it("uses the timeline copy, shares through the action menu, and opens an item or section", () => {
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(NOW, detail);
        const onOpenSection = jest.fn();
        const onShare = jest.fn();
        const props = render({ detail, summary, onOpenSection, onShare });
        expect(text("h1")).toEqual(["Docs site launch"]);
        expect(text(".mn_PjSentence")).toEqual([summary.sentence]);
        expect(text(".mn_PjLabel")).toEqual(["Next", "Needs you"]);
        expect(text("[data-section] .mn_PjRowTitle")).toEqual(["This week and before", "Missions", "Files"]);
        expect(text("[data-section] .mn_PjCount")).toEqual(["4 weeks", "3 open, 1 done", "5"]);
        expect(text(".mn_PjLatestCard, .mn_StatusCard, .mn_PjMissionsCard, .mn_PjFilesCard")).toEqual([]);
        expect(container.querySelector(".mn_PjPicture")).toBeTruthy();
        expect(text(".mn_PjFold_title")).toEqual(["Decisions", "Sessions on it now", "About this project"]);
        click(container.querySelector('[aria-label="Waiting for you: Approve the getting-started copy"]'));
        expect(props.onOpenItem).toHaveBeenCalledWith(detail.needs_you[0].num);
        for (const section of ["history", "missions", "files"]) {
            click(container.querySelector(`[data-section="${section}"]`));
            expect(onOpenSection).toHaveBeenLastCalledWith(section);
        }
        click(container.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Share…"));
        expect(onShare).toHaveBeenCalledTimes(1);
    });

    it("keeps all zero rows visible and disabled, while a done-only project can open Missions", () => {
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(
            NOW,
            detail,
            new Set(["next", "needs", "history", "missions", "files"]),
        );
        const onOpenSection = jest.fn();
        const props = render({ detail, summary, onOpenSection });
        expect(text(".mn_PjLabel, .mn_PjSentence, .mn_PjPicture")).toEqual([]);
        expect(text("[data-section]:disabled .mn_PjCount")).toEqual(["0 weeks", "0 open, 0 done", "0"]);
        click(container.querySelector('[data-section="files"]'));
        expect(onOpenSection).not.toHaveBeenCalled();
        render({ ...props, summary: { ...summary, counts: { ...summary.counts, missions_done: 1 } } });
        click(container.querySelector('[data-section="missions"]'));
        expect(onOpenSection).toHaveBeenCalledWith("missions");
    });

    it("shows a plain overflow until detail arrives, then appends unique waits without a collapse control", () => {
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(NOW, detail, new Set(), true);
        const props = render({ detail: { ...detail, needs_you: detail.needs_you.slice(0, 10) }, summary });
        expect(text("p.mn_PjMore")).toEqual(["and 2 more"]);
        expect(text('[aria-label^="Waiting for you:"]')).toHaveLength(10);
        render({ ...props, detail });
        click(container.querySelector("button.mn_PjMore"));
        expect(text(".mn_PjMore")).toEqual([]);
        expect(text('[aria-label^="Waiting for you:"]').slice(-2)).toEqual([
            "Approve the help links",
            "Review the fallback page",
        ]);
        click(container.querySelector('[aria-label="Waiting for you: Review the fallback page"]'));
        expect(props.onOpenItem).toHaveBeenCalledWith(340);
    });
});

describe("project timeline reads", () => {
    it("retries a transient summary failure, then uses the compatibility page on a 404", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const summary = jest
            .spyOn(client, "fetchTimelineProject")
            .mockRejectedValueOnce(new JournalApiError("Unavailable", 503))
            .mockRejectedValueOnce(new JournalApiError("Not found", 404));
        const history = jest.spyOn(client, "fetchTimelineProjectHistory");
        await act(async () => root.render(<ProjectMount client={client} detail={detail} onBack={jest.fn()} />));
        expect(text('[role="alert"]')[0]).toContain("Couldn't load this part");
        expect(container.querySelector(".mn_PjLatestCard")).toBeNull();
        await act(async () => byText("button", "Retry").click());
        expect(summary).toHaveBeenCalledTimes(2);
        expect(container.querySelector(".mn_PjLatestCard")).toBeTruthy();
        expect(history).not.toHaveBeenCalled();
    });

    it("follows a merge through the detail reader and ignores an earlier project's summary", async () => {
        const client = new MatronJournalClient();
        const first = projectFixture(NOW).detail;
        const second = projectFixture(NOW).detail;
        second.project = { ...second.project, id: "project-b", num: 45 };
        const { summary } = projectSummaryFixture(NOW, second);
        let resolveFirst!: (summary: TimelineProjectSummary) => void;
        const request = jest
            .spyOn(client, "fetchTimelineProject")
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    }),
            )
            .mockResolvedValueOnce({ ...summary, project: { ...summary.project, id: "project-c", num: 46 } });
        const load = jest.spyOn(client, "loadProject").mockResolvedValue(undefined);
        const mount = (detail: ProjectDetail) => <ProjectMount client={client} detail={detail} onBack={jest.fn()} />;
        await act(async () => root.render(mount(first)));
        await act(async () => root.render(mount(second)));
        await act(async () => resolveFirst(summary));
        expect(request.mock.calls).toEqual([[first.project.id], [second.project.id]]);
        expect(load.mock.calls).toEqual([[second.project.num]]);
        expect(text("h1")).toEqual([second.project.title]);
        expect(text("[data-section]")).toEqual([]);
    });

    it("opens History on demand, retries a cursor, appends unique weeks, and keeps them on return", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const fixture = projectSummaryFixture(NOW, detail);
        jest.spyOn(client, "fetchTimelineProject").mockResolvedValue(fixture.summary);
        const history = jest
            .spyOn(client, "fetchTimelineProjectHistory")
            .mockResolvedValueOnce(fixture.history)
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({ weeks: [fixture.history.weeks[1], ...fixture.earlier.weeks], next_before: null });
        const focus = jest.spyOn(client, "focusMessage").mockResolvedValue(true);
        const renderMount = (section?: "history") =>
            root.render(
                <ProjectMount client={client} detail={detail} onBack={jest.fn()} section={section} now={NOW} />,
            );
        await act(async () => renderMount());
        expect(history).not.toHaveBeenCalled();
        await act(async () => renderMount("history"));
        await act(async () => {});
        expect(text(".mn_PjWeek .mn_PjLabel")).toEqual(["This week", "Last week"]);
        expect(text(".mn_PjMore")).toEqual(["4 more"]);
        click(byText(".mn_PjRowTitle", "Search is live on staging").parentElement);
        const milestone = fixture.history.weeks[0].milestones[0];
        expect(focus).toHaveBeenCalledWith(milestone.convo_id, milestone.seq);
        await act(async () => byText("button", "Load earlier weeks").click());
        expect(text(".mn_PjWeek .mn_PjLabel")).toHaveLength(2);
        await act(async () => byText("button", "Retry").click());
        expect(text(".mn_PjWeek .mn_PjLabel")).toHaveLength(4);
        expect(text(".mn_TextButton")).not.toContain("Load earlier weeks");
        await act(async () => renderMount());
        expect(document.activeElement).toBe(container.querySelector('[data-section="history"]'));
        await act(async () => renderMount("history"));
        expect(text(".mn_PjWeek .mn_PjLabel")).toHaveLength(4);
        expect(history.mock.calls).toEqual([
            [detail.project.id, undefined],
            [detail.project.id, fixture.history.next_before],
            [detail.project.id, fixture.history.next_before],
        ]);
    });

    it("discards a pending History page when the project changes", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const fixture = projectSummaryFixture(NOW, detail);
        const another = { ...detail, project: { ...detail.project, id: "project-b" } };
        let resolve!: (page: TimelineProjectHistoryPage) => void;
        jest.spyOn(client, "fetchTimelineProjectHistory")
            .mockImplementationOnce(
                () =>
                    new Promise((done) => {
                        resolve = done;
                    }),
            )
            .mockResolvedValueOnce({ weeks: [], next_before: null });
        const props = {
            client,
            section: "history" as const,
            now: NOW,
            onBack: jest.fn(),
            onOpenItem: jest.fn(),
            onOpenMission: jest.fn(),
            thumbUrl: jest.fn(),
        };
        await act(async () => root.render(<ProjectSections {...props} detail={detail} key={detail.project.id} />));
        await act(async () => root.render(<ProjectSections {...props} detail={another} key={another.project.id} />));
        await act(async () => resolve(fixture.history));
        expect(text(".mn_PjWeek")).toEqual([]);
        expect(text("p")).toContain("No weeks yet");
    });

    it("fetches only file pages, drops duplicate rows, and exhausts the cursor", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const fixture = projectSummaryFixture(NOW, detail);
        const row = fixture.moreFiles.rows[0];
        const projectFeed = jest
            .fn()
            .mockResolvedValue({ ...fixture.moreFiles, rows: [detail.files!.rows[0], row, row] });
        Object.assign(client, { api: { projectFeed }, state: { ...client.getSnapshot(), trackerProject: detail } });
        await Promise.all([client.loadMoreProjectActivity("files"), client.loadMoreProjectActivity("files")]);
        await client.loadMoreProjectActivity("files");
        expect(projectFeed.mock.calls).toEqual([[detail.project.id, "files", detail.files!.next_before]]);
        expect(client.getSnapshot().trackerProject?.files?.rows).toEqual([...detail.files!.rows, row]);
        expect(client.getSnapshot().trackerProject?.files?.next_before).toBeNull();
    });

    it("opens Done missions and routes non-media files to their item or chat", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const fixture = projectSummaryFixture(NOW, detail, new Set(), false, true);
        detail.files!.rows.push(...fixture.moreFiles.rows);
        const focus = jest.spyOn(client, "focusMessage").mockResolvedValue(true);
        const props = {
            client,
            detail,
            now: NOW,
            onBack: jest.fn(),
            onOpenItem: jest.fn(),
            onOpenMission: jest.fn(),
            thumbUrl: jest.fn(),
        };
        await act(async () => root.render(<ProjectSections {...props} section="missions" />));
        expect(text(".mn_PjLabel")).toEqual(["Done"]);
        expect(text(".mn_PjCount")).toEqual(["Shipped with the last release."]);
        click(container.querySelector(".mn_PjRow"));
        expect(props.onOpenMission).toHaveBeenCalledWith(172);
        await act(async () => root.render(<ProjectSections {...props} section="files" />));
        click(container.querySelector('[title="Review notes.md"]'));
        expect(props.onOpenItem).toHaveBeenCalledWith(301);
        click(container.querySelector('[title="soak-report.md"]'));
        expect(focus).toHaveBeenCalledWith("c-191", 4);
    });
});
