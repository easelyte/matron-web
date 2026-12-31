/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { deferred, useDeferredStatus } from "../../lazy";
import { ErrorView } from "../../error-view";
import {
    conversationTitle,
    type Mission,
    type Project,
    type ProjectDetail,
    type ProjectSection,
    type Session,
    type TimelineProjectSummary,
} from "../../types";
import { MoreNavigationContext } from "../shell/routes";
import { ShareSurface } from "../sharing/entry";
import { ownerSharesChanged, watchSharingReads } from "../sharing/share-model";
import { useWaitingCard } from "../page/waiting";
import { ProjectScreen } from "./ProjectScreen";
import { ProjectSectionFrame } from "./ProjectSectionFrame";
import type { ProjectSectionsProps } from "./ProjectSections";

const NO_WAITING: ProjectDetail["needs_you"] = [];

const Sections = deferred<ProjectSectionsProps>(
    () => import("./ProjectSections").then((m) => m.ProjectSections),
    (props, failed) => (
        <ProjectSectionFrame section={props.section} onBack={props.onBack}>
            {failed ? (
                <ErrorView retry={() => void Sections.preload().catch(() => undefined)} />
            ) : (
                <p role="status">Loading…</p>
            )}
        </ProjectSectionFrame>
    ),
    false,
    true,
);

