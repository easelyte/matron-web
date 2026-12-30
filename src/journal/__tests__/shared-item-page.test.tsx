/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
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
const api = { item: jest.fn(), postItemComment: jest.fn(), closeItem: jest.fn(), reopenItem: jest.fn() };
const mediaUrl = jest.fn();

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    records = sharedItemsFixture(NOW);
    list.mockReset().mockImplementation(async () => sharedFixture(NOW));
    mediaUrl.mockReset().mockResolvedValue("data:image/png;base64,");
    for (const call of Object.values(api)) call.mockReset().mockResolvedValue({});
    api.item.mockImplementation(async (id: string) => {
        const found = records.find(({ item }) => item.id === id);
        if (!found) throw GONE;
        return { ...found };
    });
    client = new MatronJournalClient();
    const own = client.getSnapshot();
    const state = { ...own, session: { username: "alice", serverUrl: "https://chat.example.org" } as Session };
    Object.assign(client, {
        getSnapshot: () => state,
        fetchTimelineWeeks: async () => ({ weeks: timeline.weeks, next_before: null }),
        fetchTimelineWeek: async (week: string) => timeline.pages[week],
        fetchTimelineList: async (kind: "quiet" | "long") => timeline[kind],
        fetchTimelineFinished: async () => timeline.finished,
        fetchSharedMissions: list,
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

async function openItem(role: "Editor" | "Viewer"): Promise<void> {
    await act(async () =>
        root.render(
            <ProjectsMount client={client} projects={project.projects} missions={project.missions} now={NOW} />,
        ),
    );
    await tab(role);
    if (role === "Editor") {
        await press("Mobile app", true);
        await press("Onboarding redesign", true);
    } else await press("Brand colours", true);
    await tab("Board");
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

    it("a share that leaves the list while the item is open says so too, then goes back to Projects", async () => {
        await openItem("Editor");
        list.mockImplementation(async () => sharedFixture(NOW).filter((row) => row.id !== "ms_s01"));
        jest.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60_000);
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        await settle();
        expect($(".mn_SharedGone")).not.toBeNull();
        await press("Back");
        expect($(".mn_SharedItem")).toBeNull();
        expect($(".mn_PxRoles")).not.toBeNull();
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
        await tab("Board");
        await press("Redraw the welcome screen", true);
        await settle();
        expect(words()).toContain("Image not available any more");
        expect(button("Retry")).toBeUndefined();
    });

    it("a path in the owner's words does not open the user's own file", async () => {
        const body = "The [notes](#files=/srv/reels/notes.md) are ready.";
        records[0] = { ...records[0], item: { ...records[0].item, body } };
        const opened = jest.fn();
        window.addEventListener(FILE_VIEWER_OPEN, opened);
        await openItem("Editor");
        const link = [...container.querySelectorAll<HTMLAnchorElement>(".mn_SharedItem a[href]")].find(
            (el) => el.textContent === "notes",
        )!;
        await act(async () => link.click());
        window.removeEventListener(FILE_VIEWER_OPEN, opened);
        expect(opened).not.toHaveBeenCalled();
        expect(words()).toContain("That file is on Priya's computer.");
    });
});
