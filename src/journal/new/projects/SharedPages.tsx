/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The pages a share opens from Projects, built from the existing ones. An owner's project opens as
 * the project page's Missions drill-down, listing only the missions shared with the user (each
 * with its Editor or Viewer tag, the closed ones under Done). A mission opens on the mission page
 * in shared mode: read through its `ms_…` id, with the owner and the access in a "Shared with you"
 * card, and none of the owner's actions (close, move, copy link).
 */

import React, { useEffect, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { oneLine } from "../../tracker/format";
import type { MissionDetail, SharedMission } from "../../types";
import { MissionScreen } from "../mission/MissionScreen";
import { Card } from "../page/parts";
import { KebabIcon } from "../../icons";
import { PopoverMenu } from "../primitives/primitives";
import { ShareModal } from "../sharing/ShareModal";
import { ErrorView } from "../../error-view";
import { ProjectSectionFrame } from "../project/ProjectSectionFrame";
import { finishedAgo } from "./model";
import { accessLabel, accessOf, personName, sharedActivity, type SharedProjectGroup } from "./shared";

export function SharedProjectPage({
    group,
    now,
    backLabel,
    onBack,
    onOpenMission,
    leave,
    retry,
}: {
    group: SharedProjectGroup;
    now: number;
    backLabel: string;
    onBack: () => void;
    onOpenMission: (id: string) => void;
    leave?: () => Promise<string | null>;
    retry?: () => void;
}): React.ReactElement {
    const [expanded, setExpanded] = useState(false);
    const [menu, setMenu] = useState<{ x: number; y: number }>();
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const done = leave
        ? [...group.done].sort((a, b) => (b.closed_at ?? b.updated_at) - (a.closed_at ?? a.updated_at))
        : group.done;
    const visibleDone = leave && !expanded ? done.slice(0, 20) : done;
    const stop = async (): Promise<void> => {
        if (!leave || busy) return;
        setBusy(true);
        setError(await leave());
        setBusy(false);
    };
    const open = [...group.open].sort((a, b) => sharedActivity(b) - sharedActivity(a));
    const row = (mission: SharedMission, status: string): React.ReactElement => (
        <button type="button" key={mission.id} onClick={() => onOpenMission(mission.id)}>
            <strong>
                {mission.name?.trim() || mission.title} <span className="mn_StateTag">{accessLabel(mission)}</span>
            </strong>
            <small>{status}</small>
        </button>
    );
    return (
        <ProjectSectionFrame
            section="missions"
            title={group.project.title}
            caption={leave ? `Shared by ${group.personName}, project #${group.project.num}` : undefined}
            backLabel={backLabel}
            onBack={onBack}
            actions={
                leave && (
                    <button
                        type="button"
                        className="mn_IconButton mn_PjSectionAction"
                        ref={trigger}
                        aria-label="Project actions"
                        aria-haspopup="menu"
                        aria-expanded={!!menu}
                        onClick={(event) => {
                            const rect = event.currentTarget.getBoundingClientRect();
                            setMenu({ x: rect.right, y: rect.bottom });
                        }}
                    >
                        <KebabIcon />
                    </button>
                )
            }
        >
            {retry && <ErrorView retry={retry} />}
            {!leave && (
                <p className="mn_PjSentence">
                    Shared by {group.personName} · project #{group.project.num}
                </p>
            )}
            {leave && !open.length && !done.length && <p className="mn_PjSentence">No missions yet</p>}
            {open.length > 0 && (
                <section data-mission-state="open">
                    {open.map((mission) => row(mission, oneLine(mission.status?.trim() ?? "") || "No status yet"))}
                </section>
            )}
            {group.done.length > 0 && (
                <section data-mission-state="done">
                    <h2 className="mn_PjLabel">Done</h2>
                    {visibleDone.map((mission) =>
                        row(
                            mission,
                            oneLine(mission.close_summary?.trim() ?? "") ||
                                finishedAgo(mission.closed_at, now) ||
                                "Closed",
                        ),
                    )}
                    {visibleDone.length < done.length && (
                        <button type="button" onClick={() => setExpanded(true)}>
                            Show {done.length - visibleDone.length} more
                        </button>
                    )}
                </section>
            )}
            {menu && leave && (
                <PopoverMenu
                    at={menu}
                    align="end"
                    label="Project actions"
                    anchor={trigger}
                    items={[
                        {
                            label: "Stop seeing this project",
                            destructive: true,
                            onSelect: () => {
                                setError(null);
                                setConfirm(true);
                            },
                        },
                    ]}
                    onClose={(reason) => {
                        setMenu(undefined);
                        if (reason !== "outside") trigger.current?.focus();
                    }}
                />
            )}
            {confirm && leave && (
                <ShareModal
                    title="Stop seeing this project?"
                    busy={busy}
                    close={() => setConfirm(false)}
                    footer={
                        <>
                            <button
                                type="button"
                                className="mn_ShareButton"
                                disabled={busy}
                                onClick={() => setConfirm(false)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="mn_ShareButton mn_ShareDanger"
                                disabled={busy}
                                onClick={() => void stop()}
                            >
                                Stop seeing this project
                            </button>
                        </>
                    }
                >
                    <p>You’ll lose access to this project. Any missions shared with you one by one stay shared.</p>
                    {error && <p role="alert">{error}</p>}
                </ShareModal>
            )}
        </ProjectSectionFrame>
    );
}

/** What a share lets the user do, as the sharing screens word it. */
const accessText = (mission: SharedMission): string =>
    accessOf(mission) === "contribute"
        ? "You can add steps, tasks and comments, and set its status."
        : "You can read it; only its owner changes it.";

/**
 * The owner's waiting items are the owner's: in shared mode they read as open work, not as
 * something that needs the user.
 */
function asShared(detail: MissionDetail): MissionDetail {
    return {
        ...detail,
        items: detail.items.map((item) => (item.awaiting === "user" ? { ...item, awaiting: "agent" } : item)),
    };
}

export function SharedMissionPage({
    client,
    mission,
    now,
    onBack,
    onOpenProject,
}: {
    client: MatronJournalClient;
    mission: SharedMission;
    now: number;
    onBack: () => void;
    onOpenProject?: () => void;
}): React.ReactElement {
    const [detail, setDetail] = useState<MissionDetail | "error" | undefined>(undefined);
    const [attempt, setAttempt] = useState(0);
    // The list refreshes its rows; the detail is read once per mission (or per retry), with the
    // newest row the list has at the time it lands.
    const latest = useRef(mission);
    latest.current = mission;
    const missionId = mission.id;
    useEffect(() => {
        let live = true;
        setDetail(undefined);
        client.fetchSharedMission(missionId).then(
            (out) => live && setDetail(asShared({ ...out, mission: { ...latest.current, ...out.mission } })),
            () => live && setDetail("error"),
        );
        return () => {
            live = false;
        };
    }, [client, missionId, attempt]);
    // Until it loads (or when it cannot), the row's own fields stand in.
    const shown: MissionDetail =
        detail && detail !== "error" ? detail : { mission, milestones: [], items: [], conversations: [] };
    const project = mission.owner_project;
    return (
        <>
            <MissionScreen
                key={mission.id}
                detail={shown}
                project={project ? { num: project.num, title: project.title } : null}
                now={now}
                onBack={onBack}
                onOpenProject={onOpenProject ? () => onOpenProject() : undefined}
                // A shared mission's items, chats and milestones live in the owner's log, not this one.
                onOpenItem={() => undefined}
                onOpenConversation={() => undefined}
                onJump={() => undefined}
                sharedAccess={
                    <Card title="Shared with you">
                        <div className="mn_Prose">
                            <p>
                                <span className="mn_StateTag">{accessLabel(mission)}</span> {personName(mission)} owns
                                this mission. {accessText(mission)}
                            </p>
                        </div>
                    </Card>
                }
            />
            {detail === "error" ? <ErrorView retry={() => setAttempt((n) => n + 1)} /> : null}
        </>
    );
}
