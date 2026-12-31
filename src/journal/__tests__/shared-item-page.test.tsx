/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { MarkdownPreviewPanel } from "../markdown-preview-panel";
import { MarkdownPreviewContext, useMarkdownPreviewPanel } from "../markdown-preview";
import { FilePreviewRoot } from "../new/file-preview/FilePreviewRoot";
import { FILE_VIEWER_OPEN } from "../files-link";
import { projectFixture } from "../new/project/fixtures";
import { timelineFixture } from "../new/projects/fixtures";
import { ProjectsMount } from "../new/projects/ProjectsMount";
import { sharedDetailFixture, sharedFixture, sharedItemsFixture } from "../new/projects/shared-fixtures";
import type { Session } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 11, 3, 15).getTime();
const timeline = timelineFixture(NOW);
const project = projectFixture(NOW);
const GONE = new JournalApiError("Not found", 404, "not_found");

let container: HTMLDivElement;
let root: Root;
let client: MatronJournalClient;
let records = sharedItemsFixture(NOW);
const list = jest.fn();
const api = {
    items: jest.fn(),
    item: jest.fn(),
    postItemComment: jest.fn(),
    closeItem: jest.fn(),
    reopenItem: jest.fn(),
};
const mediaUrl = jest.fn();

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    records = sharedItemsFixture(NOW);
    list.mockReset().mockImplementation(async () => sharedFixture(NOW));
    mediaUrl.mockReset().mockResolvedValue("data:image/png;base64,");
    for (const call of Object.values(api)) call.mockReset().mockResolvedValue({});
    api.items.mockResolvedValue({ items: [], next_cursor: null });
    api.item.mockImplementation(async (id: string) => {
        const found = records.find(({ item }) => item.id === id);
        if (!found) throw GONE;
        return { ...found };
    });
    client = new MatronJournalClient();
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    const own = client.getSnapshot();
    const state = { ...own, session: { username: "alice", serverUrl: "https://chat.example.org" } as Session };
    Object.assign(client, {
        getSnapshot: () => state,
        fetchTimelineWeeks: async () => ({ weeks: timeline.weeks, next_before: null }),
        fetchTimelineWeek: async (week: string) => timeline.pages[week],
        fetchTimelineList: async (kind: "quiet" | "long") => timeline[kind],
        fetchTimelineFinished: async () => timeline.finished,
        fetchSharedMissions: list,
        listGrants: async () => [],
        fetchSharedMission: async (id: string) =>
            sharedDetailFixture(
                sharedFixture(NOW).find((row) => row.id === id)!,
                NOW,
            ),
        trackerLinkInfo: async () => ({ status: "missing" }),
        timelineApi: () => api,
        mediaUrl,
    });
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

const $ = <T extends HTMLElement = HTMLElement>(selector: string): T | null => container.querySelector<T>(selector);
const words = (): string => container.textContent ?? "";
const button = (label: string): HTMLButtonElement | undefined =>
    [...container.querySelectorAll("button")].find(
        (el) => el.getAttribute("aria-label") === label || el.textContent?.trim() === label,
    );
async function press(label: string, part = false): Promise<void> {
    const found =
        button(label) ??
        (part ? [...container.querySelectorAll("button")].find((el) => el.textContent?.includes(label)) : undefined);
    if (!found) throw new Error(`Missing button: ${label}`);
    await act(async () => found.click());
}
/** The lazy item detail styles and reads settle. */
const settle = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function tab(label: string): Promise<void> {
    const found = [...container.querySelectorAll<HTMLElement>("[role=tab]")].find((el) => el.textContent === label)!;
    await act(async () => found.click());
}

function PreviewHarness() {
    const row = useRef<HTMLDivElement>(null);
    const host = useRef<HTMLDivElement>(null);
    const preview = useMarkdownPreviewPanel();
    return (
        <MarkdownPreviewContext.Provider value={preview.context}>
            <div ref={row}>
                <div ref={host}>
                    <ProjectsMount client={client} projects={project.projects} missions={project.missions} now={NOW} />
                </div>
                <FilePreviewRoot
                    client={client}
                    host={host}
                    row={row}
                    split={false}
                    intercept={{ current: undefined }}
                    othersOpen={Boolean(preview.target)}
                    closeOthers={preview.close}
                    viewKey="projects"
                />
                {preview.target && (
                    <MarkdownPreviewPanel client={client} target={preview.target} onClose={preview.close} />
                )}
            </div>
        </MarkdownPreviewContext.Provider>
    );
}

