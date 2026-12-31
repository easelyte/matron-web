/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { ErrorView } from "../../error-view";
import React, { useEffect, useRef, useState } from "react";

import {
    SwapIcon,
    ChevronLeftIcon,
    CloseIcon,
    ConversationsIcon,
    FileEditIcon,
    KebabIcon,
    PersonCheckIcon,
    PromptPeopleGlyph,
    PlusCircleIcon,
    ProjectsIcon,
} from "../../icons";
import type {
    FilingShare,
    Mission,
    Project,
    ProjectLook,
    ProjectRecipient,
    ProjectSection,
    TimelineProjectSummary,
} from "../../types";
import { mergeTargets } from "../../tracker/ProjectFiling";
import { DetailBack } from "../shell/BackHistory";
import { TrackerHeadArrows } from "../shell/HistoryArrows";
import { deferred, type DeferredStatus } from "../../lazy";
import type { Feedback } from "../../feedback";
import { FactsSheet, type SaveFacts } from "../page/FactsSheet";
import { FeedbackToast, PillButton, PopoverMenu, Sheet, type MenuItem } from "../primitives/primitives";
import { filingNotice, filingShare } from "../sharing/filing";
import { FilingWarning } from "../sharing/FilingWarning";
import { addableMissions } from "./model";
import "../legacy-palette.pcss";
import "./project.pcss";
import { ProjectSummary, type ProjectSummaryProps } from "./ProjectSummary";

const ProjectLookFields = deferred(
    () => import("./ProjectLookFields").then((module) => module.ProjectLookFields),
    (_props, failed, retry) => (failed ? <ErrorView retry={retry} /> : null),
    false,
);

export interface ProjectScreenProps extends Omit<
    ProjectSummaryProps,
    "panel" | "setPanel" | "sharing" | "next" | "addMission" | "editStatus"
> {
    sharedWith?: React.ReactNode;
    summary?: Pick<TimelineProjectSummary, "next">;
    returnFocus?: ProjectSection;
    onTransfer?: () => void;
    onShare?: () => void;
    missionChats?: { id: string; title: string; kept_out?: boolean }[];
    onRefreshProjects?: () => void;
    onCreateMission?: (title: string, chat: string, key: string, share?: FilingShare) => Promise<string | null>;
    transferStatus?: DeferredStatus;
    retryStatus?: () => void;
    /** Every known project: the merge choices are its open ones. */
    projects?: Project[];
    /** Loaded missions: "+ Mission" offers the open ones in another project or none. */
    missions?: Mission[];
    missionsError?: string;
    onRetryMissions?: () => void;
    onBack: () => void;
    /** Each resolves to why it did not, or null once done. Without one, its action is not offered. */
    onAddMission?: (missionId: string, share?: FilingShare) => Promise<string | null>;
    onEditFacts?: SaveFacts;
    onEditStatus?: (status: string) => Promise<string | null>;
    /** `look` only when it changed. */
    /** With only the fields changed since the sheet opened. */
    onRename?: (change: ProjectLook & { title?: string }) => Promise<string | null>;
    /** The journal keeps an emoji and a colour for a project. */
    looks?: boolean;
    onMerge?: (intoId: string, confirmShared?: boolean, share?: FilingShare) => Promise<string | null>;
    onCloseProject?: (summary: string) => Promise<string | null>;
    /** Resolves false when the request could not be sent. */
    onAskCoordinator?: () => Promise<boolean>;
}

type SheetKind = "add" | "new" | "rename" | "merge" | "close" | "status";

