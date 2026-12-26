/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { dateTimeFormat } from "../../date-format";
import { ErrorView } from "../../error-view";
import { mediaRenderKind, useMediaViewerState, type MediaItem } from "../../media-viewer";
import { oneLine } from "../../tracker/format";
import { fileRowId } from "../../tracker/projectActivity";
import type {
    Mission,
    ProjectDetail,
    ProjectFileRow,
    ProjectSection,
    Session,
    TimelineProjectHistoryPage,
} from "../../types";
import { shortAge } from "../page/parts";
import { weekRange } from "../projects/model";
import { FileTile } from "./FileTile";
import { ProjectPicture } from "./ProjectSummary";
import { ProjectSectionFrame } from "./ProjectSectionFrame";

export interface ProjectSectionsProps {
    client: MatronJournalClient;
    session?: Session;
    detail: ProjectDetail;
    section: ProjectSection;
    now: number;
    onBack: () => void;
    onOpenMission: (num: number) => void;
    onOpenItem: (num: number) => void;
    thumbUrl: (id: string) => Promise<string>;
    loadingMore?: boolean;
    retryStatus?: () => void;
}

const weekMs = 7 * 86_400_000;
interface HistoryRead {
    client: MatronJournalClient;
    session?: Session;
    project: ProjectDetail["project"];
    missions: ProjectDetail["missions"];
    first: TimelineProjectHistoryPage;
    page: TimelineProjectHistoryPage;
}

const historyCache = new WeakMap<MatronJournalClient, HistoryRead>();

function History({ client, session, detail, thumbUrl, now }: ProjectSectionsProps): React.ReactElement {
    const { project, missions } = detail;
    const { id } = project;
    const [saved, setSaved] = useState(() => historyCache.get(client));
    const cached = saved?.client === client && saved.session === session && saved.project.id === id ? saved : undefined;
    const page = cached?.page;
    const refresh = cached?.project !== project || cached?.missions !== missions;
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const pending = useRef<Promise<TimelineProjectHistoryPage> | undefined>(undefined);
    const more = useRef<HTMLButtonElement>(null);
    const cursor = page?.next_before;
    const load = useCallback(() => {
        if (pending.current || (!refresh && !cursor)) return;
        setLoading(true);
        setFailed(false);
        const before = refresh ? undefined : (cursor ?? undefined);
        const request = client.fetchTimelineProjectHistory(id, before);
        pending.current = request;
        void request
            .then(
                (next) => {
                    if (pending.current !== request || client.getSnapshot().session !== session) return;
                    const first = refresh ? next : cached!.first;
                    const keepOlder =
                        refresh && next.next_before !== null && next.next_before === cached?.first.next_before;
                    const weeks = refresh ? [...next.weeks] : [...page!.weeks];
                    const appended = keepOlder
                        ? page!.weeks.slice(cached!.first.weeks.length)
                        : refresh
                          ? []
                          : next.weeks;
                    const seen = new Set(weeks.map((week) => week.week));
                    for (const week of appended) {
                        if (seen.has(week.week)) continue;
                        seen.add(week.week);
                        weeks.push(week);
                    }
                    const nextBefore = keepOlder ? page!.next_before : next.next_before;
                    const result = {
                        client,
                        session,
                        project,
                        missions,
                        first,
                        page: { weeks, next_before: nextBefore === before ? null : nextBefore },
                    };
                    historyCache.set(client, result);
                    setSaved(result);
                },
                () => {
                    if (pending.current === request) setFailed(true);
                },
            )
            .finally(() => {
                if (pending.current !== request) return;
                pending.current = undefined;
                setLoading(false);
            });
    }, [client, session, id, project, missions, refresh, cursor, cached, page]);

    const revalidate = useEffectEvent(() => {
        if (refresh) load();
    });
    useEffect(() => {
        revalidate();
        return () => {
            pending.current = undefined;
        };
    }, [client, session, project, missions]);
    useEffect(() => {
        if (
            refresh ||
            !page ||
            !cursor ||
            failed ||
            loading ||
            !more.current ||
            typeof IntersectionObserver === "undefined"
        )
            return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) load();
            },
            { rootMargin: "200px" },
        );
        observer.observe(more.current);
        return () => observer.disconnect();
    }, [page, cursor, failed, loading, load, refresh]);

    return (
        <>
            {page?.weeks.map((week) => (
                <section key={week.week} className="mn_PjWeek">
                    <h2 className="mn_PjLabel">
                        {now < week.end
                            ? "This week"
                            : now < week.end + weekMs
                              ? "Last week"
                              : Number.isNaN(Date.parse(week.week))
                                ? week.week
                                : weekRange(week, "short", "en-GB")}
                    </h2>
                    {week.card?.sentence?.trim() && <p className="mn_PjSentence">{week.card.sentence.trim()}</p>}
                    {week.card?.media && <ProjectPicture media={week.card.media} mediaUrl={thumbUrl} />}
                    {(week.milestones.length > 0 || week.more_milestones > 0) && (
                        <div className="mn_PjMilestones">
                            {week.milestones.map((milestone) => (
                                <button
                                    type="button"
                                    key={milestone.id}
                                    onClick={() => void client.focusMessage(milestone.convo_id, milestone.seq)}
                                >
                                    <span>{milestone.title}</span>
                                    <small>
                                        {dateTimeFormat("en-US", { weekday: "long" }).format(milestone.created_at)}
                                    </small>
                                </button>
                            ))}
                            {week.more_milestones > 0 && (
                                <small className="mn_PjMore">{week.more_milestones} more</small>
                            )}
                        </div>
                    )}
                </section>
            ))}
            {page?.weeks.length === 0 && <p>No weeks yet</p>}
            {failed && <p role="alert">Couldn’t load project history.</p>}
            {(cursor || failed) && (
                <button ref={more} type="button" className="mn_TextButton" onClick={load} disabled={loading}>
                    {loading ? "Loading…" : failed ? "Retry" : "Load earlier weeks"}
                </button>
            )}
            {refresh && !cursor && !failed && <p role="status">Loading history…</p>}
        </>
    );
}

