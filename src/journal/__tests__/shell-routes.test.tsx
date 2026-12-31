/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { trackerItem } from "./tracker-fixtures";
import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { createRoot } from "react-dom/client";

import {
    appBase,
    applyRoute,
    CHAT_SYNC_GRACE_MS,
    CHAT_WAIT_MS,
    isInstalledWindow,
    parseRoute,
    pushOrReplace,
    routeFromState,
    ShellHistory,
    useShellHistory,
    type RouteState,
    type ShellClient,
    type ShellHistoryControls,
} from "../new/shell/routes";
import type { ClientState, Conversation, NumberLinkOpenOutcome, NumberLookupOutcome, TrackerViewState } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const convo = (id: string, title = `Chat ${id}`): Conversation =>
    ({ id, title, session_state: "idle", last_seq: 1, unread_count: 0, snippet: "", created_at: 1 }) as Conversation;

const base: RouteState = {
    journalPins: null,
    selectedConversationId: undefined,
    coordinatorConvoId: undefined,
    conversations: [convo("c-1", "Release notes"), convo("coord", "Coordinator"), convo("a b/c")],
    trackerView: undefined,
    opsView: undefined,
    trackerItem: null,
    trackerMission: null,
    trackerProject: null,
};

const tracker = (view: TrackerViewState): Partial<RouteState> => ({ trackerView: view });
const at = (over: Partial<RouteState>) => routeFromState({ ...base, ...over }, "alice");

it("stores the project drill-down as a separate Back and Forward destination", async () => {
    const summary = at(tracker({ open: true, view: "missions", selectedProjectId: 12 }));
    const history = at(tracker({ open: true, view: "missions", selectedProjectId: 12, projectSection: "history" }));
    expect(history.path).toBe("/u/alice/12?section=history");
    expect(pushOrReplace(summary, history)).toBe("push");
    const route = parseRoute(history.path, "alice")!;
    expect(route).toEqual(history.route);
    const client = new MatronJournalClient();
    await expect(applyRoute(route, client)).resolves.toEqual({ ok: true });
    expect(client.getSnapshot().trackerView?.projectSection).toBe("history");
    client.openTrackerView({ view: "missions", missionId: 31 });
    const child = routeFromState(client.getSnapshot(), "alice");
    client.openTrackerProject(12, "history");
    await expect(applyRoute(child.route, client)).resolves.toEqual({ ok: true });
    expect(client.getSnapshot().trackerView).toMatchObject({
        selectedMissionId: 31,
        selectedProjectId: 12,
        projectSection: "history",
    });
    client.openTrackerProject(13);
    expect(client.getSnapshot().trackerView?.projectSection).toBeUndefined();
});

type FakeState = RouteState & Pick<ClientState, "session" | "controlError" | "features"> & { connection?: string };

/** A client with the real setters' effect on the fields the shell reads. */
class FakeClient {
    public state: FakeState = {
        ...base,
        session: { serverUrl: "https://journal.example", token: "t", deviceId: 1, userId: 2, username: "alice" },
        controlError: undefined,
    };
    private readonly listeners = new Set<() => void>();
    public lookupNumber = jest.fn(async (num: number): Promise<NumberLookupOutcome> =>
        num === 12 ? { status: "found", hit: { kind: "item", id: "i-12", num: 12 } } : { status: "none" },
    );
    public cancelLinkedNumber = jest.fn();
    public async openLinkedNumber(
        num: number,
        current: () => boolean,
        opened?: () => void,
    ): Promise<NumberLinkOpenOutcome | undefined> {
        const outcome = await this.lookupNumber(num);
        if (!current()) return;
        if (outcome.status === "found" && this.openNumberHit(outcome.hit, num)) {
            opened?.();
            return "opened";
        }
        return outcome.status === "failed" ? (outcome.server ? "server" : "failed") : "none";
    }
    public openPathLink = jest.fn(
        async (_current?: () => boolean, _opened?: () => void): Promise<NumberLinkOpenOutcome | undefined> => undefined,
    );
    public hasPendingPathLink = jest.fn((): boolean => true);
    public selectConversation = jest.fn(async (id: string): Promise<void> => {
        this.patch({ selectedConversationId: id, trackerView: undefined, opsView: undefined });
    });

