/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../client";

/** Saves an attachment now, through a link of its own. */
export async function saveAttachment(client: MatronJournalClient, ref: string, name: string): Promise<void> {
    const link = document.createElement("a");
    link.href = await client.mediaUrl(ref);
    link.download = name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
}