async function openBoard(role: "Editor" | "Viewer", previews = false): Promise<void> {
    await act(async () =>
        root.render(
            previews ? (
                <PreviewHarness />
            ) : (
                <ProjectsMount client={client} projects={project.projects} missions={project.missions} now={NOW} />
            ),
        ),
    );
    await tab(role);
    if (role === "Editor") {
        await press("Mobile app", true);
        await press("Onboarding redesign", true);
    } else await press("Brand colours", true);
    await tab("Board");
}

async function openItem(role: "Editor" | "Viewer", previews = false): Promise<void> {
    await openBoard(role, previews);
    await press(role === "Editor" ? "Redraw the welcome screen" : "Pick the accent colour", true);
    await settle();
}

async function type(text: string): Promise<void> {
    const box = $<HTMLTextAreaElement>(".mn_SharedItem textarea")!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

describe("an item on a mission somebody shares", () => {
    it("opens from the mission with its words, comments and files, and goes back to it", async () => {
        await openItem("Editor");
        expect(api.item).toHaveBeenCalledWith("it_s44");
        expect($(".mn_SharedItem")).not.toBeNull();
        for (const text of [
            "Redraw the welcome screen",
            "Three steps instead of five.",
            "The second version is ready.",
            "Priya's agent",
            "Good. Make the button a little larger.",
            "walkthrough.mp4",
        ])
            expect(words()).toContain(text);
        await press("Back to Mission");
        expect($(".mn_SharedItem")).toBeNull();
        expect(words()).toContain("Onboarding redesign");
    });

    it("drops the open share and its cached list on sign-in change", async () => {
        await openItem("Editor");
        list.mockResolvedValue([]);
        jest.spyOn(client, "sessionGeneration", "get").mockReturnValue(2);
        await act(async () =>
            root.render(
                <ProjectsMount client={client} projects={project.projects} missions={project.missions} now={NOW + 1} />,
            ),
        );
        expect(list).toHaveBeenCalledTimes(2);
        expect($(".mn_SharedItem")).toBeNull();
        expect(words()).not.toContain("Onboarding redesign");
    });

    it("joins a queued item read on visibility and accepts its denial", async () => {
        await openItem("Editor");
        jest.useFakeTimers();
        api.postItemComment.mockResolvedValue({ queued: true });
        await type("Looks good.");
        await press("Send reply");
        let deny!: (error: Error) => void;
        api.item
            .mockImplementationOnce(() => new Promise((_out, reject) => (deny = reject)))
            .mockRejectedValue(new TypeError("offline"));
        await act(async () => jest.advanceTimersByTimeAsync(2_000));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await act(async () => deny(GONE));
        expect($(".mn_SharedGone")).not.toBeNull();
        expect(words()).not.toContain("Three steps instead of five.");
        expect(api.item).toHaveBeenCalledTimes(2);
    });

    it("keeps denied data hidden during failures and revalidates the parent on Back", async () => {
        await openItem("Editor");
        api.item.mockRejectedValueOnce(GONE).mockRejectedValue(new TypeError("offline"));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect($(".mn_SharedGone")).not.toBeNull();
        let deny!: (error: Error) => void;
        jest.spyOn(client, "fetchSharedMission").mockImplementation(
            () => new Promise((_out, reject) => (deny = reject)),
        );
        button("Back")!.focus();
        await press("Back");
        expect($(".mn_MissionHost")).toBeNull();
        await act(async () => deny(GONE));
        expect($(".mn_MissionHost")).toBeNull();
        expect($(".mn_PjBody h1")?.textContent).toBe("Mobile app");
        expect(document.activeElement).toBe($('[data-shared-mission="ms_s01"]'));
    });

    it.each([
        new JournalApiError("Forbidden", 403),
        new JournalApiError("Closed", 409, undefined, undefined, { blocked_by: "closed" }),
    ])("blocks writes after a $status refusal until a fresh access read succeeds", async (error) => {
        await openItem("Editor");
        let finishOldRead!: (shares: ReturnType<typeof sharedFixture>) => void;
        list.mockImplementationOnce(() => new Promise((resolve) => (finishOldRead = resolve)));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        list.mockRejectedValue(new TypeError("offline"));
        api.postItemComment.mockRejectedValue(error);
        await type("Looks good.");
        await press("Send reply");
        expect($(".mn_SharedItem textarea")).toBeNull();
        expect(button("Item actions")).toBeUndefined();
        await act(async () => finishOldRead(sharedFixture(NOW)));
        expect($(".mn_SharedItem textarea")).toBeNull();
        list.mockResolvedValue(sharedFixture(NOW));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect($(".mn_SharedItem textarea")).not.toBeNull();
    });

    it("refreshes the role on a refused write and the mission state on a visible read", async () => {
        await openItem("Editor");
        const shares = sharedFixture(NOW);
        shares[0] = { ...shares[0], access: "read" };
        list.mockResolvedValue(shares);
        api.postItemComment.mockRejectedValue(new JournalApiError("Forbidden", 403));
        await type("Looks good.");
        await press("Send reply");
        expect($(".mn_SharedItem textarea")).toBeNull();
        list.mockResolvedValue([{ ...shares[0], access: "contribute" }, ...shares.slice(1)]);
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect($(".mn_SharedItem textarea")).not.toBeNull();
        list.mockResolvedValue([{ ...shares[0], access: "contribute", state: "closed" }, ...shares.slice(1)]);
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect($(".mn_SharedItem textarea")).toBeNull();
    });

    it("hides an open item that moved to another mission", async () => {
        await openItem("Editor");
        records[0] = { ...records[0], item: { ...records[0].item, mission_id: "ms_elsewhere" } };
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect($(".mn_SharedGone")).not.toBeNull();
        expect(words()).not.toContain("Three steps instead of five.");
    });

    it("keeps later Done rows, cursor and focus on Back, and refreshes those pages after reopening", async () => {
        const closed = {
            ...records[0].item,
            id: "it_done",
            num: 987,
            title: "Finished shared work",
            state: "closed" as const,
        };
        records.push({ item: closed, comments: [] });
        api.items.mockResolvedValueOnce({ items: [], next_cursor: "more" }).mockResolvedValueOnce({
            items: [closed, { ...closed, id: "it_other", mission_id: "ms_other", title: "Other mission work" }],
            next_cursor: "older",
        });
        await openBoard("Editor");
        await press("Show more");
        expect(api.items).toHaveBeenLastCalledWith(
            expect.objectContaining({ scope: "shared", state: "closed", cursor: "more" }),
        );
        expect(words()).not.toContain("Other mission work");
        const doneRow = '[data-mission-item="987"]';
        $(doneRow)!.focus();
        await press("Finished shared work", true);
        expect(api.item).toHaveBeenLastCalledWith("it_done");
        await press("Back to Mission");
        expect($("[role=tab][aria-selected=true]")?.textContent).toBe("Board");
        expect(api.items).toHaveBeenCalledTimes(2);
        expect(document.activeElement).toBe($(doneRow));
        api.items.mockResolvedValueOnce({ items: [], next_cursor: "oldest" });
        await press("Show more");
        expect(api.items).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "older" }));

        await press("Finished shared work", true);
        api.reopenItem.mockImplementation(async () => {
            records = records.filter(({ item }) => item.id !== closed.id);
            records.push({ item: { ...closed, state: "open" }, comments: [] });
            return {};
        });
        if (!button("Reopen")) await press("Item actions");
        await press("Reopen");
        api.items
            .mockResolvedValueOnce({ items: [], next_cursor: "fresh-more" })
            .mockResolvedValueOnce({ items: [], next_cursor: null });
        await press("Back to Mission");
        expect($(doneRow)).toBeNull();
        expect(api.items).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "fresh-more" }));
    });

    it("focuses the item Back control and restores focus to the Board row", async () => {
        await openItem("Editor");
        expect(document.activeElement).toBe(button("Back to Mission"));
        await press("Back to Mission");
        expect(document.activeElement?.textContent).toContain("Redraw the welcome screen");
        expect($("[role=tab][aria-selected=true]")?.textContent).toBe("Board");
    });

    it("defers queued reads in a hidden tab and refreshes on visibility", async () => {
        await openItem("Editor");
        jest.useFakeTimers();
        api.postItemComment.mockResolvedValue({ queued: true });
        await type("Looks good.");
        await press("Send reply");
        const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        await act(async () => jest.advanceTimersByTimeAsync(20_000));
        expect(api.item).toHaveBeenCalledTimes(1);
        visibility.mockReturnValue("visible");
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect(api.item).toHaveBeenCalledTimes(2);
    });

    it.each(["desktop", "phone"])("closes a scoped attachment preview on %s when access ends", async (layout) => {
        const previous = window.matchMedia;
        window.matchMedia = jest.fn(
            (query) =>
                ({
                    matches: layout === "phone" && query === "(width < 1000px)",
                    addEventListener: jest.fn(),
                    removeEventListener: jest.fn(),
                }) as unknown as MediaQueryList,
        );
        try {
            await openItem("Editor", true);
            await press("Preview notes.md");
            const panel = layout === "desktop" ? '[aria-label="File preview"]' : '[aria-label="Preview of notes.md"]';
            expect($(panel)).not.toBeNull();
            expect($(panel)!.contains(document.activeElement)).toBe(true);
            api.item.mockRejectedValue(GONE);
            await act(async () => document.dispatchEvent(new Event("visibilitychange")));
            expect($(panel)).toBeNull();
            expect(document.activeElement).toBe($(".mn_SharedGone button"));
        } finally {
            window.matchMedia = previous;
        }
    });

    it("a Viewer reads: no message bar, no menu", async () => {
        await openItem("Viewer");
        expect(words()).toContain("Teal reads well on both backgrounds.");
        expect($(".mn_SharedItem textarea")).toBeNull();
        expect(button("Item actions")).toBeUndefined();
    });

    it("an Editor comments in words: no files, no voice memo", async () => {
        await openItem("Editor");
        expect($(".mn_SharedItem input[type=file]")).toBeNull();
        expect($(".mn_SharedItem .mj_TrackerComposer_attach")).toBeNull();
        await type("Looks good.");
        await press("Send reply");
        await settle();
        expect(api.postItemComment).toHaveBeenCalledWith("it_s44", { body: "Looks good." }, expect.any(String));
        expect(api.item).toHaveBeenCalledTimes(2);
    });

    it("a comment sent again after a lost answer keeps its key; the next one gets its own", async () => {
        await openItem("Editor");
        const send = async (words: string): Promise<void> => {
            await type(words);
            await press("Send reply");
            await settle();
        };
        api.postItemComment.mockRejectedValueOnce(new TypeError("offline"));
        await send("Looks good.");
        api.postItemComment.mockResolvedValue({});
        await press("Send reply");
        await settle();
        await send("Looks good.");
        const [lost, again, next] = api.postItemComment.mock.calls.map(([, , key]) => key as string);
        expect(api.postItemComment).toHaveBeenCalledTimes(3);
        expect(lost).toMatch(/^.{8,128}$/);
        expect(again).toBe(lost);
        expect(next).not.toBe(lost);
    });

    it("an Editor closes it, and reopens it", async () => {
        await openItem("Editor");
        await press("Item actions");
        await press("Mark done");
        await settle();
        expect(api.closeItem).toHaveBeenCalledWith("it_s44", { resolution: "done" }, expect.any(String));
        records = records.map((row) => ({
            ...row,
            item: { ...row.item, state: "closed", resolution: "done", updated_at: NOW },
        }));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await settle();
        const reopen = button("Reopen");
        if (!reopen) await press("Item actions");
        await press("Reopen");
        expect(api.reopenItem).toHaveBeenCalledWith("it_s44", {}, expect.any(String));
    });

    it("a write the other journal has yet to take is said so", async () => {
        await openItem("Editor");
        api.postItemComment.mockResolvedValue({ queued: true });
        await type("Looks good.");
        await press("Send reply");
        await settle();
        expect(words()).toContain("Sent to Priya. It shows here once their Matron has it.");
    });

    it("says it is loading, then that it failed, and Retry reads it again", async () => {
        let fail: (error: Error) => void = () => undefined;
        api.item.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
        await openItem("Editor");
        expect($(".mn_SharedItem [role=status]")?.textContent).toBe("Loading…");
        await act(async () => fail(new JournalApiError("Unavailable", 503)));
        expect(button("Retry")).toBeDefined();
        await press("Retry");
        await settle();
        expect(words()).toContain("Three steps instead of five.");
    });

    it("a failed refresh keeps what is on screen, with Retry", async () => {
        await openItem("Editor");
        api.item.mockRejectedValueOnce(new TypeError("offline"));
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await settle();
        expect(words()).toContain("Couldn't refresh this item.");
        expect(words()).toContain("Three steps instead of five.");
        await press("Retry");
        await settle();
        expect(words()).not.toContain("Couldn't refresh this item.");
    });

    it("says so when the share ended, and nothing of the item stays", async () => {
        await openItem("Editor");
        api.item.mockRejectedValue(GONE);
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await settle();
        expect($(".mn_SharedGone")?.textContent).toContain("Not available any more");
        expect($(".mn_SharedGone")?.textContent).toContain("Priya doesn't share this with you now.");
        expect(words()).not.toContain("Three steps instead of five.");
    });

    it("a share that leaves the list while the item is open goes back to its originating project", async () => {
        await openItem("Editor");
        list.mockImplementation(async () => sharedFixture(NOW).filter((row) => row.id !== "ms_s01"));
        jest.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60_000);
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await settle();
        expect($(".mn_SharedGone")).not.toBeNull();
        await press("Back");
        expect($(".mn_SharedItem")).toBeNull();
        expect($(".mn_PjBody h1")?.textContent).toBe("Mobile app");
        expect(document.activeElement).toBe($(".mn_PjBody h1"));
    });

    it("a picture that failed has Retry; one that is gone does not", async () => {
        let failure: Error | undefined = new JournalApiError("Peer unreachable", 502);
        mediaUrl.mockImplementation(async (id: string) => {
            if (failure && id === "shared-welcome") throw failure;
            return "data:image/png;base64,";
        });
        await openItem("Editor");
        expect(words()).toContain("Image failed to load");
        failure = undefined;
        await press("Retry");
        await settle();
        expect(words()).not.toContain("Image failed to load");
        await press("Back to Mission");
        failure = GONE;
        await press("Redraw the welcome screen", true);
        await settle();
        expect(words()).toContain("Image not available any more");
        expect(button("Retry")).toBeUndefined();
    });

    it("a path in the owner's words does not open the user's own file", async () => {
        const body = "The [notes](#files=/srv/reels/notes.md) are ready.";
        records[0] = {
            ...records[0],
            item: { ...records[0].item, body, links: [{ url: "#files=/srv/reels/agenda.md", title: "Agenda" }] },
        };
        const opened = jest.fn();
        window.addEventListener(FILE_VIEWER_OPEN, opened);
        await openItem("Editor");
        const link = [...container.querySelectorAll<HTMLAnchorElement>(".mn_SharedItem a[href]")].find(
            (el) => el.textContent === "notes" || el.textContent === "Agenda",
        );
        expect(link).toBeUndefined();
        window.removeEventListener(FILE_VIEWER_OPEN, opened);
        expect(opened).not.toHaveBeenCalled();
        expect(words()).toContain("notes");
        expect(words()).toContain("Agenda");
    });
});

