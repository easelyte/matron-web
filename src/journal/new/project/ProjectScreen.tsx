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

import { useWindowAtMost, SHELL_PHONE_MAX } from "../shell/shell-layout";
import { ErrorView } from "../../error-view";
import { ScreenEmpty } from "../primitives/ScreenEmpty";
import React, { useMemo, useRef, useState } from "react";

import {
    SwapIcon,
    ChevronLeftIcon,
    CloseIcon,
    ConversationsIcon,
    FileEditIcon,
    FileIcon,
    KebabIcon,
    PlusCircleIcon,
    ProjectsIcon,
} from "../../icons";
import type {
    Mission,
    Project,
    ProjectDetail,
    ProjectFileRow,
    ProjectSection,
    TimelineProjectSummary,
} from "../../types";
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
    fileRowId,
    headlineText,
    missionParts,
    sessionsLine,
    SHOW_MORE_STEP,
    showsAboutFold,
    timeOfDay,
    type ActivityEvent,
} from "../../tracker/projectActivity";
import { mergeTargets } from "../../tracker/ProjectFiling";
import { DetailBack } from "../shell/BackHistory";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { Card, NeedRow, NeedsYouPill, shortAge } from "../page/parts";
import type { Feedback } from "../../feedback";
import { FeedbackToast, PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import { addableMissions, decisionWord, feedDot, missionDot, NEEDS_SHOWN } from "./model";
import "../legacy-palette.pcss";
import "./project.pcss";
import { FileTile } from "./FileTile";
import { ProjectSummary } from "./ProjectSummary";

export interface ProjectScreenProps {
    sharedWith?: React.ReactNode;
    summary?: TimelineProjectSummary;
    summaryStatus?: "loading" | "error";
    retrySummary?: () => void;
    onOpenSection?: (section: ProjectSection) => void;
    returnFocus?: ProjectSection;
    onShare?: () => void;
    detail: ProjectDetail;
    retryStatus?: () => void;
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
            <Sheet busy={busy} title="Add a mission" onClose={onDone} footer={cancel}>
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
                    confirmation
                    busy={busy}
                    title="Merge into…"
                    onClose={onDone}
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
            <Sheet confirmation busy={busy} title="Merge into…" onClose={onDone} footer={cancel}>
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
                confirmation
                busy={busy}
                title="Rename project"
                onClose={onDone}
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
            confirmation
            busy={busy}
            title="Close project"
            onClose={onDone}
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

function CompatibilityCards({
    detail,
    now,
    loadingMore = false,
    onOpenItem,
    onOpenMission,
    onLoadMore,
    onOpenFile,
    thumbUrl,
    sharedWith,
    folds,
}: ProjectScreenProps & { folds: React.ReactNode }): React.ReactElement {
    const { needs_you: needsYou } = detail;
    const [allNeeds, setAllNeeds] = useState(false);
    const [showClosed, setShowClosed] = useState(false);
    const [limit, setLimit] = useState<number | null>(FIRST_PAGE_LIMIT);
    const openMissions = detail.missions.filter((mission) => mission.state === "open");
    const closedMissions = detail.missions.filter((mission) => mission.state !== "open");
    const rows = activityRows(detail, limit);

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

    const needsShown = allNeeds ? needsYou : needsYou.slice(0, NEEDS_SHOWN);
    const needsCard = (
        <Card
            title="Needs you"
            count={needsYou.length || undefined}
            tone={needsYou.length ? "need" : undefined}
            className="mn_PjNeedsCard"
        >
            {needsYou.length === 0 ? <ScreenEmpty icon="okc">Nothing waiting.</ScreenEmpty> : null}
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
            count={
                [
                    openMissions.length ? `${openMissions.length} open` : "",
                    closedMissions.length ? `${closedMissions.length} closed` : "",
                ]
                    .filter(Boolean)
                    .join(" · ") || undefined
            }
            className="mn_PjMissionsCard"
        >
            {openMissions.length === 0 ? <ScreenEmpty icon="projects">No open missions.</ScreenEmpty> : null}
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
                <ScreenEmpty icon="clock">Nothing has happened on this project yet.</ScreenEmpty>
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
                                onOpenFile
                                    ? (row) => onOpenFile(row)
                                    : "item_num" in file.source
                                      ? () => onOpenItem((file.source as { item_num: number }).item_num)
                                      : undefined
                            }
                        />
                    ))}
                </div>
            </Card>
        ) : (
            <Card title="Files and images" className="mn_PjFilesCard">
                <ScreenEmpty icon="image">No files yet</ScreenEmpty>
            </Card>
        );

    return (
        <div className="mn_Cols">
            <div className="mn_Col">
                {needsCard}
                {latestCard}
            </div>
            <div className="mn_Col">
                {missionsCard}
                {filesCard}
                {sharedWith}
                {folds}
            </div>
        </div>
    );
}