function lastActivity(mission: Mission): number {
    return (
        mission.last_activity_at ??
        Math.max(mission.last_milestone_at ?? 0, mission.status_updated_at ?? 0, mission.updated_at)
    );
}

function activityRank(mission: Mission, waiting: boolean, now: number): number {
    const activity =
        mission.activity ?? (waiting ? "waiting" : now - lastActivity(mission) >= weekMs ? "quiet" : "idle");
    if (activity === "running") return 0;
    if (activity === "waiting" || (activity === "quiet" && waiting)) return 1;
    return activity === "quiet" ? 3 : 2;
}

function sortMissions(detail: ProjectDetail, now: number): Mission[] {
    const waits = new Set(detail.needs_you.map((item) => item.mission_id));
    return detail.missions
        .filter((mission) => mission.state === "open")
        .map((mission) => {
            const waiting = mission.needs_you > 0 || waits.has(mission.id);
            return { mission, waiting, rank: activityRank(mission, waiting, now), at: lastActivity(mission) };
        })
        .sort(
            (a, b) =>
                Number(b.waiting) - Number(a.waiting) ||
                a.rank - b.rank ||
                b.at - a.at ||
                b.mission.num - a.mission.num,
        )
        .map(({ mission }) => mission);
}

function milestoneAge(at: number, now: number): string {
    if (now - at >= weekMs) return `on ${dateTimeFormat("en-US", { dateStyle: "short" }).format(at)}`;
    const age = shortAge(at, now);
    return age === "now" ? "just now" : `${age} ago`;
}

