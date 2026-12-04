/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The project page in the new look. Presentational: it takes the project detail and reports taps;
 * ProjectMount wires it to the client.
 *
 * The head: the title with its needs-you pill, a pulse line (missions by activity) and a sessions
 * line, "+ Mission" and the "…" actions menu. Then the Status card, and the cards: Needs you
 * (three, then "Show all"), Missions, Latest by day, Files and images, and folds for Decisions,
 * Sessions on it now and About this project. Two columns once the page is wide enough (a container
 * query), else one column with Needs you first.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";

import { ChevronLeftIcon, CloseIcon, FileIcon, KebabIcon, ProjectsIcon } from "../../icons";
import type { Mission, Project, ProjectDetail, ProjectFileRow } from "../../types";
import { formatRelativeTime, oneLine, plural } from "../../tracker/format";
import {
    activityDays,
    activityHasMore,
    activityNote,
    activityRows,
    activityTitle,
    canOpen,
    decisionAt,
    FIRST_PAGE_LIMIT,
    fileName,
    fileRowId,
    headlineText,
    isImage,
    missionParts,
    sessionsLine,
    SHOW_MORE_STEP,
    showsAboutFold,
    timeOfDay,
    type ActivityEvent,
} from "../../tracker/projectActivity";
import { mergeTargets } from "../../tracker/ProjectFiling";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { Card, dismissUnlessBusy, NeedRow, NeedsYouPill, shortAge } from "../page/parts";
import { PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import { addableMissions, decisionWord, feedDot, fileBadge, missionDot, NEEDS_SHOWN } from "./model";
import "./project.pcss";

export interface ProjectScreenProps {
    detail: ProjectDetail;
    now: number;
    /** Every known project: the merge choices are its open ones. */
    projects?: Project[];
    /** Loaded missions: "+ Mission" offers the open ones in another project or none. */
    missions?: Mission[];
    missionsError?: string;
    onRetryMissions?: () => void;
    /** The Latest feed's next pages are in flight. */
    loadingMore?: boolean;
    onBack: () => void;
    onOpenMission: (num: number) => void;
    onOpenItem: (num: number) => void;
    /** "Show more" once every loaded row shows: fetch the next page of every kind that has one. */
    onLoadMore?: () => void;
    /** Opens a file from the Files card; a file viewer can take this over. */
    onOpenFile?: (file: ProjectFileRow) => void;
    /** An image file's thumbnail URL. Without it, every file shows its type only. */
    thumbUrl?: (blobId: string) => Promise<string>;
    /** Each resolves to why it did not, or null once done. Without one, its action is not offered. */
    onAddMission?: (missionId: string) => Promise<string | null>;
    onRename?: (title: string) => Promise<string | null>;
    onMerge?: (intoId: string) => Promise<string | null>;
    onCloseProject?: (summary: string) => Promise<string | null>;
    /** Resolves false when the request could not be sent. */
    onAskCoordinator?: () => Promise<boolean>;
}

type SheetKind = "add" | "rename" | "merge" | "close";

function Fold({
    title,
    count,
    icon,
    children,
}: {
    title: string;
    count?: string;
    icon: React.ReactNode;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <details className="mn_PjFold">
            <summary className="mn_PjFold_summary">
                <span className="mn_PjFold_icon" aria-hidden="true">
                    {icon}
                </span>
                <span className="mn_PjFold_title">{title}</span>
                <span className="mn_Spacer" />
                {count ? <span className="mn_PjFold_count">{count}</span> : null}
                <span className="mn_PjFold_chevron" aria-hidden="true" />
            </summary>
            <div className="mn_PjFold_body">{children}</div>
        </details>
    );
}

function MissionRow({
    mission,
    now,
    onOpen,
}: {
    mission: Mission;
    now: number;
    onOpen: (num: number) => void;
}): React.ReactElement {
    const status = mission.status?.trim() ? oneLine(mission.status) : null;
    const at = mission.last_activity_at ?? mission.status_updated_at ?? mission.updated_at;
    const chats = mission.conversations > 0 ? plural(mission.conversations, "chat") : null;
    return (
        <button
            type="button"
            className={`mn_PjMission${mission.state === "open" ? "" : " mn_PjMission_closed"}`}
            onClick={() => onOpen(mission.num)}
        >
            <span className="mn_PjMission_head">
                <span className={`mn_Dot mn_Dot_${missionDot(mission)}`} aria-hidden="true" />
                <span className="mn_Num">#{mission.num}</span>
                <NeedsYouPill count={mission.needs_you} />
                <span className="mn_Spacer" />
                <span className="mn_PjMission_age">{shortAge(at, now)}</span>
            </span>
            <span className="mn_PjMission_title">{mission.name?.trim() || mission.title}</span>
            <span className={`mn_PjMission_status${status ? "" : " mn_PjMission_status_empty"}`}>
                {status ?? "No status yet."}
            </span>
            {chats || mission.activity ? (
                <span className="mn_PjMission_sessions">
                    {[chats, mission.state === "open" ? mission.activity : null].filter(Boolean).join(" · ")}
                </span>
            ) : null}
        </button>
    );
}

const THUMBNAIL_CONCURRENCY = 3;
const thumbnailQueue: (() => Promise<void>)[] = [];
let activeThumbnails = 0;

function drainThumbnails(): void {
    while (activeThumbnails < THUMBNAIL_CONCURRENCY && thumbnailQueue.length) {
        const fetch = thumbnailQueue.shift()!;
        activeThumbnails++;
        void fetch().finally(() => {
            activeThumbnails--;
            drainThumbnails();
        });
    }
}

function FileTile({
    file,
    now,
    thumbUrl,
    onOpen,
}: {
    file: ProjectFileRow;
    now: number;
    thumbUrl?: (blobId: string) => Promise<string>;
    onOpen?: (file: ProjectFileRow) => void;
}): React.ReactElement {
    const [src, setSrc] = useState<string | null>(null);
    const tile = useRef<HTMLButtonElement>(null);
    const image = isImage(file);
    useEffect(() => {
        if (!image || !thumbUrl) return;
        let live = true;
        setSrc(null);
        let observer: IntersectionObserver | undefined;
        let queued = false;
        const load = (): void => {
            if (!live || queued) return;
            queued = true;
            observer?.disconnect();
            thumbnailQueue.push(async () => {
                if (!live) return;
                try {
                    const url = await thumbUrl(file.blob_id);
                    if (live) setSrc(url);
                } catch {
                    // Keep the file icon if the thumbnail cannot load.
                }
            });
            drainThumbnails();
        };
        if (typeof IntersectionObserver === "undefined") load();
        else if (tile.current) {
            observer = new IntersectionObserver(
                (entries) => {
                    if (entries.some((entry) => entry.isIntersecting)) load();
                },
                { rootMargin: "200px" },
            );
            observer.observe(tile.current);
        }
        return () => {
            live = false;
            observer?.disconnect();
        };
    }, [image, thumbUrl, file.blob_id]);
    const origin = [file.mission_num != null ? `#${file.mission_num}` : "chat", shortAge(file.posted_at, now)]
        .filter(Boolean)
        .join(" · ");
    return (
        <button
            type="button"
            ref={tile}
            className="mn_PjFile"
            disabled={!onOpen}
            title={fileName(file)}
            onClick={() => onOpen?.(file)}
        >
            <span className="mn_PjFile_thumb">
                {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <FileIcon aria-hidden="true" />}
            </span>
            <span className="mn_PjFile_caption">
                <span className="mn_PjFile_meta">
                    <span className="mn_PjFile_badge">{fileBadge(file)}</span>
                    <span className="mn_PjFile_origin">{origin}</span>
                </span>
                <span className="mn_PjFile_name">{fileName(file)}</span>
            </span>
        </button>
    );
}

function ActionSheet({
    kind,
    project,
    detail,
    missions,
    projects,
    props,
    onDone,
}: {
    kind: SheetKind;
    project: Project;
    detail: ProjectDetail;
    missions?: Mission[];
    projects?: Project[];
    props: ProjectScreenProps;
    onDone: () => void;
}): React.ReactElement {
    const [text, setText] = useState(kind === "rename" ? project.title : "");
    const [target, setTarget] = useState<Project | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = async (action: () => Promise<string | null>): Promise<void> => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const failure = await action();
        setBusy(false);
        if (failure) setError(failure);
        else onDone();
    };
    const dismiss = dismissUnlessBusy(busy, onDone);
    const cancel = (
        <PillButton variant="outline" onClick={onDone} disabled={busy}>
            Cancel
        </PillButton>
    );
    const errorLine = error ? (
        <p className="mn_SheetError" role="alert">
            {error}
        </p>
    ) : null;
    const choice = (key: string, label: React.ReactNode, act: () => void): React.ReactElement => (
        <button key={key} type="button" className="mn_Choice" disabled={busy} onClick={act}>
            <ProjectsIcon className="mn_Choice_icon" aria-hidden="true" />
            <span className="mn_Choice_title">{label}</span>
        </button>
    );

    if (kind === "add" && props.onAddMission) {
        const add = props.onAddMission;
        const choices = addableMissions(missions ?? [], detail);
        return (
            <Sheet title="Add a mission" onClose={dismiss} footer={cancel}>
                <div className="mn_Choices" role="list" aria-label="Missions">
                    {props.missionsError && missions === undefined ? (
                        <>
                            <p className="mn_SheetError" role="alert">
                                {props.missionsError}
                            </p>
                            {props.onRetryMissions ? (
                                <PillButton variant="outline" onClick={props.onRetryMissions} disabled={busy}>
                                    Try again
                                </PillButton>
                            ) : null}
                        </>
                    ) : missions === undefined ? (
                        <p className="mn_Empty">Loading…</p>
                    ) : choices.length === 0 ? (
                        <p className="mn_Empty">No open mission outside this project.</p>
                    ) : (
                        choices.map((mission) =>
                            choice(
                                mission.id,
                                <>
                                    <span className="mn_Num">#{mission.num}</span> {mission.title}
                                </>,
                                () => void run(() => add(mission.id)),
                            ),
                        )
                    )}
                </div>
                {errorLine}
            </Sheet>
        );
    }
    if (kind === "merge" && props.onMerge) {
        const merge = props.onMerge;
        if (target) {
            return (
                <Sheet
                    title="Merge into…"
                    onClose={dismiss}
                    footer={
                        <>
                            <PillButton
                                variant="outline"
                                disabled={busy}
                                onClick={() => {
                                    setTarget(null);
                                    setError(null);
                                }}
                            >
                                Back
                            </PillButton>
                            <PillButton
                                className="mn_PillButton_danger"
                                disabled={busy}
                                onClick={() => void run(() => merge(target.id))}
                            >
                                {busy ? "Merging…" : "Merge"}
                            </PillButton>
                        </>
                    }
                >
                    <p className="mn_SheetText">
                        Merge “{project.title}” into “{target.title}”? Its missions move and {project.title} closes.
                    </p>
                    {errorLine}
                </Sheet>
            );
        }
        return (
            <Sheet title="Merge into…" onClose={dismiss} footer={cancel}>
                <p className="mn_SheetText">Its missions move there, and this project closes.</p>
                <div className="mn_Choices" role="list" aria-label="Projects">
                    {mergeTargets(project, projects).map((target) =>
                        choice(target.id, target.title, () => setTarget(target)),
                    )}
                </div>
                {errorLine}
            </Sheet>
        );
    }
    if (kind === "rename" && props.onRename) {
        const rename = props.onRename;
        return (
            <Sheet
                title="Rename project"
                onClose={dismiss}
                footer={
                    <>
                        {cancel}
                        <PillButton
                            disabled={busy || !text.trim() || text.trim() === project.title}
                            onClick={() => void run(() => rename(text))}
                        >
                            Rename
                        </PillButton>
                    </>
                }
            >
                <label className="mn_Field">
                    <span className="mn_Field_label">Name</span>
                    <input
                        className="mn_Field_input mn_Field_input_line"
                        value={text}
                        disabled={busy}
                        onChange={(event) => setText(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && text.trim() && text.trim() !== project.title)
                                void run(() => rename(text));
                        }}
                    />
                </label>
                {errorLine}
            </Sheet>
        );
    }
    const close = props.onCloseProject!;
    return (
        <Sheet
            title="Close project"
            onClose={dismiss}
            footer={
                <>
                    {cancel}
                    <PillButton
                        className="mn_PillButton_danger"
                        disabled={busy}
                        onClick={() => void run(() => close(text))}
                    >
                        {busy ? "Closing…" : "Close project"}
                    </PillButton>
                </>
            }
        >
            <p className="mn_SheetText">Close “{project.title}”? Its missions stay as they are.</p>
            <label className="mn_Field">
                <span className="mn_Field_label">Summary (optional)</span>
                <textarea
                    className="mn_Field_input"
                    placeholder="How it went"
                    value={text}
                    disabled={busy}
                    onChange={(event) => setText(event.target.value)}
                />
            </label>
            {errorLine}
        </Sheet>
    );
}

