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

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 3, 15).getTime();
const timeline = timelineFixture(NOW);
const project = projectFixture(NOW);

function timelineClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    const stub = client as unknown as Record<string, unknown>;
    stub.fetchTimelineWeeks = jest.fn(async () => ({ weeks: timeline.weeks, next_before: null }));
    stub.fetchTimelineWeek = jest.fn(async (week: string) => timeline.pages[week]);
    stub.fetchTimelineList = jest.fn(async (kind: "quiet" | "long") => timeline[kind]);
    stub.fetchTimelineFinished = jest.fn(async () => timeline.finished);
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
    jest.useRealTimers();
});

async function mount(client: MatronJournalClient, fixed = true): Promise<void> {
    await act(async () =>
        root.render(
            <ProjectsMount
                client={client}
                projects={project.projects}
                missions={project.missions}
                now={fixed ? NOW : undefined}
            />,
        ),
    );
}

function button(text: string, selector = "button"): HTMLButtonElement {
    const found = [...container.querySelectorAll<HTMLButtonElement>(selector)].find((item) =>
        item.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
}

async function click(text: string, selector?: string): Promise<void> {
    await act(async () => button(text, selector).click());
}

function type(input: HTMLInputElement, value: string): void {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function visible(): Promise<void> {
    jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
}

it("restores the page, view, filter and expanded weeks without new reads", async () => {
    const client = timelineClient();
    await mount(client);
    await click("List", ".mn_Seg_item");
    await act(async () => container.querySelectorAll<HTMLButtonElement>("button.mn_PxDisc")[1].click());
    await click("All projects", ".mn_PxNav");
    act(() => type(container.querySelector<HTMLInputElement>("input[placeholder='Filter projects']")!, "release"));
    await act(async () => root.render(null));
    await mount(client);
    expect(container.querySelector(".mn_PageTitle")?.textContent).toBe("All projects");
    expect(container.querySelector<HTMLInputElement>("input[placeholder='Filter projects']")?.value).toBe("release");
    expect(container.querySelectorAll("button.mn_PxDisc")[1].getAttribute("aria-expanded")).toBe("true");
    expect(client.fetchTimelineWeeks).toHaveBeenCalledTimes(1);
    expect(client.fetchTimelineWeek).toHaveBeenCalledTimes(2);
    expect(client.fetchTimelineList).toHaveBeenCalledTimes(2);
    await click("Last week", ".mn_PxNav");
    expect(container.querySelector(".mn_PxList .mn_PxRow")).not.toBeNull();
    expect(client.fetchTimelineWeek).toHaveBeenCalledTimes(2);
});

it("remembers each layout independently across a fresh client and screen", async () => {
    await mount(timelineClient());
    expect(button("Tiles", ".mn_Seg_item").getAttribute("aria-selected")).toBe("true");
    await click("List", ".mn_Seg_item");
    await click("All projects", ".mn_PxNav");
    expect(button("List", ".mn_Seg_item").getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector(".mn_PxAllGrid")).toBeNull();
    await click("Tiles", ".mn_Seg_item");
    expect(container.querySelectorAll(".mn_PxAllGrid .mn_PxCard")).toHaveLength(3);
    await act(async () => root.render(null));

    // A new client (no session cache) and a new mount simulate a reload; only storage remains.
    await mount(timelineClient());
    expect(button("List", ".mn_Seg_item").getAttribute("aria-selected")).toBe("true");
    await click("All projects", ".mn_PxNav");
    expect(button("Tiles", ".mn_Seg_item").getAttribute("aria-selected")).toBe("true");
    await click("List", ".mn_Seg_item");
    expect(container.querySelector(".mn_PxAllGrid")).toBeNull();
    await act(async () => root.render(null));
    await mount(timelineClient());
    await click("All projects", ".mn_PxNav");
    expect(button("List", ".mn_Seg_item").getAttribute("aria-selected")).toBe("true");
});

it("filters the tiles by mission and preserves the list order", async () => {
    await mount(timelineClient());
    await click("All projects", ".mn_PxNav");
    await click("Tiles", ".mn_Seg_item");
    const cards = () => [...container.querySelectorAll(".mn_PxAllGrid .mn_PxCard")];
    expect(cards().map((card) => card.querySelector(".mn_PxCard_title")?.textContent)).toEqual([
        "App reliability",
        "Visual refresh",
        "Release train",
    ]);
    expect(cards()[0].textContent).toContain("Moved 12m ago");
    expect(cards()[0].textContent).toContain("Needs you · 5");
    expect(cards()[0].textContent).toContain("5 open");
    expect(container.textContent).toContain("Missions not in a project");
    const input = container.querySelector<HTMLInputElement>("input[placeholder='Filter projects']")!;
    act(() => type(input, "dense-row"));
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain("Mission: Dense-row mock-ups");
    expect(container.querySelector(".mn_PxFilter_count")?.textContent).toBe("1 of 3");
    await click("List", ".mn_Seg_item");
    expect(container.querySelector(".mn_PxFlat_title")?.textContent).toBe("Visual refresh");
    expect(input.value).toBe("dense-row");
});

it("guards Earlier weeks, exposes a retry and dedupes overlapping weeks", async () => {
    const client = timelineClient();
    const read = jest.mocked(client.fetchTimelineWeeks);
    read.mockResolvedValueOnce({ weeks: timeline.weeks, next_before: "older" });
    let reject!: (error: Error) => void;
    read.mockImplementationOnce(
        () =>
            new Promise((_resolve, fail) => {
                reject = fail;
            }),
    );
    await mount(client);
    const earlier = button("Earlier weeks");
    await act(async () => {
        earlier.click();
        earlier.click();
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(button("Loading…", ".mn_PxNav_more").disabled).toBe(true);
    await act(async () => reject(new Error("offline")));
    expect(container.textContent).toContain("Couldn't load earlier weeks.");
    read.mockResolvedValueOnce({ weeks: [timeline.weeks[2]], next_before: null });
    await click("Try again", ".mn_PxNav_more");
    expect(container.querySelectorAll(".mn_PxWeek")).toHaveLength(timeline.weeks.length);
    expect(read).toHaveBeenCalledTimes(3);
});

it("refreshes non-final weeks on reselect and visibility, but not final weeks", async () => {
    const client = timelineClient();
    await mount(client);
    await click("Last week", ".mn_PxNav");
    await click("This week", ".mn_PxNav");
    await click("Last week", ".mn_PxNav");
    await visible();
    const calls = jest.mocked(client.fetchTimelineWeek).mock.calls;
    expect(calls.filter(([week]) => week === timeline.weeks[0].week)).toHaveLength(3);
    expect(calls.filter(([week]) => week === timeline.weeks[1].week)).toHaveLength(1);
});

it("refreshes stale list reads on open and visibility", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    const client = timelineClient();
    await mount(client);
    await click("Finished", ".mn_PxNav");
    jest.setSystemTime(NOW + 61_000);
    await click("Went quiet", ".mn_PxNav");
    await visible();
    expect(client.fetchTimelineList).toHaveBeenCalledTimes(4);
    expect(client.fetchTimelineFinished).toHaveBeenCalledTimes(2);
    await visible();
    expect(client.fetchTimelineList).toHaveBeenCalledTimes(4);
});

it("refreshes the weeks and newest week after creating a project", async () => {
    const client = timelineClient();
    jest.spyOn(client, "createTrackerProject").mockResolvedValue({ project: project.projects[0] });
    await mount(client);
    await click("All projects", ".mn_PxNav");
    await click("New project");
    const input = document.querySelector<HTMLInputElement>("#mj-new-project-name")!;
    act(() => type(input, "New project"));
    await act(async () => document.querySelector<HTMLButtonElement>("[role=dialog] button[type=submit]")!.click());
    expect(client.createTrackerProject).toHaveBeenCalledWith("New project", "");
    expect(client.fetchTimelineWeeks).toHaveBeenCalledTimes(2);
    expect(client.fetchTimelineWeek).toHaveBeenCalledTimes(2);
});

it("loads the new week and moves the current page at rollover", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    const client = timelineClient();
    await mount(client, false);
    const next = timelineFixture(timeline.weeks[0].end + 1);
    jest.mocked(client.fetchTimelineWeeks).mockResolvedValueOnce({ weeks: next.weeks, next_before: null });
    jest.mocked(client.fetchTimelineWeek).mockImplementation(async (week) => next.pages[week]);
    jest.setSystemTime(timeline.weeks[0].end);
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(client.fetchTimelineWeeks).toHaveBeenCalledTimes(2);
    expect(client.fetchTimelineWeek).toHaveBeenLastCalledWith(next.weeks[0].week);
    expect(container.querySelector(".mn_PageTitle")?.textContent).toBe("This week");
});

it("guards and dedupes the Finished pagination", async () => {
    const client = timelineClient();
    const read = jest.mocked(client.fetchTimelineFinished);
    read.mockResolvedValueOnce({ ...timeline.finished, next_before: "older" });
    let resolve!: (page: typeof timeline.finished) => void;
    read.mockImplementationOnce(
        () =>
            new Promise((done) => {
                resolve = done;
            }),
    );
    await mount(client);
    await click("Finished", ".mn_PxNav");
    const more = button("Show more");
    await act(async () => {
        more.click();
        more.click();
    });
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => resolve(timeline.finished));
    expect(container.querySelectorAll(".mn_PxMain .mn_PxFlat")).toHaveLength(1);
});
