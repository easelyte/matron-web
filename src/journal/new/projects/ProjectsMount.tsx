/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts Projects in the new look on the live client: loads the weekly timeline and the "Worth a
 * look" lists, keeps them while the screen is open, and sends taps to the same client calls the
 * current dashboard makes. Shown in place of the dashboard when `look.projects` is `new` (see
 * TrackerPane).
 */

import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "../../client";
import { NewProjectSheet } from "../../tracker/ProjectFiling";
import { openShellMore } from "../shell/shell-layout";
import type {
    Grant,
    Mission,
    Project,
    SharedMission,
    TimelineFinishedPage,
    TimelineListRow,
    TimelineWeek,
    TimelineWeekSummary,
} from "../../types";
import type { ProjectsPage } from "./model";
import { EVERYONE, ProjectsScreen, type Loaded, type SharedView } from "./ProjectsScreen";
import { SharedGone, SharedItemFrame, SharedItemLoading } from "./SharedItemFrame";
import { SharedMissionPage, SharedProjectPage } from "./SharedPages";
import { accessOf, mayWrite, personKey, projectKey, sharedProjects, SHARED_TABS } from "./shared";
import { sharingChanged } from "../sharing/share-model";
import { ProjectSectionFrame } from "../project/ProjectSectionFrame";
import { ErrorView } from "../../error-view";
import { JournalApiError } from "../../api";

/** A shared page open in place of the main pane: an owner's project, or a mission. */
export type SharedOpen =
    | { kind: "project"; key: string }
    /** `item`: the item open on it, by its `it_…` id. */
    | {
          kind: "mission";
          id: string;
          from: string | null;
          item?: string;
          /** The people chat the item was opened from, which Back returns to. */
          chat?: { id: string; peer: string };
      };

type ListPage = { total: number; rows: TimelineListRow[] };

/** Until the weeks arrive the page is a week with no key: the main pane shows it loading. */
const LOADING_PAGE: ProjectsPage = { kind: "week", week: "" };

const FRESH_MS = 60_000;

function dedupe<T>(rows: T[], key: (row: T) => string): T[] {
    const seen = new Set<string>();
    return rows.filter((row) => !seen.has(key(row)) && seen.add(key(row)));
}

/** The client owns this session's timeline, even while a project detail replaces the screen. */
class ProjectsCache {
    weeks: Loaded<TimelineWeekSummary[]> = undefined;
    nextBefore: string | null = null;
    weekPages: Record<string, Loaded<TimelineWeek>> = {};
    quiet: Loaded<ListPage> = undefined;
    long: Loaded<ListPage> = undefined;
    finished: Loaded<TimelineFinishedPage> = undefined;
    page: ProjectsPage = LOADING_PAGE;
    query = "";
    openWeeks: ReadonlySet<string> = new Set();
    moreWeeksError = false;
    shared: Loaded<SharedMission[]> = undefined;
    sharedGrants?: Grant[];
    get sharedError(): boolean {
        return this.grantsError || this.missionsError;
    }
    grantsError = false;
    private missionsError = false;
    private sharedStarted = -Infinity;
    sharedView: SharedView = { tab: "owner", person: null };
    sharedOpen: SharedOpen | null = null;
    returnToSharedMission: string | undefined;
    /** The open mission's row as last listed, for an item still open when its share ends. */
    lastShared: SharedMission | undefined;
    /** The week page last shown, where the shares come back to from a list page. */
    lastWeek: string | null = null;
    private fetchedAt = new Map<string, number>();
    private inFlight = new Map<string, Promise<void>>();
    private listeners = new Set<() => void>();
    private revision = 0;
    /** A share changed since the last read of them began, so that read no longer counts. */
    private sharesChanged = false;
    /** A tab was picked, by the user or for them: it is not picked for them again. */
    private landed = false;
    private onSharesChanged?: () => void;
    /** Heard for as long as the cache lives: a share accepted while Projects is closed still counts. */
    readonly unlisten: (() => void) | undefined;

    readonly generation: number;