describe("an open shared page follows the owner's writes", () => {
    const emit = (frame: object) =>
        (client as unknown as { emitLive(call: (l: { frame?(f: object): void }) => void): void }).emitLive((listener) =>
            listener.frame?.(frame),
        );
    const changed = { kind: "shared", event: "mission_changed", mission_id: "ms_s01" };

    it("reads the mission again for a new title and a new step", async () => {
        await openBoard("Editor");
        await tab("Overview");
        jest.spyOn(client, "fetchSharedMission").mockImplementation(async (id: string) => {
            const out = sharedDetailFixture(
                sharedFixture(NOW).find((row) => row.id === id)!,
                NOW,
            );
            out.mission = { ...out.mission, title: "Onboarding, second pass" };
            out.milestones = [{ ...out.milestones[0], id: "mi_new", title: "A brand new step" }, ...out.milestones];
            return out;
        });
        await act(async () => emit({ ...changed, mission_id: "ms_other" }));
        await settle();
        expect(words()).not.toContain("Onboarding, second pass");
        await act(async () => emit(changed));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
        expect(words()).toContain("Onboarding, second pass");
        expect(words()).toContain("A brand new step");
    });

    it("reads an open item again for a new comment", async () => {
        await openItem("Editor");
        expect(api.item).toHaveBeenCalledTimes(1);
        await act(async () => emit(changed));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
        expect(api.item).toHaveBeenCalledTimes(2);
    });
});

