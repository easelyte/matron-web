/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new project page on the live client: the loaded project detail in, taps out to the
 * same client calls the current page makes, plus rename, close, "+ Mission" and asking the
 * Coordinator. Shown in place of the current page when `look.projects` is `new` (see TrackerPane).
 */

import React, { useCallback, useState } from "react";

import { SharingSheet } from "../sharing/deferred";
import type { MatronJournalClient } from "../../client";
import type { Mission, Project, ProjectDetail, ProjectFileRow } from "../../types";
import { ProjectScreen } from "./ProjectScreen";

export function ProjectMount({
    client,
    detail,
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
    projects?: Project[];
    missions?: Mission[];
    missionsError?: string;
    loadingMore?: boolean;
    onBack: () => void;
    /** A file viewer's hook; without it a file on an item opens that item. */
    onOpenFile?: (file: ProjectFileRow) => void;
    now?: number;
}): React.ReactElement {
    const { project } = detail;
    const [sharing, setSharing] = useState(false);
    const thumbUrl = useCallback((blobId: string) => client.mediaUrl(blobId), [client]);
    return (
        <>
            <ProjectScreen
                key={project.id}
                onShare={() => setSharing(true)}
                detail={detail}
                now={now}
                projects={projects}
                missions={missions}
                missionsError={missionsError}
                onRetryMissions={() => void client.loadMissions()}
                loadingMore={loadingMore}
                onBack={onBack}
                onOpenMission={(num) => client.openTrackerView({ view: "missions", missionId: num })}
                onOpenItem={(num) => client.openTrackerItem(num, { keepProject: true })}
                onLoadMore={() => void client.loadMoreProjectActivity()}
                onOpenFile={onOpenFile}
                thumbUrl={thumbUrl}
                onAddMission={(missionId) => client.moveTrackerMission(missionId, project.id)}
                onRename={(title) => client.renameTrackerProject(project.id, title)}
                onMerge={(intoId) => client.mergeTrackerProject(project.id, intoId)}
                onCloseProject={(summary) => client.closeTrackerProject(project.id, summary)}
                onAskCoordinator={() => client.askCoordinatorAboutProject(project.title)}
            />
            {sharing && (
                <SharingSheet
                    client={client}
                    target={{ kind: "project", id: project.id, title: project.title }}
                    onClose={() => setSharing(false)}
                />
            )}
        </>
    );
}