    constructor(private client: MatronJournalClient) {
        this.generation = client.sessionGeneration;
        this.unlisten = client.addLiveListener?.({
            frame: (frame) => {
                if (!sharingChanged(frame)) return;
                this.sharesChanged = true;
                this.onSharesChanged?.();
            },
        });
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };
    snapshot = (): number => this.revision;
    changed = (): void => {
        this.revision++;
        for (const listener of this.listeners) listener();
    };
    fresh(key: string): boolean {
        if (key === "shared" && this.sharesChanged) return false;
        return Date.now() - (this.fetchedAt.get(key) ?? -Infinity) < FRESH_MS;
    }
    busy(key: string): boolean {
        return this.inFlight.has(key);
    }

    private current(): boolean {
        return this.generation === this.client.sessionGeneration && this.client.canReadTimeline;
    }

    private read<T>(
        key: string,
        fetch: () => Promise<T>,
        success: (data: T) => void,
        failure: () => void,
    ): Promise<void> {
        if (!this.current()) return Promise.resolve();
        const pending = this.inFlight.get(key);
        if (pending) return pending;
        // Register before starting the request, so same-turn taps share it.
        const request = Promise.resolve()
            .then(() => {
                if (!this.current()) throw new Error("Session changed");
                return fetch();
            })
            .then((out) => {
                if (!this.current()) return;
                success(out);
                this.fetchedAt.set(key, Date.now());
            })
            .catch(() => {
                this.fetchedAt.delete(key);
                if (this.current()) failure();
            })
            .finally(() => {
                this.inFlight.delete(key);
                this.changed();
            });
        this.inFlight.set(key, request);
        this.changed();
        return request;
    }

    async afterCreate(): Promise<void> {
        // A read started before creation cannot satisfy this refresh.
        await this.inFlight.get("weeks");
        await this.loadWeeks();
        const newest = Array.isArray(this.weeks) ? this.weeks[0] : undefined;
        if (newest) {
            await this.inFlight.get(`week:${newest.week}`);
            await this.loadWeek(newest.week);
        }
    }

    loadWeeks = (): Promise<void> =>
        this.read(
            "weeks",
            () => this.client.fetchTimelineWeeks(),
            (out) => {
                const prior = Array.isArray(this.weeks) ? this.weeks : [];
                const newest = out.weeks[0];
                const last = out.weeks[out.weeks.length - 1];
                const older = last ? prior.filter((week) => week.start < last.start) : [];
                this.weeks = dedupe([...out.weeks, ...older], (week) => week.week);
                this.nextBefore = older.length ? this.nextBefore : out.next_before;
                if (
                    this.page === LOADING_PAGE ||
                    (newest &&
                        prior[0] &&
                        newest.start > prior[0].start &&
                        this.page.kind === "week" &&
                        this.page.week === prior[0].week)
                ) {
                    this.page = newest ? { kind: "week", week: newest.week } : { kind: "all" };
                    if (newest) this.lastWeek = newest.week;
                }
            },
            () => {
                if (!Array.isArray(this.weeks)) this.weeks = "error";
                if (this.page === LOADING_PAGE) this.page = { kind: "all" };
            },
        );

    /** A collapsed week's page is dropped; it loads again when reopened. */
    forgetWeek = (week: string): void => {
        if (!(week in this.weekPages) || this.inFlight.has(`week:${week}`)) return;
        const { [week]: _dropped, ...rest } = this.weekPages;
        this.weekPages = rest;
        this.fetchedAt.delete(`week:${week}`);
        this.changed();
    };

    loadWeek = (week: string): Promise<void> => {
        if (!week) return Promise.resolve();
        return this.read(
            `week:${week}`,
            () => this.client.fetchTimelineWeek(week),
            (out) => {
                this.weekPages = { ...this.weekPages, [week]: out };
            },
            () => {
                this.weekPages = { ...this.weekPages, [week]: "error" };
            },
        );
    };