export function ProjectScreen(props: ProjectScreenProps): React.ReactElement {
    const {
        detail,
        now,
        projects,
        missions,
        onBack,
        onOpenItem,
        thumbUrl,
        onAddMission,
        onRename,
        onMerge,
        onCloseProject,
        onAskCoordinator,
    } = props;
    const { project, needs_you: needsYou, sessions_by_box: boxes } = detail;
    const open = project.state === "open";
    const menuTrigger = useRef<HTMLButtonElement>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
    const [sheet, setSheet] = useState<SheetKind | null>(null);
    const [asked, setAsked] = useState<"no" | "asking" | "yes" | "failed">("no");
    const [feedback, setFeedback] = useState<Feedback>();
    const relative = (ms: number): string => formatRelativeTime(ms, now);

    const boxEntries = useMemo(
        () => Object.entries(boxes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
        [boxes],
    );
    const sessionCount = boxEntries.reduce((total, [, count]) => total + count, 0);
    const merges = mergeTargets(project, projects);

    const ask = async (): Promise<void> => {
        if (!onAskCoordinator || (asked !== "no" && asked !== "failed")) return;
        setAsked("asking");
        const ok = await onAskCoordinator();
        setAsked(ok ? "yes" : "failed");
        setFeedback({ message: ok ? "Asked the Coordinator." : "Couldn't reach the Coordinator.", failed: !ok });
    };

    const compatibility = !props.summary && !props.summaryStatus;
    const phone = useWindowAtMost(SHELL_PHONE_MAX) && window.innerWidth <= SHELL_PHONE_MAX;
    const menuItems: MenuItem[] = [
        ...(open
            ? ([
                  ...((!compatibility || phone) && onAddMission
                      ? [
                            {
                                label: compatibility ? "Add a mission" : "+ Mission",
                                icon: <PlusCircleIcon />,
                                onSelect: () => setSheet("add"),
                            },
                        ]
                      : []),
                  ...(onAskCoordinator
                      ? [
                            {
                                label:
                                    asked === "asking"
                                        ? "Asking…"
                                        : asked === "yes"
                                          ? "Asked the Coordinator"
                                          : "Ask the Coordinator about this",
                                icon: <ConversationsIcon />,
                                onSelect: () => void ask(),
                            },
                        ]
                      : []),
                  ...(onRename
                      ? [{ label: "Rename…", icon: <FileEditIcon />, onSelect: () => setSheet("rename") }]
                      : []),
                  ...(onMerge && merges.length > 0
                      ? [{ label: "Merge into…", icon: <SwapIcon />, onSelect: () => setSheet("merge") }]
                      : []),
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
              ] as MenuItem[])
            : []),
        ...(!compatibility && props.onShare ? [{ label: "Share…", onSelect: props.onShare }] : []),
    ];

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
            {boxEntries.length === 0 ? (
                <Card title="Sessions on it now">
                    <ScreenEmpty icon="convos">No sessions are working on it.</ScreenEmpty>
                </Card>
            ) : (
                <Fold title="Sessions on it now" count={String(sessionCount)} icon={<ProjectsIcon />}>
                    <p className="mn_PjBoxes">
                        {boxEntries.map(([box, count]) => (
                            <span key={box} className="mn_PjBox">
                                {box} <span className="mn_Num">{count}</span>
                            </span>
                        ))}
                    </p>
                </Fold>
            )}
            {(compatibility ? showsAboutFold(project) : project.body.trim()) ? (
                <Fold title="About this project" icon={<FileIcon />}>
                    <p className="mn_PjAbout">{project.body}</p>
                </Fold>
            ) : null}
        </div>
    );

    const actions =
        menuItems.length > 0 ? (
            <button
                type="button"
                className="mn_IconButton"
                ref={menuTrigger}
                aria-label="Project actions"
                aria-haspopup="menu"
                onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenuAt({ x: rect.left, y: rect.bottom });
                }}
            >
                <KebabIcon />
            </button>
        ) : null;
    return (
        <div className={`mn_PageHost mn_ProjectHost${compatibility ? "" : " mn_PjSummaryHost"}`}>
            <div className="mn_Page">
                <header className="mn_PageHead">
                    <DetailBack className="mn_Back" onClick={onBack}>
                        <ChevronLeftIcon aria-hidden="true" />
                        <span className="mn_Back_label">Projects</span>
                    </DetailBack>
                    {compatibility && open && !phone && onAddMission ? (
                        <PillButton
                            variant="outline"
                            className="mn_PillButton_quiet mn_PjAdd"
                            onClick={() => setSheet("add")}
                        >
                            + Mission
                        </PillButton>
                    ) : null}
                    {compatibility ? actions : null}
                    <TrackerHeadArrows />
                    {compatibility ? (
                        <>
                            <span className="mn_Break mn_Break_top" aria-hidden="true" />
                            <h1 className="mn_PageTitle">{project.title}</h1>
                            <NeedsYouPill count={needsYou.length} />
                            {open ? null : <span className="mn_StateTag">Closed</span>}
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
                            <span className="mn_Break mn_Break_mid" aria-hidden="true" />
                            <p className="mn_PjPulse mn_PjPulse_meta">{sessionsLine(detail, relative)}</p>
                        </>
                    ) : null}
                    {asked === "asking" ? (
                        <p className="mn_PjNote" role="status">
                            Asking…
                        </p>
                    ) : null}
                </header>
                {compatibility ? (
                    <>
                        <Card
                            title={project.status || props.retryStatus || !project.body.trim() ? "Status" : "About"}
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
                            {props.retryStatus ? (
                                <ErrorView retry={props.retryStatus} />
                            ) : project.status?.trim() || project.body.trim() ? (
                                <div className="mn_Prose mn_PjStatus">{headlineText(project)}</div>
                            ) : (
                                <ScreenEmpty icon="file">No status yet.</ScreenEmpty>
                            )}
                        </Card>
                        <CompatibilityCards {...props} folds={folds} />
                    </>
                ) : (
                    <>
                        {props.summary ? (
                            <ProjectSummary
                                summary={props.summary}
                                waits={needsYou}
                                actions={actions}
                                thumbUrl={thumbUrl}
                                onOpenItem={onOpenItem}
                                onOpenSection={props.onOpenSection}
                                returnFocus={props.returnFocus}
                            />
                        ) : (
                            <div className="mn_PjTitle">
                                <h1 className="mn_PageTitle">{project.title}</h1>
                                {actions}
                            </div>
                        )}
                        {props.summaryStatus === "loading" && !props.summary && (
                            <p role="status">Loading project summary…</p>
                        )}
                        {props.summaryStatus === "error" && props.retrySummary && (
                            <ErrorView retry={props.retrySummary} />
                        )}
                        {props.retryStatus && <ErrorView retry={props.retryStatus} />}
                        {props.sharedWith}
                        {folds}
                    </>
                )}
            </div>
            {feedback && <FeedbackToast feedback={feedback} onExpire={() => setFeedback(undefined)} />}
            {menuAt ? (
                <PopoverMenu
                    className="mn_Menu_wide"
                    at={menuAt}
                    label={`Project ${project.title}`}
                    items={menuItems}
                    onClose={(reason) => {
                        if (reason !== "outside") menuTrigger.current?.focus();
                        setMenuAt(null);
                    }}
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
