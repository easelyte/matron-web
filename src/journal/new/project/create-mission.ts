/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { JournalApiError, type JournalApi } from "../../api";
import { errorMessage, type MatronJournalClient } from "../../client";
import type { FilingShare, Project } from "../../types";

export async function createProjectMission(
    client: MatronJournalClient,
    api: JournalApi | undefined,
    project: Project,
    title: string,
    convoId: string,
    key: string,
    share?: FilingShare,
): Promise<string | null> {
    if (!api) return "Not signed in.";
    const { session } = client.getSnapshot();
    try {
        await api.request("/missions", {
            method: "POST",
            body: {
                title,
                project: project.id,
                convo_id: convoId,
                attach: false,
                ...(share && { shared_seen: share.seen }),
            },
            headers: { "Idempotency-Key": key },
        });
    } catch (error) {
        if (share && error instanceof JournalApiError && error.status === 409 && error.code === "shared_project") {
            share.changed((error.body?.shared_with as Project["shared_with"]) ?? []);
            return "";
        }
        return errorMessage(error);
    }
    const state = client.getSnapshot();
    if (state.session !== session) return null;
    if (state.trackerProject?.project.id === project.id) await client.loadProject(project.num);
    if (state.missions && client.getSnapshot().session === session) await client.loadMissions();
    return null;
}