    public subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };
    public getSnapshot = (): ClientState => this.state as ClientState;
    public patch(over: Partial<FakeState>): void {
        this.state = { ...this.state, ...over };
        for (const listener of this.listeners) listener();
    }
    public clearSelection(): void {
        this.patch({ selectedConversationId: undefined });
    }
    public openTrackerView(opts: {
        view?: TrackerViewState["view"];
        itemId?: number | null;
        missionId?: number | null;
        projectId?: number | null;
        memoryName?: string | null;
        doc?: TrackerViewState["selectedDoc"];
    }): void {
        const prev = this.state.trackerView;
        const pick = <T,>(value: T | null | undefined, old: T | undefined) =>
            value === null ? undefined : (value ?? old);
        this.patch({
            opsView: undefined,
            trackerView: {
                open: true,
                view: opts.view ?? prev?.view ?? "inbox",
                selectedItemId: pick(opts.itemId, prev?.selectedItemId),
                selectedMissionId: pick(opts.missionId, prev?.selectedMissionId),
                selectedProjectId: pick(opts.projectId, prev?.selectedProjectId),
                selectedMemoryName: pick(opts.memoryName, prev?.selectedMemoryName),
                ...(opts.doc && { selectedDoc: opts.doc }),
            },
        });
    }
    public closeTrackerView(): void {
        if (this.state.trackerView) this.patch({ trackerView: undefined });
    }
    public openOpsView(): void {
        this.closeTrackerView();
        this.patch({ opsView: { open: true } });
    }
    public closeOpsView(): void {
        if (this.state.opsView) this.patch({ opsView: undefined });
    }
    public openTrackerItem(num: number): void {
        this.openTrackerView({ view: "inbox", itemId: num, missionId: null, projectId: null });
    }
    public openTrackerMission(num: number): void {
        this.openTrackerView({ view: "missions", missionId: num, itemId: null, projectId: null });
    }
    public openTrackerProject(num: number): void {
        this.openTrackerView({ view: "missions", projectId: num, missionId: null, itemId: null });
    }
    public openTrackerMemory(name: string): void {
        this.openTrackerView({ view: "memories", memoryName: name, itemId: null, missionId: null, projectId: null });
    }
    public openSearch(): void {
        this.openTrackerView({ view: "search", itemId: null, missionId: null, projectId: null, memoryName: null });
    }
    public async openCoordinator(): Promise<boolean> {
        this.patch({ coordinatorConvoId: "coord" });
        this.closeTrackerView();
        void this.selectConversation("coord");
        return true;
    }
    public openNumberHit(hit: { kind: string; num?: number }, asked: number): boolean {
        const num = hit.num ?? asked;
        if (hit.kind === "item") this.openTrackerItem(num);
        else if (hit.kind === "mission") this.openTrackerMission(num);
        else if (hit.kind === "project") this.openTrackerProject(num);
        else return false;
        return true;
    }
    public get shell(): ShellClient {
        return this as unknown as ShellClient;
    }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await flush();
}

function goTo(path: string, state: unknown = null): void {
    window.history.replaceState(state, "", path);
}

function popTo(path: string, state: unknown): void {
    window.history.replaceState(state, "", path);
    window.dispatchEvent(new PopStateEvent("popstate", { state }));
}

beforeEach(() => {
    goTo("/");
    window.sessionStorage.clear();
    document.title = "";
});

describe("addresses", () => {
    const cases: Array<[string, Partial<RouteState>, string, string]> = [
        ["/app/chats", {}, "chats", "Chats — Matron"],
        ["/app/chats/c-1", { selectedConversationId: "c-1" }, "chats", "Release notes — Matron"],
        ["/app/chats/a%20b%2Fc", { selectedConversationId: "a b/c" }, "chats", "Chat a b/c — Matron"],
        [
            "/app/coordinator",
            { selectedConversationId: "coord", coordinatorConvoId: "coord" },
            "coordinator",
            "Coordinator — Matron",
        ],
        ["/app/for-you", tracker({ open: true, view: "inbox" }), "for-you", "For you — Matron"],
        ["/app/projects", tracker({ open: true, view: "missions" }), "projects", "Projects — Matron"],
        ["/app/settings", tracker({ open: true, view: "settings" }), "settings", "Settings — Matron"],
        ["/app/memories", tracker({ open: true, view: "memories" }), "memories", "Memories — Matron"],
        [
            "/app/memories/house%20rules",
            tracker({ open: true, view: "memories", selectedMemoryName: "house rules" }),
            "memories",
            "house rules — Matron",
        ],
        ["/app/docs", tracker({ open: true, view: "docs" }), "docs", "Docs — Matron"],
        [
            "/app/docs/plan%2F1",
            tracker({ open: true, view: "docs", selectedDoc: { id: "plan/1" } }),
            "docs",
            "Docs — Matron",
        ],
        [
            "/app/docs/shared/plan%201",
            tracker({ open: true, view: "docs", selectedDoc: { id: "plan 1", shared: true } }),
            "docs",
            "Docs — Matron",
        ],
        ["/app/search", tracker({ open: true, view: "search" }), "search", "Search — Matron"],
        ["/app/ops", { opsView: { open: true } }, "ops", "Boxes — Matron"],
        ["/u/alice/12", tracker({ open: true, view: "inbox", selectedItemId: 12 }), "for-you", "#12 — Matron"],
        ["/u/alice/30", tracker({ open: true, view: "missions", selectedMissionId: 30 }), "projects", "#30 — Matron"],
        ["/u/alice/7", tracker({ open: true, view: "missions", selectedProjectId: 7 }), "projects", "#7 — Matron"],
    ];

    it.each(cases)("%s round-trips", (path, over, screen, title) => {
        const location = at(over);
        expect(location.path).toBe(path);
        expect(location.screen).toBe(screen);
        expect(location.title).toBe(title);
        const parsed = parseRoute(path, "alice");
        const { numberKind: _kind, ...withoutKind } = location.route as { numberKind?: string };
        expect(parsed).toEqual(withoutKind);
    });

    it("carries the tab inside a screen as ?tab=", () => {
        const location = routeFromState({ ...base, ...tracker({ open: true, view: "inbox" }) }, "alice", "done");
        expect(location.path).toBe("/app/for-you?tab=done");
        expect(parseRoute(location.path, "alice")).toEqual({ kind: "screen", screen: "for-you", tab: "done" });
    });

    it("names an item by its title once loaded", () => {
        const location = at({
            ...tracker({ open: true, view: "inbox", selectedItemId: 12 }),
            trackerItem: {
                item: { num: 12, title: "Pick a name" },
                comments: [],
            } as unknown as RouteState["trackerItem"],
        });
        expect(location.title).toBe("Pick a name — Matron");
    });

    it("gives an item precedence over a project kept for its back button", () => {
        expect(at(tracker({ open: true, view: "inbox", selectedItemId: 12, selectedProjectId: 7 })).path).toBe(
            "/u/alice/12",
        );
    });

    it("reads addresses under a sub-path, and rejects others", () => {
        expect(parseRoute("/journal/app/ops/", "alice")).toEqual({ kind: "screen", screen: "ops" });
        expect(parseRoute("/u/Bob/9", "alice")).toEqual({ kind: "number", user: "Bob", num: 9, own: false });
        expect(parseRoute("/u/ALICE/9", "alice")).toMatchObject({ own: false });
        expect(parseRoute("/app/", "alice")).toBeNull();
        expect(parseRoute("/app/reset-password", "alice")).toBeNull();
        expect(parseRoute("/app/chats/x/y", "alice")).toBeNull();
        expect(parseRoute("/app/chats/shared/y", "alice")).toBeNull();
        expect(parseRoute("/app/docs/shared/x/y", "alice")).toBeNull();
        expect(parseRoute("/app/memories/%E0%A4%A", "alice")).toBeNull();
        expect(parseRoute("/elsewhere", "alice")).toBeNull();
    });

    it("opens Chats for bookmarks to the retired screen", () => {
        const retiredScreen = "channels";
        const chats = { kind: "screen", screen: "chats" };
        expect(parseRoute(`/app/${retiredScreen}`, "alice")).toEqual(chats);
        expect(parseRoute(`/journal/app/${retiredScreen}/old%2Fchat?tab=archived`, "alice")).toEqual(chats);
    });

    it("finds the app's base", () => {
        // Not "//example.com/", a scheme-relative URL naming another host: a path below this one.
        expect(appBase("//example.com/app/x")).toBe("/example.com/");
        expect(appBase("//example.com//u/alice/3")).toBe("/example.com/");
        expect(appBase("/app/for-you")).toBe("/");
        expect(appBase("/journal/app/")).toBe("/journal/");
        expect(appBase("/journal/u/alice/3")).toBe("/journal/");
        expect(appBase("/")).toBe("/");
    });
});