    loadShared = (): Promise<void> =>
        this.read(
            "shared",
            () => {
                this.sharedStarted = Date.now();
                this.sharesChanged = false;
                return Promise.allSettled([
                    this.client.fetchSharedMissions(),
                    Promise.resolve()
                        .then(() => this.client.listGrants("in"))
                        .catch((error: unknown) => {
                            if (error instanceof JournalApiError && error.status === 404) return [];
                            throw error;
                        }),
                ]);
            },
            ([missions, grants]) => {
                this.missionsError = missions.status === "rejected";
                this.grantsError = grants.status === "rejected";
                if (missions.status === "fulfilled") this.shared = missions.value;
                else if (!Array.isArray(this.shared)) this.shared = "error";
                this.sharedGrants =
                    grants.status === "fulfilled"
                        ? grants.value?.filter(
                              (grant) =>
                                  grant.direction === "in" &&
                                  grant.subject_kind === "project" &&
                                  grant.state === "active" &&
                                  grant.level !== "owner" &&
                                  !!grant.project,
                          )
                        : undefined;
                if (missions.status === "rejected" && this.sharedGrants && Array.isArray(this.shared)) {
                    const visible = new Set(this.sharedGrants.map((grant) => grant.id));
                    this.shared = this.shared.filter(
                        (row) => row.grant?.subject_kind !== "project" || visible.has(row.grant.id),
                    );
                }
                this.dropRevoked(Array.isArray(this.shared) ? this.shared : []);
                if (this.sharedError) throw new Error();
            },
            () => {},
        );

    watchShares(): () => void {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let watching = true;
        const schedule = () => {
            if (!watching || timer !== undefined) return;
            timer = setTimeout(
                () => {
                    timer = undefined;
                    const pending = this.inFlight.get("shared");
                    if (pending) void pending.then(schedule);
                    else void this.loadShared();
                },
                Math.max(0, 5_000 - (Date.now() - this.sharedStarted)),
            );
        };
        this.onSharesChanged = schedule;
        // A previous read may have started before this subscription.
        if (this.sharedStarted !== -Infinity && this.sharedGrants === undefined) schedule();
        return () => {
            watching = false;
            clearTimeout(timer);
            this.onSharesChanged = undefined;
        };
    }

    async leaveProject(grant: Grant): Promise<string | null> {
        const open = this.sharedOpen;
        try {
            await this.client.revokeGrant(grant.id);
        } catch (error) {
            if (!(error instanceof JournalApiError) || error.status !== 404)
                return "Unable to stop sharing. Try again.";
        }
        await this.inFlight.get("shared");
        this.sharedGrants = this.sharedGrants?.filter((row) => row.id !== grant.id);
        if (Array.isArray(this.shared)) this.shared = this.shared.filter((row) => row.grant?.id !== grant.id);
        if (this.sharedOpen === open) this.openShared(null);
        void this.loadShared();
        return null;
    }

    refreshAccess = async (missionId: string, afterPending: boolean): Promise<boolean> => {
        if (afterPending) await this.inFlight.get("shared");
        await this.loadShared();
        const mission = Array.isArray(this.shared) && this.shared.find((row) => row.id === missionId);
        return this.current() && !this.missionsError && !!mission && mayWrite(mission);
    };

    /**
     * A share revoked (or its owner gone) takes its open page with it, for good: sharing it again
     * later does not reopen it. An open item stays, to say so (SharedItemPage). A person filter with
     * nothing left goes back to everyone.
     */
    private dropRevoked(rows: SharedMission[]): void {
        const open = this.sharedOpen;
        if (
            (open?.kind === "project" && !this.grantsError && !sharedProjects(rows, this.sharedGrants).has(open.key)) ||
            (open?.kind === "mission" && !open.item && !rows.some((row) => row.id === open.id))
        ) {
            this.sharedOpen = null;
        } else if (open?.kind === "mission" && Array.isArray(this.shared)) {
            this.lastShared = this.shared.find((row) => row.id === open.id) ?? this.lastShared;
        }
        const person = this.sharedView.person;
        if (
            person &&
            person !== EVERYONE &&
            !this.grantsError &&
            !rows.some((row) => personKey(row) === person) &&
            !this.sharedGrants?.some((grant) => personKey(grant) === person)
        ) {
            this.sharedView = { ...this.sharedView, person: EVERYONE };
        }
    }

