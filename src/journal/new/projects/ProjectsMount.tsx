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
    Mission,
    Project,
    TimelineFinishedPage,
    TimelineListRow,
    TimelineWeek,
    TimelineWeekSummary,
} from "../../types";
import type { ProjectsPage, ProjectsView } from "./model";
import { ProjectsScreen, type Loaded } from "./ProjectsScreen";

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
    view: ProjectsView = "tiles";
    query = "";
    openWeeks: ReadonlySet<string> = new Set();
    moreWeeksError = false;
    private fetchedAt = new Map<string, number>();
    private inFlight = new Map<string, Promise<void>>();
    private listeners = new Set<() => void>();
    private revision = 0;

    constructor(private client: MatronJournalClient) {}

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
        return Date.now() - (this.fetchedAt.get(key) ?? -Infinity) < FRESH_MS;
    }
    busy(key: string): boolean {
        return this.inFlight.has(key);
    }

    private read<T>(
        key: string,
        fetch: () => Promise<T>,
        success: (data: T) => void,
        failure: () => void,
    ): Promise<void> {
        const pending = this.inFlight.get(key);
        if (pending) return pending;
        // Register before starting the request, so same-turn taps share it.
        const request = Promise.resolve()
            .then(fetch)
            .then((out) => {
                success(out);
                this.fetchedAt.set(key, Date.now());
            })
            .catch(() => {
                this.fetchedAt.delete(key);
                failure();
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
    if (!cache) {
        cache = new ProjectsCache(client);
        caches.set(client, cache);
    }
    return cache;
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
    const cache = cacheFor(client);
    useSyncExternalStore(cache.subscribe, cache.snapshot);
    const [clock, setClock] = useState(Date.now);
    const now = fixedNow ?? clock;
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        if (!cache.checkRollover(fixedNow ?? Date.now()) && !cache.fresh("weeks")) void cache.loadWeeks();
        cache.refreshLists(cache.page.kind === "finished" || cache.finished !== undefined);
        for (const [week] of Object.entries(cache.weekPages)) {
            if (!cache.fresh(`week:${week}`)) void cache.loadWeek(week);
        }
    }, [cache, fixedNow]);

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
                    cache.select(page);
                }}
                detail={detail}
                selectedProject={selectedProject}
                view={cache.view}
                onView={(view) => {
                    cache.view = view;
                    cache.changed();
                }}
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
                onOpenProject={(num) => client.openTrackerProject(num)}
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
