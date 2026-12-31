/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { JournalApiError } from "../../api";
import { errorMessage } from "../../client";
import type { FilingShare, Project } from "../../types";

export function filingConflict(error: unknown, share?: FilingShare): boolean {
    if (!share || !(error instanceof JournalApiError) || error.status !== 409 || error.code !== "shared_project")
        return false;
    share.changed((error.body?.shared_with as Project["shared_with"]) ?? []);
    return true;
}

/**
 * Why a filing write (move a mission, merge projects) did not happen, in the user's words where
 * the journal says why: a closed project on either end, or a merge only the user or the
 * Coordinator may make. Anything else is the ordinary error message.
 */
export function projectFilingFailure(error: unknown, write: "move" | "merge"): string {
    if (error instanceof JournalApiError) {
        const blockedBy = error.body?.blocked_by;
        if (error.status === 409) {
            if (blockedBy === "project_closed" || blockedBy === "into_closed")
                return "That project is closed, so nothing can move into it.";
            if (blockedBy === "closed")
                return write === "move"
                    ? "This mission is closed, so it stays where it is."
                    : "This project is already closed.";
            if (blockedBy === "shared_project" || error.code === "shared_project")
                return "This project has a share. Recipients can see eligible missions and their shareable content.";
        }
        if (error.status === 403 && error.body?.detail === "not_coordinator") {
            return "Only you or your Coordinator can merge projects.";
        }
    }
    return errorMessage(error);
}
