/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import type { Grant, SessionShare } from "../../types";

export type Level = "read" | "contribute";
export type Row = {
    id: string;
    contactId?: string;
    name: string;
    address: string;
    level?: Grant["level"];
    state: string;
    requested?: Grant["level"];
    requestedState?: Grant["pending_state"];
};

export const levelLabel = (level: Grant["level"]): string =>
    level === "owner" ? "Ownership transfer" : level === "read" ? "Viewer" : "Editor";
export const rowLabel = (row: Row): string => {
    const label = (row.level ? levelLabel(row.level) + " · " : "") + (row.state === "active" ? "Active" : "Pending");
    if (!row.requested) return label;
    const request =
        levelLabel(row.requested) + (row.requestedState === "awaiting_owner" ? " awaiting approval" : " requested");
    return (
        label +
        "; " +
        request +
        (canWithdrawRaise(row) || row.requestedState === "awaiting_owner" ? "" : " (remove to cancel)")
    );
};

export function grantRow(grant: Grant): Row | null {
    if (
        (grant.level === "owner" && grant.state === "active") ||
        !["pending", "awaiting_owner", "active"].includes(grant.state)
    )
        return null;
    return {
        id: grant.id,
        contactId: grant.contact_id,
        name: grant.grantee?.name || grant.grantee?.address || "Contact",
        address: grant.grantee?.address || "",
        level: grant.level,
        state: grant.state,
        requested: grant.pending_level ?? undefined,
        requestedState: grant.pending_state,
    };
}

export function sessionRow(share: SessionShare): Row {
    return {
        id: share.id,
        contactId: share.contact_id,
        name: share.contact || "Contact",
        address: share.contact || "",
        state: share.state,
    };
}

export function canWithdrawRaise(row: Row): boolean {
    return (
        row.state === "active" &&
        row.level === "read" &&
        row.requested === "contribute" &&
        row.requestedState === "pending" &&
        !!row.address &&
        !row.address.includes("@")
    );
}

export function levelChoices(row: Row): Level[] {
    return row.state === "active" && !row.requested && row.level && row.level !== "owner" ? ["read", "contribute"] : [];
}

/** A contact on another journal can't be lowered in place: they are removed and shared again. */
export function lowerNeedsReshare(row: Row, level: Level): boolean {
    return level === "read" && row.level === "contribute" && row.address.includes("@");
}

export function sharingChanged(frame: unknown): boolean {
    const f = frame as { kind?: string; event?: string; op?: string } | null;
    return (
        f?.kind === "shared" ||
        (f?.kind === "people" && f.event === "changed") ||
        (f?.kind === "control" && f.op === "hello_ok")
    );
}

/** A write on this shared mission, or a fresh connection that may have missed one. A removal is the list's. */
export function sharedMissionChanged(frame: unknown, missionId: string): boolean {
    const f = frame as { kind?: string; event?: string; op?: string; mission_id?: string } | null;
    return (
        (f?.kind === "shared" && f.mission_id === missionId && f.event !== "mission_removed") ||
        (f?.kind === "control" && f.op === "hello_ok")
    );
}

export function ownerSharesChanged(frame: unknown): boolean {
    const f = frame as { kind?: string; event?: string; op?: string } | null;
    return (f?.kind === "people" && f.event === "changed") || (f?.kind === "control" && f.op === "hello_ok");
}

export function contactsChanged(frame: unknown): boolean {
    const f = frame as { grant_id?: string; kind?: string } | null;
    return ownerSharesChanged(frame) && !f?.grant_id;
}

export function watchSharingReads(
    client: import("../../client").MatronJournalClient,
    matches: (frame: unknown) => boolean,
    read: () => void,
): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = client.addLiveListener?.({
        frame: (frame) => {
            if (timer !== undefined || !matches(frame)) return;
            timer = setTimeout(() => {
                timer = undefined;
                read();
            }, 100);
        },
    });
    return () => {
        stop?.();
        clearTimeout(timer);
    };
}