function ActionSheet({
    kind,
    project,
    detail,
    missions,
    projects,
    props,
    onNew,
    onDone,
}: {
    kind: SheetKind;
    project: Project;
    detail: ProjectScreenProps["detail"];
    missions?: Mission[];
    projects?: Project[];
    props: ProjectScreenProps;
    onNew: () => void;
    onDone: () => void;
}): React.ReactElement | null {
    const [text, setText] = useState(
        kind === "rename" ? project.title : kind === "status" ? (project.status ?? "") : "",
    );
    const liveStatus = project.status ?? "";
    const statusAt = project.status_updated_at;
    const [statusBase, setStatusBase] = useState({ text: liveStatus, at: statusAt });
    // What the project had when the sheet opened: a save sends only the parts changed here.
    const [was] = useState(() => ({
        title: project.title,
        emoji: project.emoji ?? "",
        colour: project.colour ?? null,
    }));
    const [look, setLook] = useState<Required<ProjectLook>>({ emoji: was.emoji, colour: was.colour });
    const [chat, setChat] = useState("");
    const request = useRef<{ title: string; chat: string; key: string } | undefined>(undefined);
    const [target, setTarget] = useState<Project | null>(null);
    const [missionId, setMissionId] = useState<string>();
    const [conflict, setConflict] = useState<ProjectRecipient[]>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = async (action: () => Promise<string | null>): Promise<void> => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const failure = await action();
        setBusy(false);
        if (failure === null) onDone();
        else setError(failure);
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
    const choice = (key: string, label: React.ReactNode, act: () => void, pressed?: boolean): React.ReactElement => (
        <button
            key={key}
            type="button"
            className={pressed === undefined ? "mn_Choice" : "mn_Choice mn_MissionChoice"}
            aria-pressed={pressed}
            disabled={busy}
            onClick={act}
        >
            <ProjectsIcon className="mn_Choice_icon" aria-hidden="true" />
            <span className="mn_Choice_title">{label}</span>
        </button>
    );

    const recipients = project.shared_with?.map(({ name }) => name).join(", ");
    if (kind === "new") {
        const create = props.onCreateMission;
        if (!create) return null;
        const rows = conflict ?? project.shared_with;
        // Once the server has disagreed, its list stands over what this app knows of the chat's box.
        const origin = conflict ? undefined : props.missionChats?.find((row) => row.id === chat);
        const notice = chat ? filingNotice(rows, origin, !!conflict) : undefined;
        return (
            <Sheet
                busy={busy}
                title="New mission"
                className="mn_NewProjectMission"
                onClose={onDone}
                footer={
                    <>
                        {cancel}
                        <PillButton
                            disabled={busy || !chat || !text.trim()}
                            onClick={() => {
                                const title = text.trim();
                                if (request.current?.title !== title || request.current.chat !== chat)
                                    request.current = { title, chat, key: crypto.randomUUID() };
                                const { key } = request.current;
                                void run(() => create(title, chat, key, filingShare(rows, setConflict, origin)));
                            }}
                        >
                            Create mission
                        </PillButton>
                    </>
                }
            >
                <label className="mn_Field">
                    Title
                    <input
                        className="mn_Field_input mn_Field_input_line"
                        value={text}
                        disabled={busy}
                        onChange={(event) => setText(event.target.value)}
                    />
                </label>
                <label className="mn_Field">
                    Origin chat
                    <select
                        className="mn_Field_input mn_Field_input_line"
                        value={chat}
                        disabled={busy}
                        onChange={(event) => {
                            setChat(event.target.value);
                            setConflict(undefined);
                        }}
                    >
                        <option value="">Choose a chat</option>
                        {props.missionChats?.map((row) => (
                            <option key={row.id} value={row.id}>
                                {row.title}
                            </option>
                        ))}
                    </select>
                </label>
                {!props.missionChats?.length && <p className="mn_SheetText">Start a chat before creating a mission.</p>}
                <FilingWarning notice={notice} />
                {errorLine}
            </Sheet>
        );
    }
    if (kind === "add" && props.onAddMission) {
        const add = props.onAddMission;
        const choices = addableMissions(missions ?? [], detail);
        const selected = choices.find((mission) => mission.id === missionId);
        const notice = selected && filingNotice(conflict ?? project.shared_with, selected, !!conflict);
        const file = (id: string) =>
            run(() =>
                add(id, filingShare(conflict ?? project.shared_with, setConflict, conflict ? undefined : selected)),
            );
        return (
            <Sheet
                busy={busy}
                title="Add a mission"
                onClose={onDone}
                footer={
                    <>
                        {cancel}
                        {selected && notice && (
                            <PillButton disabled={busy} onClick={() => void file(selected.id)}>
                                Add mission
                            </PillButton>
                        )}
                    </>
                }
            >
                {props.onCreateMission && (
                    <PillButton variant="outline" onClick={onNew} disabled={busy}>
                        New mission
                    </PillButton>
                )}
                <FilingWarning notice={notice} />
                <div className="mn_Choices" role="list" aria-label="Missions">
                    {props.missionsError && missions === undefined ? (
                        <>
                            <p className="mn_SheetError" role="alert">
                                {props.missionsError}
                            </p>
                            {props.onRetryMissions ? (
                                <PillButton variant="outline" onClick={props.onRetryMissions} disabled={busy}>
                                    {props.onShare ? "Retry" : "Try again"}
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
                                () => {
                                    if (mission.id === missionId && conflict) return;
                                    setConflict(undefined);
                                    setMissionId(mission.id);
                                    if (!recipients)
                                        void run(() => add(mission.id, filingShare(undefined, setConflict)));
                                },
                                recipients || conflict ? missionId === mission.id : undefined,
                            ),
                        )
                    )}
                </div>
                {errorLine}
            </Sheet>
        );
    }
    if (kind === "merge") {
        const merge = props.onMerge;
        if (!merge) return null;
        if (target) {
            const rows = conflict ?? (projects?.find((row) => row.id === target.id) ?? target).shared_with;
            const targetPeople = rows?.map(({ name }) => name).join(", ");
            const notice = targetPeople
                ? `${targetPeople} can see eligible missions moved here and their shareable content.`
                : conflict && "Sharing changed. Review who can see the moved missions.";
            const sharedConflict = !!error?.startsWith("This project has a share.");
            const confirm = !!targetPeople || !!conflict || sharedConflict;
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
                                    setConflict(undefined);
                                    setError(null);
                                }}
                            >
                                Back
                            </PillButton>
                            <PillButton
                                className="mn_PillButton_danger"
                                disabled={busy}
                                onClick={() =>
                                    void run(() => merge(target.id, confirm, filingShare(rows, setConflict)))
                                }
                            >
                                {busy ? "Merging…" : "Merge"}
                            </PillButton>
                        </>
                    }
                >
                    <p className="mn_SheetText">
                        Merge “{project.title}” into “{target.title}”? Its missions move and {project.title} closes.
                    </p>
                    <FilingWarning notice={notice} />
                    {recipients && <p className="mn_SheetText">{recipients} will stop seeing this project.</p>}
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
    const rename = kind === "rename";
    const editing = kind === "status";
    const submit = editing ? props.onEditStatus : kind === "close" ? props.onCloseProject : undefined;
    if (rename ? !props.onRename : !submit) return null;
    const closed = editing && project.state === "closed";
    const edited = text !== statusBase.text;
    const advanced = statusBase.text !== liveStatus || statusBase.at !== statusAt;
    if (editing && !closed && !edited && advanced) {
        setStatusBase({ text: liveStatus, at: statusAt });
        setText(liveStatus);
    }
    const trimmed = text.trim();
    const length = trimmed.length;
    const change = {
        ...(trimmed !== was.title && { title: trimmed }),
        ...(look.emoji !== was.emoji && { emoji: look.emoji }),
        ...(look.colour !== was.colour && { colour: look.colour }),
    };
    const valid =
        kind === "close" ||
        (!!length &&
            (rename
                ? Object.keys(change).length > 0
                : !closed && length <= 600 && trimmed !== statusBase.text.trim() && trimmed !== liveStatus.trim()));
    const save = () => void run(() => (rename ? props.onRename!(change) : submit!(trimmed)));
    const input = {
        className: rename ? "mn_Field_input mn_Field_input_line" : "mn_Field_input",
        value: text,
        disabled: busy,
        readOnly: closed,
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(event.target.value),
    };
    return (
        <Sheet
            confirmation
            busy={busy}
            title={rename ? "Rename project" : editing ? "Edit status" : "Close project"}
            onClose={onDone}
            footer={
                <>
                    {cancel}
                    <PillButton
                        className={kind === "close" ? "mn_PillButton_danger" : undefined}
                        disabled={busy || !valid}
                        onClick={save}
                    >
                        {rename
                            ? "Rename"
                            : editing
                              ? busy
                                  ? "Saving…"
                                  : "Save"
                              : busy
                                ? "Closing…"
                                : "Close project"}
                    </PillButton>
                </>
            }
        >
            {kind === "close" && (
                <p className="mn_SheetText">Close “{project.title}”? Its missions stay as they are.</p>
            )}
            {closed ? (
                <p className="mn_SheetText" role="status">
                    This project is closed.
                </p>
            ) : editing && edited && advanced ? (
                <div role="status">
                    <p className="mn_SheetText">
                        {project.status_by === "agent"
                            ? "Your agent updated the status while you were typing."
                            : "The status changed while you were typing."}
                    </p>
                    <p className="mn_SheetText">{liveStatus}</p>
                </div>
            ) : null}
            <label className="mn_Field">
                <span className="mn_Field_label">
                    {rename ? "Name" : editing ? "Where we are" : "Summary (optional)"}
                </span>
                {rename ? (
                    <input
                        {...input}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && valid) save();
                        }}
                    />
                ) : (
                    <textarea {...input} placeholder={editing ? undefined : "How it went"} />
                )}
            </label>
            {rename && props.looks && <ProjectLookFields look={look} disabled={busy} onChange={setLook} />}
            {editing && length >= 540 && <p className="mn_BriefEmpty">{length} / 600</p>}
            {errorLine}
        </Sheet>
    );
}

