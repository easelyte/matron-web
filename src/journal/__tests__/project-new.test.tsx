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

    it("folds decisions, sessions and the description", () => {
        const { onOpenItem } = render();
        expect(text(".mn_PjFold_title")).toEqual(["Decisions", "Sessions on it now", "About this project"]);
        expect(text(".mn_PjFold_count")).toEqual(["2", "5"]);
        expect(text(".mn_PjFold .mn_MiniRow_status")).toEqual(["In force · 22h", "Answered · 16m"]);
        expect(text(".mn_PjBox")).toEqual(["box-a 3", "box-b 2"]);
        click(container.querySelector(".mn_PjFold button"));
        expect(onOpenItem).toHaveBeenCalledWith(320);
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
    it("uses the timeline copy and routes project actions, items, and sections", () => {
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(NOW, detail);
        const onOpenSection = jest.fn();
        const onTransfer = jest.fn();
        const props = render({ detail, summary, onOpenSection, onTransfer });
        expect(text("h1")).toEqual(["Docs site launch"]);
        expect(text(".mn_PjSentence")).toEqual([summary.sentence]);
        expect(text(".mn_PjLabel")).toEqual(["Next", "Needs you"]);
        expect(text("[data-section] .mn_PjRowTitle")).toEqual(["This week and before", "Missions", "Files"]);
        expect(text("[data-section] .mn_PjCount")).toEqual(["6 weeks", "3 open, 4 done", "7"]);
        expect(container.textContent).not.toContain("Latest");
        expect(container.querySelector(".mn_PjPicture")).toBeTruthy();
        expect(text(".mn_PjFold_title")).toEqual(["Decisions", "Sessions on it now", "About this project"]);
        click(container.querySelector('[aria-label="Waiting for you: Approve the getting-started copy"]'));
        expect(props.onOpenItem).toHaveBeenCalledWith(detail.needs_you[0].num);
        for (const section of ["history", "missions", "files"]) {
            click(container.querySelector(`[data-section="${section}"]`));
            expect(onOpenSection).toHaveBeenLastCalledWith(section);
        }
        click(container.querySelector('[aria-label="Project actions"]'));
        const transfer = byText('[role="menuitem"]', "Transfer ownership");
        expect(transfer.querySelector('[aria-hidden="true"] svg')).toBeTruthy();
        click(transfer);
        expect(onTransfer).toHaveBeenCalledTimes(1);
    });

    it("keeps all zero rows visible and disabled, while a done-only project can open Missions", () => {
        const { detail } = projectFixture(NOW);
        const { summary } = projectSummaryFixture(
            NOW,
            detail,
            new Set(["cover", "status", "next", "needs", "history", "missions", "files"]),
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
        expect(text("p.mn_PjOverflow")).toEqual(["and 2 more"]);
        expect(text('[aria-label^="Waiting for you:"]')).toHaveLength(10);
        render({ ...props, detail });
        const overflow = byText("button.mn_PjOverflow", "and 2 more");
        act(() => overflow.focus());
        click(overflow);
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Waiting for you: Review the search help text");
        expect(text(".mn_PjOverflow")).toEqual([]);
        expect(text('[aria-label^="Waiting for you:"]').slice(-2)).toEqual([
            "Review the search help text",
            "Confirm the rehearsal time",
        ]);
        click(container.querySelector('[aria-label="Waiting for you: Confirm the rehearsal time"]'));
        expect(props.onOpenItem).toHaveBeenCalledWith(341);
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
        expect(text("[data-section]")).toEqual([]);
        await act(async () => byText("button", "Retry").click());
        expect(summary).toHaveBeenCalledTimes(2);
        expect(text('[role="alert"]')[0]).toContain("Couldn't load this part");
        click(container.querySelector('[aria-label="Project actions"]'));
        expect(byText('[role="menuitem"]', "Rename…")).toBeTruthy();
        click(byText('[role="menuitem"]', "Rename…"));
        click(byText('[role="dialog"] button', "Cancel"));
        await act(async () => byText("button", "Retry").click());
        expect(summary).toHaveBeenCalledTimes(3);
        expect(text("[data-section] .mn_PjCount")).toEqual(["6 weeks", "3 open, 4 done", "7"]);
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
        await act(async () => byText('[role="menuitem"]', "Transfer ownership").click());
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
            click(container.querySelector(".mn_PjFold_summary"));
            await act(async () => byText("button", "Load more decisions").click());
            expect(text('[role="alert"]')).toContain("Couldn’t load more decisions.");
            await act(async () => byText(".mn_PjFold_body button", "Retry").click());
            expect(projectFeed.mock.calls).toEqual([
                [detail.project.id, "decisions", "more"],
                [detail.project.id, "decisions", "more"],
            ]);
            expect(text(".mn_PjFold_body .mn_MiniRow_text")).toEqual([
                `#${first.num} ${first.title}`,
                `#${next.num} ${next.title}`,
            ]);
            expect(text(".mn_PjFold_body button")).not.toContain("Load more decisions");
            click(container.querySelectorAll(".mn_PjFold_body .mn_MiniRow")[1]);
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