describe("pushOrReplace", () => {
    const forYou = at(tracker({ open: true, view: "inbox" }));
    const item = at(tracker({ open: true, view: "inbox", selectedItemId: 12 }));
    const projects = at(tracker({ open: true, view: "missions" }));

    it("replaces the loaded address and writes nothing when unchanged", () => {
        expect(pushOrReplace(null, forYou)).toBe("replace");
        expect(pushOrReplace(forYou, at(tracker({ open: true, view: "inbox" })))).toBe("none");
    });

    it("pushes a destination change and a pane opening or closing", () => {
        expect(pushOrReplace(forYou, projects)).toBe("push");
        expect(pushOrReplace(forYou, item)).toBe("push");
        expect(pushOrReplace(item, forYou)).toBe("push");
        expect(pushOrReplace(at({ selectedConversationId: "c-1" }), at({ selectedConversationId: "coord" }))).toBe(
            "push",
        );
    });

    it("replaces a tab switch inside a screen", () => {
        const done = routeFromState({ ...base, ...tracker({ open: true, view: "inbox" }) }, "alice", "done");
        expect(pushOrReplace(forYou, done)).toBe("replace");
    });

    it("replaces when the open chat turns out to be the Coordinator", () => {
        const chat = at({ selectedConversationId: "coord" });
        const coordinator = at({ selectedConversationId: "coord", coordinatorConvoId: "coord" });
        expect(pushOrReplace(chat, coordinator)).toBe("replace");
    });
});

describe("applyRoute", () => {
    it("shows each destination through the client", async () => {
        const client = new FakeClient();
        const show = async (path: string) => {
            expect(await applyRoute(parseRoute(path, "alice")!, client.shell)).toEqual({ ok: true });
            return routeFromState(client.state, "alice").path;
        };
        for (const path of [
            "/app/for-you",
            "/app/settings",
            "/app/projects",
            "/app/memories",
            "/app/memories/house%20rules",
            "/app/search",
            "/app/ops",
            "/app/chats/c-1",
            "/app/chats",
            "/app/coordinator",
        ])
            expect(await show(path)).toBe(path);
        expect(await show("/u/alice/12")).toBe("/u/alice/12");
        expect(client.lookupNumber).toHaveBeenCalledWith(12);
    });

    it("opens a known kind without a lookup", async () => {
        const client = new FakeClient();
        const route = { kind: "number", user: "alice", num: 30, own: true, numberKind: "mission" } as const;
        expect(await applyRoute(route, client.shell)).toEqual({ ok: true });
        expect(client.state.trackerView?.selectedMissionId).toBe(30);
        expect(client.lookupNumber).not.toHaveBeenCalled();
    });

    it("says why it cannot show a route", async () => {
        const client = new FakeClient();
        expect(await applyRoute(parseRoute("/u/bob/3", "alice")!, client.shell)).toEqual({
            ok: false,
            reason: "others",
        });
        expect(await applyRoute(parseRoute("/u/alice/99", "alice")!, client.shell)).toEqual({
            ok: false,
            reason: "none",
        });
        expect(await applyRoute(parseRoute("/app/chats/gone", "alice")!, client.shell)).toEqual({
            ok: false,
            reason: "none",
        });
        expect(client.state.trackerView).toBeUndefined();
        expect(client.selectConversation).not.toHaveBeenCalled();
    });
});