it("shows the reader a question waiting on the owner as waiting for them, with nothing tappable to a chat", async () => {
    const read = client.fetchSharedMission.bind(client);
    jest.spyOn(client, "fetchSharedMission").mockImplementation(async (id: string) => {
        const out = await read(id);
        return { ...out, items: out.items.map((item) => ({ ...item, state: "open", awaiting: "user" as const })) };
    });
    const item = api.item.getMockImplementation()!;
    api.item.mockImplementation(async (id: string) => {
        const out = await item(id);
        return { ...out, item: { ...out.item, awaiting: "user" } };
    });
    await openBoard("Editor");
    const columns = [...container.querySelectorAll(".mn_BoardColumn")].map((column) => column.textContent ?? "");
    expect(columns[0]).toMatch(/^Waiting for \w+.*Redraw the welcome screen/);
    expect(columns[1]).not.toContain("Redraw the welcome screen");
    await press("Redraw the welcome screen", true);
    await settle();
    expect($(".mj_TrackerStatusPill")?.textContent).toMatch(/^Waiting for \w+$/);
    await press("Back to Mission");
    await tab("Overview");
    expect(container.querySelector(".mn_DoneRow_title")).not.toBeNull();
    expect(words()).not.toContain("tap a line");
    expect(container.querySelector('li:not([data-kind="decision"]) button.mn_DoneRow_open')).toBeNull();
    expect(container.querySelector(".mn_Track button")?.textContent ?? "").not.toContain("Done");
    expect(words()).not.toContain("Waiting on you");
});
