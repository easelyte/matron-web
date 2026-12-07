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
    level?: Level;
    pending: boolean;
    editable: boolean;
};

export const levelLabel = (level: Level): string => (level === "read" ? "Viewer" : "Editor");
export const rowLabel = (row: Row): string =>
    (row.level ? levelLabel(row.level) + " · " : "") + (row.pending ? "Pending" : "Active");

export function grantRow(grant: Grant): Row | null {
    if (grant.level === "owner" || !["pending", "awaiting_owner", "active"].includes(grant.state)) return null;
    const level =
        grant.pending_level === "contribute" || grant.pending_level === "read" ? grant.pending_level : grant.level;
    return {
        id: grant.id,
        contactId: grant.contact_id,
        name: grant.grantee?.name || grant.grantee?.address || "Contact",
        address: grant.grantee?.address || "",
        level,
        pending: grant.state !== "active" || !!grant.pending_level,
        editable: grant.state === "active" && !grant.pending_level,
    };
}

export function sessionRow(share: SessionShare): Row {
    return {
        id: share.id,
        contactId: share.contact_id,
        name: share.contact || "Contact",
        address: share.contact || "",
        pending: share.state !== "active",
        editable: false,
    };
}

export function levelChoices(row: Row): Level[] {
    return row.editable && row.level ? ["read", "contribute"] : [];
}

/** A contact on another journal can't be lowered in place: they are removed and shared again. */
export function lowerNeedsReshare(row: Row, level: Level): boolean {
    return level === "read" && row.level === "contribute" && row.address.includes("@");
}

export function sharingChanged(frame: unknown): boolean {
    const f = frame as { kind?: string; event?: string } | null;
    return f?.kind === "shared" || (f?.kind === "people" && f.event === "changed");
}