describe("ShellHistory", () => {
    it("reuses the phone panel step when another chat replaces it", async () => {
        goTo("/app/chats/c-1");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        const back = jest.spyOn(window.history, "back");
        try {
            await settle();
            const cleanup = history.cover(jest.fn());
            expect(window.history.state.shellIndex).toBe(1);
            await client.selectConversation("a b/c");
            cleanup();
            expect(back).not.toHaveBeenCalled();
            expect(window.history.state.shellIndex).toBe(1);
            expect(window.location.pathname).toBe("/app/chats/a%20b%2Fc");
            popTo("/app/chats/c-1", { shellIndex: 0 });
            await settle();
            expect(client.state.selectedConversationId).toBe("c-1");
        } finally {
            back.mockRestore();
            stop();
        }
    });

    it("boots from the loaded address after sign-in restored the last chat", async () => {
        goTo("/app/projects");
        const client = new FakeClient();
        client.patch({ session: undefined });
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        expect(window.location.pathname).toBe("/app/projects");

        // Sign-in publishes the session and reopens the last chat in the same task.
        client.patch({ session: { ...client.state.session!, username: "alice" } as ClientState["session"] });
        void client.selectConversation("c-1");
        await settle();
        expect(client.state.trackerView?.view).toBe("missions");
        expect(window.location.pathname).toBe("/app/projects");
        expect(window.history.state).toEqual({ shellIndex: 0 });
        expect(document.title).toBe("Projects — Matron");
        expect(history.getSnapshot()).toMatchObject({ canBack: false, canForward: false });
        stop();
    });

    it.each(["c-1", "coord"])("keeps the previous project drill-down available from %s", async (destination) => {
        goTo("/app/projects");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        client.patch({ trackerView: { open: true, view: "missions", selectedProjectId: 12, projectSection: "files" } });
        client.patch({ coordinatorConvoId: "coord" });
        await client.selectConversation(destination);
        expect(history.getSnapshot()).toMatchObject({ canBack: true, projectChatBack: true });
        expect(window.location.pathname).toBe(destination === "coord" ? "/app/coordinator" : "/app/chats/c-1");
        await client.selectConversation("a b/c");
        expect(history.getSnapshot().projectChatBack).toBeUndefined();
        stop();
    });

    it("offers project-summary Back only when the previous entry is the same project's summary", async () => {
        goTo("/app/projects");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        try {
            await settle();
            const project = { open: true, view: "missions", selectedProjectId: 12 } as const;
            client.patch({ trackerView: { ...project, projectSection: "files" } });
            expect(history.getSnapshot().projectSummaryBack).toBeUndefined();
            client.patch({ trackerView: project });
            client.patch({ trackerView: { ...project, projectSection: "history" } });
            expect(history.getSnapshot()).toMatchObject({ projectSummaryBack: true, canBack: true });
            client.patch({ trackerView: { ...project, selectedProjectId: 13, projectSection: "files" } });
            expect(history.getSnapshot().projectSummaryBack).toBeUndefined();
        } finally {
            stop();
        }
    });

    it("leaves the first /u/ address to the client's openPathLink", async () => {
        goTo("/u/alice/12");
        const client = new FakeClient();
        client.openPathLink.mockImplementation(async () => {
            client.openTrackerItem(12);
            return "opened";
        });
        const stop = new ShellHistory(client.shell).start();
        await settle();
        expect(client.openPathLink).toHaveBeenCalledTimes(1);
        expect(client.lookupNumber).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe("/u/alice/12");
        expect(window.history.state).toEqual({ shellIndex: 0, numberKind: "item" });
        stop();
    });

    it.each([
        ["milestone", "selectedMissionId", 7],
        ["project", "selectedProjectId", 20],
    ])("canonicalizes an initial %s and Back/Forward without pushing aliases", async (kind, field, target) => {
        goTo("/u/alice/12");
        const client = new MatronJournalClient();
        const internals = client as unknown as { state: ClientState };
        internals.state = { ...client.getSnapshot(), phase: "signed-in", session: new FakeClient().state.session };
        jest.spyOn(client, "readItem").mockRejectedValue(new JournalApiError("not_found", 404, "not_found"));
        jest.spyOn(client, "lookupNumber").mockResolvedValue(
            kind === "milestone"
                ? {
                      status: "found",
                      hit: { kind: "milestone", id: "milestone", num: 12, mission: { id: "mission", num: 7 } },
                  }
                : { status: "found", hit: { kind: "project", id: "survivor", num: 20 } },
        );
        const history = new ShellHistory(client);
        const stop = history.start();
        await settle();
        expect(client.getSnapshot().trackerView).toMatchObject({ [field]: target });
        expect(window.location.pathname).toBe(`/u/alice/${target}`);
        expect(window.history.state.shellIndex).toBe(0);
        expect(history.getSnapshot()).toMatchObject({ unresolved: null, canBack: false, canForward: false });
        client.openTrackerMission(99);
        expect(window.history.state.shellIndex).toBe(1);
        // An untyped alias reached via history must also replace.
        popTo("/u/alice/12", { shellIndex: 0 });
        await settle();
        expect(window.location.pathname).toBe(`/u/alice/${target}`);
        expect(window.history.state.shellIndex).toBe(0);
        expect(history.getSnapshot()).toMatchObject({ canBack: false, canForward: true });
        popTo("/u/alice/99", { shellIndex: 1, numberKind: "mission" });
        await settle();
        expect(client.getSnapshot().trackerView?.selectedMissionId).toBe(99);
        expect(history.getSnapshot()).toMatchObject({ canBack: true, canForward: false });
        stop();
    });

    it("Back cancels an earlier delayed generic link", async () => {
        goTo("/app/for-you");
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            session: new FakeClient().state.session,
        };
        const history = new ShellHistory(client);
        const stop = history.start();
        await settle();
        client.openTrackerMission(99);
        let finish!: (detail: NonNullable<ClientState["trackerItem"]>) => void;
        jest.spyOn(client, "readItem").mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        const slow = client.openLinkedNumber(12);
        popTo("/app/for-you", { shellIndex: 0 });
        await settle();
        finish({ item: trackerItem({ num: 12 }), comments: [] });
        expect(await slow).toBeUndefined();
        expect(window.location.pathname).toBe("/app/for-you");
        expect(history.getSnapshot()).toMatchObject({ canBack: false, canForward: true });
        stop();
    });

    it("does not show an error when a pending initial address is superseded by the current Chats screen", async () => {
        goTo("/u/alice/12");
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            session: new FakeClient().state.session,
        };
        let finish!: (detail: NonNullable<ClientState["trackerItem"]>) => void;
        jest.spyOn(client, "readItem").mockImplementation(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        const history = new ShellHistory(client);
        const stop = history.start();
        await settle();
        client.showChats(true);
        // The abandoned URL must be gone before the transport settles.
        await settle();
        expect(window.location.pathname).toBe("/app/chats");
        expect(history.getSnapshot().unresolved).toBeNull();
        finish({ item: trackerItem({ num: 12 }), comments: [] });
        await settle();
        expect(window.location.pathname).toBe("/app/chats");
        expect(history.getSnapshot().unresolved).toBeNull();
        stop();
    });

    it.each(["back", "forward"] as const)(
        "does not write a cancellation step before %s popstate",
        async (direction) => {
            goTo("/u/alice/12", { shellIndex: 1 });
            window.sessionStorage.setItem("matron.shell.historyMax", "2");
            const client = new MatronJournalClient();
            (client as unknown as { state: ClientState }).state = {
                ...client.getSnapshot(),
                phase: "signed-in",
                session: new FakeClient().state.session,
            };
            let finish!: (detail: NonNullable<ClientState["trackerItem"]>) => void;
            jest.spyOn(client, "readItem").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        finish = resolve;
                    }),
            );
            const history = new ShellHistory(client);
            const stop = history.start();
            await settle();
            // The browser's popstate is asynchronous. The canceled read and an unrelated
            // client update must not push or replace the current entry while waiting for it.
            const traversal = jest.spyOn(window.history, direction).mockImplementation(() => undefined);
            try {
                history[direction]();
                expect(traversal).toHaveBeenCalledTimes(1);
                await settle();
                client.openGoToNumber();
                await settle();
                expect(window.location.pathname).toBe("/u/alice/12");
                expect(window.history.state.shellIndex).toBe(1);
                const index = direction === "back" ? 0 : 2;
                popTo("/app/chats", { shellIndex: index });
                await settle();
                finish({ item: trackerItem({ num: 12 }), comments: [] });
                await settle();
                expect(window.location.pathname).toBe("/app/chats");
                expect(window.history.state.shellIndex).toBe(index);
                expect(history.getSnapshot()).toMatchObject({
                    unresolved: null,
                    canBack: index > 0,
                    canForward: index < 2,
                });
            } finally {
                traversal.mockRestore();
                stop();
            }
        },
    );

    it("keeps a failed direct lookup distinct from a missing number", async () => {
        goTo("/u/alice/12");
        const client = new FakeClient();
        client.openPathLink.mockResolvedValue("failed");
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        expect(history.getSnapshot().unresolved).toMatchObject({ reason: "failed" });
        stop();
    });

    it("keeps a not-found /u/ address and reports it", async () => {
        goTo("/u/bob/5");
        const client = new FakeClient();
        client.openPathLink.mockImplementation(async () => {
            client.patch({ controlError: "#5 is on bob's tracker." });
            return "others";
        });
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        expect(window.location.pathname).toBe("/u/bob/5");
        expect(history.getSnapshot().unresolved).toMatchObject({ reason: "others" });
        expect(document.title).toBe("Not found — Matron");

        client.patch({ conversations: [...client.state.conversations] });
        expect(window.location.pathname).toBe("/u/bob/5");

        client.openOpsView();
        expect(window.location.pathname).toBe("/app/ops");
        expect(history.getSnapshot()).toMatchObject({ unresolved: null, canBack: true });
        stop();
    });

    it("pushes pane steps, replaces tab switches, and tracks the index", async () => {
        goTo("/app/for-you");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        const length = window.history.length;

        client.openTrackerItem(12);
        expect(window.location.pathname).toBe("/u/alice/12");
        expect(window.history.state).toEqual({ shellIndex: 1, numberKind: "item" });
        expect(window.history.length).toBe(length + 1);

        client.openTrackerView({ view: "inbox", itemId: null });
        history.setTab("done");
        expect(window.location.pathname + window.location.search).toBe("/app/for-you?tab=done");
        expect(window.history.state).toEqual({ shellIndex: 2 });
        expect(window.history.length).toBe(length + 2);
        expect(history.getSnapshot()).toMatchObject({ canBack: true, canForward: false });
        stop();
    });

    it("records More as a destination and restores it with Back and Forward", async () => {
        goTo("/app/for-you");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        history.openMore();
        expect(window.location.pathname).toBe("/app/more");
        expect(history.getSnapshot()).toMatchObject({ more: true, canBack: true });
        expect(document.title).toBe("More — Matron");

        client.openOpsView();
        expect(window.location.pathname).toBe("/app/ops");
        expect(history.getSnapshot().more).toBe(false);

        const push = jest.spyOn(window.history, "pushState");
        popTo("/app/more", { shellIndex: 1 });
        await settle();
        expect(history.getSnapshot().more).toBe(true);
        popTo("/app/for-you", { shellIndex: 0 });
        await settle();
        expect(client.state.trackerView?.view).toBe("inbox");
        expect(history.getSnapshot().more).toBe(false);
        popTo("/app/more", { shellIndex: 1 });
        await settle();
        expect(history.getSnapshot().more).toBe(true);
        expect(push).not.toHaveBeenCalled();
        push.mockRestore();
        stop();
    });

    it("applies Back without writing an entry, and knows how far Forward goes", async () => {
        goTo("/app/for-you");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        client.openOpsView();
        client.selectConversation("c-1");
        expect(history.getSnapshot()).toMatchObject({ canBack: true, canForward: false });
        const push = jest.spyOn(window.history, "pushState");

        popTo("/app/ops", { shellIndex: 1 });
        await settle();
        expect(client.state.opsView?.open).toBe(true);
        expect(push).not.toHaveBeenCalled();
        expect(history.getSnapshot()).toMatchObject({ canBack: true, canForward: true });
        expect(document.title).toBe("Boxes — Matron");

        popTo("/u/alice/30", { shellIndex: 0, numberKind: "mission" });
        await settle();
        expect(client.state.trackerView?.selectedMissionId).toBe(30);
        expect(client.lookupNumber).not.toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
        expect(history.getSnapshot()).toMatchObject({ canBack: false, canForward: true });
        push.mockRestore();
        stop();
    });

    it("leaves the address alone while signed out", async () => {
        goTo("/app/memories/house%20rules");
        const client = new FakeClient();
        const stop = new ShellHistory(client.shell).start();
        await settle();
        expect(client.state.trackerView?.selectedMemoryName).toBe("house rules");
        client.patch({ session: undefined, trackerView: undefined });
        await settle();
        expect(window.location.pathname).toBe("/app/memories/house%20rules");
        stop();
    });

    it("resumes its place after a reload", () => {
        goTo("/app/ops", { shellIndex: 2 });
        window.sessionStorage.setItem("matron.shell.historyMax", "4");
        const history = new ShellHistory(new FakeClient().shell);
        expect(history.getSnapshot()).toMatchObject({ canBack: true, canForward: true });
        goTo("/app/ops", null);
        expect(new ShellHistory(new FakeClient().shell).getSnapshot()).toMatchObject({
            canBack: false,
            canForward: false,
        });
    });

    it("back() and forward() call the browser only when there is somewhere to go", async () => {
        goTo("/app/for-you");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        const back = jest.spyOn(window.history, "back").mockImplementation(() => undefined);
        const forward = jest.spyOn(window.history, "forward").mockImplementation(() => undefined);
        history.back();
        history.forward();
        expect(back).not.toHaveBeenCalled();
        client.openOpsView();
        history.back();
        history.forward();
        expect(back).toHaveBeenCalledTimes(1);
        expect(forward).not.toHaveBeenCalled();
        back.mockRestore();
        forward.mockRestore();
        stop();
    });
});

