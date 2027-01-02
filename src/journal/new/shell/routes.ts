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
 *   /app/docs                     Docs
 *   /app/docs/<docId>             a document of the reader's own
 *   /app/docs/shared/<shareId>    a document shared with the reader
 *   /app/search                   Search
 *   /app/ops                      Ops
 *   /app/more                     More (phone only)
 *   /u/<user>/<number>            an item, mission or project
 *
 * An address may carry `?tab=<tab>` for the tab selected inside a screen, read back as the
 * snapshot's `addressTab`. It is written only for a screen that reports its tab through
 * useShellHistory's `tab`, and none does yet, so the app writes none today.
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

import { createContext, useEffect, useMemo, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "../../client";
import { parseTrackerLinkPath } from "../../link-path";
import type { ClientState, ProjectSection, TrackerViewState } from "../../types";
import { isInstalledWindow, subscribeInstalledWindow } from "./installed-window";

export type ShellScreen =
    | "coordinator"
    | "projects"
    | "docs"
    | "for-you"
    | "chats"
    | "memories"
    | "search"
    | "ops"
    | "settings"
    | "integrations"
    | "more";
type DocRef = NonNullable<TrackerViewState["selectedDoc"]>;
export type NumberKind = "item" | "mission" | "project";

type ProjectOrigin = { num: number; section: ProjectSection };

/** What an address names. `tab` is the tab inside the screen, when the address carries one. */
export type Route = (
    | { kind: "screen"; screen: ShellScreen }
    | { kind: "chat"; conversationId: string }
    | { kind: "memory"; name: string }
    | { kind: "doc"; doc: DocRef }
    | {
          kind: "number";
          user: string;
          num: number;
          /** The number is the signed-in user's own (the only ones the web app can open). */
          own: boolean;
          /** What the number is, when known (an entry the shell wrote says); else it is looked up. */
          numberKind?: NumberKind;
          projectSection?: ProjectSection;
          projectOrigin?: ProjectOrigin;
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
    /** What the pane beside the list shows: `chat:<id>`, `memory:<name>`, `doc:<address>`, `number:<n>`; "" for none. */
    pane: string;
    route: Route;
}

export type HistoryWrite = "push" | "replace" | "none";

const SCREEN_TITLES: Record<ShellScreen, string> = {
    coordinator: "Coordinator",
    projects: "Projects",
    docs: "Docs",
    "for-you": "For you",
    chats: "Chats",
    memories: "Memories",
    search: "Search",
    ops: "Boxes",
    more: "More",
    settings: "Settings",
    integrations: "Integrations",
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
    | "journalPins"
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

const docPath = ({ id, shared }: DocRef): string => `/app/docs/${shared ? "shared/" : ""}${encodeURIComponent(id)}`;

function numberLocation(
    state: RouteState,
    username: string,
    num: number,
    numberKind: NumberKind,
    screen: ShellScreen,
    tab: string | undefined,
): ShellLocation {
    const projectSection = state.trackerView?.projectSection;
    const projectNum = state.trackerView?.selectedProjectId;
    const section = numberKind === "project" ? projectSection : undefined;
    const projectOrigin =
        !section && projectSection && projectNum != null ? { num: projectNum, section: projectSection } : undefined;
    const path = withTab(`/u/${encodeURIComponent(username)}/${num}`, tab);
    let name: string | undefined;
    if (numberKind === "item" && state.trackerItem?.item.num === num) name = state.trackerItem.item.title;
    if (numberKind === "mission" && state.trackerMission?.mission?.num === num)
        name = state.trackerMission.mission.title;
    if (numberKind === "project" && state.trackerProject?.project.num === num)
        name = state.trackerProject.project.title;
    return {
        path: section ? `${path}${tab ? "&" : "?"}section=${section}` : path,
        title: windowTitle(name?.trim() || `#${num}`),
        screen,
        pane: section ? `number:${num}:${section}` : `number:${num}`,
        route: {
            kind: "number",
            user: username,
            num,
            own: true,
            numberKind,
            ...(section ? { projectSection: section } : {}),
            ...(projectOrigin ? { projectOrigin } : {}),
            ...(tab ? { tab } : {}),
        },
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
        if (kind === "docs" && view.selectedDoc) {
            const path = docPath(view.selectedDoc);
            return {
                ...screenLocation(kind, tab),
                path: withTab(path, tab),
                pane: `doc:${path}`,
                route: { kind: "doc", doc: view.selectedDoc, ...(tab ? { tab } : {}) },
            };
        }
        if (kind === "settings" || kind === "integrations" || kind === "docs") return screenLocation(kind, tab);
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
        title: windowTitle(
            state.journalPins?.find((pin) => pin.convo_id === id)?.label || title || SCREEN_TITLES.chats,
        ),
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
    const query = new URLSearchParams(queryAt < 0 ? "" : path.slice(queryAt + 1));
    const tab = query.get("tab");
    const extra = tab ? { tab } : {};

    const link = parseTrackerLinkPath(pathname);
    if (link) {
        const own = Boolean(username) && link.user === username;
        const section = query.get("section");
        const project =
            section === "history" || section === "missions" || section === "files"
                ? ({ numberKind: "project", projectSection: section } as const)
                : {};
        return { kind: "number", user: link.user, num: link.num, own, ...extra, ...project };
    }
    const match = /(?:^|\/)app\/(.*)$/.exec(pathname);
    if (!match) return null;
    const parts = match[1].replace(/\/$/, "").split("/");
    const [first, second] = parts;
    if (first === "channels") return { kind: "screen", screen: "chats" };
    if (parts.length === 1 && SCREENS.has(first)) return { kind: "screen", screen: first as ShellScreen, ...extra };
    const shared = first === "docs" && second === "shared" && parts.length === 3;
    if ((parts.length !== 2 && !shared) || !second) return null;
    const value = decode(shared ? parts[2] : second);
    if (!value) return null;
    if (first === "docs") return { kind: "doc", doc: { id: value, ...(shared && { shared }) }, ...extra };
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
    | "openLinkedNumber"
    | "cancelLinkedNumber"
    | "openPathLink"
    | "hasPendingPathLink"
> &
    Partial<Pick<MatronJournalClient, "peopleChatAround">>;

/**
 * Why a route could not be shown: `others` is another user's number (the web app shows only the
 * signed-in user's own rows), `none` names nothing (no such number, chat or Coordinator),
 * `failed` is a transport failure, `server` is a refused or malformed lookup.
 */
export type ApplyFailure = "others" | "none" | "failed" | "server";
export type ApplyResult = { ok: true } | { ok: false; reason: ApplyFailure | "superseded" };

const CLEAR_SELECTION = { itemId: null, missionId: null, projectId: null, memoryName: null } as const;

/** Opens a page only a journal with these features has. Not connected yet, nobody can say. */
function openWith(
    client: ShellClient,
    needed: ("docs_list_v1" | "docs_share_v1" | "integrations_v1")[],
    view: Parameters<ShellClient["openTrackerView"]>[0],
): ApplyResult {
    const { features, connection } = client.getSnapshot();
    if (needed.some((feature) => features?.[feature] !== true))
        return { ok: false, reason: features || connection === "online" ? "none" : "failed" };
    client.openTrackerView(view);
    return { ok: true };
}

const needsFeatures = (route: Route): boolean =>
    route.kind === "doc" || (route.kind === "screen" && (route.screen === "docs" || route.screen === "integrations"));

const chatKnown = (client: ShellClient, id: string): boolean =>
    client.getSnapshot().conversations.some((row) => row.id === id) || !!client.peopleChatAround?.(id);

/**
 * Shows `route` through the client's own setters. A route that cannot be shown changes nothing
 * and says why; the client's own error banner (set by openPathLink) covers only the `/u/`
 * address the page was loaded at, so the shell shows its own error page for any address
 * (useShellHistory's `unresolved`). `current` false after a lookup drops the route unopened.
 */
export async function applyRoute(
    route: Route,
    client: ShellClient,
    current: () => boolean = () => true,
    opened?: () => void,
): Promise<ApplyResult> {
    switch (route.kind) {
        case "chat": {
            if (!chatKnown(client, route.conversationId)) return { ok: false, reason: "none" };
            await client.selectConversation(route.conversationId, { suppressNotFound: true });
            return { ok: true };
        }
        case "memory":
            client.openTrackerMemory(route.name);
            return { ok: true };
        case "doc": {
            const { id, shared } = route.doc;
            // The address of Recently deleted, which not every journal has: the list takes it over.
            const list = id === "deleted" && !shared && !client.getSnapshot().features?.docs_deleted_v1;
            const result = openWith(client, shared ? ["docs_list_v1", "docs_share_v1"] : ["docs_list_v1"], {
                view: "docs",
                ...CLEAR_SELECTION,
                doc: list ? undefined : route.doc,
            });
            if (list) opened?.();
            return result;
        }
        case "number": {
            if (!route.own) return { ok: false, reason: "others" };
            if (route.projectOrigin && (route.numberKind === "item" || route.numberKind === "mission")) {
                const item = route.numberKind === "item";
                client.openTrackerView({
                    view: item ? "inbox" : "missions",
                    itemId: item ? route.num : null,
                    missionId: item ? null : route.num,
                    projectId: route.projectOrigin.num,
                    projectSection: route.projectOrigin.section,
                });
            } else if (route.numberKind === "item") client.openTrackerItem(route.num);
            else if (route.numberKind === "mission") client.openTrackerMission(route.num);
            else if (route.projectSection) client.openTrackerProject(route.num, route.projectSection);
            else if (route.numberKind === "project") client.openTrackerProject(route.num);
            else {
                const result = await client.openLinkedNumber(route.num, current, opened);
                return result === "opened" ? { ok: true } : { ok: false, reason: result ?? "superseded" };
            }
            return { ok: true };
        }
        case "screen":
            switch (route.screen) {
                case "more":
                    // The shell owns this phone-only destination, not the journal client.
                    return { ok: true };
                case "coordinator":
                    return (await client.openCoordinator()) ? { ok: true } : { ok: false, reason: "none" };
                case "chats":
                    client.closeTrackerView();
                    client.closeOpsView();
                    if (client.getSnapshot().selectedConversationId) client.clearSelection();
                    return { ok: true };
                case "integrations":
                    return openWith(client, ["integrations_v1"], { view: "integrations", ...CLEAR_SELECTION });
                case "docs":
                    return openWith(client, ["docs_list_v1"], { view: "docs", ...CLEAR_SELECTION });
                case "for-you":
                case "projects":
                case "settings":
                case "memories":
                    client.openTrackerView({
                        view:
                            route.screen === "for-you"
                                ? "inbox"
                                : route.screen === "projects"
                                  ? "missions"
                                  : route.screen,
                        ...CLEAR_SELECTION,
                    });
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

// The installed app's window, in any display mode it can report (installed-window.ts).
export { isInstalledWindow, useInstalledWindow } from "./installed-window";

/**
 * The path the app's addresses hang off: what comes before `/app/` or `/u/` in the address the
 * page was loaded at, else the build's public path, else the root.
 */
export function appBase(pathname: string): string {
    const match = /^(.*?\/)(?:app(?:\/|$)|u\/[^/]+\/[0-9]+\/?$)/.exec(pathname);
    if (match) return collapseSlashes(match[1]);
    const configured = process.env.PUBLIC_PATH;
    return configured?.startsWith("/") ? collapseSlashes(configured.replace(/\/*$/, "/")) : "/";
}

/**
 * Runs of slashes as one. A path starting `//` is a scheme-relative URL ("//example.com/app/x" is
 * another host), which pushState refuses, so no written address may start with one.
 */
function collapseSlashes(path: string): string {
    return path.replace(/\/{2,}/g, "/");
}

/** `base` (ending in "/") joined with an app path ("/app/for-you"). */
export function joinPath(base: string, path: string): string {
    return collapseSlashes(`${base}/${path}`);
}

export interface ShellHistorySnapshot {
    canBack: boolean;
    canForward: boolean;
    more: boolean;
    /** The address on show names something that cannot be shown; the shell shows a not-found page. */
    unresolved: { route: Route; reason: ApplyFailure } | null;
    /** The tab the address names (on load, Back or Forward), for the screen to select. */
    addressTab: string | undefined;
    /** The chat was reached from a project drill-down one entry back. */
    projectChatBack?: true;
    projectSummaryBack?: true;
}

interface EntryState {
    shellIndex: number;
    numberKind?: NumberKind;
    projectOrigin?: ProjectOrigin;
    projectChatBack?: true;
    projectSummaryBack?: true;
}

/** What a user's move changes: a new value in any of these is a step, even to the same address. */
interface NavMark {
    trackerView: ClientState["trackerView"];
    opsView: ClientState["opsView"];
    selectedConversationId: ClientState["selectedConversationId"];
}

/** An address being shown: loaded, or reached by Back or Forward, and not yet on screen. */
interface PendingRoute {
    seq: number;
    route: Route;
    /** The path the route shows once open, as routeFromState writes it (no query). */
    target: string;
    /** What was on screen when it started; a move away from it is the user's own. */
    mark: NavMark;
}

const MAX_KEY = "matron.shell.historyMax";
const TITLE_COUNT = /^\(\d+\) /;
/**
 * A chat address the conversation list does not have yet. Right after a reload the list is the
 * device's stored copy, so the chat may arrive with the journal's catch-up: wait for it until the
 * connection has been up this long, and never longer than CHAT_WAIT_MS.
 */
export const CHAT_SYNC_GRACE_MS = 2_000;
export const CHAT_WAIT_MS = 10_000;

function entryState(value: unknown): EntryState | null {
    const index = (value as { shellIndex?: unknown } | null)?.shellIndex;
    return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 ? (value as EntryState) : null;
}

function pathOnly(path: string): string {
    const queryAt = path.indexOf("?");
    return queryAt < 0 ? path : path.slice(0, queryAt);
}

/** The path routeFromState writes once `route` is open (no query). */
function routeTarget(route: Route, username: string): string {
    switch (route.kind) {
        case "screen":
            return `/app/${route.screen}`;
        case "chat":
            return `/app/chats/${encodeURIComponent(route.conversationId)}`;
        case "memory":
            return `/app/memories/${encodeURIComponent(route.name)}`;
        case "doc":
            return docPath(route.doc);
        case "number":
            return `/u/${encodeURIComponent(username)}/${route.num}`;
    }
}

function navMark(state: ClientState): NavMark {
    return {
        trackerView: state.trackerView,
        opsView: state.opsView,
        selectedConversationId: state.selectedConversationId,
    };
}

function sameMark(a: NavMark, b: NavMark): boolean {
    return (
        a.trackerView === b.trackerView &&
        a.opsView === b.opsView &&
        a.selectedConversationId === b.selectedConversationId
    );
}

/**
 * Keeps the address bar, the window title and the browser history in step with the client. Not
 * React-bound, so tests can drive it; useShellHistory wraps it.
 *
 * - Load: once the user is signed in, the address the page was loaded at is shown (it is left
 *   alone while signed out, so it survives sign-in). A `/u/` address the client has not opened
 *   yet is opened through its openPathLink, so it opens once and keeps the client's banner.
 * - State change: writes push or replace (pushOrReplace), with `{shellIndex}` in history.state.
 * - Back or Forward (popstate): shows the address without writing a new entry.
 *
 * An address being shown (load, Back, Forward) is pending until the client shows it. Nothing
 * waits on it: a move of the user's own meanwhile pushes past it and drops it, and once the
 * client shows it the shell follows the client again. Only when it cannot be shown does the
 * not-found page appear, until the user goes anywhere, the screen behind it included.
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
    private pending: PendingRoute | null = null;
    private checkQueued = false;
    /** What was on screen when the not-found page appeared. */
    private failedMark: NavMark | null = null;
    /** A navigation control was pressed while the not-found page showed. */
    private dismissing = false;
    /** When this session's connection was first up; -Infinity when it already was at boot. */
    private onlineAt: number | undefined;
    /** What the current entry shows, as routeFromState put it; null writes the next one by replace. */
    private shown: ShellLocation | null = null;
    private coverClose?: () => void;
    private coveredIndex?: number;
    private tab: string | undefined;
    /** The client destination retained behind the phone More page. */
    private moreBase: string | undefined;
    /** The window title before the shell wrote its own, put back when it stops or signs out. */
    private plainTitle = "";
    private routeTitle = "";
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

    /** A covering panel takes one step at the current address, regardless of its contents. */
    public readonly cover = (close: () => void): (() => void) => {
        if (!this.shown) return () => {};
        if (!this.coverClose) {
            this.write("push", this.shown);
            this.coveredIndex = this.index - 1;
            this.setSnapshot(null, this.snapshot.addressTab);
        }
        this.coverClose = close;
        return () => {
            if (this.coverClose !== close) return;
            this.coverClose = undefined;
            this.back();
        };
    };

    public readonly back = (): void => {
        if (this.snapshot.canBack) {
            // Traversal itself supplies the next address. Do not push a cancellation step
            // while waiting for the browser's asynchronous popstate.
            this.applySeq += 1;
            this.client.cancelLinkedNumber();
            this.win.history.back();
        }
    };

    public readonly forward = (): void => {
        if (this.snapshot.canForward) {
            // Traversal itself supplies the next address. Do not push a cancellation step
            // while waiting for the browser's asynchronous popstate.
            this.applySeq += 1;
            this.client.cancelLinkedNumber();
            this.win.history.forward();
        }
    };

    /**
     * Closes a page opened from another: one step back, so that Back doesn't open it again. The first
     * page of the window has none behind it: what `close` shows takes its entry.
     */
    public readonly closeTo = (close: () => void): void => {
        if (this.snapshot.canBack) {
            this.back();
            return;
        }
        this.shown = null;
        close();
    };

    /** More is a shell destination, with its own history entry, but no journal client view. */
    public readonly openMore = (): void => {
        if (this.moreBase !== undefined || !this.username()) return;
        this.client.cancelLinkedNumber();
        const base = routeFromState(this.client.getSnapshot(), this.username(), this.tab);
        this.pending = null;
        this.applySeq += 1;
        this.failedMark = null;
        this.moreBase = base.path;
        if (!this.shown) {
            this.write("replace", base);
            this.shown = base;
        }
        this.step(screenLocation("more", undefined), undefined);
    };

    /** A tab or row was chosen. If the client did not change destinations, still leave More. */
    public readonly leaveMore = (): void => {
        if (this.moreBase === undefined) return;
        this.moreBase = undefined;
        this.sync();
    };

    /** More cannot be displayed on the rail layout. Replace rather than add a resize step. */
    public readonly dismissMore = (): void => {
        if (this.moreBase === undefined) return;
        this.moreBase = undefined;
        this.shown = null;
        this.sync();
    };

    public readonly backFromMore = (): void => {
        if (this.snapshot.canBack) this.back();
        else this.dismissMore();
    };

    /** Starts following the client and the browser; returns the stop. Safe to start again after a stop. */
    public start(): () => void {
        const gen = ++this.gen;
        this.phase = "signed-out";
        this.shown = null;
        this.moreBase = undefined;
        this.pending = null;
        this.plainTitle = this.win.document.title.replace(TITLE_COUNT, "");
        this.routeTitle = this.plainTitle;
        const stopMode = subscribeInstalledWindow(() => this.setTitle(this.routeTitle), this.win);
        this.stopClient = this.client.subscribe(() => this.onClientChange());
        this.win.addEventListener("popstate", this.onPopState);
        this.win.document.addEventListener("click", this.onClick, true);
        this.onClientChange();
        return () => {
            if (this.gen !== gen) return;
            this.gen += 1;
            this.applySeq += 1;
            this.pending = null;
            this.stopClient?.();
            this.stopClient = undefined;
            this.win.removeEventListener("popstate", this.onPopState);
            this.win.document.removeEventListener("click", this.onClick, true);
            stopMode();
            this.setTitle(this.plainTitle, false);
            this.moreBase = undefined;
            this.setSnapshot(null, undefined);
        };
    }

    /** The tab selected inside the current screen; a change replaces the address. */
    public setTab(tab: string | undefined): void {
        if (tab === this.tab) return;
        this.tab = tab;
        if (this.phase === "live") this.sync();
    }

    private username(): string {
        return this.client.getSnapshot().session?.username ?? "";
    }

    private onClientChange(): void {
        const state = this.client.getSnapshot();
        const user = state.session?.username ?? "";
        if (!user) {
            // Signed out: the address stays as it is, to be opened after the next sign-in.
            if (this.phase !== "signed-out") {
                this.phase = "signed-out";
                this.shown = null;
                this.moreBase = undefined;
                this.pending = null;
                this.applySeq += 1;
                this.onlineAt = undefined;
                this.setTitle(this.plainTitle);
                this.setSnapshot(null, undefined);
            }
            return;
        }
        if (this.phase === "signed-out") {
            this.phase = "booting";
            this.onlineAt = undefined;
            void this.boot(this.gen, user);
            return;
        }
        if (state.connection === "online" && this.onlineAt === undefined) this.onlineAt = Date.now();
        if (this.phase === "live") this.sync();
    }

    private async boot(gen: number, user: string): Promise<void> {
        // A macrotask first: sign-in reopens the last chat in the same task as it publishes the
        // session, and the address must land after it, not under it.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (this.gen !== gen || this.username() !== user) return;
        // Already connected: the session was running before the shell started, so its list is current.
        if (this.client.getSnapshot().connection === "online") this.onlineAt ??= -Infinity;
        this.phase = "live";
        const route = parseRoute(this.currentPath(), user);
        if (!route) {
            this.sync();
            return;
        }
        this.show(route, true);
    }

    /** Shows the address on the current entry; history follows the client again once it is open. */
    private show(route: Route, loaded: boolean): void {
        const user = this.username();
        const gen = this.gen;
        const seq = ++this.applySeq;
        const state = this.client.getSnapshot();
        this.moreBase = undefined;
        if (route.kind === "screen" && route.screen === "more") {
            this.pending = null;
            this.failedMark = null;
            this.moreBase = routeFromState(state, user, this.tab).path;
            this.shown = null;
            this.sync();
            return;
        }
        this.pending = { seq, route, target: routeTarget(route, user), mark: navMark(state) };
        this.failedMark = null;
        this.setSnapshot(null, route.tab);
        const current = (): boolean =>
            this.gen === gen && this.applySeq === seq && this.pending?.seq === seq && this.username() === user;
        // The resolver calls this in the same task as its setters, before checkPending
        // can mistake a canonical redirect for a new user navigation.
        const opened = (): void => {
            if (current() && this.pending) {
                this.pending.target = pathOnly(routeFromState(this.client.getSnapshot(), user, this.tab).path);
            }
        };
        const opening =
            loaded && route.kind === "number" && !route.projectSection && this.client.hasPendingPathLink()
                ? this.openLoadedLink(current, opened)
                : this.applyWhenListed(route, current, opened);
        void opening
            .catch((): ApplyResult => ({ ok: false, reason: "failed" }))
            .then((result) => {
                if (!current()) return;
                this.pending = null;
                this.settle(route, result);
            });
    }

    /**
     * applyRoute, after waiting (CHAT_WAIT_MS) for a chat the stored list may not have yet, or for
     * the journal to say whether it has the page.
     */
    private async applyWhenListed(route: Route, current: () => boolean, opened: () => void): Promise<ApplyResult> {
        if (route.kind === "chat") {
            await this.settled(() => chatKnown(this.client, route.conversationId), current);
            if (!current()) return { ok: false, reason: "failed" };
        } else if (needsFeatures(route)) {
            await this.settled(() => this.client.getSnapshot().features !== undefined, current);
            if (!current()) return { ok: false, reason: "failed" };
        }
        return applyRoute(route, this.client, current, opened);
    }

    private settled(listed: () => boolean, current: () => boolean): Promise<void> {
        const synced = (): boolean => this.onlineAt !== undefined && Date.now() - this.onlineAt >= CHAT_SYNC_GRACE_MS;
        if (listed() || synced()) return Promise.resolve();
        const startedAt = Date.now();
        return new Promise((resolve) => {
            const check = (): void => {
                if (current() && !listed() && !synced() && Date.now() - startedAt < CHAT_WAIT_MS) return;
                clearInterval(timer);
                unsubscribe();
                resolve();
            };
            const timer = setInterval(check, 250);
            const unsubscribe = this.client.subscribe(check);
        });
    }

    /** A loaded `/u/` address the client has not opened yet: its openPathLink opens it. */
    private async openLoadedLink(current: () => boolean, opened: () => void): Promise<ApplyResult> {
        const result = await this.client.openPathLink(current, opened);
        return result === "opened" ? { ok: true } : { ok: false, reason: result ?? "superseded" };
    }

    private readonly onPopState = (event: PopStateEvent): void => {
        this.client.cancelLinkedNumber();
        const entry = entryState(event.state);
        const close = this.coverClose;
        this.coverClose = undefined;
        close?.();
        if (entry) this.index = entry.shellIndex;
        this.max = Math.max(this.max, this.index);
        const covered = this.coveredIndex;
        this.coveredIndex = undefined;
        if (
            covered !== undefined &&
            covered === entry?.shellIndex &&
            this.shown &&
            joinPath(this.base, this.shown.path) === this.currentPath()
        ) {
            this.setSnapshot(null, this.snapshot.addressTab);
            return;
        }
        const user = this.username();
        if (this.phase !== "live" || !user) {
            this.setSnapshot(this.snapshot.unresolved, this.snapshot.addressTab);
            return;
        }
        const parsed = parseRoute(this.currentPath(), user);
        if (!parsed) {
            this.moreBase = undefined;
            this.pending = null;
            this.applySeq += 1;
            this.failedMark = null;
            this.shown = null;
            this.setSnapshot(null, this.snapshot.addressTab);
            this.sync();
            return;
        }
        const route: Route =
            parsed.kind === "number" && entry?.numberKind
                ? {
                      ...parsed,
                      numberKind: entry.numberKind,
                      ...(entry.projectOrigin ? { projectOrigin: entry.projectOrigin } : {}),
                  }
                : parsed;
        if (this.moreBase !== undefined && routeTarget(route, user) === pathOnly(this.moreBase)) {
            this.moreBase = undefined;
            this.shown = null;
            this.sync(route.tab);
            return;
        }
        this.show(route, false);
    };

    /** A navigation control (rail, tab bar) pressed on the not-found page leaves it, even for the screen behind. */
    private readonly onClick = (event: MouseEvent): void => {
        if (!this.snapshot.unresolved) return;
        const target = event.target as Element | null;
        if (!target?.closest?.("[data-nav]")) return;
        this.dismissing = true;
        // After the control's own handler: a step it takes is written once, as that step.
        setTimeout(() => {
            if (this.dismissing && this.phase === "live") this.sync();
        }, 0);
    };

    /** After an address was applied: the entry now shows it, or what could not be shown. */
    private settle(route: Route, result: ApplyResult): void {
        if (result.ok) {
            this.shown = null;
            this.sync(route.tab);
            return;
        }
        if (result.reason === "superseded") {
            // A newer navigation can choose the screen already behind the pending address,
            // leaving navMark unchanged. It is still a move, not a failed link.
            this.step(routeFromState(this.client.getSnapshot(), this.username(), this.tab), route.tab);
            return;
        }
        // The address stays, so the not-found page can show it; the next move pushes past it.
        const state = this.client.getSnapshot();
        this.shown = routeFromState(state, this.username(), this.tab);
        this.failedMark = navMark(state);
        this.dismissing = false;
        this.setTitle(
            windowTitle(result.reason === "failed" || result.reason === "server" ? "Couldn't open link" : "Not found"),
        );
        this.setSnapshot({ route, reason: result.reason }, route.tab);
    }

    /**
     * While an address is pending: once the client's setters have run (a microtask later, so a
     * setter's in-between states are not taken for moves), the client either shows it (the
     * entry follows the client again) or the user went elsewhere (a new entry, the address
     * dropped).
     */
    private checkPending(): void {
        this.checkQueued = false;
        const pending = this.pending;
        const user = this.username();
        if (!pending || pending.seq !== this.applySeq || this.phase !== "live" || !user) return;
        const state = this.client.getSnapshot();
        const next = routeFromState(state, user, this.tab);
        if (sameMark(pending.mark, navMark(state))) return;
        if (pathOnly(next.path) === pending.target) {
            this.pending = null;
            this.applySeq += 1;
            this.shown = null;
            this.sync(pending.route.tab);
            return;
        }
        this.pending = null;
        this.applySeq += 1;
        this.step(next, this.snapshot.addressTab);
    }

    /** A move of the user's own past an address being shown or not found: always a new entry. */
    private step(next: ShellLocation, addressTab: string | undefined): void {
        this.write("push", next);
        this.shown = next;
        this.failedMark = null;
        this.dismissing = false;
        this.setTitle(next.title);
        this.setSnapshot(null, addressTab);
    }

    private sync(addressTab = this.snapshot.addressTab): void {
        const user = this.username();
        if (!user) return;
        if (this.pending) {
            if (!this.checkQueued) {
                this.checkQueued = true;
                queueMicrotask(() => this.checkPending());
            }
            return;
        }
        const state = this.client.getSnapshot();
        const base = routeFromState(state, user, this.tab);
        if (this.moreBase !== undefined && this.moreBase !== base.path) this.moreBase = undefined;
        const next = this.moreBase !== undefined ? screenLocation("more", undefined) : base;
        if (this.snapshot.unresolved) {
            const moved =
                this.dismissing ||
                !this.failedMark ||
                !sameMark(this.failedMark, navMark(state)) ||
                !this.shown ||
                next.path !== this.shown.path;
            if (moved) this.step(next, addressTab);
            return;
        }
        const how = pushOrReplace(this.shown, next);
        this.write(how, next);
        this.shown = next;
        this.setTitle(next.title);
        if (how !== "none" || addressTab !== this.snapshot.addressTab) this.setSnapshot(null, addressTab);
    }

    /** The installed window keeps the app name; tabs name their route. Retain the unread count. */
    private setTitle(title: string, installed = isInstalledWindow(this.win)): void {
        this.routeTitle = title;
        const count = TITLE_COUNT.exec(this.win.document.title)?.[0] ?? "";
        const next = count + (installed ? this.plainTitle : title);
        if (this.win.document.title !== next) this.win.document.title = next;
    }

    private write(how: HistoryWrite, next: ShellLocation): void {
        if (how === "none") return;
        // A move away takes the panel's slot, leaving the original chat one step back.
        if (this.coveredIndex !== undefined && how === "push") {
            this.coverClose = undefined;
            this.coveredIndex = undefined;
            how = "replace";
        }
        if (how === "push") {
            this.index += 1;
            this.max = this.index;
        }
        const previous = this.shown?.route;
        const entry = entryState(this.win.history.state);
        const chatFromProject =
            (next.route.kind === "chat" || (next.route.kind === "screen" && next.route.screen === "coordinator")) &&
            (how === "push" ? previous?.kind === "number" && previous.projectSection : entry?.projectChatBack);
        const summaryBeforeSection =
            next.route.kind === "number" &&
            next.route.projectSection &&
            (how === "push"
                ? previous?.kind === "number" &&
                  previous.numberKind === "project" &&
                  !previous.projectSection &&
                  previous.num === next.route.num &&
                  previous.user === next.route.user
                : entry?.projectSummaryBack);
        const state: EntryState = {
            shellIndex: this.index,
            ...(next.route.kind === "number" && next.route.numberKind ? { numberKind: next.route.numberKind } : {}),
            ...(next.route.kind === "number" && next.route.projectOrigin
                ? { projectOrigin: next.route.projectOrigin }
                : {}),
            ...(chatFromProject ? { projectChatBack: true } : {}),
            ...(summaryBeforeSection ? { projectSummaryBack: true } : {}),
        };
        const url = joinPath(this.base, next.path);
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
        return {
            canBack: this.index > 0,
            canForward: this.index < this.max,
            more: this.moreBase !== undefined,
            unresolved,
            addressTab,
            projectChatBack: entryState(this.win.history.state)?.projectChatBack,
            projectSummaryBack: entryState(this.win.history.state)?.projectSummaryBack,
        };
    }

    private setSnapshot(unresolved: ShellHistorySnapshot["unresolved"], addressTab: string | undefined): void {
        const next = this.makeSnapshot(unresolved, addressTab);
        const prev = this.snapshot;
        if (
            prev.more === next.more &&
            prev.canBack === next.canBack &&
            prev.canForward === next.canForward &&
            prev.unresolved === next.unresolved &&
            prev.addressTab === next.addressTab &&
            prev.projectChatBack === next.projectChatBack &&
            prev.projectSummaryBack === next.projectSummaryBack
        )
            return;
        this.snapshot = next;
        for (const listener of this.listeners) listener();
    }
}

export interface ShellHistoryControls extends ShellHistorySnapshot {
    cover?(close: () => void): () => void;
    closeTo?(close: () => void): void;
    back(): void;
    forward(): void;
    openMore(): void;
    leaveMore(): void;
    dismissMore(): void;
    backFromMore(): void;
}

export const MoreNavigationContext = createContext<ShellHistoryControls | undefined>(undefined);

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
    return useMemo(
        () => ({
            ...snapshot,
            cover: history.cover,
            closeTo: history.closeTo,
            back: history.back,
            forward: history.forward,
            openMore: history.openMore,
            leaveMore: history.leaveMore,
            dismissMore: history.dismissMore,
            backFromMore: history.backFromMore,
        }),
        [snapshot, history],
    );
}
