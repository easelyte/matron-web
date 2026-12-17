/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useEffect, useRef, useState } from "react";

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { deferred } from "../../lazy";
import { ErrorView } from "../../error-view";
import type {
    Mission,
    Project,
    ProjectDetail,
    ProjectFileRow,
    ProjectSection,
    Session,
    TimelineProjectSummary,
} from "../../types";
import { ShareSurface } from "../sharing/entry";
import { ProjectScreen } from "./ProjectScreen";
import { ProjectSectionFrame } from "./ProjectSectionFrame";
import type { ProjectSectionsProps } from "./ProjectSections";

const Sections = deferred<ProjectSectionsProps>(
    () => import(/* webpackChunkName: "project-sections" */ "./ProjectSections").then((m) => m.ProjectSections),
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
    onOpenFile,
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
    onOpenFile?: (file: ProjectFileRow) => void;
    now?: number;
}): React.ReactElement {
    const { project, needs_you: waits } = detail;
    const { id, num } = project;
    const thumbUrl = useCallback((blobId: string) => client.mediaUrl(blobId), [client]);
    const share = useRef<HTMLDivElement>(null);
    const previousSection = useRef<ProjectSection | undefined>(section);
    const [attempt, retry] = useState(0);
    const [read, setRead] = useState<{
        client: MatronJournalClient;
        session?: Session;
        id: string;
        summary?: TimelineProjectSummary;
        status?: "loading" | "error";
    }>();
    const current = read?.client === client && read.session === session && read.id === id ? read : undefined;

    useEffect(() => {
        let active = true;
        const scope = { client, session, id };
        setRead((last) => ({
            ...scope,
            summary: last?.client === client && last.session === session && last.id === id ? last.summary : undefined,
            status: "loading",
        }));
        void client.fetchTimelineProject(id).then(
            async (summary) => {
                if (!active) return;
                if (summary.project.id !== id) {
                    // The project merged after the detail read. Let the detail path follow the survivor.
                    await client.loadProject(num);
                    if (active) setRead({ ...scope, status: "error" });
                } else setRead({ ...scope, summary });
            },
            (error: unknown) => {
                if (!active) return;
                if (error instanceof JournalApiError && error.status === 404) setRead(scope);
                else setRead((last) => ({ ...scope, summary: last?.summary, status: "error" }));
            },
        );
        return () => {
            active = false;
        };
    }, [client, session, id, num, project, waits, attempt]);

    useEffect(() => {
        previousSection.current = section;
    }, [section, id]);

    const openMission = (missionId: number): void => client.openTrackerView({ view: "missions", missionId });
    const openItem = (itemId: number): void => client.openTrackerItem(itemId, { keepProject: true });
    if (section && current?.summary) {
        return (
            <Sections
                key={id}
                client={client}
                session={session}
                detail={detail}
                section={section}
                onBack={() => client.openTrackerView({ projectSection: null })}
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
                <div ref={share} className="mn_PjSharing">
                    <ShareSurface client={client} kind="project" id={id} />
                </div>
            }
            detail={detail}
            summary={current?.summary}
            summaryStatus={current ? current.status : "loading"}
            retrySummary={() => retry((value) => value + 1)}
            onOpenSection={(projectSection) => client.openTrackerView({ projectSection })}
            returnFocus={previousSection.current}
            onShare={() => share.current?.querySelector<HTMLButtonElement>("header button")?.click()}
            retryStatus={retryStatus}
            now={now}
            projects={projects}
            missions={missions}
            missionsError={missionsError}
            onRetryMissions={() => void client.loadMissions()}
            loadingMore={loadingMore}
            onBack={onBack}
            onOpenMission={openMission}
            onOpenItem={openItem}
            onLoadMore={() => void client.loadMoreProjectActivity()}
            onOpenFile={onOpenFile}
            thumbUrl={thumbUrl}
            onAddMission={(missionId) => client.moveTrackerMission(missionId, id)}
            onRename={(title) => client.renameTrackerProject(id, title)}
            onMerge={(intoId) => client.mergeTrackerProject(id, intoId)}
            onCloseProject={(summary) => client.closeTrackerProject(id, summary)}
            onAskCoordinator={() => client.askCoordinatorAboutProject(project.title)}
        />
    );
}
