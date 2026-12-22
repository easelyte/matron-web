/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useSyncExternalStore } from "react";

import type { MatronJournalClient } from "./client";
import type { PasskeyView } from "./passkeys";

export function usePasskey(client: MatronJournalClient): { passkey?: PasskeyView; busy: boolean; error?: string } {
    const passkey = useSyncExternalStore(client.subscribe, () => client.getSnapshot().passkey);
    const busy = useSyncExternalStore(client.subscribe, () => client.getSnapshot().passkeyBusy === true);
    const error = useSyncExternalStore(client.subscribe, () => client.getSnapshot().passkeyError);
    return { passkey, busy, error };
}