    /** Leaves any shared page and shows the shares the switch or the sidebar picked. */
    showShared = (view: SharedView): void => {
        this.landed = true;
        this.sharedView = view;
        this.sharedOpen = null;
        this.returnToSharedMission = undefined;
        if (view.tab !== "owner" && this.page.kind !== "week") {
            // Back to the week the user was on, not the newest one.
            const weeks = Array.isArray(this.weeks) ? this.weeks : [];
            const week = weeks.find((row) => row.week === this.lastWeek) ?? weeks[0];
            if (week) this.select({ kind: "week", week: week.week });
        }
        this.changed();
    };

    /** A sidebar page: Editor and Viewer go back to Owner; All stays, unfiltered, on a week. */
    pageChosen = (page: ProjectsPage): void => {
        this.landed = true;
        this.sharedOpen = null;
        this.returnToSharedMission = undefined;
        if (page.kind !== "week" || this.sharedView.tab !== "all") this.sharedView = { tab: "owner", person: null };
        else this.sharedView = { tab: "all", person: null };
        this.select(page);
    };

    /**
     * Where Projects opens: on the project a share card asked for, else, for an account with nothing
     * of its own (`hasOwn` undefined until that is known), on the tab that has something.
     */
    land(hasOwn: boolean | undefined): void {
        const wanted = this.client.sharedProjectWanted;
        if (wanted) {
            const grant = this.sharedGrants?.find((row) => row.id === wanted);
            // Not listed yet: the read that the accept called for is still to come.
            if (!grant?.project) return;
            this.client.sharedProjectWanted = null;
            this.showShared({ tab: grant.level === "contribute" ? "editor" : "viewer", person: null });
            this.openShared({ kind: "project", key: projectKey(personKey(grant), grant.project.id) });
            return;
        }
        if (this.landed || hasOwn === undefined || !Array.isArray(this.shared)) return;
        if (hasOwn) {
            this.landed = true;
            return;
        }
        const levels = new Set([
            ...this.shared.filter((row) => row.state === "open").map(accessOf),
            ...(this.sharedGrants ?? []).map((grant) => grant.level),
        ]);
        if (!levels.size) return;
        const one = levels.size > 1 ? undefined : levels.has("contribute") ? "editor" : "viewer";
        this.showShared(one ? { tab: one, person: null } : { tab: "all", person: EVERYONE });
    }

    openShared = (open: SharedOpen | null, returnTo?: string): void => {
        this.sharedOpen = open;
        if (open?.kind === "mission" && Array.isArray(this.shared))
            this.lastShared = this.shared.find((row) => row.id === open.id) ?? this.lastShared;
        this.returnToSharedMission = returnTo;
        this.changed();
    };

    loadList = (kind: "quiet" | "long"): Promise<void> =>
        this.read(
            kind,
            () => this.client.fetchTimelineList(kind),
            (out) => {
                this[kind] = out;
            },
            () => {
                this[kind] = "error";
            },
        );

    loadFinished = (): Promise<void> =>
        this.read(
            "finished",
            () => this.client.fetchTimelineFinished(),
            (out) => {
                this.finished = out;
            },
            () => {
                this.finished = "error";
            },
        );

    moreWeeks = (): void => {
        const before = this.nextBefore;
        if (!before || this.busy("weeks") || this.busy("moreWeeks")) return;
        this.moreWeeksError = false;
        void this.read(
            "moreWeeks",
            () => this.client.fetchTimelineWeeks(before),
            (out) => {
                this.weeks = dedupe(
                    [...(Array.isArray(this.weeks) ? this.weeks : []), ...out.weeks],
                    (week) => week.week,
                );
                this.nextBefore = out.next_before;
            },
            () => {
                this.moreWeeksError = true;
            },
        );
    };

