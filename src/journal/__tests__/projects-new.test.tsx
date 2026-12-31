/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { missionFixture } from "../new/mission/fixtures";
import { projectFixture } from "../new/project/fixtures";
import { timelineFixture } from "../new/projects/fixtures";
import {
    finishedAgo,
    movedAgo,
    openFor,
    pageTitle,
    quietFor,
    samePage,
    weekLabel,
    weekRange,
} from "../new/projects/model";
import { ProjectsMount } from "../new/projects/ProjectsMount";
import { ShellHistoryContext, TrackerHeadHost, ShellHistoryArrows } from "../new/shell/HistoryArrows";
import { ProjectsScreen, type ProjectsScreenProps } from "../new/projects/ProjectsScreen";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Thursday 3 December 2026, mid-afternoon.
const NOW = new Date(2026, 11, 3, 15, 0, 0).getTime();
const DAY = 86_400_000;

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
    jest.restoreAllMocks();
});

/** Pin Date mid-week, matching the fixtures: on a Monday the latest fixture week would read
 * "Last week" and the week before it would lose that label. Only Date is faked; timers stay real. */
function pinClockMidWeek(): void {
    jest.useFakeTimers({
        now: new Date(2026, 11, 3, 12),
        doNotFake: [
            "setTimeout",
            "clearTimeout",
            "setInterval",
            "clearInterval",
            "setImmediate",
            "clearImmediate",
            "queueMicrotask",
            "nextTick",
            "requestAnimationFrame",
            "cancelAnimationFrame",
            "requestIdleCallback",
            "cancelIdleCallback",
            "hrtime",
            "performance",
        ],
    });
}

const flush = async (): Promise<void> => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

function buttonByText(text: string, selector = "button"): HTMLButtonElement {
    const found = [...container.querySelectorAll<HTMLButtonElement>(selector)].find((b) =>
        b.textContent?.includes(text),
    );
    if (!found) throw new Error(`no button "${text}"`);
    return found;
}

describe("projects model", () => {
    const week = { week: "2026-11-16", start: new Date(2026, 10, 16).getTime(), end: new Date(2026, 10, 23).getTime() };

    it("names a week's range, its last day the day before `end`", () => {
        expect(weekRange(week, "long", "en-GB")).toBe("16 – 22 November");
        expect(weekRange(week, "short", "en-GB")).toBe("16 – 22 Nov");
        const across = {
            week: "2026-10-26",
            start: new Date(2026, 9, 26).getTime(),
            end: new Date(2026, 10, 2).getTime(),
        };
        expect(weekRange(across, "long", "en-GB")).toBe("26 October – 1 November");
    });

    it("calls the current and previous weeks by name", () => {
        const thisWeek = {
            week: "2026-11-30",
            start: new Date(2026, 10, 30).getTime(),
            end: new Date(2026, 11, 7).getTime(),
        };
        const lastWeek = { week: "2026-11-23", start: thisWeek.start - 7 * DAY, end: thisWeek.start };
        expect(weekLabel(thisWeek, NOW)).toBe("This week");
        expect(weekLabel(lastWeek, NOW)).toBe("Last week");
        expect(weekLabel(week, NOW, "en-GB")).toBe("16 – 22 Nov");
        expect(pageTitle({ kind: "week", week: "x" }, thisWeek, NOW)).toBe("This week");
        expect(pageTitle({ kind: "week", week: "x" }, week, NOW)).toBe("Week");
        expect(pageTitle({ kind: "quiet" })).toBe("Went quiet");
    });

    it("uses the calendar key across a DST change and labels weeks by their instants", () => {
        const week = {
            week: "2026-10-26",
            start: Date.parse("2026-10-26T00:00:00-07:00"),
            end: Date.parse("2026-11-02T00:00:00-08:00"),
        };
        expect(week.end - week.start).toBe(7 * DAY + 3_600_000);
        expect(weekRange(week, "long", "en-GB")).toBe("26 October – 1 November");
        expect(weekLabel(week, week.end - 1)).toBe("This week");
        expect(weekLabel(week, Date.parse("2026-11-09T00:30:00-08:00"))).toBe("Last week");
    });

    it("names the stored-zone week even when the browser is still on Sunday", () => {
        const week = {
            week: "2026-11-30",
            start: Date.parse("2026-11-30T00:00:00Z"),
            end: Date.parse("2026-12-07T00:00:00Z"),
        };
        const now = Date.parse("2026-11-29T23:30:00-08:00");
        expect(weekLabel(week, now)).toBe("This week");
        expect(weekRange(week, "long", "en-GB")).toBe("30 November – 6 December");
    });

    it("builds consecutive fixture weeks from local Monday midnights", () => {
        const { weeks } = timelineFixture(new Date(2026, 10, 3, 12).getTime());
        for (const week of weeks) {
            const start = new Date(week.start);
            expect(start.getDay()).toBe(1);
            expect(start.getHours()).toBe(0);
            expect(week.week).toBe(
                `2026-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`,
            );
            start.setDate(start.getDate() + 7);
            expect(week.end).toBe(start.getTime());
        }
    });

    it("words the list notes", () => {
        expect(movedAgo(NOW - 12 * 60_000, NOW)).toBe("Moved 12m ago");
        expect(movedAgo(null, NOW)).toBeNull();
        expect(quietFor(NOW - DAY, NOW)).toBe("Quiet for 1 day");
        expect(openFor(NOW - 64 * DAY, NOW)).toBe("Open 64 days");
        expect(finishedAgo(NOW - 3 * DAY, NOW)).toBe("Finished 3 days ago");
    });

    it("compares pages", () => {
        expect(samePage({ kind: "week", week: "a" }, { kind: "week", week: "a" })).toBe(true);
        expect(samePage({ kind: "week", week: "a" }, { kind: "week", week: "b" })).toBe(false);
        expect(samePage({ kind: "all" }, { kind: "all" })).toBe(true);
        expect(samePage({ kind: "all" }, { kind: "quiet" })).toBe(false);
    });
});