function Missions({ detail, now, onOpenMission }: ProjectSectionsProps): React.ReactElement {
    const open = sortMissions(detail, now);
    const done = detail.missions.filter((mission) => mission.state === "closed");
    const row = (mission: Mission, status: string): React.ReactElement => (
        <button type="button" key={mission.id} onClick={() => onOpenMission(mission.num)}>
            <strong>{mission.name?.trim() || mission.title}</strong>
            <small>{status}</small>
        </button>
    );
    return (
        <>
            {open.length > 0 && (
                <section data-mission-state="open">
                    {open.map((mission) => {
                        const last = mission.last_milestone;
                        const fallback = last
                            ? `No status · last milestone ${milestoneAge(last.created_at, now)}: “${oneLine(last.title)}”`
                            : "No status yet";
                        return row(mission, oneLine(mission.status?.trim() ?? "") || fallback);
                    })}
                </section>
            )}
            {done.length > 0 && (
                <section data-mission-state="done">
                    <h2 className="mn_PjLabel">Done</h2>
                    {done.map((mission) => row(mission, oneLine(mission.close_summary?.trim() ?? "") || "Closed"))}
                </section>
            )}
            {!detail.missions.length && <p>No missions yet</p>}
        </>
    );
}

function fileMedia(file: ProjectFileRow): MediaItem | undefined {
    const contentType = file.content_type ?? undefined;
    const filename = file.name ?? undefined;
    const kind = mediaRenderKind(false, contentType, filename, true);
    if (kind !== "raster" && kind !== "svg" && kind !== "video") return;
    return {
        mediaId: file.blob_id,
        kind,
        fileKind: kind === "video" ? "video" : "image",
        isImageEvent: false,
        contentType,
        filename,
        caption: file.caption ?? undefined,
        size: file.size ?? undefined,
    };
}

function Files({ client, detail, now, thumbUrl, onOpenItem, loadingMore }: ProjectSectionsProps): React.ReactElement {
    const [failed, setFailed] = useState(false);
    const files = detail.files;
    const rows = files?.rows ?? [];
    const media = new Map(
        rows.flatMap((file) => {
            const item = fileMedia(file);
            return item ? [[item.mediaId, item] as const] : [];
        }),
    );
    const { value, viewer } = useMediaViewerState(client, [...media.values()]);
    const open = (file: ProjectFileRow, opener: HTMLButtonElement): void => {
        if (media.has(file.blob_id)) value.openViewer(file.blob_id, opener);
        else if ("item_num" in file.source) onOpenItem(file.source.item_num);
        else void client.focusMessage(file.source.convo_id, file.source.seq);
    };
    return (
        <>
            {rows.length ? (
                <div className="mn_PjFiles">
                    {rows.map((file) => (
                        <FileTile
                            key={fileRowId(file)}
                            file={file}
                            kind={media.get(file.blob_id)?.kind}
                            now={now}
                            thumbUrl={thumbUrl}
                            onOpen={open}
                        />
                    ))}
                </div>
            ) : (
                <p>No files yet</p>
            )}
            {failed && <p role="alert">Couldn’t load more files.</p>}
            {files?.next_before && (
                <button
                    type="button"
                    className="mn_TextButton"
                    disabled={loadingMore}
                    onClick={() => {
                        setFailed(false);
                        void client.loadMoreProjectActivity("files").catch(() => setFailed(true));
                    }}
                >
                    {loadingMore ? "Loading…" : failed ? "Retry" : "Load more files"}
                </button>
            )}
            {viewer}
        </>
    );
}

export function ProjectSections(props: ProjectSectionsProps): React.ReactElement {
    const { section, onBack } = props;
    return (
        <ProjectSectionFrame section={section} onBack={onBack}>
            {section === "history" ? (
                <History {...props} />
            ) : section === "missions" ? (
                <Missions {...props} />
            ) : (
                <Files {...props} />
            )}
            {props.retryStatus && <ErrorView retry={props.retryStatus} />}
        </ProjectSectionFrame>
    );
}