export function ProjectMount({
    client,
    detail,
    session,
    section,
    retryStatus,
    projects,
    missions,
    missionsError,
    loadingMore,
    onBack,
    now = Date.now(),
}: {
    client: MatronJournalClient;
    detail: ProjectDetail;
    session?: Session;
    section?: ProjectSection;
    retryStatus?: () => void;
    projects?: Project[];
    missions?: Mission[];
    missionsError?: string;
    loadingMore?: boolean;
    onBack: () => void;
    now?: number;
}): React.ReactElement {
    const { project, needs_you: waits } = detail;
    const { id, num } = project;
    const thumbUrl = useCallback((blobId: string) => client.mediaUrl(blobId), [client]);
    const navigation = useContext(MoreNavigationContext);
    const [transfer, setTransfer] = useState<string>();
    const [share, setShare] = useState<{ id: string; mode: "manage" | "pick" }>();
    const { projectShareEnabled, conversations, agents, features } = client.getSnapshot();
    const projectSharing =
        !!projectShareEnabled || !!project.shared_with?.length || (share?.id === id && share.mode === "manage");
    const shareStatus = useDeferredStatus(ShareSurface);
    const previousSection = useRef<ProjectSection | undefined>(section);
    const [attempt, retry] = useState(0);
    const [read, setRead] = useState<{
        client: MatronJournalClient;
        session?: Session;
        id: string;
        summary?: Pick<TimelineProjectSummary, "next">;
        failed?: boolean;
    }>();
    const current = read?.client === client && read.session === session && read.id === id ? read : undefined;

    useEffect(() => {
        let active = true;
        const scope = { client, session, id };
        setRead(undefined);
        void client.fetchTimelineProject(id).then(
            (summary) => {
                if (!active) return;
                if (summary.project.id !== id) {
                    // The project merged after the detail read. Let the detail path follow the survivor.
                    void client.loadProject(num);
                    setRead({ ...scope, failed: true });
                } else setRead({ ...scope, summary });
            },
            () => {
                if (active) setRead({ ...scope, failed: true });
            },
        );
        return () => {
            active = false;
        };
    }, [client, session, id, num, project, waits, attempt]);

    useEffect(() => {
        previousSection.current = section;
    }, [section, id]);

    const [expanded, setExpanded] = useState<string>();
    const allWaiting = expanded === id;
    const shown = useMemo(
        () => (section ? NO_WAITING : allWaiting ? waits : waits.slice(0, 3)),
        [section, allWaiting, waits],
    );
    const reload = useCallback(() => {
        const view = client.getSnapshot().trackerView;
        if (view?.selectedProjectId === num && !view.selectedMissionId && !view.selectedItemId && !view.projectSection)
            void client.loadProject(num);
    }, [client, num]);
    useEffect(() => {
        if (!projectShareEnabled && !project.shared_with?.length) return;
        return watchSharingReads(client, ownerSharesChanged, reload);
    }, [client, projectShareEnabled, project.shared_with?.length, reload]);
    useEffect(() => {
        if (!projectShareEnabled) setShare((open) => (open?.mode === "pick" ? undefined : open));
    }, [projectShareEnabled]);
    const waiting = useWaitingCard(client, shown, reload);
    const openMission = (missionId: number): void => client.openTrackerView({ view: "missions", missionId });
    const openItem = (itemId: number): void => client.openTrackerItem(itemId, { keepProject: true });
    if (section) {
        return (
            <Sections
                key={id}
                client={client}
                session={session}
                detail={detail}
                section={section}
                onBack={() => {
                    if (navigation?.projectSummaryBack && navigation.canBack) navigation.back();
                    else client.openTrackerView({ projectSection: null });
                }}
                retryStatus={retryStatus}
                onOpenMission={openMission}
                onOpenItem={openItem}
                thumbUrl={thumbUrl}
                loadingMore={loadingMore}
                now={now}
            />
        );
    }

    return (
        <ProjectScreen
            key={id}
            sharedWith={
                <ShareSurface
                    key={id}
                    client={client}
                    kind="project"
                    id={id}
                    projectShare={projectSharing ? (share?.id === id ? share.mode : true) : undefined}
                    projectOffers={!!projectShareEnabled}
                    projectClosed={project.state === "closed"}
                    onProjectShareClose={() => setShare(undefined)}
                    onProjectShareChange={reload}
                    projectMissionIds={projectSharing ? detail.missions.map((mission) => mission.id) : undefined}
                    transfer={transfer === id}
                    onTransferClose={() => setTransfer(undefined)}
                />
            }
            detail={detail}
            suggestionsClient={client}
            summary={current?.summary}
            retryNext={current?.failed ? () => retry((value) => value + 1) : undefined}
            onOpenSection={(projectSection) => client.openTrackerView({ projectSection })}
            returnFocus={previousSection.current}
            onTransfer={() => {
                setTransfer(id);
                void ShareSurface.preload().catch(() => undefined);
            }}
            onShare={
                projectSharing
                    ? () => {
                          setShare({ id, mode: project.shared_with?.length ? "manage" : "pick" });
                          void ShareSurface.preload().catch(() => undefined);
                      }
                    : undefined
            }
            transferStatus={transfer === id || (projectSharing && share?.id === id) ? shareStatus : undefined}
            missionChats={
                projectShareEnabled
                    ? conversations
                          .filter((chat) => !chat.system && !chat.kind && !chat.chat_kind && !chat.parent_convo_id)
                          .map((chat) => ({
                              id: chat.id,
                              title: conversationTitle(chat),
                              kept_out: agents.some((box) => box.private && box.device_id === chat.agent_device_id),
                          }))
                    : undefined
            }
            onCreateMission={
                projectShareEnabled
                    ? (title, chat, key, share) => client.createProjectMission(project, title, chat, key, share)
                    : undefined
            }
            loadingMore={loadingMore}
            onLoadMoreDecisions={() => client.loadMoreProjectActivity("decisions")}
            retryStatus={retryStatus}
            now={now}
            projects={projects}
            missions={missions}
            missionsError={missionsError}
            onRefreshProjects={() => {
                reload();
                void client.loadProjects();
            }}
            onRetryMissions={() => void client.loadMissions()}
            onBack={onBack}
            waiting={waiting}
            allWaiting={allWaiting}
            onToggleWaiting={() => setExpanded(allWaiting ? undefined : id)}
            onOpenMission={openMission}
            onOpenItem={openItem}
            onJump={(row) => void client.focusMessage(row.convo_id, row.seq)}
            onTrackerLink={(kind, target) => client.openTrackerLink(kind, target)}
            thumbUrl={thumbUrl}
            onAddMission={(missionId, share) => client.moveTrackerMission(missionId, id, share)}
            onEditFacts={(fields) => client.setProjectFacts(id, fields)}
            onEditStatus={(status) => client.setProjectStatus(id, status)}
            onRename={(title, look) => client.renameTrackerProject(id, title, look)}
            looks={features?.project_emoji_v1 === true}
            onMerge={(intoId, confirmShared, filing) => client.mergeTrackerProject(id, intoId, confirmShared, filing)}
            onCloseProject={(summary) => client.closeTrackerProject(id, summary)}
            onAskCoordinator={() => client.askCoordinatorAboutProject(project.title)}
        />
    );
}
