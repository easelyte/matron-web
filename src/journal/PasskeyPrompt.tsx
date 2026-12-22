/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "./client";
import { usePasskey } from "./use-passkey";

function dismissedKey(serverUrl: string, deviceId: number): string {
    return `mj_passkey_prompt_dismissed:${encodeURIComponent(serverUrl)}:${deviceId}`;
}

/**
 * The line across the top of the app after a new sign-in in a browser that holds a passkey: use it
 * on this sign-in, or not now (asked once per sign-in). While the phone or Mac has yet to approve,
 * it says so with the fingerprint to compare, and it goes once the passkey is ready.
 */
export function PasskeyPrompt({ client }: { client: MatronJournalClient }): React.ReactElement | null {
    const { passkey, busy, error } = usePasskey(client);
    const session = useSyncExternalStore(client.subscribe, () => client.getSnapshot().session);
    const [dismissed, setDismissed] = useState<string>();
    if (!session || !passkey?.key) return null;
    const key = dismissedKey(session.serverUrl, session.deviceId);
    if (passkey.phase === "awaiting_attach") {
        return (
            <div className="mj_UpdateBanner mj_PasskeyPrompt" data-passkey="awaiting-attach">
                <span role="status">
                    Approve this browser's passkey on your iPhone or Mac. Fingerprint{" "}
                    <code>{passkey.key.fingerprint}</code>
                </span>
            </div>
        );
    }
    if (passkey.phase !== "needs_attach") return null;
    let stored: string | null = null;
    try {
        stored = localStorage.getItem(key);
    } catch {
        // Without storage the offer simply comes back on the next load.
    }
    if (dismissed === key || stored) return null;
    return (
        <div className="mj_UpdateBanner mj_PasskeyPrompt" data-passkey="needs-attach">
            <span role="status">{error ?? "Use your passkey for approvals on this sign-in?"}</span>
            <button
                type="button"
                data-action="passkey-attach"
                disabled={busy}
                onClick={() => void client.attachPasskey()}
            >
                Use Passkey
            </button>
            <button
                type="button"
                disabled={busy}
                onClick={() => {
                    try {
                        localStorage.setItem(key, "1");
                    } catch {
                        // Dismissed for this page load only.
                    }
                    setDismissed(key);
                }}
            >
                Not Now
            </button>
        </div>
    );
}
