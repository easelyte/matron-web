/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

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
    PersonCheckIcon,
    PlusCircleIcon,
    ProjectsIcon,
} from "../../icons";
import type { Mission, Project, ProjectDetail, ProjectSection, TimelineProjectSummary } from "../../types";
import { decisionAt } from "../../tracker/projectActivity";
import { mergeTargets } from "../../tracker/ProjectFiling";
import { DetailBack } from "../shell/BackHistory";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { Card, shortAge } from "../page/parts";
import type { DeferredStatus } from "../../lazy";
import type { Feedback } from "../../feedback";
import { FeedbackToast, PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import { addableMissions, decisionWord } from "./model";
import "../legacy-palette.pcss";
import "./project.pcss";
import { ProjectSummary } from "./ProjectSummary";

export interface ProjectScreenProps {
    sharedWith?: React.ReactNode;
    summary?: TimelineProjectSummary;
    summaryStatus?: "loading" | "error";
    retrySummary?: () => void;
    onOpenSection?: (section: ProjectSection) => void;
    returnFocus?: ProjectSection;
    onTransfer?: () => void;
    transferStatus?: DeferredStatus;
    loadingMore?: boolean;
    onLoadMoreDecisions?: () => Promise<void>;
    detail: ProjectDetail;
    retryStatus?: () => void;
    now: number;
    /** Every known project: the merge choices are its open ones. */
    projects?: Project[];
    /** Loaded missions: "+ Mission" offers the open ones in another project or none. */
    missions?: Mission[];
    missionsError?: string;
    onRetryMissions?: () => void;
    onBack: () => void;
    onOpenItem: (num: number) => void;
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

    const menuItems: MenuItem[] = [
        ...(open
            ? ([
                  ...(onAddMission
                      ? [
                            {
                                label: "Add a mission",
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
        ...(props.onTransfer
            ? [{ label: "Transfer ownership", icon: <PersonCheckIcon />, onSelect: props.onTransfer }]
            : []),
    ];

    const [decisionsFailed, setDecisionsFailed] = useState(false);
    const decisions = detail.decisions;
    const folds = (
        <div className="mn_PjFolds">
            {decisions && (decisions.rows.length > 0 || decisions.next_before) ? (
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
                    {decisionsFailed && decisions.next_before && <p role="alert">Couldn’t load more decisions.</p>}
                    {decisions.next_before && props.onLoadMoreDecisions && (
                        <button
                            type="button"
                            className="mn_TextButton"
                            disabled={props.loadingMore}
                            onClick={() => {
                                setDecisionsFailed(false);
                                void props.onLoadMoreDecisions?.().catch(() => setDecisionsFailed(true));
                            }}
                        >
                            {props.loadingMore ? "Loading…" : decisionsFailed ? "Retry" : "Load more decisions"}
                        </button>
                    )}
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
            {project.body.trim() ? (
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
                aria-expanded={menuAt !== null}
                onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenuAt({ x: rect.left, y: rect.bottom });
                }}
            >
                <KebabIcon />
            </button>
        ) : null;
    return (
        <div className="mn_PageHost mn_ProjectHost mn_PjSummaryHost">
            <div className="mn_Page">
                <header className="mn_PageHead">
                    <DetailBack className="mn_Back" onClick={onBack}>
                        <ChevronLeftIcon aria-hidden="true" />
                        <span className="mn_Back_label">Projects</span>
                    </DetailBack>
                    <TrackerHeadArrows />
                    {asked === "asking" && (
                        <p className="mn_PjNote" role="status">
                            Asking…
                        </p>
                    )}
                    {props.transferStatus === "loading" && (
                        <p className="mn_PjNote" role="status">
                            Loading sharing…
                        </p>
                    )}
                    {props.transferStatus === "failed" && (
                        <p className="mn_PjNote" role="alert">
                            Unable to load sharing.
                        </p>
                    )}
                </header>
                <div className="mn_PjBody" data-project-view="summary">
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
                    {props.summaryStatus === "error" && props.retrySummary && <ErrorView retry={props.retrySummary} />}
                    {props.retryStatus && <ErrorView retry={props.retryStatus} />}
                    {props.sharedWith}
                    {folds}
                </div>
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