    moreFinished = (): void => {
        const before = this.finished && this.finished !== "error" && this.finished.next_before;
        if (!before || this.busy("finished") || this.busy("moreFinished")) return;
        void this.read(
            "moreFinished",
            () => this.client.fetchTimelineFinished(before),
            (out) => {
                const rows = this.finished && this.finished !== "error" ? this.finished.rows : [];
                this.finished = { ...out, rows: dedupe([...rows, ...out.rows], (row) => row.project.id) };
            },
            () => undefined,
        );
    };

    refreshLists = (includeFinished: boolean): void => {
        for (const kind of ["quiet", "long"] as const) {
            if (!this.fresh(kind)) void this.loadList(kind);
        }
        if (includeFinished && !this.fresh("finished") && !this.busy("moreFinished")) void this.loadFinished();
    };

    checkRollover = (now: number): boolean => {
        const newest = Array.isArray(this.weeks) ? this.weeks[0] : undefined;
        if (!newest || (now >= newest.start && now < newest.end)) return false;
        void this.loadWeeks();
        return true;
    };

    select = (page: ProjectsPage): void => {
        this.page = page;
        if (page.kind === "week") this.lastWeek = page.week;
        this.changed();
        if (page.kind === "week") {
            const data = this.weekPages[page.week];
            if (!data || data === "error" || !data.final) void this.loadWeek(page.week);
        } else if (page.kind === "quiet" || page.kind === "long") {
            if (!this.fresh(page.kind)) void this.loadList(page.kind);
        } else if (page.kind === "finished" && !this.fresh("finished")) {
            if (!this.busy("moreFinished")) void this.loadFinished();
        }
    };

    retry = (): void => {
        if (this.weeks === "error") void this.loadWeeks();
        if (this.quiet === "error") void this.loadList("quiet");
        if (this.long === "error") void this.loadList("long");
        if (this.finished === "error") void this.loadFinished();
    };
}

const caches = new WeakMap<MatronJournalClient, ProjectsCache>();

function cacheFor(client: MatronJournalClient): ProjectsCache {
    let cache = caches.get(client);
    if (!cache || cache.generation !== client.sessionGeneration) {
        cache?.unlisten?.();
        cache = new ProjectsCache(client);
        caches.set(client, cache);
    }
    return cache;
}

/** Opens an item on a mission another person shares, from the people chat about it. */
export function openSharedItem(
    client: MatronJournalClient,
    mission: string,
    item: string,
    chat: { id: string; peer: string },
): void {
    const cache = cacheFor(client);
    if (!Array.isArray(cache.shared) || !cache.shared.some((row) => row.id === mission)) {
        // The list as last read says nothing about this one: until it is read again, neither does the page.
        cache.shared = undefined;
        void cache.loadShared();
    }
    cache.openShared({ kind: "mission", id: mission, from: null, item, chat });
    client.openTrackerView({ view: "missions", itemId: null, missionId: null, projectId: null });
}