describe("ProjectsScreen", () => {
    function render(props: Partial<ProjectsScreenProps> = {}, installed = false): ProjectsScreenProps {
        const timeline = timelineFixture(NOW);
        const project = projectFixture(NOW);
        const full: ProjectsScreenProps = {
            now: NOW,
            weeks: timeline.weeks,
            weekPages: timeline.pages,
            onLoadWeek: jest.fn(),
            quiet: timeline.quiet,
            long: timeline.long,
            finished: timeline.finished,
            onRetry: jest.fn(),
            projects: project.projects,
            missions: project.missions,
            page: { kind: "week", week: timeline.weeks[0].week },
            onPage: jest.fn(),
            onOpenProject: jest.fn(),
            onOpenMission: jest.fn(),
            ...props,
        };
        act(() =>
            root.render(
                installed ? (
                    <ShellHistoryContext.Provider
                        value={{
                            controls: { canBack: true, canForward: false, back: jest.fn(), forward: jest.fn() },
                            slot: "tracker",
                            phone: false,
                        }}
                    >
                        <TrackerHeadHost>
                            <ShellHistoryArrows at="tracker" />
                            <ProjectsScreen {...full} />
                        </TrackerHeadHost>
                    </ShellHistoryContext.Provider>
                ) : (
                    <ProjectsScreen {...full} />
                ),
            ),
        );
        return full;
    }

    it("places installed history in the Projects sidebar header instead of a separate bar", () => {
        render({ layout: "wide" }, true);
        expect(container.querySelectorAll(".mn_ShellHistory")).toHaveLength(1);
        expect(container.querySelector(".mn_PxSide_title .mn_ShellHistory")).not.toBeNull();
    });

    it("shows the week's lede and story cards, and opens a story's project", () => {
        const props = render();
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("This week");
        expect(container.querySelector(".mn_PxLede")!.textContent).toContain("Battery drain");
        const cards = container.querySelectorAll(".mn_PxGrid .mn_PxCard");
        expect(cards).toHaveLength(3);
        expect(cards[0].querySelector(".mn_PxCard_project")!.textContent).toBe("App reliability");
        expect(cards[0].querySelector(".mn_PxMarks")!.textContent).toBe("1 for you✓ 2 done› Next");
        act(() => (cards[1] as HTMLButtonElement).click());
        expect(props.onOpenProject).toHaveBeenCalledWith(41);
    });

    it("switches the week between Tiles and List", () => {
        render();
        act(() => buttonByText("List", ".mn_Seg_item").click());
        expect(container.querySelector(".mn_PxGrid")).toBeNull();
        expect(container.querySelectorAll(".mn_PxList .mn_PxRow")).toHaveLength(3);
    });

    it("titles an unwritten week's cards with the project names", () => {
        const timeline = timelineFixture(NOW);
        render({ page: { kind: "week", week: timeline.weeks[1].week } });
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("Last week");
        const titles = [...container.querySelectorAll(".mn_PxCard_title")].map((t) => t.textContent);
        expect(titles).toEqual(["Release train", "App reliability", "Help pages"]);
        expect(container.querySelector(".mn_PxCard_project")).toBeNull();
    });

    it("says when nothing moved in a week", () => {
        const timeline = timelineFixture(NOW);
        const week = timeline.weeks[2].week;
        render({
            page: { kind: "week", week },
            weekPages: { [week]: { ...timeline.pages[timeline.weeks[0].week], stories: [], also: [], lede: null } },
        });
        expect(container.querySelector(".mn_PxEmpty")!.textContent).toContain("Nothing moved");
    });

    it("sends Also moved to All projects", () => {
        const props = render();
        act(() => (container.querySelector(".mn_PxAlso") as HTMLButtonElement).click());
        expect(props.onPage).toHaveBeenCalledWith({ kind: "all" });
    });

    it("lists the open week's projects in the sidebar, each once, with its needs-you count", () => {
        const props = render();
        const rows = [...container.querySelectorAll(".mn_PxSideProject")];
        expect(rows.map((r) => r.querySelector(".mn_PxSideProject_title")!.textContent)).toEqual([
            "App reliability",
            "Visual refresh",
            "Release train",
            "Help pages",
            "Faster search",
            "Offline drafts",
            "Background updates and notifications",
        ]);
        expect(rows[0].querySelector(".mn_PxSideProject_need")!.textContent).toBe("5");
        act(() => (rows[2] as HTMLButtonElement).click());
        expect(props.onOpenProject).toHaveBeenCalledWith(42);
    });

    it("loads a closed week's page when it is opened", () => {
        const timeline = timelineFixture(NOW);
        const props = render({ weekPages: { [timeline.weeks[0].week]: timeline.pages[timeline.weeks[0].week] } });
        const disclosures = container.querySelectorAll<HTMLButtonElement>(".mn_PxDisc");
        expect(disclosures[1].getAttribute("aria-expanded")).toBe("false");
        act(() => disclosures[1].click());
        expect(props.onLoadWeek).toHaveBeenCalledWith(timeline.weeks[1].week);
    });

    it("keeps each week's projects when another week opens, and forgets collapsed weeks", () => {
        const timeline = timelineFixture(NOW);
        const onForgetWeek = jest.fn();
        render({ onForgetWeek });
        const disclosures = container.querySelectorAll<HTMLButtonElement>(".mn_PxDisc");
        act(() => disclosures[1].click());
        const weeks = container.querySelectorAll(".mn_PxWeek");
        expect(weeks[0].querySelectorAll(".mn_PxSideProject")).toHaveLength(7);
        expect(weeks[1].querySelectorAll(".mn_PxSideProject")).toHaveLength(3);
        act(() => disclosures[1].click());
        expect(onForgetWeek).toHaveBeenCalledWith(timeline.weeks[1].week);
        expect(weeks[1].querySelectorAll(".mn_PxSideProject")).toHaveLength(0);
        act(() => disclosures[0].click());
        expect(onForgetWeek).not.toHaveBeenCalledWith(timeline.weeks[0].week);
        expect(container.querySelectorAll(".mn_PxCard")).toHaveLength(3);
    });

    it("loads story media near the viewport and clears an old blob when the story changes", async () => {
        const original = globalThis.IntersectionObserver;
        const callbacks: IntersectionObserverCallback[] = [];
        const observer = jest.fn((callback: IntersectionObserverCallback) => {
            callbacks.push(callback);
            return { observe: jest.fn(), disconnect: jest.fn() };
        });
        globalThis.IntersectionObserver = observer as unknown as typeof IntersectionObserver;
        const mediaUrl = jest.fn(async (id: string) => `blob:${id}`);
        try {
            const props = render({ mediaUrl });
            expect(mediaUrl).not.toHaveBeenCalled();
            expect(observer).toHaveBeenCalledWith(expect.any(Function), { rootMargin: "200px" });
            const notify = (callback: IntersectionObserverCallback): void =>
                callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
            await act(async () => notify(callbacks[0]));
            expect(mediaUrl).toHaveBeenCalledWith("fixture-trace");
            const image = container.querySelector(".mn_PxArt img")!;
            expect(image.getAttribute("loading")).toBe("lazy");
            expect(image.getAttribute("decoding")).toBe("async");
            expect(image.getAttribute("src")).toBe("blob:fixture-trace");
            const key = timelineFixture(NOW).weeks[0].week;
            const data = timelineFixture(NOW).pages[key];
            data.stories[0].media = { ...data.stories[0].media!, blob_id: "fixture-other" };
            render({ ...props, weekPages: { ...props.weekPages, [key]: data } });
            expect(container.querySelector(".mn_PxArt img")).toBeNull();
            expect(mediaUrl).toHaveBeenCalledTimes(1);
            await act(async () => notify(callbacks[1]));
            expect(container.querySelector(".mn_PxArt img")?.getAttribute("src")).toBe("blob:fixture-other");
        } finally {
            globalThis.IntersectionObserver = original;
        }
    });

    it("draws a project's emoji on its colour where it has no picture, and the picture where it has one", async () => {
        const mediaUrl = jest.fn(async (id: string) => `blob:${id}`);
        const props = render({ mediaUrl });
        const key = timelineFixture(NOW).weeks[0].week;
        const data = timelineFixture(NOW).pages[key];
        const look = { emoji: "🚀", colour: "teal" } as const;
        for (const story of data.stories) story.project = { ...story.project, ...look };
        const bare = data.stories.filter((story) => !story.media).length;
        expect(bare).toBeGreaterThan(0);
        await act(async () => void render({ ...props, projects: [], weekPages: { ...props.weekPages, [key]: data } }));
        const arts = [...container.querySelectorAll<HTMLElement>(".mn_PxGrid .mn_PxArt, .mn_PxList .mn_PxArt")];
        expect(arts).toHaveLength(data.stories.length);
        for (const art of arts) {
            const picture = Boolean(art.querySelector("img"));
            expect(art.textContent?.startsWith("🚀")).toBe(!picture);
            expect(art.dataset.projectColour).toBe(picture ? undefined : "teal");
        }
        data.stories = data.stories.map((story) => ({
            ...story,
            project: { ...story.project, emoji: "" },
            media: null,
        }));
        await act(async () => void render({ ...props, projects: [], weekPages: { ...props.weekPages, [key]: data } }));
        for (const art of container.querySelectorAll<HTMLElement>(".mn_PxArt")) {
            expect(art.querySelector("svg")).not.toBeNull();
            expect(art.dataset.projectColour).toBe("teal");
        }
    });

    it("draws a week's tiles with the look their project has now, a cleared one included", async () => {
        const props = render();
        const key = timelineFixture(NOW).weeks[0].week;
        const data = timelineFixture(NOW).pages[key];
        const [changed, cleared] = props.projects;
        data.stories = [changed, cleared].map((project, index) => ({
            ...data.stories[index],
            media: null,
            project: { id: project.id, num: project.num, title: project.title, emoji: "🚀", colour: "teal" as const },
        }));
        const weekPages = { ...props.weekPages, [key]: data };
        const projects = [
            { ...changed, emoji: "🌱", colour: "pink" as const },
            { ...cleared, emoji: "", colour: null },
        ];
        await act(async () => void render({ ...props, projects, weekPages }));
        const [first, second] = container.querySelectorAll<HTMLElement>(".mn_PxGrid .mn_PxArt");
        expect([first.textContent, first.dataset.projectColour]).toEqual(["🌱", "pink"]);
        expect([second.textContent, second.dataset.projectColour]).toEqual(["", undefined]);
        // A project the list does not have keeps what the week says.
        await act(async () => void render({ ...props, projects: [], weekPages }));
        expect(container.querySelector(".mn_PxGrid .mn_PxArt")!.textContent).toBe("🚀");
    });

    it("asks for the shown week when it has not loaded, and offers a retry when it failed", () => {
        const timeline = timelineFixture(NOW);
        const week = timeline.weeks[0].week;
        const props = render({ weekPages: {} });
        expect(props.onLoadWeek).toHaveBeenCalledWith(week);
        expect(container.querySelector(".mn_PxMain .mn_PxStatus")!.textContent).toBe("Loading…");
        const failed = render({ weekPages: { [week]: "error" }, onLoadWeek: jest.fn() });
        act(() => buttonByText("Try again", ".mn_PxMain button").click());
        expect(failed.onLoadWeek).toHaveBeenCalledWith(week);
    });

    it("counts the Worth a look lists and opens one", () => {
        const props = render();
        const nav = buttonByText("Went quiet", ".mn_PxNav");
        expect(nav.querySelector(".mn_PxNav_count")!.textContent).toBe("2");
        expect(buttonByText("All projects", ".mn_PxNav").querySelector(".mn_PxNav_count")!.textContent).toBe("3");
        act(() => nav.click());
        expect(props.onPage).toHaveBeenCalledWith({ kind: "quiet" });
    });

    it("shows Went quiet, Open a long time and Finished with their notes", () => {
        render({ page: { kind: "quiet" } });
        expect([...container.querySelectorAll(".mn_PxFlat_note")].map((n) => n.textContent)).toEqual([
            "Quiet for 12 days",
            "Quiet for 9 days",
        ]);
        render({ page: { kind: "long" } });
        expect(container.querySelector(".mn_PxFlat_note")!.textContent).toBe("Open 64 days");
        expect(container.querySelector(".mn_PxFlat .mn_NeedPill")!.textContent).toBe("Needs you · 1");
        render({ page: { kind: "finished" } });
        expect(container.querySelector(".mn_PxFlat_title")!.textContent).toBe("First-run tour");
        expect(container.querySelector(".mn_PxFlat_note")!.textContent).toBe("Finished 3 days ago");
    });

    it("keeps All projects: header, filter, New project and missions not in a project", () => {
        const onNewProject = jest.fn();
        const props = render({
            page: { kind: "all" },
            onNewProject,
            allHeader: <div className="test-briefing">Briefing</div>,
        });
        expect(container.querySelector(".test-briefing")).not.toBeNull();
        expect([...container.querySelectorAll(".mn_PxFlat_title")].map((t) => t.textContent)).toContain(
            "App reliability",
        );
        expect(container.textContent).toContain("Missions not in a project");
        act(() => buttonByText("#205").click());
        expect(props.onOpenMission).toHaveBeenCalledWith(205);
        act(() => buttonByText("New project").click());
        expect(onNewProject).toHaveBeenCalled();
    });

    it("keeps loose and closed folds and their filter matches in either layout", () => {
        const { projects, missions } = projectFixture(NOW);
        const closed = { ...projects[0], id: "closed", num: 90, title: "Completed work", state: "closed" as const };
        const loose = missions.find((m) => !m.project_id)!;
        const quiet = { ...loose, id: "quiet", num: 91, title: "Quiet work", activity: "quiet" as const };
        const props = render({
            page: { kind: "all" },
            projects: [...projects, closed],
            missions: [...missions, quiet],
        });
        act(() => buttonByText("Quiet for over a week").click());
        act(() => buttonByText("Closed (1)").click());
        act(() => buttonByText("Tiles", ".mn_Seg_item").click());
        expect(container.textContent).toContain("Quiet work");
        expect(container.textContent).toContain("Completed work");
        expect(container.querySelectorAll(".mn_PxAllGrid .mn_PxCard")).toHaveLength(3);
        act(() => buttonByText("Quiet for over a week").click());
        act(() => buttonByText("Hide closed").click());
        expect(container.textContent).not.toContain("Quiet work");
        expect(container.textContent).not.toContain("Completed work");
        render({ ...props, query: "work" });
        expect(container.textContent).toContain("Quiet work");
        expect(container.textContent).toContain("Completed work");
        expect(container.querySelector(".mn_PxFilter_count")?.textContent).toBe("0 of 3");
    });

    it("distinguishes an empty project list from a filter with no matches", () => {
        render({ page: { kind: "all" }, projects: [], missions: [] });
        expect(container.querySelector(".mn_ScreenEmpty > span")?.textContent).toBe("No projects yet");
        render({ page: { kind: "all" }, projects: [], missions: [], query: "zebra" });
        expect(container.querySelector(".mn_ScreenEmpty > span")?.textContent).toBe("No projects match “zebra”");
    });

    it("shows a detail beside the sidebar, marking its project and no page", () => {
        const timeline = timelineFixture(NOW);
        const first = timeline.pages[timeline.weeks[0].week];
        const num = (first as { stories: { project: { num: number } }[] }).stories[0].project.num;
        const props = render({ detail: <p className="probe">A mission</p>, selectedProject: num });
        const host = container.querySelector(".mn_PxHost")!;
        expect(host.getAttribute("data-side")).toBe("on");
        expect(container.querySelector(".mn_PxSide")).not.toBeNull();
        expect(container.querySelector(".mn_PxDetail .probe")).not.toBeNull();
        expect(container.querySelector(".mn_PxMain")).toBeNull();
        expect(container.querySelector(".mn_PxNav_on")).toBeNull();
        const on = container.querySelectorAll(".mn_PxSideProject_on");
        expect(on).toHaveLength(1);
        expect(on[0].getAttribute("aria-current")).toBe("page");
        act(() => buttonByText("Went quiet", ".mn_PxNav").click());
        expect(props.onPage).toHaveBeenCalledWith({ kind: "quiet" });
    });

    it.each([
        [599, "phone"],
        [600, "stacked"],
        [777, "stacked"],
        [778, "wide"],
    ])("uses the new frame's width at %ipx (%s)", (width, layout) => {
        container.dataset.shell = "new";
        Object.defineProperty(container, "clientWidth", { value: width });
        render();
        expect(container.querySelector(".mn_PxHost")!.getAttribute("data-layout")).toBe(layout);
    });

    it("narrow: a detail takes the full width, with no sidebar", () => {
        render({ layout: "phone", detail: <p className="probe">A mission</p> });
        expect(container.querySelector(".mn_PxSide")).toBeNull();
        expect(container.querySelector(".mn_PxBar")).toBeNull();
        expect(container.querySelector(".mn_PxHost")!.getAttribute("data-side")).toBeNull();
        expect(container.querySelector(".mn_PxDetail .probe")).not.toBeNull();
    });

    it("stacked: opens on the list of pages, and a page has Back to it", () => {
        render({ layout: "stacked" });
        expect(container.querySelector(".mn_PxSide")).not.toBeNull();
        expect(container.querySelector(".mn_PxMain")).toBeNull();
        expect(container.querySelector(".mn_PxBar")).toBeNull();
        act(() => buttonByText("Went quiet", ".mn_PxNav").click());
        expect(container.querySelector(".mn_PxSide")).toBeNull();
        expect(container.querySelector(".mn_PageTitle")).not.toBeNull();
        act(() => (container.querySelector(".mn_PxBack") as HTMLButtonElement).click());
        expect(container.querySelector(".mn_PxSide")).not.toBeNull();
    });

    it("narrow: opens on the current week's page, with no sidebar", () => {
        render({ layout: "phone" });
        expect(container.querySelector(".mn_PxSide")).toBeNull();
        expect(container.querySelector(".mn_PxHost")!.getAttribute("data-layout")).toBe("phone");
        expect(container.querySelector(".mn_PxBar_title")!.textContent).toBe("Projects");
        expect(container.querySelector(".mn_PxBar_count")!.textContent).toBe("3");
        expect(container.querySelector(".mn_PxBar_pick")!.textContent).toBe("This week");
        expect(container.querySelector(".mn_PxCard")).not.toBeNull();
        expect(container.querySelector(".mn_PxFoot")!.textContent).toContain("Went quiet");
        expect([...container.querySelectorAll(".mn_PxFoot .mn_PxNav_count")].map((el) => el.textContent)).toEqual([
            "3",
            "2",
            "1",
        ]);
        expect(container.querySelector(".mn_PxFoot .mn_PxSide_caption")!.textContent).toBe("Worth a look");
    });

    it("narrow: the picker offers the sidebar's pages and opens one", () => {
        const props = render({ layout: "phone" });
        expect(container.querySelector(".mn_PxSheet")).toBeNull();
        act(() => (container.querySelector(".mn_PxBar_pick") as HTMLButtonElement).click());
        const sheet = container.querySelector(".mn_PxSheet")!;
        const labels = [...sheet.querySelectorAll(".mn_PxNav_label")].map((el) => el.textContent);
        expect(labels).toEqual(expect.arrayContaining(["This week", "Last week", "All projects", "Went quiet"]));
        expect(labels).toEqual(expect.arrayContaining(["Open a long time", "Finished"]));
        act(() => buttonByText("Went quiet", ".mn_PxSheet .mn_PxNav").click());
        expect(props.onPage).toHaveBeenCalledWith({ kind: "quiet" });
        expect(container.querySelector(".mn_PxSheet")).toBeNull();
    });

    it("narrow: the back button calls onBack, and is absent without it", () => {
        const onBack = jest.fn();
        render({ layout: "phone", onBack });
        act(() => (container.querySelector(".mn_PxBar_back") as HTMLButtonElement).click());
        expect(onBack).toHaveBeenCalled();
        render({ layout: "phone" });
        expect(container.querySelector(".mn_PxBar_back")).toBeNull();
    });

    it("narrow: names the page in the picker and shows the foot rows only on a week", () => {
        render({ layout: "phone", page: { kind: "long" } });
        expect(container.querySelector(".mn_PxBar_pick")!.textContent).toBe("Open a long time");
        expect(container.querySelector(".mn_PxFoot")).toBeNull();
    });
});

