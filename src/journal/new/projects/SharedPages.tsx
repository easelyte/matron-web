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
 * card, and none of the owner's actions (close, move, copy link). Its items open in
 * SharedItemPage.
 */

import React, { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";

import { isTrackerNotFound } from "../../api";
import type { MatronJournalClient } from "../../client";
import { deferred } from "../../lazy";
import { OwnerLocalFilesContext } from "../../markdown";
import { oneLine } from "../../tracker/format";
import type { MissionDetail, SharedMission } from "../../types";
import type { MissionTab } from "../mission/model";
import { MissionScreen, useClosedItems } from "../mission/MissionScreen";
import { Card } from "../page/parts";
import { ErrorView } from "../../error-view";
import { ProjectSectionFrame } from "../project/ProjectSectionFrame";
import { finishedAgo } from "./model";
import { SharedGone, SharedItemFrame, SharedItemLoading } from "./SharedItemFrame";
import { accessLabel, accessOf, personName, sharedActivity, type SharedProjectGroup } from "./shared";

/** Fetched with the first item opened. */
const SharedItemPage = deferred<ComponentProps<typeof import("./SharedItemPage").SharedItemPage>>(
    () => import("./SharedItemPage").then((module) => module.SharedItemPage),
    ({ onBack, backLabel }, failed) => (
        <SharedItemFrame onBack={onBack} back={backLabel}>
            {failed ? (
                <ErrorView retry={() => void SharedItemPage.preload().catch(() => undefined)} />
            ) : (
                <SharedItemLoading />
            )}
        </SharedItemFrame>
    ),
    false,
);

export function SharedProjectPage({
    group,
    now,
    backLabel,
    onBack,
    onOpenMission,
}: {
    group: SharedProjectGroup;
    now: number;
    backLabel: string;
    onBack: () => void;
    onOpenMission: (id: string) => void;
}): React.ReactElement {
    const open = [...group.open].sort((a, b) => sharedActivity(b) - sharedActivity(a));
    const row = (mission: SharedMission, status: string): React.ReactElement => (
        <button
            type="button"
            key={mission.id}
            data-shared-mission={mission.id}
            onClick={() => onOpenMission(mission.id)}
        >
            <strong>
                {mission.name?.trim() || mission.title} <span className="mn_StateTag">{accessLabel(mission)}</span>
            </strong>
            <small>{status}</small>
        </button>
    );
    return (
        <ProjectSectionFrame section="missions" title={group.project.title} backLabel={backLabel} onBack={onBack}>
            <p className="mn_PjSentence">
                Shared by {group.personName} · project #{group.project.num}
            </p>
            {open.length > 0 && (
                <section data-mission-state="open">
                    {open.map((mission) => row(mission, oneLine(mission.status?.trim() ?? "") || "No status yet"))}
                </section>
            )}
            {group.done.length > 0 && (
                <section data-mission-state="done">
                    <h2 className="mn_PjLabel">Done</h2>
                    {group.done.map((mission) =>
                        row(
                            mission,
                            oneLine(mission.close_summary?.trim() ?? "") ||
                                finishedAgo(mission.closed_at, now) ||
                                "Closed",
                        ),
                    )}
                </section>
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
    itemId,
    itemBack,
    ended,
    now,
    onItem,
    onBack,
    onOpenProject,
    refreshAccess,
}: {
    client: MatronJournalClient;
    mission: SharedMission;
    /** The item open on the mission, if one is. */
    itemId?: string;
    /** Where Back from the item goes, when not to the mission. */
    itemBack?: string;
    /** The mission has left the user's shares: only an item that was open still says so. */
    ended?: boolean;
    now: number;
    onItem: (id: string | undefined) => void;
    /** `gone`: the share turned out to have ended. */
    onBack: (gone?: boolean) => void;
    onOpenProject?: () => void;
    refreshAccess: (missionId: string, afterPending: boolean) => Promise<boolean>;
}): React.ReactElement {
    const [detail, setDetail] = useState<MissionDetail | "error" | "gone">();
    const [attempt, setAttempt] = useState(0);
    const [tab, setTab] = useState<MissionTab>("overview");
    const [returnTo, setReturnTo] = useState<number>();
    const [revalidate, setRevalidate] = useState(false);
    const [doneVersion, setDoneVersion] = useState(0);
    const refreshDone = useCallback(() => setDoneVersion((version) => version + 1), []);
    const onBackRef = useRef(onBack);
    onBackRef.current = onBack;
    const missionId = mission.id;
    const generation = client.sessionGeneration;
    const reading = itemId === undefined;
    useEffect(() => {
        if (!reading) return;
        let live = true;
        client.fetchSharedMission(missionId).then(
            (out) => live && setDetail(asShared(out)),
            (error: unknown) => {
                if (!live) return;
                if (isTrackerNotFound(error)) {
                    if (revalidate) onBackRef.current(true);
                    else setDetail("gone");
                } else setDetail((current) => current ?? "error");
            },
        );
        return () => {
            live = false;
        };
    }, [client, missionId, attempt, reading, revalidate]);

    const loadClosedItems = useCallback(
        async (cursor: string | null) => {
            if (generation !== client.sessionGeneration) throw new Error("Session changed");
            const page = await client
                .timelineApi()
                .items({ scope: "shared", state: "closed", cursor: cursor ?? undefined });
            return { items: page.items.filter((item) => item.mission_id === missionId), cursor: page.next_cursor };
        },
        [client, missionId, generation],
    );

    const done = useClosedItems(
        loadClosedItems,
        reading && tab === "board" && (!revalidate || typeof detail === "object"),
        undefined,
        doneVersion,
    );
    const shown = typeof detail === "object" ? detail : { mission, milestones: [], items: [], conversations: [] };
    const closeItem = (denied?: boolean): void => {
        if (ended) return onBack(true);
        setRevalidate(Boolean(denied));
        if (denied) {
            setDetail(undefined);
            refreshDone();
        }
        onItem(undefined);
    };
    const project = mission.owner_project;
    if (itemId !== undefined)
        return (
            <SharedItemPage
                key={itemId}
                client={client}
                mission={mission}
                itemId={itemId}
                items={shown.items}
                ended={ended}
                onOpenItem={onItem}
                backLabel={itemBack}
                onBack={closeItem}
                refreshAccess={refreshAccess}
                onItemStateChange={refreshDone}
            />
        );
    if (revalidate && typeof detail !== "object")
        return (
            <SharedItemFrame onBack={() => onBack()}>
                {detail === "error" ? (
                    <ErrorView
                        retry={() => {
                            setDetail(undefined);
                            setAttempt((n) => n + 1);
                        }}
                    />
                ) : (
                    <SharedItemLoading />
                )}
            </SharedItemFrame>
        );
    if (detail === "gone") return <SharedGone owner={personName(mission)} onBack={() => onBack(true)} />;
    return (
        <OwnerLocalFilesContext.Provider value>
            <MissionScreen
                key={mission.id}
                detail={shown}
                initialTab={tab}
                onTab={setTab}
                returnToItem={returnTo}
                sharedDone={done}
                project={project ? { num: project.num, title: project.title } : null}
                now={now}
                onBack={() => onBack()}
                onOpenProject={onOpenProject ? () => onOpenProject() : undefined}
                onOpenItem={(num, closedId) => {
                    const id = closedId ?? shown.items.find((item) => item.num === num)?.id;
                    if (!id) return;
                    setReturnTo(num);
                    onItem(id);
                }}
                // A shared mission's chats and milestones live in the owner's log, not this one.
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
        </OwnerLocalFilesContext.Provider>
    );
}