describe("ShellHistory, an address not shown yet", () => {
    it("opens a /u/ address the client already let go of, and keeps following the client", async () => {
        goTo("/u/alice/12");
        const client = new FakeClient();
        client.hasPendingPathLink.mockReturnValue(false);
        const stop = new ShellHistory(client.shell).start();
        await settle();
        expect(client.openPathLink).not.toHaveBeenCalled();
        expect(client.state.trackerView?.selectedItemId).toBe(12);
        expect(window.history.state).toEqual({ shellIndex: 0, numberKind: "item" });
        client.openOpsView();
        expect(window.location.pathname).toBe("/app/ops");
        stop();
    });

    it("shows another user's /u/ address as not found when the client already let go of it", async () => {
        goTo("/u/bob/5");
        const client = new FakeClient();
        client.hasPendingPathLink.mockReturnValue(false);
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        expect(history.getSnapshot().unresolved).toMatchObject({ reason: "others" });
        stop();
    });

    it("pushes a move made while the loaded address is still being looked up, and drops the address", async () => {
        goTo("/u/alice/12");
        const client = new FakeClient();
        client.hasPendingPathLink.mockReturnValue(false);
        let answer: (outcome: NumberLookupOutcome) => void = () => undefined;
        client.lookupNumber.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
        const stop = new ShellHistory(client.shell).start();
        await settle();
        const length = window.history.length;

        client.openOpsView();
        await flush();
        expect(window.location.pathname).toBe("/app/ops");
        expect(window.history.length).toBe(length + 1);

        answer({ status: "found", hit: { kind: "item", id: "i-12", num: 12 } });
        await settle();
        expect(client.state.opsView?.open).toBe(true);
        expect(client.state.trackerView).toBeUndefined();
        expect(window.location.pathname).toBe("/app/ops");
        stop();
    });

    it("pushes a move made while Back's chat is still loading", async () => {
        goTo("/app/for-you");
        const client = new FakeClient();
        const stop = new ShellHistory(client.shell).start();
        await settle();
        client.openOpsView();
        client.selectConversation.mockImplementation(async (id: string) => {
            client.patch({ selectedConversationId: id, trackerView: undefined, opsView: undefined });
            await new Promise((resolve) => setTimeout(resolve, 30));
        });
        const push = jest.spyOn(window.history, "pushState");

        popTo("/app/chats/c-1", { shellIndex: 0 });
        await flush();
        expect(document.title).toBe("Release notes — Matron");
        client.openTrackerView({ view: "missions" });
        expect(push).toHaveBeenCalledTimes(1);
        expect(window.location.pathname).toBe("/app/projects");
        expect(window.history.state).toEqual({ shellIndex: 1 });

        await new Promise((resolve) => setTimeout(resolve, 40));
        await settle();
        expect(push).toHaveBeenCalledTimes(1);
        expect(window.location.pathname).toBe("/app/projects");
        push.mockRestore();
        stop();
    });

    it("waits for a chat the stored list does not have yet", async () => {
        goTo("/app/chats/c-9");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        expect(history.getSnapshot().unresolved).toBeNull();
        expect(client.selectConversation).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe("/app/chats/c-9");

        client.patch({ conversations: [...client.state.conversations, convo("c-9", "Late")] });
        await settle();
        expect(client.state.selectedConversationId).toBe("c-9");
        expect(history.getSnapshot().unresolved).toBeNull();
        expect(window.location.pathname).toBe("/app/chats/c-9");
        expect(document.title).toBe("Late — Matron");
        stop();
    });

    it("gives up on a missing chat once the connection has been up a while, or at the cap", async () => {
        jest.useFakeTimers();
        try {
            goTo("/app/chats/gone");
            const client = new FakeClient();
            const history = new ShellHistory(client.shell);
            const stop = history.start();
            await jest.advanceTimersByTimeAsync(0);
            client.patch({ connection: "online" } as Partial<FakeState>);
            await jest.advanceTimersByTimeAsync(CHAT_SYNC_GRACE_MS - 500);
            expect(history.getSnapshot().unresolved).toBeNull();
            await jest.advanceTimersByTimeAsync(1_000);
            expect(history.getSnapshot().unresolved).toMatchObject({ reason: "none" });
            stop();

            goTo("/app/chats/gone");
            const offline = new FakeClient();
            const later = new ShellHistory(offline.shell);
            const stopLater = later.start();
            await jest.advanceTimersByTimeAsync(CHAT_WAIT_MS - 500);
            expect(later.getSnapshot().unresolved).toBeNull();
            await jest.advanceTimersByTimeAsync(1_000);
            expect(later.getSnapshot().unresolved).toMatchObject({ reason: "none" });
            stopLater();
        } finally {
            jest.useRealTimers();
        }
    });

    describe("pages only some journals have", () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());
        async function load(path: string) {
            goTo(path);
            const client = new FakeClient();
            client.patch({ connection: "connecting" });
            const history = new ShellHistory(client.shell);
            const stop = history.start();
            await jest.advanceTimersByTimeAsync(0);
            expect(history.getSnapshot().unresolved).toBeNull();
            return { client, history, stop };
        }

        it("opens a loaded document once the journal has answered, and Back goes to the list", async () => {
            const { client, history, stop } = await load("/app/docs/shared/plan");
            expect(client.state.trackerView).toBeUndefined();
            client.patch({ connection: "online", features: { docs_list_v1: true, docs_share_v1: true } });
            await jest.advanceTimersByTimeAsync(0);
            expect(client.state.trackerView).toMatchObject({ view: "docs", selectedDoc: { id: "plan", shared: true } });
            expect(window.location.pathname).toBe("/app/docs/shared/plan");
            expect(history.getSnapshot().unresolved).toBeNull();

            client.openTrackerView({ view: "docs" });
            expect(window.location.pathname).toBe("/app/docs");
            const list = window.history.state;
            client.openTrackerView({ view: "docs", doc: { id: "menu" } });
            expect(window.location.pathname).toBe("/app/docs/menu");
            expect(window.history.state.shellIndex).toBe(list.shellIndex + 1);
            popTo("/app/docs", list);
            await jest.advanceTimersByTimeAsync(0);
            expect(client.state.trackerView?.view).toBe("docs");
            expect(client.state.trackerView?.selectedDoc).toBeUndefined();
            stop();
        });

        it.each(["/app/docs", "/app/docs/menu", "/app/integrations"])(
            "says %s is not there when the journal hasn't got it",
            async (path) => {
                const { client, history, stop } = await load(path);
                client.patch({ connection: "online", features: {} });
                await jest.advanceTimersByTimeAsync(0);
                expect(history.getSnapshot().unresolved?.reason).toBe("none");
                stop();
            },
        );

        it("has no shared documents where the journal shares nothing", async () => {
            const { client, history, stop } = await load("/app/docs/shared/plan");
            client.patch({ connection: "online", features: { docs_list_v1: true } });
            await jest.advanceTimersByTimeAsync(0);
            expect(history.getSnapshot().unresolved?.reason).toBe("none");
            expect(client.state.trackerView).toBeUndefined();
            stop();
        });

        it("closes a document by a step back, or in its own entry when it was the first page", async () => {
            const { client, history, stop } = await load("/app/docs/menu");
            client.patch({ connection: "online", features: { docs_list_v1: true } });
            await jest.advanceTimersByTimeAsync(0);
            const back = jest.spyOn(window.history, "back").mockImplementation(() => undefined);
            const close = () => client.openTrackerView({ view: "docs" });
            const length = window.history.length;
            history.closeTo(close);
            expect(back).not.toHaveBeenCalled();
            expect(window.location.pathname).toBe("/app/docs");
            expect(window.history.length).toBe(length);
            expect(history.getSnapshot().canBack).toBe(false);

            client.openTrackerView({ view: "docs", doc: { id: "menu" } });
            expect(window.location.pathname).toBe("/app/docs/menu");
            history.closeTo(close);
            expect(back).toHaveBeenCalledTimes(1);
            expect(window.location.pathname).toBe("/app/docs/menu");
            back.mockRestore();
            stop();
        });

        it("says the link couldn't be opened when the journal never answers", async () => {
            const { history, stop } = await load("/app/docs");
            await jest.advanceTimersByTimeAsync(CHAT_WAIT_MS + 500);
            expect(history.getSnapshot().unresolved?.reason).toBe("failed");
            stop();
        });
    });

    it("leaves the not-found page for the very screen behind it", async () => {
        goTo("/app/chats");
        const client = new FakeClient();
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        client.openTrackerView({ view: "inbox" });
        popTo("/u/bob/5", { shellIndex: 0 });
        await settle();
        expect(history.getSnapshot().unresolved).toMatchObject({ reason: "others" });

        client.patch({ conversations: [...client.state.conversations] });
        expect(history.getSnapshot().unresolved).not.toBeNull();
        client.openTrackerView({ view: "inbox" });
        expect(history.getSnapshot().unresolved).toBeNull();
        expect(window.location.pathname).toBe("/app/for-you");
        expect(document.title).toBe("For you — Matron");
        stop();
    });

    it("writes no scheme-relative address when loaded at one", async () => {
        goTo(`${window.location.origin}//example.com/app/ops`);
        const client = new FakeClient();
        const stop = new ShellHistory(client.shell).start();
        await settle();
        expect(client.state.opsView?.open).toBe(true);
        expect(window.location.pathname).toBe("/example.com/app/ops");
        client.openTrackerView({ view: "inbox" });
        expect(window.location.pathname).toBe("/example.com/app/for-you");
        stop();
    });

    it.each([true, false])("keeps the named tab title after a retitle (Coordinator: %s)", async (coordinator) => {
        goTo("/app/chats/c-1");
        const client = new FakeClient();
        client.patch({
            coordinatorConvoId: coordinator ? "c-1" : undefined,
            journalPins: [
                {
                    convo_id: "c-1",
                    label: "My desk",
                    emoji: "",
                    position: 0,
                    device_id: null,
                    created_at: 1,
                    updated_at: 1,
                },
            ],
        });
        const stop = new ShellHistory(client.shell).start();
        await settle();
        const title = coordinator ? "Coordinator — Matron" : "My desk — Matron";
        expect(document.title).toBe(title);
        client.patch({ conversations: [convo("c-1", "Renamed")] });
        expect(document.title).toBe(title);
        stop();
    });

    it("puts the plain title back when it stops or the user signs out", async () => {
        document.title = "(2) Matron";
        goTo("/app/ops");
        const client = new FakeClient();
        const session = client.state.session;
        const history = new ShellHistory(client.shell);
        const stop = history.start();
        await settle();
        expect(document.title).toBe("(2) Boxes — Matron");
        client.patch({ session: undefined });
        expect(document.title).toBe("(2) Matron");
        client.patch({ session });
        await settle();
        expect(document.title).toBe("(2) Boxes — Matron");
        stop();
        expect(document.title).toBe("(2) Matron");
    });
});

describe("useShellHistory", () => {
    it("exposes the arrows' state to a component", async () => {
        goTo("/app/for-you");
        const client = new FakeClient();
        let controls: ShellHistoryControls | undefined;
        const Probe = (): null => {
            controls = useShellHistory(client.shell);
            return null;
        };
        const host = document.createElement("div");
        const root = createRoot(host);
        await act(async () => root.render(<Probe />));
        await act(settle);
        expect(controls).toMatchObject({ canBack: false, canForward: false });
        await act(async () => client.openTrackerItem(12));
        expect(controls).toMatchObject({ canBack: true, canForward: false });
        expect(document.title).toBe("#12 — Matron");
        act(() => root.unmount());
    });
});

describe("isInstalledWindow", () => {
    it("reads an installed display mode or navigator.standalone", () => {
        const win = (installed: boolean, ios?: boolean) =>
            ({
                matchMedia: (query: string) => ({ matches: installed && query === "(display-mode: minimal-ui)" }),
                navigator: { standalone: ios },
            }) as unknown as Window;
        expect(isInstalledWindow(win(true))).toBe(true);
        expect(isInstalledWindow(win(false, true))).toBe(true);
        expect(isInstalledWindow(win(false))).toBe(false);
    });
});
