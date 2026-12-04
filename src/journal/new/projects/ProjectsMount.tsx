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

import React, { useCallback, useEffect, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { NewProjectSheet } from "../../tracker/ProjectFiling";
import type {
    Mission,
    Project,
    TimelineFinishedPage,
    TimelineListRow,
    TimelineWeek,
    TimelineWeekSummary,
} from "../../types";
import type { ProjectsPage } from "./model";
import { ProjectsScreen, type Loaded } from "./ProjectsScreen";

type ListPage = { total: number; rows: TimelineListRow[] };

/** Until the weeks arrive the page is a week with no key: the main pane shows it loading. */
const LOADING_PAGE: ProjectsPage = { kind: "week", week: "" };

export function ProjectsMount({
    client,
    projects,
    missions,
    header,
    now = Date.now(),
}: {
    client: MatronJournalClient;
    projects: Project[];
    missions: Mission[];
    /** Heads All projects (the latest briefing card). */
    header?: React.ReactNode;
    now?: number;
}): React.ReactElement {
    const [weeks, setWeeks] = useState<Loaded<TimelineWeekSummary[]>>(undefined);
    const [nextBefore, setNextBefore] = useState<string | null>(null);
    const [weekPages, setWeekPages] = useState<Record<string, Loaded<TimelineWeek>>>({});
    const [quiet, setQuiet] = useState<Loaded<ListPage>>(undefined);
    const [long, setLong] = useState<Loaded<ListPage>>(undefined);
    const [finished, setFinished] = useState<Loaded<TimelineFinishedPage>>(undefined);
    const [page, setPage] = useState<ProjectsPage>(LOADING_PAGE);
    const [creating, setCreating] = useState(false);
    const live = useRef(true);
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
        };
    }, []);
    // Week pages in flight: the screen asks again on every render while one is undefined.
    const inFlight = useRef(new Set<string>());

    const loadWeeks = useCallback(() => {
        setWeeks(undefined);
        client.fetchTimelineWeeks().then(
            (out) => {
                if (!live.current) return;
                setWeeks(out.weeks);
                setNextBefore(out.next_before);
                // The newest week opens first; with no weeks, All projects.
                setPage((current) =>
                    current === LOADING_PAGE
                        ? out.weeks[0]
                            ? { kind: "week", week: out.weeks[0].week }
                            : { kind: "all" }
                        : current,
                );
            },
            () => {
                if (!live.current) return;
                setWeeks("error");
                // The sidebar says so and offers a retry; the main pane falls back to All projects.
                setPage((current) => (current === LOADING_PAGE ? { kind: "all" } : current));
            },
        );
    }, [client]);

    const loadList = useCallback(
        (kind: "quiet" | "long") => {
            const set = kind === "quiet" ? setQuiet : setLong;
            set(undefined);
            client.fetchTimelineList(kind).then(
                (out) => live.current && set(out),
                () => live.current && set("error"),
            );
        },
        [client],
    );

    const loadFinished = useCallback(() => {
        setFinished(undefined);
        client.fetchTimelineFinished().then(
            (out) => live.current && setFinished(out),
            () => live.current && setFinished("error"),
        );
    }, [client]);

    useEffect(() => {
        loadWeeks();
        // The sidebar counts both lists.
        loadList("quiet");
        loadList("long");
    }, [loadWeeks, loadList]);

    // Finished loads when first opened.
    const finishedWanted = page.kind === "finished";
    useEffect(() => {
        if (finishedWanted && finished === undefined) loadFinished();
        // Only on opening the page: a failure stays until Try again.
    }, [finishedWanted]);

    const onLoadWeek = useCallback(
        (week: string) => {
            if (!week || inFlight.current.has(week)) return;
            inFlight.current.add(week);
            setWeekPages((pages) => ({ ...pages, [week]: undefined }));
            client.fetchTimelineWeek(week).then(
                (out) => {
                    inFlight.current.delete(week);
                    if (live.current) setWeekPages((pages) => ({ ...pages, [week]: out }));
                },
                () => {
                    inFlight.current.delete(week);
                    if (live.current) setWeekPages((pages) => ({ ...pages, [week]: "error" }));
                },
            );
        },
        [client],
    );

    const onMoreWeeks = useCallback(() => {
        if (!nextBefore) return;
        client.fetchTimelineWeeks(nextBefore).then(
            (out) => {
                if (!live.current) return;
                setWeeks((current) => [...(Array.isArray(current) ? current : []), ...out.weeks]);
                setNextBefore(out.next_before);
            },
            () => undefined,
        );
    }, [client, nextBefore]);

    const finishedBefore = finished && finished !== "error" ? finished.next_before : null;
    const onMoreFinished = useCallback(() => {
        if (!finishedBefore) return;
        client.fetchTimelineFinished(finishedBefore).then(
            (out) => {
                if (!live.current) return;
                setFinished((current) =>
                    current && current !== "error"
                        ? { rows: [...current.rows, ...out.rows], next_before: out.next_before }
                        : out,
                );
            },
            () => undefined,
        );
    }, [client, finishedBefore]);

    // Try again: whichever load failed.
    const onRetry = useCallback(() => {
        if (weeks === "error") loadWeeks();
        if (quiet === "error") loadList("quiet");
        if (long === "error") loadList("long");
        if (finished === "error") loadFinished();
    }, [weeks, quiet, long, finished, loadWeeks, loadList, loadFinished]);

    const mediaUrl = useCallback((blobId: string) => client.mediaUrl(blobId), [client]);

    return (
        <>
            <ProjectsScreen
                now={now}
                weeks={weeks}
                moreWeeks={!!nextBefore}
                onMoreWeeks={onMoreWeeks}
                weekPages={weekPages}
                onLoadWeek={onLoadWeek}
                quiet={quiet}
                long={long}
                finished={finished}
                onMoreFinished={finishedBefore ? onMoreFinished : undefined}
                onRetry={onRetry}
                projects={projects}
                missions={missions}
                page={page}
                onPage={setPage}
                onOpenProject={(num) => client.openTrackerProject(num)}
                onOpenMission={(num) => client.openTrackerMission(num)}
                onNewProject={() => setCreating(true)}
                mediaUrl={mediaUrl}
                allHeader={header}
            />
            {creating ? (
                <NewProjectSheet
                    onCreate={async (title, body) => {
                        const out = await client.createTrackerProject(title, body);
                        return "error" in out ? out.error : null;
                    }}
                    onClose={() => setCreating(false)}
                />
            ) : null}
        </>
    );
}