export function ProjectScreen(props: ProjectScreenProps): React.ReactElement {
    const {
        detail,
        now,
        projects,
        missions,
        loadingMore = false,
        onBack,
        onOpenMission,
        onOpenItem,
        onLoadMore,
        onOpenFile,
        thumbUrl,
        onAddMission,
        onRename,
        onMerge,
        onCloseProject,
        onAskCoordinator,
    } = props;
    const { project, needs_you: needsYou, sessions_by_box: boxes } = detail;
    const open = project.state === "open";
    const [allNeeds, setAllNeeds] = useState(false);
    const [showClosed, setShowClosed] = useState(false);
    const [limit, setLimit] = useState<number | null>(FIRST_PAGE_LIMIT);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
    const [sheet, setSheet] = useState<SheetKind | null>(null);
    const [asked, setAsked] = useState<"no" | "asking" | "yes" | "failed">("no");
    const [showAsked, setShowAsked] = useState(false);
    useEffect(() => {
        if (asked !== "yes") return;
        setShowAsked(true);
        const timer = setTimeout(() => setShowAsked(false), 4000);
        return () => clearTimeout(timer);
    }, [asked]);
    const relative = (ms: number): string => formatRelativeTime(ms, now);

    const openMissions = detail.missions.filter((mission) => mission.state === "open");
    const closedMissions = detail.missions.filter((mission) => mission.state !== "open");
    const boxEntries = useMemo(
        () => Object.entries(boxes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
        [boxes],
    );
    const sessionCount = boxEntries.reduce((total, [, count]) => total + count, 0);
    const rows = activityRows(detail, limit);
    const merges = mergeTargets(project, projects);

    const showMore = (): void => {
        const loaded = activityRows(detail, null).length;
        if (rows.length < loaded) setLimit(rows.length + SHOW_MORE_STEP);
        else {
            setLimit(null);
            onLoadMore?.();
        }
    };

    const openEvent = (event: ActivityEvent): void => {
        switch (event.kind) {
            case "milestone":
                if (event.missionNum != null) onOpenMission(event.missionNum);
                return;
            case "decision":
                onOpenItem(event.decision.num);
                return;
            case "file":
                if (onOpenFile) onOpenFile(event.file);
                else if ("item_num" in event.file.source) onOpenItem(event.file.source.item_num);
                return;
            case "item":
                onOpenItem(event.item.num);
        }
    };

    const ask = async (): Promise<void> => {
        if (!onAskCoordinator || (asked !== "no" && asked !== "failed")) return;
        setAsked("asking");
        setAsked((await onAskCoordinator()) ? "yes" : "failed");
    };

    const menuItems: MenuItem[] = open
        ? [
              ...(onAddMission ? [{ label: "Add a mission", onSelect: () => setSheet("add") }] : []),
              ...(onAskCoordinator
                  ? [
                        {
                            label:
                                asked === "asking"
                                    ? "Asking…"
                                    : asked === "yes"
                                      ? "Asked the Coordinator"
                                      : "Ask the Coordinator about this",
                            onSelect: () => void ask(),
                        },
                    ]
                  : []),
              ...(onRename ? [{ label: "Rename…", onSelect: () => setSheet("rename") }] : []),
              ...(onMerge && merges.length > 0 ? [{ label: "Merge into…", onSelect: () => setSheet("merge") }] : []),
              ...(onCloseProject
                  ? [
                        {
                            label: "Close project…",
                            destructive: true,
                            separated: true,
                            icon: <CloseIcon />,
                            onSelect: () => setSheet("close"),
                        },
                    ]
                  : []),
          ]
        : [];

    const needsShown = allNeeds ? needsYou : needsYou.slice(0, NEEDS_SHOWN);
    const needsCard = (
        <Card title="Needs you" count={needsYou.length} tone="need" className="mn_PjNeedsCard">
            {needsYou.length === 0 ? <p className="mn_Empty">Nothing waiting.</p> : null}
            {needsShown.map((item) => (
                <NeedRow key={item.id} item={item} now={now} onOpen={onOpenItem} />
            ))}
            {needsYou.length > NEEDS_SHOWN ? (
                <button type="button" className="mn_TextButton" onClick={() => setAllNeeds((value) => !value)}>
                    {allNeeds ? "Show fewer" : `Show all ${needsYou.length}`}
                </button>
            ) : null}
        </Card>
    );

    const missionsCard = (
        <Card
            title="Missions"
            count={`${openMissions.length} open${closedMissions.length ? ` · ${closedMissions.length} closed` : ""}`}
            className="mn_PjMissionsCard"
        >
            {openMissions.length === 0 ? <p className="mn_Empty">No open missions.</p> : null}
            {openMissions.map((mission) => (
                <MissionRow key={mission.id} mission={mission} now={now} onOpen={onOpenMission} />
            ))}
            {closedMissions.length > 0 ? (
                <>
                    <button
                        type="button"
                        className="mn_TextButton mn_PjClosedToggle"
                        aria-expanded={showClosed}
                        onClick={() => setShowClosed((value) => !value)}
                    >
                        {showClosed ? "Hide closed" : `Closed (${closedMissions.length})`}
                    </button>
                    {showClosed
                        ? closedMissions.map((mission) => (
                              <MissionRow key={mission.id} mission={mission} now={now} onOpen={onOpenMission} />
                          ))
                        : null}
                </>
            ) : null}
        </Card>
    );

    const latestCard = (
        <Card title="Latest" className="mn_PjLatestCard">
            {rows.length === 0 && !loadingMore ? (
                <p className="mn_Empty">Nothing has happened on this project yet.</p>
            ) : null}
            {activityDays(rows, now).map((day) => (
                <div key={day.key} className="mn_PjDay">
                    <h3 className="mn_Section">{day.label}</h3>
                    {day.events.map((event) => {
                        const note = activityNote(event);
                        const body = (
                            <>
                                <span className={`mn_PjFeed_dot mn_PjFeed_dot_${feedDot(event)}`} aria-hidden="true" />
                                <span className="mn_PjFeed_main">
                                    <span className="mn_PjFeed_title">{activityTitle(event)}</span>
                                    {note ? <span className="mn_PjFeed_note">{note}</span> : null}
                                </span>
                                <span className="mn_PjFeed_right">
                                    {event.missionNum != null ? (
                                        <span className="mn_Num">#{event.missionNum}</span>
                                    ) : null}
                                    <span className="mn_PjFeed_time">{timeOfDay(event.at)}</span>
                                </span>
                            </>
                        );
                        return canOpen(event) ? (
                            <button key={event.id} type="button" className="mn_PjFeed" onClick={() => openEvent(event)}>
                                {body}
                            </button>
                        ) : (
                            <div key={event.id} className="mn_PjFeed">
                                {body}
                            </div>
                        );
                    })}
                </div>
            ))}
            {activityHasMore(detail, limit) ? (
                <button type="button" className="mn_TextButton" onClick={showMore} disabled={loadingMore}>
                    {loadingMore ? "Loading…" : "Show more"}
                </button>
            ) : null}
        </Card>
    );

    const files = detail.files;
    const filesCard =
        files && files.rows.length > 0 ? (
            <Card title="Files and images" count={files.total} className="mn_PjFilesCard">
                <div className="mn_PjFiles">
                    {files.rows.map((file) => (
                        <FileTile
                            key={fileRowId(file)}
                            file={file}
                            now={now}
                            thumbUrl={thumbUrl}
                            onOpen={
                                onOpenFile ??
                                ("item_num" in file.source
                                    ? () => onOpenItem((file.source as { item_num: number }).item_num)
                                    : undefined)
                            }
                        />
                    ))}
                </div>
            </Card>
        ) : null;

    const decisions = detail.decisions;
    const folds = (
        <div className="mn_PjFolds">
            {decisions && decisions.rows.length > 0 ? (
                <Fold title="Decisions" count={String(decisions.total)} icon={<ProjectsIcon />}>
                    {decisions.rows.map((decision) => (
                        <button
                            key={decision.id}
                            type="button"
                            className="mn_MiniRow"
                            onClick={() => onOpenItem(decision.num)}
                        >
                            <span className="mn_MiniRow_text">
                                <span className="mn_Num">#{decision.num}</span> {decision.title}
                            </span>
                            <span className="mn_MiniRow_status">
                                {decisionWord(decision)} · {shortAge(decisionAt(decision), now)}
                            </span>
                        </button>
                    ))}
                </Fold>
            ) : null}
            <Fold title="Sessions on it now" count={String(sessionCount)} icon={<ProjectsIcon />}>
                {boxEntries.length === 0 ? (
                    <p className="mn_Empty">No sessions are working on it.</p>
                ) : (
                    <p className="mn_PjBoxes">
                        {boxEntries.map(([box, count]) => (
                            <span key={box} className="mn_PjBox">
                                {box} <span className="mn_Num">{count}</span>
                            </span>
                        ))}
                    </p>
                )}
            </Fold>
            {showsAboutFold(project) ? (
                <Fold title="About this project" icon={<FileIcon />}>
                    <p className="mn_PjAbout">{project.body}</p>
                </Fold>
            ) : null}
        </div>
    );

    return (
        <div className="mn_PageHost mn_ProjectHost">
            <div className="mn_Page">
                <div className="mn_PageTop">
                    <button type="button" className="mn_Back" onClick={onBack}>
                        <ChevronLeftIcon aria-hidden="true" />
                        Projects
                    </button>
                    <span className="mn_Spacer" />
                    {open && onAddMission ? (
                        <PillButton variant="outline" className="mn_PillButton_quiet" onClick={() => setSheet("add")}>
                            + Mission
                        </PillButton>
                    ) : null}
                    {menuItems.length > 0 ? (
                        <button
                            type="button"
                            className="mn_IconButton"
                            aria-label="Project actions"
                            aria-haspopup="menu"
                            onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setMenuAt({ x: rect.left, y: rect.bottom });
                            }}
                        >
                            <KebabIcon />
                        </button>
                    ) : null}
                    <TrackerHeadArrows />
                </div>
                <header className="mn_PageHead">
                    <div className="mn_PageTitleRow">
                        <h1 className="mn_PageTitle">{project.title}</h1>
                        <NeedsYouPill count={needsYou.length} />
                        {open ? null : <span className="mn_StateTag">Closed</span>}
                    </div>
                    <p className="mn_PjPulse">
                        {missionParts(project.missions).map((part) => (
                            <span key={part.text} className="mn_PjPulse_part">
                                {part.activity ? (
                                    <span
                                        className={`mn_Dot mn_Dot_${missionDot({ activity: part.activity })}`}
                                        aria-hidden="true"
                                    />
                                ) : null}
                                {part.text}
                            </span>
                        ))}
                    </p>
                    <p className="mn_PjPulse mn_PjPulse_meta">{sessionsLine(detail, relative)}</p>
                    {asked === "asking" ? (
                        <p className="mn_PjNote" role="status">
                            Asking…
                        </p>
                    ) : asked === "yes" && showAsked ? (
                        <p className="mn_PjNote" role="status">
                            Asked the Coordinator.
                        </p>
                    ) : asked === "failed" ? (
                        <p className="mn_SheetError" role="alert">
                            Couldn't reach the Coordinator.
                        </p>
                    ) : null}
                </header>
                <Card
                    title={project.status ? "Status" : "About"}
                    trailing={
                        project.status && project.status_updated_at ? (
                            <span className="mn_Card_by">
                                Updated {relative(project.status_updated_at)} by{" "}
                                {project.status_by === "user" ? "you" : "an agent"}
                            </span>
                        ) : undefined
                    }
                    className="mn_StatusCard"
                >
                    <div className="mn_Prose mn_PjStatus">{headlineText(project)}</div>
                </Card>
                <div className="mn_Cols">
                    <div className="mn_Col">
                        {needsCard}
                        {latestCard}
                    </div>
                    <div className="mn_Col">
                        {missionsCard}
                        {filesCard}
                        {folds}
                    </div>
                </div>
            </div>
            {menuAt ? (
                <PopoverMenu
                    at={menuAt}
                    label={`Project ${project.title}`}
                    items={menuItems}
                    onClose={() => setMenuAt(null)}
                />
            ) : null}
            {sheet ? (
                <ActionSheet
                    kind={sheet}
                    project={project}
                    detail={detail}
                    missions={missions}
                    projects={projects}
                    props={props}
                    onDone={() => setSheet(null)}
                />
            ) : null}
        </div>
    );
}
