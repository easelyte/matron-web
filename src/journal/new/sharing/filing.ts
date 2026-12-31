/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import type { FilingShare, ProjectRecipient } from "../../types";

type FilingOrigin = { kept_out?: boolean };

export function filingShare(
    rows: ProjectRecipient[] | undefined,
    changed: FilingShare["changed"],
    origin?: FilingOrigin,
): FilingShare {
    if (origin?.kept_out) return { seen: [], changed };
    return {
        seen: (rows ?? []).flatMap((row) => {
            const id = row.contact_id ?? row.user_id ?? row.id;
            return id == null ? [] : [id];
        }),
        changed,
    };
}

export function filingNotice(rows?: ProjectRecipient[], origin?: FilingOrigin, confirmed = false): string | undefined {
    const people = rows && new Intl.ListFormat("en").format(rows.map(({ name }) => name));
    if (confirmed)
        return people ? `${people} will see this mission.` : "Sharing changed. Review who can see this mission.";
    if (!people) return;
    if (origin?.kept_out) return `${people} won't see this mission: it's kept out of sharing.`;
    return `${people} may see this mission and its shareable content.`;
}
