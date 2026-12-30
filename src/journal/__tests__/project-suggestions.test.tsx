/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient, type LiveListener } from "../client";
import { ProjectNext } from "../new/project/ProjectNext";
import type { ClientState, Session } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = {
    id: "task-a",
    num: 1,
    mission_id: "mission-a",
    title: "Check keyboard navigation",
    body: "Try the form.",
};
const session: Session = {
    serverUrl: "https://example.com",
    token: "fixture-token",
    deviceId: 1,
    userId: 1,
    username: "alice",
};

let container: HTMLDivElement;
let root: Root;
let client: MatronJournalClient;

function state(change: Partial<ClientState>) {
    (client as unknown as { patch(value: Partial<ClientState>): void }).patch(change);
}

function show() {
    return act(async () => root.render(<ProjectNext client={client} projectId="project-a" next="Review the form." />));
}

function response(body: object) {
    return { status: 200, headers: new Headers(), body: new TextEncoder().encode(JSON.stringify(body)).buffer };
}

function transport() {
    return jest.spyOn(JournalApi.prototype, "request").mockResolvedValue(response({ items: [task] }));
}

function button(label: string) {
    const found = [...container.querySelectorAll("button")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent) === label,
    );
    expect(found).toBeDefined();
    return found!;
}

beforeEach(() => {
    jest.useFakeTimers();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    client = new MatronJournalClient();
    state({ session, features: { project_suggestions_v1: true } });
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

it("starts with one POST and refreshes the project-scoped list", async () => {
    const request = transport()
        .mockResolvedValueOnce(response({ items: [task] }))
        .mockResolvedValueOnce(response({ action: "start" }))
        .mockResolvedValueOnce(response({ items: [] }));
    await show();
    expect(request).toHaveBeenNthCalledWith(1, "/projects/project-a/suggestions?limit=3", {
        signal: expect.any(AbortSignal),
    });
    await act(async () => button("Start").click());
    expect(request).toHaveBeenNthCalledWith(2, "/items/task-a/suggestion", {
        method: "POST",
        body: { action: "start", mission_id: task.mission_id, mutation_key: expect.any(String) },
    });
    expect(container.textContent).not.toContain(task.title);
    await act(async () => jest.advanceTimersByTime(250));
    expect(request).toHaveBeenCalledTimes(3);
});

it("locks both actions and ignores a double tap before React commits", async () => {
    const request = transport();
    await show();
    request.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
        button("Start").click();
        button("Start").click();
        button(`Dismiss ${task.title}`).click();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(button("Working…").disabled).toBe(true);
    expect(button(`Dismiss ${task.title}`).disabled).toBe(true);
    expect(container.textContent).toContain(task.title);
});

it.each(["start", "dismiss"] as const)("retries a lost %s answer with its original key", async (action) => {
    const request = transport()
        .mockResolvedValueOnce(response({ items: [task] }))
        .mockRejectedValueOnce(new JournalApiError("Connection lost", 0))
        .mockResolvedValueOnce(response({ action }));
    await show();
    await act(async () => button(action === "start" ? "Start" : `Dismiss ${task.title}`).click());
    expect(container.textContent).toContain(task.title);
    await act(async () => button(`Retry ${action}`).click());
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2]).toEqual(request.mock.calls[1]);
    expect(container.textContent).not.toContain(task.title);
});

it("keeps a retry after the live update for a write whose answer was lost", async () => {
    const request = transport();
    const live = jest.spyOn(client, "addLiveListener");
    await show();
    let fail!: (error: Error) => void;
    request.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    await act(async () => button("Start").click());
    const { frame } = live.mock.calls[0][0];
    request.mockResolvedValueOnce(response({ items: [] }));
    await act(async () => {
        frame?.({ kind: "journal", type: "item", convo_id: "chat", sender: "user", seq: 1, ts: 1, payload: {} });
        fail(new JournalApiError("Connection lost", 0));
        await Promise.resolve();
        jest.advanceTimersByTime(250);
    });
    expect(container.textContent).toContain(task.title);
    await act(async () => button("Retry start").click());
    expect(request.mock.calls[3]).toEqual(request.mock.calls[1]);
});

it.each([
    [{ state: "open", mission_id: task.mission_id, mission_state: "open", labels: ["review"] }, "Already started"],
    [
        { state: "closed", mission_id: task.mission_id, mission_state: "open", labels: ["suggested"] },
        "This task moved or closed",
    ],
])("refreshes on a conflict and explains what happened", async (item, message) => {
    const request = transport()
        .mockResolvedValueOnce(response({ items: [task] }))
        .mockRejectedValueOnce(new JournalApiError("Conflict", 409, "conflict", undefined, { item }))
        .mockResolvedValueOnce(response({ items: [] }));
    await show();
    await act(async () => button("Start").click());
    expect(document.querySelector('[role="status"]')?.textContent).toBe(message);
    expect(container.textContent).not.toContain(task.title);
    await act(async () => jest.advanceTimersByTime(250));
    expect(request).toHaveBeenCalledTimes(3);
});

it("dismisses with the same atomic route", async () => {
    const request = transport()
        .mockResolvedValueOnce(response({ items: [task] }))
        .mockResolvedValueOnce(response({ action: "dismiss" }));
    await show();
    await act(async () => button(`Dismiss ${task.title}`).click());
    expect(request).toHaveBeenNthCalledWith(2, "/items/task-a/suggestion", {
        method: "POST",
        body: { action: "dismiss", mission_id: task.mission_id, mutation_key: expect.any(String) },
    });
    expect(container.textContent).not.toContain(task.title);
});

it("leaves only the Coordinator's Next line when the server does not advertise support", async () => {
    const request = transport();
    await client["handleReady"]({ kind: "control", op: "hello_ok" });
    await show();
    expect(container.textContent).toBe("NextReview the form.");
    expect(request).not.toHaveBeenCalled();
});

it("drops a pending answer and its retry state when switching accounts", async () => {
    const request = transport();
    await show();
    let fail!: (error: Error) => void;
    request.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    await act(async () => button("Start").click());
    const generation = client as unknown as { sessionGen: number };
    await act(async () => {
        generation.sessionGen += 1;
        state({ session: { ...session, username: "bob", userId: 2 }, features: undefined });
    });
    expect(container.textContent).toBe("NextReview the form.");
    await act(async () => fail(new JournalApiError("Conflict", 409)));
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => state({ features: { project_suggestions_v1: true } }));
    await act(async () => button("Start").click());
    expect(request.mock.calls[3][1]?.body).not.toEqual(request.mock.calls[1][1]?.body);
});

it("coalesces item and mission markers and drops retry state for rows removed by the refresh", async () => {
    const request = transport()
        .mockResolvedValueOnce(response({ items: [task] }))
        .mockRejectedValueOnce(new JournalApiError("Connection lost", 0))
        .mockResolvedValueOnce(response({ items: [] }));
    const live = jest.spyOn(client, "addLiveListener");
    await show();
    await act(async () => button("Start").click());
    expect(container.textContent).toContain("Retry start");
    const { frame } = live.mock.calls[0][0] as Required<Pick<LiveListener, "frame">>;
    await act(async () => {
        for (const type of ["item", "mission", "item", "milestone"]) {
            frame({ kind: "journal", type, convo_id: "chat", sender: "user", seq: 1, ts: 1, payload: {} });
        }
        jest.advanceTimersByTime(250);
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(container.textContent).not.toContain(task.title);
});