export function ProjectScreen(props: ProjectScreenProps): React.ReactElement {
    const { detail, projects, missions, onBack, onAddMission, onRename, onMerge, onCloseProject, onAskCoordinator } =
        props;
    const { project } = detail;
    const open = project.state === "open";
    const menuTrigger = useRef<HTMLButtonElement>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
    const [sheet, setSheet] = useState<SheetKind | "facts" | null>(null);
    if (sheet === "new" && !props.onCreateMission) setSheet(null);
    const [asked, setAsked] = useState<"no" | "asking" | "yes" | "failed">("no");
    const [feedback, setFeedback] = useState<Feedback>();

    const [panel, setPanel] = useState<ProjectSummaryProps["panel"]>(null);
    const host = useRef<HTMLDivElement>(null);
    const title = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (props.returnFocus) {
            (
                host.current?.querySelector<HTMLButtonElement>(
                    `[data-section="${props.returnFocus}"], [data-pill="${props.returnFocus}"]`,
                ) ?? title.current
            )?.focus();
        }
    }, [props.returnFocus]);
    const merges = mergeTargets(project, projects);

    const ask = async (): Promise<void> => {
        if (!onAskCoordinator || (asked !== "no" && asked !== "failed")) return;
        setAsked("asking");
        const ok = await onAskCoordinator();
        setAsked(ok ? "yes" : "failed");
        setFeedback({ message: ok ? "Asked the Coordinator." : "Couldn't reach the Coordinator.", failed: !ok });
    };

    const openAdd = () => {
        props.onRefreshProjects?.();
        setSheet("add");
    };
    const openSharing = () => {
        setPanel("about");
        props.onShare?.();
    };
    const people = props.onShare && project.shared_with?.map(({ name }) => name).join(", ");
    const menuItems: MenuItem[] = [
        ...(open
            ? ([
                  ...(onAddMission
                      ? [
                            {
                                label: "Add a mission",
                                icon: <PlusCircleIcon />,
                                onSelect: openAdd,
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
                      ? [
                            {
                                label: "Merge into…",
                                icon: <SwapIcon />,
                                onSelect: () => {
                                    props.onRefreshProjects?.();
                                    setSheet("merge");
                                },
                            },
                        ]
                      : []),
                  ...(props.onEditFacts && "health" in project
                      ? [{ label: "Health and due date…", onSelect: () => setSheet("facts") }]
                      : []),
              ] as MenuItem[])
            : []),
        ...(props.onShare ? [{ label: "Share…", icon: <PersonCheckIcon />, onSelect: openSharing }] : []),
        ...(props.onTransfer
            ? [
                  {
                      label: "Transfer ownership…",
                      icon: <SwapIcon />,
                      onSelect: () => {
                          setPanel("about");
                          props.onTransfer?.();
                      },
                  },
              ]
            : []),
        ...(open && onCloseProject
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
    ];

    const addButton = (className?: string) =>
        open && onAddMission ? (
            <PillButton className={className} variant="outline" onClick={openAdd}>
                <PlusCircleIcon aria-hidden="true" /> Mission
            </PillButton>
        ) : null;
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
        <div className="mn_PageHost mn_ProjectHost" data-layout="brief" ref={host}>
            <div className="mn_Page">
                <header className="mn_PageHead">
                    <DetailBack className="mn_Back" onClick={onBack}>
                        <ChevronLeftIcon aria-hidden="true" />
                        <span className="mn_Back_label">Projects</span>
                    </DetailBack>
                    <TrackerHeadArrows />
                    <h1 className="mn_PageTitle" title={project.title} ref={title} tabIndex={-1}>
                        {(project.emoji || project.colour) && (
                            <span className="mn_PjTile" data-project-colour={project.colour} aria-hidden="true">
                                {project.emoji || <ProjectsIcon />}
                            </span>
                        )}
                        {project.title}
                    </h1>
                    {!open && <span className="mn_PjClosed">Closed</span>}
                    {addButton("mn_PjAddHead")}
                    {actions}
                </header>
                {people && (
                    <button type="button" className="mn_PjShared" onClick={openSharing}>
                        <PromptPeopleGlyph />
                        <span>Shared with {people}</span>
                    </button>
                )}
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
                        Unable to load sharing. {props.onShare && <button onClick={openSharing}>Retry</button>}
                    </p>
                )}
                {props.retryStatus && <ErrorView retry={props.retryStatus} />}
                <ProjectSummary
                    {...props}
                    next={props.summary?.next}
                    panel={panel}
                    setPanel={setPanel}
                    sharing={props.sharedWith}
                    editStatus={
                        open &&
                        props.onEditStatus && (
                            <button
                                className="mn_IconButton mn_PjEdit"
                                aria-label="Edit status"
                                type="button"
                                onClick={() => setSheet("status")}
                            >
                                <FileEditIcon aria-hidden="true" />
                            </button>
                        )
                    }
                    addMission={addButton()}
                />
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
            {sheet === "facts" ? (
                props.onEditFacts && (
                    <FactsSheet facts={project} onSave={props.onEditFacts} onDone={() => setSheet(null)} />
                )
            ) : sheet ? (
                <ActionSheet
                    key={sheet}
                    kind={sheet}
                    project={project}
                    detail={detail}
                    missions={missions}
                    projects={projects}
                    props={props}
                    onNew={() => setSheet("new")}
                    onDone={() => setSheet(null)}
                />
            ) : null}
        </div>
    );
}