function timelineClient(overrides: Partial<Record<string, jest.Mock>> = {}): MatronJournalClient {
    const timeline = timelineFixture(NOW);
    const client = new MatronJournalClient();
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    const stub = client as unknown as Record<string, unknown>;
    stub.fetchTimelineWeeks = jest.fn(async () => ({ weeks: timeline.weeks, next_before: null }));
    stub.fetchTimelineWeek = jest.fn(async (week: string) => timeline.pages[week]);
    stub.fetchTimelineList = jest.fn(async (kind: "quiet" | "long") => timeline[kind]);
    stub.fetchTimelineFinished = jest.fn(async () => timeline.finished);
    Object.assign(stub, overrides);
    return client;
}

describe("ProjectsMount", () => {
    function mount(client: MatronJournalClient): void {
        const project = projectFixture(NOW);
        act(() =>
            root.render(
                <ProjectsMount client={client} projects={project.projects} missions={project.missions} now={NOW} />,
            ),
        );
    }

    it("loads the weeks, opens the newest, and fetches its page once", async () => {
        const client = timelineClient();
        mount(client);
        await flush();
        await flush();
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("This week");
        expect(container.querySelectorAll(".mn_PxCard")).toHaveLength(3);
        expect(client.fetchTimelineWeek).toHaveBeenCalledTimes(1);
        expect(client.fetchTimelineList).toHaveBeenCalledWith("quiet");
        expect(client.fetchTimelineList).toHaveBeenCalledWith("long");
        expect(client.fetchTimelineFinished).not.toHaveBeenCalled();
    });

    it("loads Finished when it is opened", async () => {
        const client = timelineClient();
        mount(client);
        await flush();
        act(() => buttonByText("Finished", ".mn_PxNav").click());
        await flush();
        expect(client.fetchTimelineFinished).toHaveBeenCalledTimes(1);
        expect(container.querySelector(".mn_PxFlat_title")!.textContent).toBe("First-run tour");
    });

    it("falls back to All projects when the weeks fail, and retries them", async () => {
        const failing = jest.fn().mockRejectedValueOnce(new Error("offline"));
        const client = timelineClient({ fetchTimelineWeeks: failing });
        const timeline = timelineFixture(NOW);
        failing.mockResolvedValueOnce({ weeks: timeline.weeks, next_before: null });
        mount(client);
        await flush();
        expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("All projects");
        expect(container.querySelector(".mn_PxSide .mn_PxStatus")!.textContent).toContain("Couldn't load");
        act(() => buttonByText("Try again", ".mn_PxSide button").click());
        await flush();
        expect(failing).toHaveBeenCalledTimes(2);
        expect(container.querySelectorAll(".mn_PxNav")[0].textContent).toBe("This week");
    });

    it("opens a project and a mission through the client", async () => {
        const client = timelineClient();
        const openProject = jest.spyOn(client, "openTrackerProject").mockImplementation(() => undefined);
        const openMission = jest.spyOn(client, "openTrackerMission").mockImplementation(() => undefined);
        mount(client);
        await flush();
        await flush();
        act(() => (container.querySelector(".mn_PxCard") as HTMLButtonElement).click());
        expect(openProject).toHaveBeenCalledWith(40);
        act(() => buttonByText("All projects", ".mn_PxNav").click());
        act(() => buttonByText("#205").click());
        expect(openMission).toHaveBeenCalledWith(205);
    });

    it("opens the New project sheet", async () => {
        const client = timelineClient();
        const create = jest
            .spyOn(client, "createTrackerProject")
            .mockResolvedValue({ error: "A project with that name exists." });
        mount(client);
        await flush();
        act(() => buttonByText("All projects", ".mn_PxNav").click());
        act(() => buttonByText("New project").click());
        const input = document.querySelector<HTMLInputElement>(".mj_Sheet input, [role=dialog] input");
        expect(input).not.toBeNull();
        expect(create).not.toHaveBeenCalled();
    });
});