export function ProjectsMount({
    client,
    projects,
    missions,
    header,
    now: fixedNow,
    detail,
    selectedProject,
}: {
    client: MatronJournalClient;
    projects: Project[];
    missions: Mission[];
    /** Heads All projects (the latest briefing card). */
    header?: React.ReactNode;
    now?: number;
    /** A mission or project page shown in place of the main pane, the sidebar staying beside it. */
    detail?: React.ReactNode;
    /** The detail's project: its sidebar row is marked. */
    selectedProject?: number | null;
}): React.ReactElement {
    const session = useCallback(() => `${client.sessionGeneration}:${client.canReadTimeline}`, [client]);
    useSyncExternalStore(client.subscribe, session);
    const generation = client.sessionGeneration;
    const canRead = client.canReadTimeline;
    const cache = cacheFor(client);
    useSyncExternalStore(cache.subscribe, cache.snapshot);
    const [clock, setClock] = useState(Date.now);
    const now = fixedNow ?? clock;
    const [creating, setCreating] = useState(false);
    useEffect(() => {
        if (canRead) return cache.watchShares();
    }, [cache, canRead]);

    useEffect(() => {
        if (!canRead) return;
        if (!cache.checkRollover(fixedNow ?? Date.now()) && !cache.fresh("weeks")) void cache.loadWeeks();
        if (!cache.fresh("shared")) void cache.loadShared();
        cache.refreshLists(cache.page.kind === "finished" || cache.finished !== undefined);
        for (const [week] of Object.entries(cache.weekPages)) {
            if (!cache.fresh(`week:${week}`)) void cache.loadWeek(week);
        }
    }, [cache, canRead, fixedNow]);

    useEffect(() => {
        const tick = (): void => {
            const time = Date.now();
            setClock(time);
            cache.checkRollover(fixedNow ?? time);
        };
        const visible = (): void => {
            if (document.visibilityState !== "visible") return;
            tick();
            cache.refreshLists(true);
            if (!cache.fresh("shared")) void cache.loadShared();
            for (const [week, data] of Object.entries(cache.weekPages)) {
                if (data && data !== "error" && !data.final) void cache.loadWeek(week);
            }
        };
        const timer = window.setInterval(tick, FRESH_MS);
        document.addEventListener("visibilitychange", visible);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [cache, fixedNow]);

    const mediaUrl = useCallback((blobId: string) => client.mediaUrl(blobId), [client]);

    const ownLoaded = client.getSnapshot().projects !== undefined;
    useEffect(() => {
        if (detail != null) return;
        cache.land(projects.length || missions.length ? true : ownLoaded ? false : undefined);
    });

    // A project or mission page the tracker opened takes over from a shared one.
    useEffect(() => {
        if (detail != null && cache.sharedOpen) cache.openShared(null);
    }, [cache, detail]);
    const sharedRows = Array.isArray(cache.shared) ? cache.shared : [];
    const grants = cache.sharedGrants;
    const open = detail == null ? cache.sharedOpen : null;
    const tabLabel =
        cache.sharedView.tab === "all"
            ? cache.sharedView.person && cache.sharedView.person !== EVERYONE
                ? "Shared with you"
                : "All"
            : (SHARED_TABS.find((tab) => tab.id === cache.sharedView.tab)?.label ?? "Projects");
    const backLabel = `Back to ${tabLabel === "Owner" ? "Projects" : tabLabel}`;
    let sharedDetail: React.ReactNode = null;
    let sharedSelected: string | null = null;
    if (open?.kind === "project") {
        const group = sharedProjects(sharedRows, grants).get(open.key);
        if (group) {
            sharedSelected = group.person;
            sharedDetail = (
                <SharedProjectPage
                    key={group.key}
                    group={group}
                    now={now}
                    leave={group.grant ? () => cache.leaveProject(group.grant!) : undefined}
                    backLabel={backLabel}
                    retry={cache.sharedError ? cache.loadShared : undefined}
                    onBack={() => cache.openShared(null)}
                    onOpenMission={(id) => cache.openShared({ kind: "mission", id, from: open.key })}
                />
            );
        }
    } else if (open?.kind === "mission") {
        const { chat } = open;
        const toChat =
            chat &&
            ((): void => {
                cache.openShared(null);
                if (client.getSnapshot().selectedConversationId === chat.id) client.closeTrackerView();
                else void client.selectConversation(chat.id);
            });
        const listed = sharedRows.find((row) => row.id === open.id);
        const mission = listed ?? (open.item && cache.lastShared?.id === open.id ? cache.lastShared : undefined);
        if (mission) {
            sharedSelected = personKey(mission);
            const project = mission.owner_project ? projectKey(personKey(mission), mission.owner_project.id) : null;
            sharedDetail = (
                <SharedMissionPage
                    key={`${generation}:${mission.id}`}
                    client={client}
                    mission={mission}
                    itemId={open.item}
                    itemBack={chat && "Chat"}
                    ended={!listed}
                    now={now}
                    onItem={(item) => {
                        if (!item && toChat) toChat();
                        else if (cache.sharedOpen === open) cache.openShared({ ...open, item });
                    }}
                    refreshAccess={cache.refreshAccess}
                    onBack={(gone) => {
                        const from = open.from && sharedProjects(sharedRows, grants).has(open.from) ? open.from : null;
                        if (toChat) toChat();
                        else cache.openShared(from ? { kind: "project", key: from } : null, gone ? open.id : undefined);
                        if (gone) void cache.loadShared();
                    }}
                    onOpenProject={project ? () => cache.openShared({ kind: "project", key: project }) : undefined}
                />
            );
        } else if (toChat) {
            sharedDetail = (
                <SharedItemFrame onBack={toChat} back="Chat">
                    {cache.shared === undefined || cache.busy("shared") ? (
                        <SharedItemLoading />
                    ) : cache.shared === "error" ? (
                        <ErrorView retry={() => void cache.loadShared()} />
                    ) : (
                        <SharedGone owner={chat!.peer} onBack={toChat} />
                    )}
                </SharedItemFrame>
            );
        }
    }

    if (open?.kind === "project" && cache.sharedError && !sharedDetail) {
        sharedDetail = (
            <ProjectSectionFrame
                section="missions"
                title="Shared project"
                backLabel={backLabel}
                onBack={() => cache.openShared(null)}
            >
                <ErrorView retry={cache.loadShared} />
            </ProjectSectionFrame>
        );
    }

    return (
        <>
            <ProjectsScreen
                now={now}
                weeks={cache.weeks}
                moreWeeks={!!cache.nextBefore}
                moreWeeksLoading={cache.busy("moreWeeks")}
                moreWeeksError={cache.moreWeeksError}
                onMoreWeeks={cache.moreWeeks}
                weekPages={cache.weekPages}
                onLoadWeek={cache.loadWeek}
                onForgetWeek={cache.forgetWeek}
                quiet={cache.quiet}
                long={cache.long}
                finished={cache.finished}
                onMoreFinished={cache.moreFinished}
                onRetry={cache.retry}
                projects={projects}
                missions={missions}
                page={cache.page}
                onPage={(page) => {
                    // From a mission or project page, a sidebar page leaves it through the client, so
                    // history and the window's arrows follow.
                    if (detail != null)
                        client.openTrackerView({ view: "missions", itemId: null, missionId: null, projectId: null });
                    cache.pageChosen(page);
                }}
                detail={detail ?? sharedDetail}
                shared={cache.shared}
                sharedGrants={grants}
                retryShares={
                    cache.sharedError && (client.getSnapshot().projectShareEnabled || grants?.length)
                        ? cache.loadShared
                        : undefined
                }
                sharedView={cache.sharedView}
                sharedSelected={sharedSelected}
                returnToSharedMission={detail == null ? cache.returnToSharedMission : undefined}
                onSharedView={(view) => {
                    if (detail != null)
                        client.openTrackerView({ view: "missions", itemId: null, missionId: null, projectId: null });
                    cache.showShared(view);
                }}
                onOpenSharedProject={(key) => cache.openShared({ kind: "project", key })}
                onOpenSharedMission={(id) => cache.openShared({ kind: "mission", id, from: null })}
                selectedProject={selectedProject}
                query={cache.query}
                onQuery={(query) => {
                    cache.query = query;
                    cache.changed();
                }}
                openWeeks={cache.openWeeks}
                onOpenWeeks={(weeks) => {
                    cache.openWeeks = weeks;
                    cache.changed();
                }}
                onOpenProject={(num) => {
                    cache.openShared(null);
                    client.openTrackerProject(num);
                }}
                onOpenMission={(num) => client.openTrackerMission(num)}
                onNewProject={() => setCreating(true)}
                mediaUrl={mediaUrl}
                allHeader={header}
                onBack={() => {
                    // The design's Back goes to More; without the tab bar, it leaves Projects.
                    if (!openShellMore()) client.closeTrackerView();
                }}
            />
            {creating ? (
                <NewProjectSheet
                    onCreate={async (title, body) => {
                        const out = await client.createTrackerProject(title, body);
                        if ("error" in out) return out.error;
                        await cache.afterCreate();
                        return null;
                    }}
                    onClose={() => setCreating(false)}
                />
            ) : null}
        </>
    );
}
