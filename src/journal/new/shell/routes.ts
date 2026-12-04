/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Web addresses for the new shell (SH-14) and the browser history they make (SH-8).
 *
 * Every destination has an address under the app's `/app/` path, and every open chat and memory
 * one below it; items, missions and projects reuse the shareable `/u/<user>/<number>` link
 * (link-path.ts). The journal serves the app's index.html on `/app/*` and `/u/*` only, so nothing
 * else is ever written.
 *
 *   /app/coordinator              the Coordinator conversation
 *   /app/chats                    Chats, no chat open
 *   /app/chats/<conversationId>   a chat (the id URI-encoded)
 *   /app/for-you                  For you
 *   /app/projects                 Projects (the tracker's "missions" view)
 *   /app/memories                 Memories (the list, or the new-memory form)
 *   /app/memories/<name>          a memory (the name URI-encoded)
 *   /app/search                   Search
 *   /app/ops                      Ops
 *   /u/<user>/<number>            an item, mission or project
 *
 * Any of them may carry `?tab=<tab>`: the tab selected inside the screen (For you's Done, say).
 *
 * A numbered address does not say which screen it was opened from. The client opens every item
 * on For you (openTrackerItem switches to the "inbox" view, even from a project page, where it
 * only keeps the project for the item's back button), and missions and projects on Projects, so
 * the address opens the same page wherever it was copied from, and the title reads that screen's.
 *
 * On web the history is the browser's own: the shell writes an entry for each step and the
 * browser's Back and Forward walk them. The installed app window has no browser buttons, so it
 * shows its own arrows; they call history.back()/forward(), and the app keeps its place in that
 * history (`shellIndex` in history.state, the furthest index in sessionStorage) to know when each
 * has nothing to go to.
 */

import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "../../client";
import { parseTrackerLinkPath } from "../../link-path";
import type { ClientState } from "../../types";

export type ShellScreen = "coordinator" | "projects" | "for-you" | "chats" | "memories" | "search" | "ops";
export type NumberKind = "item" | "mission" | "project";

/** What an address names. `tab` is the tab inside the screen, when the address carries one. */
export type Route = (
    | { kind: "screen"; screen: ShellScreen }
    | { kind: "chat"; conversationId: string }
    | { kind: "memory"; name: string }
    | {
          kind: "number";
          user: string;
          num: number;
          /** The number is the signed-in user's own (the only ones the web app can open). */
          own: boolean;
          /** What the number is, when known (an entry the shell wrote says); else it is looked up. */
          numberKind?: NumberKind;
      }
) & { tab?: string };

/** Where the shell is, as an address: what routeFromState answers. */
export interface ShellLocation {
    /** The address below the app's base: `/app/for-you`, `/u/alice/12`, with `?tab=` when set. */
    path: string;
    /** The window title, "For you — Matron". */
    title: string;
    /** The screen on show (an item's is For you, a mission's or project's Projects). */
    screen: ShellScreen;
    /** What the pane beside the list shows: `chat:<id>`, `memory:<name>`, `number:<n>`; "" for none. */
    pane: string;
    route: Route;
}

export type HistoryWrite = "push" | "replace" | "none";

const SCREEN_TITLES: Record<ShellScreen, string> = {
    coordinator: "Coordinator",
    projects: "Projects",
    "for-you": "For you",
    chats: "Chats",
    memories: "Memories",
    search: "Search",
    ops: "Ops",
};

const SCREENS = new Set<string>(Object.keys(SCREEN_TITLES));

const APP_NAME = "Matron";

export function windowTitle(name: string): string {
    return `${name} — ${APP_NAME}`;
}

/** The state routeFromState reads. */
export type RouteState = Pick<
    ClientState,
    | "selectedConversationId"
    | "coordinatorConvoId"
    | "conversations"
    | "trackerView"
    | "opsView"
    | "trackerItem"
    | "trackerMission"
    | "trackerProject"
>;

function withTab(path: string, tab: string | undefined): string {
    return tab ? `${path}?tab=${encodeURIComponent(tab)}` : path;
}

function screenLocation(screen: ShellScreen, tab: string | undefined): ShellLocation {
    return {
        path: withTab(`/app/${screen}`, tab),
        title: windowTitle(SCREEN_TITLES[screen]),
        screen,
        pane: "",
        route: { kind: "screen", screen, ...(tab ? { tab } : {}) },
    };
}

function numberLocation(
    state: RouteState,
    username: string,
    num: number,
    numberKind: NumberKind,
    screen: ShellScreen,
    tab: string | undefined,
): ShellLocation {
    let name: string | undefined;
    if (numberKind === "item" && state.trackerItem?.item.num === num) name = state.trackerItem.item.title;
    if (numberKind === "mission" && state.trackerMission?.mission?.num === num)
        name = state.trackerMission.mission.title;
    if (numberKind === "project" && state.trackerProject?.project.num === num)
        name = state.trackerProject.project.title;
    return {
        path: withTab(`/u/${encodeURIComponent(username)}/${num}`, tab),
        title: windowTitle(name?.trim() || `#${num}`),
        screen,
        pane: `number:${num}`,
        route: { kind: "number", user: username, num, own: true, numberKind, ...(tab ? { tab } : {}) },
    };
}

/**
 * The address and title for what the client shows. Ops, then the tracker, then the selected
 * conversation decide it, the order the main region checks them in. In the tracker an open item
 * wins over a mission, and a mission over a project, as the pane's own precedence does. `tab` is
 * the tab selected inside the screen, which the client does not hold.
 */
export function routeFromState(state: RouteState, username: string, tab?: string): ShellLocation {
    if (state.opsView?.open) return screenLocation("ops", tab);
    const view = state.trackerView;
    if (view?.open) {
        const kind = view.view ?? "inbox";
        const screen: ShellScreen =
            kind === "missions"
                ? "projects"
                : kind === "memories"
                  ? "memories"
                  : kind === "search"
                    ? "search"
                    : "for-you";
        if (username) {
            if (view.selectedItemId !== undefined)
                return numberLocation(state, username, view.selectedItemId, "item", screen, tab);
            if (view.selectedMissionId !== undefined)
                return numberLocation(state, username, view.selectedMissionId, "mission", screen, tab);
            if (view.selectedProjectId !== undefined)
                return numberLocation(state, username, view.selectedProjectId, "project", screen, tab);
        }
        // "" is the new-memory form: it has no address of its own and shows under the list's.
        if (screen === "memories" && view.selectedMemoryName) {
            const name = view.selectedMemoryName;
            return {
                path: withTab(`/app/memories/${encodeURIComponent(name)}`, tab),
                title: windowTitle(name),
                screen,
                pane: `memory:${name}`,
                route: { kind: "memory", name, ...(tab ? { tab } : {}) },
            };
        }
        return screenLocation(screen, tab);
    }
    const id = state.selectedConversationId;
    if (!id) return screenLocation("chats", tab);
    if (id === state.coordinatorConvoId) return { ...screenLocation("coordinator", tab), pane: `chat:${id}` };
    const title = state.conversations.find((conversation) => conversation.id === id)?.title?.trim();
    return {
        path: withTab(`/app/chats/${encodeURIComponent(id)}`, tab),
        title: windowTitle(title || SCREEN_TITLES.chats),
        screen: "chats",
        pane: `chat:${id}`,
        route: { kind: "chat", conversationId: id, ...(tab ? { tab } : {}) },
    };
}

function decode(part: string): string | null {
    try {
        return decodeURIComponent(part);
    } catch {
        return null;
    }
}

/**
 * The route an address names, or null for any other path (the app's bare `/app/`, the
 * reset-password page). `path` is a pathname, optionally with its `?query`; a prefix before
 * `/app/` or `/u/` is allowed, so an app served under a sub-path reads its own addresses.
 * `username` is the signed-in user's name, "" when signed out.
 */
export function parseRoute(path: string, username: string): Route | null {
    const queryAt = path.indexOf("?");
    const pathname = queryAt < 0 ? path : path.slice(0, queryAt);
    const tab = queryAt < 0 ? null : new URLSearchParams(path.slice(queryAt + 1)).get("tab");
    const extra = tab ? { tab } : {};

    const link = parseTrackerLinkPath(pathname);
    if (link) {
        const own = Boolean(username) && link.user.toLowerCase() === username.toLowerCase();
        return { kind: "number", user: link.user, num: link.num, own, ...extra };
    }
    const match = /(?:^|\/)app\/(.*)$/.exec(pathname);
    if (!match) return null;
    const parts = match[1].replace(/\/$/, "").split("/");
    const [first, second] = parts;
    if (parts.length === 1 && SCREENS.has(first)) return { kind: "screen", screen: first as ShellScreen, ...extra };
    if (parts.length !== 2 || !second) return null;
    const value = decode(second);
    if (!value) return null;
    if (first === "chats") return { kind: "chat", conversationId: value, ...extra };
    if (first === "memories") return { kind: "memory", name: value, ...extra };
    return null;
}

/**
 * How moving from `prev` to `next` writes history (SH-8, SH-14). Opening or closing a pane, or
 * going to another destination, is a step: it PUSHES an entry, so Back returns to where the user
 * was. Switching a tab inside a screen is not a step: it REPLACES the entry, so Back never walks
 * tab by tab. The same chat seen under another screen (it turned out to be the Coordinator's) is
 * the same step and replaces too. The first address of a page load replaces the one it was loaded
 * at; an unchanged address writes nothing.
 */
export function pushOrReplace(prev: ShellLocation | null, next: ShellLocation): HistoryWrite {
    if (!prev) return "replace";
    if (prev.path === next.path) return "none";
    if (next.pane && prev.pane === next.pane) return "replace";
    if (prev.screen !== next.screen || prev.pane !== next.pane) return "push";
    return "replace";
}

/** The client calls the shell makes. */
export type ShellClient = Pick<
    MatronJournalClient,
    | "subscribe"
    | "getSnapshot"
    | "selectConversation"
    | "clearSelection"
    | "openTrackerView"
    | "closeTrackerView"
    | "closeOpsView"
    | "openOpsView"
    | "openTrackerItem"
    | "openTrackerMission"
    | "openTrackerProject"
    | "openTrackerMemory"
    | "openSearch"
    | "openCoordinator"
    | "lookupNumber"
    | "openNumberHit"
    | "openPathLink"
>;

/**
 * Why a route could not be shown: `others` is another user's number (the web app shows only the
 * signed-in user's own rows), `none` names nothing (no such number, chat or Coordinator),
 * `failed` is a lookup that did not answer.
 */
export type ApplyFailure = "others" | "none" | "failed";
export type ApplyResult = { ok: true } | { ok: false; reason: ApplyFailure };

const CLEAR_SELECTION = { itemId: null, missionId: null, projectId: null, memoryName: null } as const;

/**
 * Shows `route` through the client's own setters. A route that cannot be shown changes nothing
 * and says why; the existing not-found handling (the controlError banner set by the client's
 * openPathLink, "Nothing numbered #N is visible to you." or the other-user message from
 * link-path.ts) runs only for the address the page was loaded at, so the shell shows its own
 * not-found page for any other (useShellHistory's `unresolved`).
 */
export async function applyRoute(route: Route, client: ShellClient): Promise<ApplyResult> {
    switch (route.kind) {
        case "chat": {
            const known = client.getSnapshot().conversations.some((row) => row.id === route.conversationId);
            if (!known) return { ok: false, reason: "none" };
            await client.selectConversation(route.conversationId, { suppressNotFound: true });
            return { ok: true };
        }
        case "memory":
            client.openTrackerMemory(route.name);
            return { ok: true };
        case "number": {
            if (!route.own) return { ok: false, reason: "others" };
            if (route.numberKind === "item") client.openTrackerItem(route.num);
            else if (route.numberKind === "mission") client.openTrackerMission(route.num);
            else if (route.numberKind === "project") client.openTrackerProject(route.num);
            else {
                const outcome = await client.lookupNumber(route.num);
                if (outcome.status !== "found") return { ok: false, reason: outcome.status };
                if (!client.openNumberHit(outcome.hit, route.num)) return { ok: false, reason: "none" };
            }
            return { ok: true };
        }
        case "screen":
            switch (route.screen) {
                case "coordinator":
                    return (await client.openCoordinator()) ? { ok: true } : { ok: false, reason: "none" };
                case "chats":
                    client.closeTrackerView();
                    client.closeOpsView();
                    if (client.getSnapshot().selectedConversationId) client.clearSelection();
                    return { ok: true };
                case "for-you":
                    client.openTrackerView({ view: "inbox", ...CLEAR_SELECTION });
                    return { ok: true };
                case "projects":
                    client.openTrackerView({ view: "missions", ...CLEAR_SELECTION });
                    return { ok: true };
                case "memories":
                    client.openTrackerView({ view: "memories", ...CLEAR_SELECTION });
                    return { ok: true };
                case "search":
                    client.openSearch();
                    return { ok: true };
                case "ops":
                    client.openOpsView();
                    return { ok: true };
            }
    }
}

/** The window is the installed app (no browser Back and Forward buttons of its own). */
export function isInstalledWindow(win: Window = window): boolean {
    if (win.matchMedia?.("(display-mode: standalone)").matches) return true;
    return (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * The path the app's addresses hang off: what comes before `/app/` or `/u/` in the address the
 * page was loaded at, else the build's public path, else the root.
 */
export function appBase(pathname: string): string {
    const match = /^(.*?\/)(?:app(?:\/|$)|u\/[^/]+\/[0-9]+\/?$)/.exec(pathname);
    if (match) return match[1];
    const configured = process.env.PUBLIC_PATH;
    return configured?.startsWith("/") ? configured.replace(/\/*$/, "/") : "/";
}

export interface ShellHistorySnapshot {
    canBack: boolean;
    canForward: boolean;
    /** The address on show names something that cannot be shown; the shell shows a not-found page. */
    unresolved: { route: Route; reason: ApplyFailure } | null;
    /** The tab the address names (on load, Back or Forward), for the screen to select. */
    addressTab: string | undefined;
}

interface EntryState {
    shellIndex: number;
    numberKind?: NumberKind;
}

const MAX_KEY = "matron.shell.historyMax";
/** How long a loaded `/u/` address may take to open (the client's lookup times out at 15 s). */
const PATH_LINK_SETTLE_MS = 16_000;

function entryState(value: unknown): EntryState | null {
    const index = (value as { shellIndex?: unknown } | null)?.shellIndex;
    return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 ? (value as EntryState) : null;
}

/**
 * Keeps the address bar, the window title and the browser history in step with the client. Not
 * React-bound, so tests can drive it; useShellHistory wraps it.
 *
 * - Load: the address the page was loaded at is applied once the user is signed in (it is left
 *   alone while signed out, so it survives sign-in). A `/u/` address on the first sign-in is
 *   the client's own openPathLink (which the client calls itself after sign-in; whichever runs
 *   first opens it, the other finds nothing left to open), so it opens once and keeps its
 *   not-found banner.
 * - State change: writes push or replace (pushOrReplace), with `{shellIndex}` in history.state.
 * - Back or Forward (popstate): applies the address without writing a new entry.
 */
export class ShellHistory {
    private readonly win: Window;
    private readonly base: string;
    private readonly listeners = new Set<() => void>();
    private snapshot: ShellHistorySnapshot;
    private index = 0;
    private max = 0;
    private phase: "signed-out" | "booting" | "live" = "signed-out";
    private gen = 0;
    private applySeq = 0;
    private applying = 0;
    private firstSession = true;
    /** What the current entry shows, as routeFromState put it; null writes the next one by replace. */
    private shown: ShellLocation | null = null;
    private tab: string | undefined;
    private stopClient?: () => void;

    public constructor(
        private readonly client: ShellClient,
        win: Window = window,
    ) {
        this.win = win;
        this.base = appBase(win.location.pathname);
        const entry = entryState(win.history.state);
        this.index = entry?.shellIndex ?? 0;
        this.max = entry ? Math.max(this.index, this.readMax()) : 0;
        this.snapshot = this.makeSnapshot(null, undefined);
    }

    public readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    public readonly getSnapshot = (): ShellHistorySnapshot => this.snapshot;

    public readonly back = (): void => {
        if (this.snapshot.canBack) this.win.history.back();
    };

    public readonly forward = (): void => {
        if (this.snapshot.canForward) this.win.history.forward();
    };

    /** Starts following the client and the browser; returns the stop. Safe to start again after a stop. */
    public start(): () => void {
        const gen = ++this.gen;
        this.phase = "signed-out";
        this.shown = null;
        this.stopClient = this.client.subscribe(() => this.onClientChange());
        this.win.addEventListener("popstate", this.onPopState);
        this.onClientChange();
        return () => {
            if (this.gen !== gen) return;
            this.gen += 1;
            this.stopClient?.();
            this.stopClient = undefined;
            this.win.removeEventListener("popstate", this.onPopState);
        };
    }

    /** The tab selected inside the current screen; a change replaces the address. */
    public setTab(tab: string | undefined): void {
        if (tab === this.tab) return;
        this.tab = tab;
        if (this.phase === "live" && this.applying === 0) this.sync();
    }

    private username(): string {
        return this.client.getSnapshot().session?.username ?? "";
    }

    private onClientChange(): void {
        const user = this.username();
        if (!user) {
            // Signed out: the address stays as it is, to be opened after the next sign-in.
            if (this.phase !== "signed-out") {
                this.phase = "signed-out";
                this.shown = null;
                this.firstSession = false;
                this.setSnapshot(null, undefined);
            }
            return;
        }
        if (this.phase === "signed-out") {
            this.phase = "booting";
            void this.boot(this.gen, user);
            return;
        }
        if (this.phase === "live" && this.applying === 0) this.sync();
    }

    private async boot(gen: number, user: string): Promise<void> {
        // A macrotask first: sign-in reopens the last chat in the same task as it publishes the
        // session, and the address must land after it, not under it.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (this.gen !== gen || this.username() !== user) return;
        const route = parseRoute(this.currentPath(), user);
        if (!route) {
            this.phase = "live";
            this.sync();
            return;
        }
        const seq = ++this.applySeq;
        this.applying += 1;
        let result: ApplyResult;
        try {
            result =
                route.kind === "number" && this.firstSession
                    ? await this.openLoadedLink(route, gen)
                    : await applyRoute(route, this.client);
        } finally {
            this.applying -= 1;
        }
        if (this.gen !== gen || this.username() !== user) return;
        this.phase = "live";
        if (seq === this.applySeq) this.settle(route, result);
    }

    /** The first sign-in's `/u/` address, opened by the client's openPathLink (see the class note). */
    private async openLoadedLink(route: Route & { kind: "number" }, gen: number): Promise<ApplyResult> {
        const before = this.client.getSnapshot().controlError;
        await this.client.openPathLink();
        const target = `/u/${encodeURIComponent(this.username())}/${route.num}`;
        const done = (): ApplyResult | null => {
            const state = this.client.getSnapshot();
            const shown = routeFromState(state, this.username());
            if (shown.route.kind === "number" && shown.route.num === route.num && shown.path.startsWith(target))
                return { ok: true };
            if (state.controlError && state.controlError !== before)
                return { ok: false, reason: route.own ? "none" : "others" };
            return null;
        };
        const now = done();
        if (now) return now;
        // The client's own call got there first and is still looking the number up.
        return new Promise<ApplyResult>((resolve) => {
            const finish = (result: ApplyResult): void => {
                clearTimeout(timer);
                unsubscribe();
                resolve(result);
            };
            const timer = setTimeout(() => finish({ ok: false, reason: "failed" }), PATH_LINK_SETTLE_MS);
            const unsubscribe = this.client.subscribe(() => {
                if (this.gen !== gen) return finish({ ok: false, reason: "failed" });
                const result = done();
                if (result) finish(result);
            });
        });
    }

    private readonly onPopState = (event: PopStateEvent): void => {
        const entry = entryState(event.state);
        if (entry) this.index = entry.shellIndex;
        this.max = Math.max(this.max, this.index);
        const user = this.username();
        if (this.phase !== "live" || !user) {
            this.setSnapshot(this.snapshot.unresolved, this.snapshot.addressTab);
            return;
        }
        const parsed = parseRoute(this.currentPath(), user);
        if (!parsed) {
            this.shown = null;
            this.sync();
            return;
        }
        const route: Route =
            parsed.kind === "number" && entry?.numberKind ? { ...parsed, numberKind: entry.numberKind } : parsed;
        const gen = this.gen;
        const seq = ++this.applySeq;
        this.applying += 1;
        void applyRoute(route, this.client)
            .catch((): ApplyResult => ({ ok: false, reason: "failed" }))
            .then((result) => {
                this.applying -= 1;
                if (this.gen === gen && seq === this.applySeq && this.username() === user) this.settle(route, result);
            });
    };

    /** After an address was applied: the entry now shows it, or what could not be shown. */
    private settle(route: Route, result: ApplyResult): void {
        if (result.ok) {
            this.shown = null;
            this.sync(route.tab);
            return;
        }
        // The address stays, so the not-found page can show it; the next move pushes past it.
        this.shown = routeFromState(this.client.getSnapshot(), this.username(), this.tab);
        this.setTitle(windowTitle("Not found"));
        this.setSnapshot({ route, reason: result.reason }, route.tab);
    }

    private sync(addressTab = this.snapshot.addressTab): void {
        const user = this.username();
        if (!user) return;
        const unresolved = this.snapshot.unresolved;
        const next = routeFromState(this.client.getSnapshot(), user, this.tab);
        if (unresolved) {
            if (this.shown && next.path === this.shown.path) return;
            this.write("push", next);
            this.shown = next;
            this.setTitle(next.title);
            this.setSnapshot(null, addressTab);
            return;
        }
        const how = pushOrReplace(this.shown, next);
        this.write(how, next);
        this.shown = next;
        this.setTitle(next.title);
        if (how !== "none" || addressTab !== this.snapshot.addressTab) this.setSnapshot(null, addressTab);
    }

    /** Sets the title, keeping the unread count the notifications put in front ("(3) …"). */
    private setTitle(title: string): void {
        const count = /^\(\d+\) /.exec(this.win.document.title)?.[0] ?? "";
        this.win.document.title = count + title;
    }

    private write(how: HistoryWrite, next: ShellLocation): void {
        if (how === "none") return;
        if (how === "push") {
            this.index += 1;
            this.max = this.index;
        }
        const state: EntryState = {
            shellIndex: this.index,
            ...(next.route.kind === "number" && next.route.numberKind ? { numberKind: next.route.numberKind } : {}),
        };
        const url = this.base + next.path.replace(/^\//, "");
        if (how === "push") this.win.history.pushState(state, "", url);
        else this.win.history.replaceState(state, "", url);
        this.writeMax();
    }

    private currentPath(): string {
        return this.win.location.pathname + this.win.location.search;
    }

    private readMax(): number {
        try {
            const value = Number(this.win.sessionStorage.getItem(MAX_KEY));
            return Number.isSafeInteger(value) && value > 0 ? value : 0;
        } catch {
            return 0;
        }
    }

    private writeMax(): void {
        try {
            this.win.sessionStorage.setItem(MAX_KEY, String(this.max));
        } catch {
            // Without storage a reload forgets how far Forward goes; Back still works.
        }
    }

    private makeSnapshot(unresolved: ShellHistorySnapshot["unresolved"], addressTab: string | undefined) {
        return { canBack: this.index > 0, canForward: this.index < this.max, unresolved, addressTab };
    }

    private setSnapshot(unresolved: ShellHistorySnapshot["unresolved"], addressTab: string | undefined): void {
        const next = this.makeSnapshot(unresolved, addressTab);
        const prev = this.snapshot;
        if (
            prev.canBack === next.canBack &&
            prev.canForward === next.canForward &&
            prev.unresolved === next.unresolved &&
            prev.addressTab === next.addressTab
        )
            return;
        this.snapshot = next;
        for (const listener of this.listeners) listener();
    }
}

export interface ShellHistoryControls extends ShellHistorySnapshot {
    back(): void;
    forward(): void;
}

/**
 * Follows the client into the address bar, title and history (ShellHistory). `tab` is the tab
 * selected inside the current screen; `addressTab` is the one an address asked for. `enabled`
 * false leaves the browser alone.
 */
export function useShellHistory(client: ShellClient, tab?: string, enabled = true): ShellHistoryControls {
    const history = useMemo(() => new ShellHistory(client), [client]);
    // Off (the current frame), nothing touches the address bar, the title or the history.
    useEffect(() => (enabled ? history.start() : undefined), [history, enabled]);
    useEffect(() => history.setTab(tab), [history, tab]);
    const snapshot = useSyncExternalStore(history.subscribe, history.getSnapshot);
    return useMemo(() => ({ ...snapshot, back: history.back, forward: history.forward }), [snapshot, history]);
}