describe("timeline reads", () => {
    it("reject, rather than throw, when signed out", async () => {
        const client = new MatronJournalClient();
        await expect(client.fetchTimelineWeeks()).rejects.toThrow("Not signed in.");
        await expect(client.fetchTimelineList("quiet")).rejects.toThrow("Not signed in.");
    });
});

describe("TrackerPane with look.projects on the dashboard", () => {
    function renderPane(): MatronJournalClient {
        const project = projectFixture(NOW);
        const client = timelineClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: [],
            missions: project.missions,
            projects: project.projects,
            trackerView: { open: true, view: "missions" },
        } as ClientState;
        for (const name of ["loadInbox", "loadMissions", "loadProjects", "loadBriefing"] as const)
            jest.spyOn(client, name).mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        return client;
    }

    it("shows the current dashboard by default", () => {
        renderPane();
        expect(container.querySelector(".mn_PxHost")).toBeNull();
        expect(container.querySelector(".mj_ProjectsDashboard")).not.toBeNull();
    });

    function renderDetail(kind: "mission" | "project"): MatronJournalClient {
        const project = projectFixture(NOW);
        const client = timelineClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            inboxItems: [],
            missions: project.missions,
            projects: project.projects,
            trackerView:
                kind === "project"
                    ? { open: true, view: "missions", selectedProjectId: project.detail.project.num }
                    : { open: true, view: "missions", selectedMissionId: missionFixture(NOW).detail.mission.num },
            trackerProject: kind === "project" ? project.detail : null,
            trackerMission: kind === "mission" ? missionFixture(NOW).detail : null,
        } as ClientState;
        for (const name of ["loadInbox", "loadMissions", "loadProjects", "loadBriefing"] as const)
            jest.spyOn(client, name).mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        return client;
    }

    it("waits for the cold Projects layout before exposing mission actions, then keeps the sidebar", async () => {
        setLook("projects", "new");
        setLook("mission", "new");
        renderDetail("mission");
        // First use of the deferred Projects chunk in this suite. The fallback
        // must not mount a disposable interactive mission while the import is pending.
        expect(container.querySelector('[aria-label="Mission actions"]')).toBeNull();
        expect(container.querySelector('[role="status"]')?.textContent).toContain("Loading");
        await flush();
        await flush();
        expect(container.querySelector(".mn_PxHost")!.getAttribute("data-side")).toBe("on");
        expect(container.querySelector(".mn_PxDetail")).not.toBeNull();
        expect(container.querySelector('[aria-label="Mission actions"]')).not.toBeNull();
    });

    it("keeps the sidebar beside a project page when look.projects is new, and a tap leaves the page", async () => {
        pinClockMidWeek();
        try {
            await sidebarBesideProjectPage();
        } finally {
            jest.useRealTimers();
        }
    });

    async function sidebarBesideProjectPage(): Promise<void> {
        setLook("projects", "new");
        const client = renderDetail("project");
        const open = jest.spyOn(client, "openTrackerView").mockImplementation(() => undefined);
        await flush();
        await flush();
        expect(container.querySelector(".mn_PxHost")!.getAttribute("data-side")).toBe("on");
        expect(container.querySelector(".mn_PxDetail")).not.toBeNull();
        expect(container.querySelectorAll(".mn_PxSideProject_on")).toHaveLength(1);
        act(() => buttonByText("Last week", ".mn_PxNav").click());
        await flush();
        expect(open).toHaveBeenCalledWith({ view: "missions", itemId: null, missionId: null, projectId: null });
    }

    it("shows no sidebar beside a new-look mission page while Projects is current", async () => {
        setLook("mission", "new");
        renderDetail("mission");
        await flush();
        expect(container.querySelector(".mn_PxHost")).toBeNull();
    });

    it("shows the weekly timeline when look.projects is new", async () => {
        // The title depends on today's weekday (on a Monday the fixture's latest week reads
        // "Last week"), so pin the clock mid-week. Only Date is faked; timers stay real.
        pinClockMidWeek();
        try {
            setLook("projects", "new");
            renderPane();
            await flush();
            await flush();
            expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBe("new");
            expect(container.querySelector(".mn_PxHost")).not.toBeNull();
            expect(container.querySelector(".mj_ProjectsDashboard")).toBeNull();
            expect(container.querySelector(".mn_PageTitle")!.textContent).toBe("This week");
        } finally {
            jest.useRealTimers();
        }
    });
});
