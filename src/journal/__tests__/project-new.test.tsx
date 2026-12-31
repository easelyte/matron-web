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
import { missionFixture, waitingItemFixture } from "../new/mission/fixtures";
import { MissionMount } from "../new/mission/MissionMount";
import { projectFixture, projectSummaryFixture } from "../new/project/fixtures";
import { addableMissions, decisionWord } from "../new/project/model";
import { MoreNavigationContext, type ShellHistoryControls } from "../new/shell/routes";
import { ShellHistoryContext, TrackerHeadHost } from "../new/shell/HistoryArrows";
import { ProjectMount } from "../new/project/ProjectMount";
import { ProjectSections } from "../new/project/ProjectSections";
import { ProjectScreen, type ProjectScreenProps } from "../new/project/ProjectScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, ProjectDetail, TimelineProjectHistoryPage, TimelineProjectSummary } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 10, 11, 15, 0, 0);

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

function typeStatus(textarea: HTMLTextAreaElement, value: string): void {
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

describe("project model", () => {
    it("offers open missions from other projects or none for + Mission", () => {
        const { detail, missions } = projectFixture(NOW);
        expect(addableMissions(missions, detail).map((m) => m.num)).toEqual([201, 205]);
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
        expect(css).toMatch(/\[data-side="on"\] \.mn_ProjectHost \.mn_Back,/);
    });

    it("shows decision rows and opens Chats and About from the footer", () => {
        const { onOpenItem } = render({ sharedWith: <p>Shared with alice</p> });
        expect(text(".mn_PjDecisions .mn_DecList_title")).toHaveLength(2);
        click(container.querySelector(".mn_PjDecisions .mn_DecList_row"));
        expect(onOpenItem).toHaveBeenCalledWith(320);
        click(container.querySelector('[data-pill="chats"]'));
        expect(text(".mn_FootPanel")).toEqual(["box-a 3\u00a0· box-b 2"]);
        click(container.querySelector('[data-pill="about"]'));
        expect(text(".mn_FootPanel")[0]).toContain("Shared with alice");
    });

    it("pairs health dots with words and exposes the facts editor on supported open projects", async () => {
        const { detail } = projectFixture(NOW);
        Object.assign(detail.project, { health: "risk", due: "2026-11-15" });
        const mission = detail.missions.find((row) => row.state === "open")!;
        mission.health = "off";
        const save = jest.fn().mockResolvedValue(null);
        render({ detail, onEditFacts: save });
        expect(text(".mn_PjStatus .mn_BriefMarks")[0]).toContain("At risk");
        expect(text('.mn_PjNow [data-health="off"]')[0]).toContain("Off track");
        click(document.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Health and due date…"));
        click(document.querySelector('[aria-label="Let your agent decide due date"]'));
        await act(async () => byText('[role="dialog"] button', "Save").click());
        expect(save).toHaveBeenCalledWith({ due: null });
    });

    it.each(["older", "closed"] as const)("omits the facts action on %s projects", (kind) => {
        const { detail } = projectFixture(NOW);
        if (kind === "closed") Object.assign(detail.project, { state: "closed", health: null });
        render({ detail, onEditFacts: jest.fn(), onTransfer: jest.fn() });
        click(document.querySelector('[aria-label="Project actions"]'));
        expect(text('[role="menuitem"]')).not.toContain("Health and due date…");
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
        expect(document.querySelector('[role="menu"]')?.classList.contains("mn_Menu_wide")).toBe(true);
        expect(document.querySelectorAll('[role="menuitem"] svg')).toHaveLength(5);
        act(() => root.unmount());
        root = createRoot(container);
        const fixture = projectFixture(NOW);
        render({
            detail: { ...fixture.detail, project: { ...fixture.detail.project, state: "closed" } },
            onRename: jest.fn(),
            onCloseProject: jest.fn(),
        });
        expect(document.querySelector('[aria-label="Project actions"]')).toBeNull();
    });

    it("adds a mission from + Mission", async () => {
        const onAddMission = jest.fn().mockResolvedValue(null);
        render({ onAddMission });
        click(document.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Add a mission"));
        expect(text(".mn_Choice_title")).toEqual(["#201 Dense-row mock-ups", "#205 Retire the old status page"]);
        await act(async () => (document.querySelectorAll(".mn_Choice")[1] as HTMLElement).click());
        expect(onAddMission).toHaveBeenCalledWith("ms_205", expect.objectContaining({ seen: [] }));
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
        expect(onRename).toHaveBeenCalledWith({ title: "App health" });
        expect(document.querySelector('[role="alert"]')!.textContent).toBe("Couldn't rename.");
        await act(async () => byText('[role="dialog"] button', "Rename").click());
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("gives the project an emoji and a colour from the Rename sheet, where the journal keeps them", async () => {
        const onRename = jest.fn().mockResolvedValue(null);
        const openSheet = async (): Promise<void> => {
            click(document.querySelector('[aria-label="Project actions"]'));
            await act(async () => byText('[role="menuitem"]', "Rename…").click());
        };
        render({ onRename });
        await openSheet();
        expect(document.querySelector(".mn_ProjectLook")).toBeNull();
        act(() => root.unmount());
        root = createRoot(container);
        render({ onRename, looks: true });
        await openSheet();
        const radios = [...document.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')];
        expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
            "Red",
            "Orange",
            "Yellow",
            "Green",
            "Teal",
            "Blue",
            "Purple",
            "Pink",
            "No colour",
        ]);
        expect(radios.map((radio) => radio.checked)).toEqual([...Array(8).fill(false), true]);
        const rename = byText('[role="dialog"] button', "Rename") as HTMLButtonElement;
        expect(rename.disabled).toBe(true);
        click(document.querySelector('[aria-label="Choose an emoji"]'));
        click(document.querySelector('[aria-label="rocket release launch"]'));
        // A pick folds the grid away and shows on the button.
        expect(document.querySelector('[aria-label="Emoji picker"]')).toBeNull();
        expect(document.activeElement?.textContent).toBe("🚀");
        act(() => radios[4].click());
        expect(rename.disabled).toBe(false);
        await act(async () => rename.click());
        expect(onRename).toHaveBeenCalledWith({ emoji: "🚀", colour: "teal" });
    });

    it("saves only what was changed in the Rename sheet, over a rename made elsewhere meanwhile", async () => {
        const onRename = jest.fn().mockResolvedValue("offline");
        const { detail } = projectFixture(NOW);
        const show = (over: object): void =>
            void render({ onRename, looks: true, detail: { ...detail, project: { ...detail.project, ...over } } });
        show({ emoji: "🌱", colour: "teal" });
        click(document.querySelector('[aria-label="Project actions"]'));
        await act(async () => byText('[role="menuitem"]', "Rename…").click());
        show({ title: "Renamed elsewhere", emoji: "🚀", colour: "teal" });
        const pick = (name: string): void =>
            act(() => document.querySelector<HTMLInputElement>(`[role="radiogroup"] [aria-label="${name}"]`)!.click());
        const save = async (): Promise<void> => act(async () => byText('[role="dialog"] button', "Rename").click());
        pick("Pink");
        await save();
        expect(onRename).toHaveBeenLastCalledWith({ colour: "pink" });
        pick("No colour");
        await save();
        expect(onRename).toHaveBeenLastCalledWith({ colour: null });
    });

    it("shows the emoji on its colour before the title, and nothing without either", () => {
        const { detail } = projectFixture(NOW);
        render({ detail });
        expect(document.querySelector(".mn_PjTile")).toBeNull();
        render({ detail: { ...detail, project: { ...detail.project, emoji: "🚀", colour: "teal" } } });
        const tile = document.querySelector("h1 > .mn_PjTile")!;
        expect([tile.textContent, tile.getAttribute("data-project-colour")]).toEqual(["🚀", "teal"]);
        expect(tile.getAttribute("aria-hidden")).toBe("true");
        render({ detail: { ...detail, project: { ...detail.project, emoji: "", colour: "pink" } } });
        expect(document.querySelector("h1 > .mn_PjTile svg")).not.toBeNull();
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
        expect(onMerge).toHaveBeenCalledWith("pj_refresh", false, expect.objectContaining({ seen: [] }));
    });

    it("shows loading and retry instead of an empty mission list", () => {
        const onRetryMissions = jest.fn();
        const props = render({ missions: undefined, onAddMission: jest.fn(), onRetryMissions });
        click(document.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Add a mission"));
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
            click(document.querySelector('[aria-label="Project actions"]'));
            click(byText('[role="menuitem"]', "Add a mission"));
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
            act(() =>
                root.render(
                    <ProjectSections
                        client={new MatronJournalClient()}
                        detail={{ ...detail, files: { ...files, rows } }}
                        section="files"
                        now={NOW}
                        onBack={jest.fn()}
                        onOpenItem={jest.fn()}
                        onOpenMission={jest.fn()}
                        thumbUrl={thumbUrl}
                    />,
                ),
            );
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
            expect(document.querySelector(".mn_PjFilePicture img")?.getAttribute("decoding")).toBe("async");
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
        expect(await client.renameTrackerProject("pj_1", { title: "  " })).toBe("A project needs a name.");
        expect(api.patchProject).not.toHaveBeenCalled();
        expect(await client.renameTrackerProject("pj_1", { title: " New name " })).toBeNull();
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
        const rename = client.renameTrackerProject(project.id, { title: project.title });
        await Promise.resolve();
        expect(client.getSnapshot().trackerProject?.project).toEqual(project);
        expect(client.getSnapshot().projects?.find((entry) => entry.id === project.id)).toEqual(project);
        expect(client.loadProject).toHaveBeenCalledWith(project.num);
        finish();
        expect(await rename).toBeNull();
    });

    it("publishes the status returned by PATCH before refreshing the project", async () => {
        const { detail } = projectFixture(NOW);
        const project = { ...detail.project, status: "Ready to launch.", status_by: "user" as const };
        const client = new MatronJournalClient();
        const patchProject = jest.fn().mockResolvedValue({ project });
        Object.assign(client, { api: { patchProject }, state: { ...client.getSnapshot(), trackerProject: detail } });
        const loadProject = jest.spyOn(client, "loadProject").mockResolvedValue(undefined);
        await expect(client.setProjectStatus(project.id, project.status)).resolves.toBeNull();
        expect(patchProject).toHaveBeenCalledWith(project.id, { status: project.status });
        expect(client.getSnapshot().trackerProject?.project).toEqual(project);
        expect(loadProject).toHaveBeenCalledWith(project.num);
    });

    it("keeps a newer live status in the detail and list after a late PATCH", async () => {
        const { detail, projects } = projectFixture(NOW);
        const { project } = detail;
        const client = new MatronJournalClient();
        let finish!: (value: { project: typeof project }) => void;
        const live = { ...project, status: "Launched.", status_by: "agent" as const, status_updated_at: NOW + 2 };
        const older = {
            ...project,
            status: "Ready to launch.",
            status_by: "user" as const,
            status_updated_at: NOW + 1,
        };
        Object.assign(client, {
            state: { ...client.getSnapshot(), trackerProject: detail, projects },
            api: {
                patchProject: () => new Promise((resolve) => (finish = resolve)),
                project: jest
                    .fn()
                    .mockResolvedValueOnce({ ...detail, project: live })
                    .mockRejectedValueOnce(new Error("offline"))
                    .mockResolvedValueOnce({ ...detail, project: older }),
                projects: jest
                    .fn()
                    .mockResolvedValueOnce({ projects: [live] })
                    .mockRejectedValueOnce(new Error("offline"))
                    .mockResolvedValueOnce({ projects: [older] }),
            },
        });
        const saved = client.setProjectStatus(project.id, "Ready to launch.");
        await Promise.all([client.loadProject(project.num), client.loadProjects()]);
        finish({ project: older });
        await expect(saved).resolves.toBeNull();
        const expectLive = () => {
            expect(client.getSnapshot().trackerProject?.project.status).toBe(live.status);
            expect(client.getSnapshot().projects?.find((entry) => entry.id === project.id)?.status).toBe(live.status);
        };
        expectLive();
        await Promise.all([client.loadProject(project.num), client.loadProjects()]);
        expectLive();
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
                    <ProjectScreen detail={fixture.detail} now={NOW} onBack={jest.fn()} onOpenItem={jest.fn()} />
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
        jest.spyOn(client, "fetchTimelineProject").mockImplementation(() => new Promise(() => undefined));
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
    it("draws the detail, routes items and sections, and mounts About for transfer", () => {
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(NOW, detail);
        const onOpenSection = jest.fn();
        const onTransfer = jest.fn();
        const props = render({ detail, summary, onOpenSection, onTransfer, sharedWith: "Sharing" });
        expect(text("h1")).toEqual(["Docs site launch"]);
        expect(text(".mn_PjStatus .mn_BriefLead_big")).toEqual([detail.project.status]);
        expect(text(".mn_PjNext p")).toEqual([summary.next]);
        expect(text(".mn_PjByline")).toEqual(["Updated 20m ago by your agent"]);
        expect(text(".mn_PjPicture")).toEqual([]);
        expect(text(".mn_FootPanel")).toEqual([]);
        click(container.querySelector(".mn_WaitAsk_reply"));
        expect(props.onOpenItem).toHaveBeenCalledWith(detail.needs_you[0].num);
        for (const [selector, section] of [
            ['[data-section="history"]', "history"],
            ['[data-pill="missions"]', "missions"],
            ['[data-pill="files"]', "files"],
        ]) {
            click(container.querySelector(selector));
            expect(onOpenSection).toHaveBeenLastCalledWith(section);
        }
        click(container.querySelector('[aria-label="Project actions"]'));
        click(byText('[role="menuitem"]', "Transfer ownership…"));
        expect(text(".mn_FootPanel")[0]).toContain("Sharing");
        expect(onTransfer).toHaveBeenCalledTimes(1);
    });

    it("handles absent data, older journals, closed projects and long titles", () => {
        const { detail } = projectFixture(NOW);
        const props = render({ detail, onEditStatus: jest.fn(), onAddMission: jest.fn() });
        expect(text(".mn_PjByline")).toEqual(["Updated 20m ago by your agent"]);
        detail.project = { ...detail.project, status: null, body: "A".repeat(140) + "\n\nMore." };
        detail.missions = [];
        detail.files = undefined;
        detail.milestones = undefined;
        detail.decisions = undefined;
        render({ ...props, detail });
        expect(text(".mn_PjGoal")).toEqual(["A".repeat(140)]);
        expect(text(".mn_PjByline")).toEqual([]);
        expect(text(".mn_BriefLead_empty")).toEqual(["No status yet."]);
        expect(text(".mn_PjNow .mn_BriefEmpty")).toEqual(["No missions yet."]);
        expect(text(".mn_PjDone .mn_DoneRow_title")).toHaveLength(2);
        expect(text('[data-pill="files"], [data-pill="decisions"], [data-pill="missions"]')).toEqual([]);

        detail.missions = projectFixture(NOW).detail.missions.filter((row) => row.state === "closed");
        detail.project = {
            ...detail.project,
            body: "A".repeat(141),
            status: "Status",
            status_by: "user",
            status_updated_at: NOW,
            title: "X".repeat(200),
        };
        render({ ...props, detail });
        expect(text(".mn_PjGoal")).toEqual([]);
        expect(text(".mn_PjByline")).toEqual(["Edited by you just now"]);
        expect(text(".mn_PjNow .mn_BriefEmpty")).toEqual(["No open missions."]);
        expect(container.querySelector("h1")?.title).toBe("X".repeat(200));
        detail.project = { ...detail.project, state: "closed", close_summary: "Shipped." };
        render({ ...props, detail });
        expect(text(".mn_PjClosed")).toEqual(["Closed"]);
        expect(text(".mn_PjStatus .mn_BriefH_title")).toEqual(["How it ended"]);
        expect(text(".mn_PjStatus .mn_BriefLead_big")).toEqual(["Shipped."]);
        expect(text(".mn_PjNow, .mn_PjNext, .mn_PjEdit, .mn_PjAddHead")).toEqual([]);
        expect(text(".mn_WaitAsk")).toHaveLength(3);
    });

    it("reads only visible asks, reuses a refused answer's key, and marks a notice seen", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        jest.spyOn(client, "fetchTimelineProject").mockImplementation(() => new Promise(() => undefined));
        const read = jest.spyOn(client, "readItem").mockImplementation(async (num) => ({
            item: waitingItemFixture(
                detail.needs_you.find((ref) => ref.num === num)!,
                NOW,
            ),
            comments: [],
        }));
        jest.spyOn(client, "getSnapshot").mockReturnValue({
            ...client.getSnapshot(),
            trackerView: { open: true, view: "missions", selectedProjectId: detail.project.num },
        });
        const load = jest.spyOn(client, "loadProject").mockResolvedValue(undefined);
        const answer = jest.spyOn(client, "answerConsentItem").mockResolvedValueOnce(false).mockResolvedValue(true);
        const seen = jest.spyOn(client, "markItemSeen").mockResolvedValue(true);
        const open = jest.spyOn(client, "openTrackerItem").mockImplementation(() => {});
        await act(async () => root.render(<ProjectMount client={client} detail={detail} onBack={jest.fn()} />));
        expect(text(".mn_PjStatus .mn_BriefLead_big")).toEqual([detail.project.status]);
        expect(text(".mn_PjNext")).toEqual([]);
        expect(read.mock.calls.map(([num]) => num)).toEqual(detail.needs_you.slice(0, 3).map((ref) => ref.num));
        expect(text(".mn_WaitAsk")).toHaveLength(3);
        click(container.querySelector(".mn_WaitAsk_reply"));
        expect(open).toHaveBeenCalledWith(detail.needs_you[0].num, { keepProject: true });
        await act(async () => byText("button", "Keep it").click());
        expect(load).toHaveBeenCalledWith(detail.project.num);
        await act(async () => byText("button", "Keep it").click());
        expect(answer.mock.calls[0]).toEqual(answer.mock.calls[1]);
        expect(answer.mock.calls[0][2]).toBeTruthy();
        await act(async () => byText("button", "Show all 5").click());
        expect(read).toHaveBeenCalledTimes(5);
        expect(text(".mn_WaitAsk")).toHaveLength(5);
        expect(document.activeElement?.closest(".mn_WaitAsk")).toBe(document.querySelectorAll(".mn_WaitAsk")[3]);
        await act(async () => byText("button", "Seen").click());
        expect(seen).toHaveBeenCalledWith(detail.needs_you[4].num, expect.any(String));
        click(byText("button", "Show less"));
        expect(text(".mn_WaitAsk")).toHaveLength(3);
        expect(read).toHaveBeenCalledTimes(5);
    });

    it("shows a pending answer after returning from Reply and retries with the same key", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        jest.spyOn(client, "fetchTimelineProject").mockImplementation(() => new Promise(() => undefined));
        jest.spyOn(client, "readItem").mockImplementation(async (num) => ({
            item: waitingItemFixture(
                detail.needs_you.find((ref) => ref.num === num)!,
                NOW,
            ),
            comments: [],
        }));
        jest.spyOn(client, "openTrackerItem").mockImplementation(() => root.render(null));
        let finish!: (ok: boolean) => void;
        const answer = jest
            .spyOn(client, "answerConsentItem")
            .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
            .mockResolvedValueOnce(true);
        const mount = () =>
            act(async () => root.render(<ProjectMount client={client} detail={detail} onBack={jest.fn()} />));
        await mount();
        click(byText("button", "Keep it"));
        click(container.querySelector(".mn_WaitAsk_reply"));
        const mission = missionFixture(NOW);
        mission.detail.items = [detail.needs_you[0]];
        await act(async () => root.render(<MissionMount client={client} detail={mission.detail} onBack={jest.fn()} />));
        expect(container.querySelector(".mn_WaitAsk")?.textContent).toContain("Sending…");
        await mount();
        expect(container.querySelector(".mn_WaitAsk")?.textContent).toContain("Sending…");
        click(byText("button", "Keep it"));
        expect(answer).toHaveBeenCalledTimes(1);
        await act(async () => finish(false));
        await act(async () => byText("button", "Keep it").click());
        expect(answer.mock.calls[0]).toEqual(answer.mock.calls[1]);
    });

    it("validates the status sheet, preserves a failed draft, and shows the saved status", async () => {
        const { detail } = projectFixture(NOW);
        const save = jest.fn().mockResolvedValueOnce("Try again later.").mockResolvedValueOnce(null);
        const props = render({ detail, onEditStatus: save });
        click(container.querySelector(".mn_PjEdit"));
        const textarea = document.querySelector("textarea")!;
        const input = (value: string) => typeStatus(textarea, value);
        const button = byText("button", "Save") as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        input("  ");
        expect(button.disabled).toBe(true);
        input("a".repeat(601));
        expect(button.disabled).toBe(true);
        expect(text('[role="dialog"] .mn_BriefEmpty')).toEqual(["601 / 600"]);
        input("  The launch is ready.  ");
        expect(button.disabled).toBe(false);
        await act(async () => button.click());
        expect(text(".mn_SheetError")).toEqual(["Try again later."]);
        expect(textarea.value).toBe("  The launch is ready.  ");
        await act(async () => button.click());
        expect(save.mock.calls).toEqual([["The launch is ready."], ["The launch is ready."]]);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        render({ ...props, detail: { ...detail, project: { ...detail.project, status: "The launch is ready." } } });
        expect(text(".mn_PjStatus .mn_BriefLead_big")).toEqual(["The launch is ready."]);
    });

    it("follows live status while untouched and preserves edits after a live change", async () => {
        const { detail } = projectFixture(NOW);
        const save = jest.fn().mockResolvedValue(null);
        const props = render({ detail, onEditStatus: save });
        click(container.querySelector(".mn_PjEdit"));
        const textarea = document.querySelector("textarea")!;
        const button = byText("button", "Save") as HTMLButtonElement;
        const refresh = (status: string, status_by: "agent" | "user", status_updated_at: number) =>
            render({
                ...props,
                detail: { ...detail, project: { ...detail.project, status, status_by, status_updated_at } },
            });

        refresh("Waiting for review.", "agent", NOW + 1);
        expect(button.disabled).toBe(true);
        expect(textarea.value).toBe("Waiting for review.");
        typeStatus(textarea, "Ready to launch.");
        refresh("Review complete.", "agent", NOW + 2);
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
            "Your agent updated the status while you were typing.Review complete.",
        );
        refresh("Launch approved.", "user", NOW + 3);
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
            "The status changed while you were typing.Launch approved.",
        );
        expect(textarea.value).toBe("Ready to launch.");
        expect(button.disabled).toBe(false);
        await act(async () => button.click());
        expect(save).toHaveBeenCalledWith("Ready to launch.");
    });

    it("keeps a status draft readable and blocks Save when the project closes", () => {
        const { detail } = projectFixture(NOW);
        const save = jest.fn().mockResolvedValue(null);
        const props = render({ detail, onEditStatus: save });
        click(container.querySelector(".mn_PjEdit"));
        const textarea = document.querySelector("textarea")!;
        typeStatus(textarea, "Draft status.");
        render({ ...props, detail: { ...detail, project: { ...detail.project, state: "closed" } } });
        const button = byText("button", "Save") as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(textarea.value).toBe("Draft status.");
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain("This project is closed.");
        click(button);
        expect(save).not.toHaveBeenCalled();
    });

    it("orders the Now lane and limits it to five missions", () => {
        const { detail } = projectFixture(NOW);
        detail.missions = [
            ...detail.missions,
            ...["idle", "quiet", "waiting", "idle"].map((activity, i) => ({
                ...detail.missions[0],
                id: `sample-${i}`,
                num: 900 + i,
                title: `Sample ${i}`,
                activity,
                needs_you: 0,
                last_activity_at: NOW - 9 * 86_400_000,
                status: null,
            })),
        ];
        const onOpenSection = jest.fn();
        render({ detail, onOpenSection });
        expect(text(".mn_PjNow .mn_DoneRow_title")).toEqual([
            "Fix hidden-tab battery drain",
            "Restarts without dropped turns",
            "Compare the two test runners",
            "Sample 2",
            "Sample 3",
        ]);
        expect(text(".mn_PjNowText .mn_BriefEmpty").map((line) => line.split("\u00a0")[0])).toEqual([
            "Waiting on you",
            "Waiting on you",
            "Working",
            "Waiting for a reply",
            "Idle",
        ]);
        click(byText("button", "All missions "));
        expect(onOpenSection).toHaveBeenCalledWith("missions");
        detail.missions = [detail.missions.find((row) => row.activity === "quiet")!];
        render({ detail });
        expect(text(".mn_PjNowText .mn_BriefEmpty")[0]).toMatch(/^Quiet for 9 days/);
    });

    it("uses local Monday for Done, falls back to older progress, and shows no weekly count", () => {
        const { detail } = projectFixture(NOW);
        const monday = new Date(2026, 10, 9);
        const row = { ...detail.recent_milestones[0], title: "Monday proof", created_at: +monday };
        const older = { ...row, id: "sunday", title: "Sunday proof", created_at: +monday - 1 };
        detail.milestones = { rows: [row, older], total: 99, next_before: "more" };
        detail.files = undefined;
        const onJump = jest.fn();
        render({ detail, onJump });
        expect(text(".mn_PjDone .mn_BriefH_title")).toEqual(["Done this week"]);
        expect(text(".mn_PjDone .mn_DoneRow_title")).toEqual(["Monday proof"]);
        expect(text(".mn_PjDone .mn_BriefH_note")).toEqual([]);
        click(container.querySelector(".mn_PjDoneRows button"));
        expect(onJump).toHaveBeenCalledWith(row);
        detail.milestones.rows = [older];
        render({ detail });
        expect(text(".mn_PjDone .mn_BriefH_title")).toEqual(["Done lately"]);
        expect(text(".mn_PjDone .mn_DoneRow_title")).toEqual(["Sunday proof"]);
    });
});

describe("project timeline reads", () => {
    it("retries both transient errors and 404s while project actions stay available", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const ready = projectSummaryFixture(NOW, detail).summary;
        const summary = jest
            .spyOn(client, "fetchTimelineProject")
            .mockRejectedValueOnce(new JournalApiError("Unavailable", 503))
            .mockRejectedValueOnce(new JournalApiError("Not found", 404))
            .mockResolvedValueOnce(ready);
        const history = jest.spyOn(client, "fetchTimelineProjectHistory");
        await act(async () => root.render(<ProjectMount client={client} detail={detail} onBack={jest.fn()} />));
        expect(text('[role="alert"]')[0]).toContain("Couldn't load this part");
        expect(text("h1")).toEqual([detail.project.title]);
        expect(text("[data-section]")).toEqual(["Earlier weeks "]);
        await act(async () => byText("button", "Retry").click());
        expect(summary).toHaveBeenCalledTimes(2);
        expect(text('[role="alert"]')[0]).toContain("Couldn't load this part");
        click(container.querySelector('[aria-label="Project actions"]'));
        expect(byText('[role="menuitem"]', "Rename…")).toBeTruthy();
        click(byText('[role="menuitem"]', "Rename…"));
        click(byText('[role="dialog"] button', "Cancel"));
        await act(async () => byText("button", "Retry").click());
        expect(summary).toHaveBeenCalledTimes(3);
        expect(text(".mn_PjNext p")).toEqual([ready.next]);
        expect(history).not.toHaveBeenCalled();
    });

    it("keeps Files and its paging retry mounted when the summary refresh fails", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(NOW, detail);
        const read = jest
            .spyOn(client, "fetchTimelineProject")
            .mockResolvedValueOnce(summary)
            .mockRejectedValueOnce(new Error("offline"));
        const files = jest
            .spyOn(client, "loadMoreProjectActivity")
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce(undefined);
        const mount = (current: ProjectDetail) => (
            <ProjectMount client={client} detail={current} section="files" onBack={jest.fn()} />
        );
        await act(async () => root.render(mount(detail)));
        const grid = container.querySelector(".mn_PjFiles");
        expect(grid).toBeTruthy();
        await act(async () => byText("button", "Load more files").click());
        expect(text('[role="alert"]')).toContain("Couldn’t load more files.");
        await act(async () => root.render(mount({ ...detail, project: { ...detail.project } })));
        expect(read).toHaveBeenCalledTimes(2);
        expect(text("h1")).toEqual(["Files"]);
        expect(container.querySelector(".mn_PjFiles")).toBe(grid);
        await act(async () => byText("button", "Retry").click());
        expect(files.mock.calls).toEqual([["files"], ["files"]]);
        expect(text('[role="alert"]')).not.toContain("Couldn’t load more files.");
    });

    it("opens a direct Files link even when the summary is unavailable and navigates to its summary", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        jest.spyOn(client, "fetchTimelineProject").mockRejectedValue(new Error("offline"));
        const navigate = jest.spyOn(client, "openTrackerView");
        const back = jest.fn();
        const controls: ShellHistoryControls = {
            back,
            canBack: true,
            canForward: false,
            more: false,
            unresolved: null,
            addressTab: undefined,
            forward: jest.fn(),
            openMore: jest.fn(),
            leaveMore: jest.fn(),
            dismissMore: jest.fn(),
            backFromMore: jest.fn(),
        };
        const mount = (projectSummaryBack?: true) => (
            <MoreNavigationContext.Provider value={{ ...controls, projectSummaryBack }}>
                <ProjectMount client={client} detail={detail} section="files" onBack={jest.fn()} />
            </MoreNavigationContext.Provider>
        );
        await act(async () => root.render(mount()));
        expect(text("h1")).toEqual(["Files"]);
        click(container.querySelector('[aria-label="Back to project"]'));
        expect(back).not.toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledWith({ projectSection: null });
        navigate.mockClear();
        await act(async () => root.render(mount(true)));
        click(container.querySelector('[aria-label="Back to project"]'));
        expect(back).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
    });

    it("opens Transfer ownership while sharing is still loading", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        jest.spyOn(client, "fetchTimelineProject").mockResolvedValue(projectSummaryFixture(NOW, detail).summary);
        jest.spyOn(client, "listSubjectShares").mockImplementation(() => new Promise(() => undefined));
        jest.spyOn(client, "listContacts").mockResolvedValue([]);
        await act(async () => root.render(<ProjectMount client={client} detail={detail} onBack={jest.fn()} />));
        await act(async () => {
            container.querySelector<HTMLButtonElement>('button[aria-label="Project actions"]')!.click();
        });
        await act(async () => byText('[role="menuitem"]', "Transfer ownership…").click());
        const dialog = document.querySelector('[role="dialog"]');
        expect(dialog?.querySelector("h2")?.textContent).toBe("Transfer ownership");
        expect(dialog?.textContent).toContain("Updating sharing…");
        expect(dialog?.querySelector(".mn_SharePrimary:disabled")).toBeTruthy();
    });

    it("loads only the decisions cursor, retries a failure, and exposes the appended decision", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const [first, next] = detail.decisions!.rows;
        detail.decisions = { total: 2, rows: [first], next_before: "more" };
        const projectFeed = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({ rows: [first, next, next], next_before: "more" });
        Object.assign(client, { api: { projectFeed }, state: { ...client.getSnapshot(), trackerProject: detail } });
        jest.spyOn(client, "fetchTimelineProject").mockResolvedValue(projectSummaryFixture(NOW, detail).summary);
        const open = jest.spyOn(client, "openTrackerItem");
        const mount = () => {
            const state = client.getSnapshot();
            root.render(
                <ProjectMount
                    client={client}
                    detail={state.trackerProject!}
                    onBack={jest.fn()}
                    loadingMore={state.trackerProjectFeedLoading}
                />,
            );
        };
        const unsubscribe = client.subscribe(mount);
        try {
            await act(async () => mount());
            click(container.querySelector('[data-pill="decisions"]'));
            await act(async () => byText("button", "Load more decisions").click());
            expect(text('[role="alert"]')).toContain("Couldn’t load more decisions.");
            await act(async () => byText(".mn_FootPanel button", "Retry").click());
            expect(projectFeed.mock.calls).toEqual([
                [detail.project.id, "decisions", "more"],
                [detail.project.id, "decisions", "more"],
            ]);
            expect(text(".mn_FootPanel .mn_DecList_title")).toEqual([first.title, next.title]);
            expect(text(".mn_FootPanel button")).not.toContain("Load more decisions");
            click(container.querySelectorAll(".mn_FootPanel .mn_DecList_row")[1]);
            expect(open).toHaveBeenCalledWith(next.num, { keepProject: true });
        } finally {
            unsubscribe();
        }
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
        expect(text("[data-section]")).toEqual(["Earlier weeks "]);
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
        const renderMount = (section?: "history", current = detail) =>
            root.render(
                <ProjectMount client={client} detail={current} onBack={jest.fn()} section={section} now={NOW} />,
            );
        await act(async () => renderMount());
        expect(history).not.toHaveBeenCalled();
        await act(async () => renderMount("history"));
        await act(async () => {});
        expect(text(".mn_PjWeek .mn_PjLabel")).toEqual(["This week", "Last week"]);
        expect(text(".mn_PjMore")).toEqual(["4 more"]);
        expect(text(".mn_PjMilestones button:first-child small")).toEqual(["Wednesday", "Friday"]);
        click(byText(".mn_PjMilestones button span", "Search page live on staging").parentElement);
        const milestone = fixture.history.weeks[0].milestones[0];
        expect(focus).toHaveBeenCalledWith(milestone.convo_id, milestone.seq);
        await act(async () => byText("button", "Load earlier weeks").click());
        expect(text(".mn_PjWeek .mn_PjLabel")).toHaveLength(2);
        await act(async () => byText("button", "Retry").click());
        expect(text(".mn_PjWeek .mn_PjLabel")).toEqual([
            "This week",
            "Last week",
            "26 Oct – 1 Nov",
            "19 – 25 Oct",
            "12 – 18 Oct",
            "5 – 11 Oct",
        ]);
        expect(text(".mn_TextButton")).not.toContain("Load earlier weeks");
        await act(async () => renderMount());
        expect(document.activeElement).toBe(container.querySelector('[data-section="history"]'));
        await act(async () => renderMount("history"));
        expect(text(".mn_PjWeek .mn_PjLabel")).toEqual([
            "This week",
            "Last week",
            "26 Oct – 1 Nov",
            "19 – 25 Oct",
            "12 – 18 Oct",
            "5 – 11 Oct",
        ]);
        expect(history.mock.calls).toEqual([
            [detail.project.id, undefined],
            [detail.project.id, fixture.history.next_before],
            [detail.project.id, fixture.history.next_before],
        ]);

        await act(async () => renderMount());
        const refreshed = {
            ...fixture.history,
            weeks: [
                { ...fixture.history.weeks[0], milestones: [{ ...milestone, title: "Published docs" }] },
                fixture.history.weeks[1],
            ],
        };
        history.mockResolvedValueOnce(refreshed);
        const latest = { ...detail, missions: [...detail.missions] };
        await act(async () => renderMount(undefined, latest));
        await act(async () => renderMount("history", latest));
        expect(history).toHaveBeenLastCalledWith(detail.project.id, undefined);
        expect(text(".mn_PjMilestones button span")).toContain("Published docs");
        expect(text(".mn_PjWeek .mn_PjLabel")).toHaveLength(6);
        expect(text(".mn_TextButton")).not.toContain("Load earlier weeks");

        history.mockResolvedValueOnce({ weeks: [refreshed.weeks[0]], next_before: refreshed.weeks[0].week });
        await act(async () => renderMount("history", { ...latest, project: { ...latest.project } }));
        expect(text(".mn_PjWeek .mn_PjLabel")).toEqual(["This week"]);
        expect(byText("button", "Load earlier weeks")).toBeTruthy();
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

    it("shows a recent milestone when an open mission has no written status", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        projectSummaryFixture(NOW, detail);
        const mission = detail.missions.find((row) => row.state === "open" && !row.status)!;
        mission.last_milestone = { num: 3, title: "Published docs", kind: "progress", created_at: NOW - 7_200_000 };
        await act(async () =>
            root.render(
                <ProjectSections
                    client={client}
                    detail={detail}
                    section="missions"
                    now={NOW}
                    onBack={jest.fn()}
                    onOpenMission={jest.fn()}
                    onOpenItem={jest.fn()}
                    thumbUrl={jest.fn()}
                />,
            ),
        );
        expect(text('[data-mission-state="open"] small')).toContain(
            "No status · last milestone 2h ago: “Published docs”",
        );
    });

    it("opens Done missions and routes non-media files to their item or chat", async () => {
        const client = new MatronJournalClient();
        const { detail } = projectFixture(NOW);
        const fixture = projectSummaryFixture(NOW, detail);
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
        expect(text('[data-mission-state="open"] small')).toEqual([
            "Drafted. The copy waits on your approval.",
            "No status yet",
            "Live on staging. The index rebuilds on every publish.",
        ]);
        expect(text('[data-mission-state="done"] small')).toEqual([
            "Pages load in 0.8 s, down from 2.1 s.",
            "The palette was chosen and applied.",
            "The walkthrough was filmed and added to the guide.",
            "Closed",
        ]);
        click(container.querySelector('[data-mission-state="done"] button'));
        expect(props.onOpenMission).toHaveBeenCalledWith(38003);
        await act(async () => root.render(<ProjectSections {...props} section="files" />));
        expect(text(".mn_PjFileKind")).toContain("PDF");
        expect(text(".mn_PjFiles small").slice(-2)).toEqual(["#38005 · 1w", "chat · 1w"]);
        click(container.querySelector('[title="docs-outline.md"]'));
        expect(props.onOpenItem).toHaveBeenCalledWith(301);
        click(container.querySelector('[title="launch-checklist.pdf"]'));
        expect(focus).toHaveBeenCalledWith("c-191", 6);
    });
});

