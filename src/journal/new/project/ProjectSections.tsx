/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useEffect, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { ChevronRightIcon } from "../../icons";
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
}

const weekMs = 7 * 86_400_000;
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long" });
const historyCache = new WeakMap<
    MatronJournalClient,
    { session?: Session; id: string; page: TimelineProjectHistoryPage }
>();

function History({ client, session, detail, thumbUrl, now }: ProjectSectionsProps): React.ReactElement {
    const id = detail.project.id;
    const [page, setPage] = useState(() => {
        const saved = historyCache.get(client);
        return saved?.session === session && saved?.id === id ? saved.page : undefined;
    });
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const active = useRef(false);
    const pending = useRef<Promise<TimelineProjectHistoryPage> | undefined>(undefined);
    const more = useRef<HTMLButtonElement>(null);
    const cursor = page?.next_before;
    const load = useCallback(() => {
        if (pending.current || cursor === null) return;
        setLoading(true);
        setFailed(false);
        const request = client.fetchTimelineProjectHistory(id, cursor);
        pending.current = request;
        void request
            .then(
                (next) => {
                    if (!active.current || pending.current !== request || client.getSnapshot().session !== session)
                        return;
                    const weeks = [...(page?.weeks ?? [])];
                    const seen = new Set(weeks.map((week) => week.week));
                    for (const week of next.weeks) {
                        if (seen.has(week.week)) continue;
                        seen.add(week.week);
                        weeks.push(week);
                    }
                    const result = { weeks, next_before: next.next_before === cursor ? null : next.next_before };
                    historyCache.set(client, { id, session, page: result });
                    setPage(result);
                },
                () => {
                    if (active.current && pending.current === request) setFailed(true);
                },
            )
            .finally(() => {
                if (pending.current !== request) return;
                pending.current = undefined;
                if (active.current) setLoading(false);
            });
    }, [client, session, id, cursor, page]);

    useEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
            pending.current = undefined;
        };
    }, []);
    useEffect(() => {
        if (!page && !failed && !loading) load();
    }, [page, failed, loading, load]);
    useEffect(() => {
        if (!page || !cursor || failed || loading || !more.current || typeof IntersectionObserver === "undefined")
            return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) load();
            },
            { rootMargin: "200px" },
        );
        observer.observe(more.current);
        return () => observer.disconnect();
    }, [page, cursor, failed, loading, load]);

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
                    {week.card?.media && <ProjectPicture media={week.card.media} mediaUrl={thumbUrl} />}
                    {week.card?.sentence?.trim() && <p>{week.card.sentence.trim()}</p>}
                    <div className="mn_PjRows">
                        {week.milestones.map((milestone) => (
                            <button
                                type="button"
                                className="mn_PjRow"
                                key={milestone.id}
                                onClick={() => void client.focusMessage(milestone.convo_id, milestone.seq)}
                            >
                                <span className="mn_PjRowTitle">{milestone.title}</span>
                                <span className="mn_PjCount">{weekday.format(milestone.created_at)}</span>
                                <ChevronRightIcon aria-hidden="true" />
                            </button>
                        ))}
                        {week.more_milestones > 0 && <p className="mn_PjMore">{week.more_milestones} more</p>}
                    </div>
                </section>
            ))}
            {page?.weeks.length === 0 && <p>No weeks yet</p>}
            {failed && <p role="alert">Couldn’t load project history.</p>}
            {(cursor || failed) && (
                <button ref={more} type="button" className="mn_TextButton" onClick={load} disabled={loading}>
                    {loading ? "Loading…" : failed ? "Retry" : "Load earlier weeks"}
                </button>
            )}
            {!page && !failed && <p role="status">Loading history…</p>}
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

function Missions({ detail, now, onOpenMission }: ProjectSectionsProps): React.ReactElement {
    const open = sortMissions(detail, now);
    const done = detail.missions.filter((mission) => mission.state === "closed");
    const row = (mission: Mission, status: string): React.ReactElement => (
        <button type="button" className="mn_PjRow" key={mission.id} onClick={() => onOpenMission(mission.num)}>
            <span className="mn_PjRowTitle">
                {mission.name?.trim() || mission.title}
                <span className="mn_PjCount">{status}</span>
            </span>
            <ChevronRightIcon aria-hidden="true" />
        </button>
    );
    return (
        <>
            <div className="mn_PjRows">
                {open.map((mission) =>
                    row(
                        mission,
                        oneLine(mission.status?.trim() ?? "") ||
                            (mission.last_milestone
                                ? `No status · last milestone ${shortAge(mission.last_milestone.created_at, now)}: “${mission.last_milestone.title}”`
                                : "No status yet"),
                    ),
                )}
            </div>
            {done.length > 0 && (
                <section>
                    <h2 className="mn_PjLabel">Done</h2>
                    <div className="mn_PjRows">
                        {done.map((mission) => row(mission, oneLine(mission.close_summary?.trim() ?? "") || "Closed"))}
                    </div>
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
                <div className="mn_PjFiles mn_PjSectionFiles">
                    {rows.map((file) => (
                        <FileTile key={fileRowId(file)} file={file} now={now} thumbUrl={thumbUrl} onOpen={open} />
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
        </ProjectSectionFrame>
    );
}