it("dismisses New mission when creating is no longer available", () => {
    const props = render({ onAddMission: jest.fn(), onCreateMission: jest.fn(), onCloseProject: jest.fn() });
    click(container.querySelector('[aria-label="Project actions"]'));
    click(byText('[role="menuitem"]', "Add a mission"));
    click(byText('[role="dialog"] button', "New mission"));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New mission");
    render({ ...props, onCreateMission: undefined });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("warns before retrying a merge into an accepted share with offers disabled", async () => {
    const { detail, projects } = projectFixture(NOW);
    const client = new MatronJournalClient();
    const mergeProject = jest
        .fn()
        .mockRejectedValueOnce(
            new JournalApiError("Conflict", 409, "conflict", undefined, { blocked_by: "shared_project" }),
        )
        .mockResolvedValue({ project: projects[1] });
    Object.assign(client, { api: { mergeProject } });
    jest.spyOn(client, "loadProjects").mockResolvedValue(undefined);
    render({
        detail,
        projects,
        onMerge: (id, confirmed, filing) => client.mergeTrackerProject(detail.project.id, id, confirmed, filing),
    });
    click(container.querySelector('[aria-label="Project actions"]'));
    click(byText('[role="menuitem"]', "Merge into…"));
    click(document.querySelector(".mn_Choice"));
    await act(async () => byText('[role="dialog"] button', "Merge").click());
    await act(async () => byText('[role="dialog"] button', "Merge").click());
    expect(mergeProject.mock.lastCall?.[2]).toBe(true);
});

it("sends the sharing acknowledgements with a filing", async () => {
    const client = new MatronJournalClient();
    const patchMission = jest.fn().mockResolvedValue({});
    Object.assign(client, { api: { patchMission } });
    await client.moveTrackerMission("ms_sample", "pj_sample", { seen: ["ct_sam"], changed: jest.fn() });
    expect(patchMission).toHaveBeenCalledWith(
        "ms_sample",
        { project: "pj_sample", shared_seen: ["ct_sam"] },
        expect.any(String),
    );
});

it("requires a fresh tap when a mission filing would expose it to a new recipient", async () => {
    const client = new MatronJournalClient();
    const patchMission = jest
        .fn()
        .mockRejectedValueOnce(
            new JournalApiError("Conflict", 409, "shared_project", undefined, {
                shared_with: [{ name: "Sam", contact_id: "ct_sam", level: "read" }],
            }),
        )
        .mockResolvedValue({});
    Object.assign(client, { api: { patchMission } });
    render({ onAddMission: (id, share) => client.moveTrackerMission(id, "pj_sample", share) });
    click(container.querySelector('[aria-label="Project actions"]'));
    click(byText('[role="menuitem"]', "Add a mission"));
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_Choice")!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Sam will see this mission.");
    expect(patchMission.mock.calls.map(([, body]) => body.shared_seen)).toEqual([[]]);
    await act(async () => byText('[role="dialog"] button', "Add mission").click());
    expect(patchMission.mock.calls.map(([, body]) => body.shared_seen)).toEqual([[], ["ct_sam"]]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("asks again with the current recipients when sharing changes during a merge", async () => {
    const { detail, projects } = projectFixture(NOW);
    const bob = { name: "bob", contact_id: "ct_bob", level: "read" } as const;
    const maya = { name: "Maya", contact_id: "ct_maya", level: "contribute" } as const;
    const target = { ...projects.find((project) => project.id === "pj_refresh")!, shared_with: [bob] };
    const client = new MatronJournalClient();
    const mergeProject = jest
        .fn()
        .mockRejectedValueOnce(
            new JournalApiError("Sharing changed", 409, "shared_project", undefined, {
                shared_with: [bob, maya],
            }),
        )
        .mockResolvedValue({ project: target });
    Object.assign(client, { api: { mergeProject } });
    jest.spyOn(client, "loadProjects").mockResolvedValue(undefined);
    render({
        detail,
        projects: projects.map((project) => (project.id === target.id ? target : project)),
        onMerge: (id, confirmed, filing) => client.mergeTrackerProject(detail.project.id, id, confirmed, filing),
    });
    click(container.querySelector('[aria-label="Project actions"]'));
    click(byText('[role="menuitem"]', "Merge into…"));
    click(document.querySelector(".mn_Choice"));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("bob can see eligible missions");
    await act(async () => byText('[role="dialog"] button', "Merge").click());
    expect(mergeProject).toHaveBeenCalledTimes(1);
    expect(mergeProject).toHaveBeenLastCalledWith(detail.project.id, target.id, true, ["ct_bob"]);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("bob, Maya can see eligible missions");
    await act(async () => byText('[role="dialog"] button', "Merge").click());
    expect(mergeProject).toHaveBeenLastCalledWith(detail.project.id, target.id, true, ["ct_bob", "ct_maya"]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("can manage and stop an active project share with offers switched off", async () => {
    const { detail } = projectFixture(NOW);
    detail.project.shared_with = [{ name: "Sam", contact_id: "ct_sam", level: "contribute" }];
    const client = new MatronJournalClient();
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: false });
    jest.spyOn(client, "fetchTimelineProject").mockRejectedValue(new Error("offline"));
    const reads = jest.spyOn(client, "projectShares").mockResolvedValue({
        grants: [
            {
                id: "gr_sam",
                direction: "out",
                subject_kind: "project",
                level: "contribute",
                state: "active",
                contact_id: "ct_sam",
                grantee: { name: "Sam" },
            },
        ],
    });
    jest.spyOn(client, "listGrants").mockResolvedValue([]);
    const lower = jest
        .spyOn(client, "changeMissionShare")
        .mockImplementation(async () => (await client.projectShares(detail.project.id)).grants[0]);
    const stop = jest.spyOn(client, "removeMissionShare").mockImplementation(async () => {
        reads.mockResolvedValue({ grants: [] });
    });
    const { ShareSurface } = await import("../new/sharing/entry");
    await ShareSurface.preload();
    await act(async () => root.render(<ProjectMount client={client} detail={detail} onBack={jest.fn()} />));
    click(container.querySelector('[aria-label="Project actions"]'));
    await act(async () => byText('[role="menuitem"]', "Share…").click());
    const dialog = '[role="dialog"]';
    expect(text(`${dialog} button`)).not.toContain("Share");
    click(document.querySelector(`${dialog} [aria-label="More for Sam"]`));
    await act(async () => byText('[role="menuitemradio"]', "Viewer").click());
    expect(lower).toHaveBeenCalledWith(detail.project.id, "gr_sam", "read", "project");
    click(document.querySelector(`${dialog} [aria-label="More for Sam"]`));
    click(byText('[role="menuitem"]', "Stop sharing"));
    await act(async () => byText(`${dialog} button`, "Stop sharing").click());
    expect(stop).toHaveBeenCalledWith(detail.project.id, "gr_sam", "project");
    expect(document.querySelector(dialog)?.textContent).toContain("Not shared");
});

it("says a mission from a private box's chat stays out of the share", () => {
    const { detail } = projectFixture(NOW);
    detail.project.shared_with = [{ name: "bob", contact_id: "ct_bob", level: "read" }];
    render({
        detail,
        missionChats: [{ id: "c_private", title: "Private chat", kept_out: true }],
        onCreateMission: jest.fn(),
        onAddMission: jest.fn(),
    });
    click(container.querySelector('[aria-label="Project actions"]'));
    click(byText('[role="menuitem"]', "Add a mission"));
    click(byText('[role="dialog"] button', "New mission"));
    const select = document.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "c_private");
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const words = document.querySelector('[role="dialog"]')!.textContent;
    expect(words).toContain("bob won't see this mission: it's kept out of sharing.");
    expect(words).not.toContain("may see");
});

it.each([[true], [false]])("marks a kept-out mission for its owner only on a shared project (%s)", (shared) => {
    const { detail } = projectFixture(NOW);
    detail.project.shared_with = shared ? [{ name: "bob", contact_id: "ct_bob", level: "read" }] : [];
    detail.missions[0].kept_out = true;
    render({ detail });
    expect(text(".mn_PjNow .mn_StateTag")).toEqual(shared ? ["Kept out"] : []);
});
