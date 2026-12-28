/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState } from "react";

import { approvalSwitchNames, type MatronJournalClient } from "./client";
import { DeviceSheet, useMounted } from "./DevicesSettings";
import { type ApprovalSwitch } from "./types";

/**
 * Sign out stopped because turning a Coordinator approval switch off was not saved. Signing out
 * now would leave it on, so the user picks: save it again and sign out, or sign out as it is.
 * Closing the prompt keeps them signed in, until one of the two is under way.
 */
export function SignOutUnsavedSheet({
    client,
    switches,
}: {
    client: MatronJournalClient;
    switches: ApprovalSwitch[];
}): React.ReactElement {
    const [busy, setBusy] = useState(false);
    const mounted = useMounted();
    const run = async (action: () => Promise<void>): Promise<void> => {
        setBusy(true);
        try {
            await action();
        } catch (error) {
            // The prompt stays up and the user can choose again.
            console.warn("Sign out did not finish:", error);
        } finally {
            if (mounted.current) setBusy(false);
        }
    };

    return (
        <DeviceSheet
            id="mj-sign-out-unsaved-title"
            title="Not signed out yet"
            className="mj_DeviceSheet_revoke"
            role="alertdialog"
            describedBy="mj-sign-out-unsaved-body"
            showClose
            onClose={() => {
                // Once a choice is running it can no longer be taken back by closing the prompt.
                if (!busy) client.dismissSignOutPrompt();
            }}
        >
            <p id="mj-sign-out-unsaved-body" className="mj_DeviceSheet_warning">
                {approvalSwitchNames(switches)} may still be on: turning {switches.length > 1 ? "them" : "it"} off was
                not saved.
            </p>
            <div className="mj_UploadConfirm_actions">
                <button
                    type="button"
                    data-action="sign-out-anyway"
                    disabled={busy}
                    onClick={() => void run(() => client.signOutAnyway())}
                >
                    Sign out anyway
                </button>
                <button
                    type="button"
                    className="mj_UploadConfirm_send"
                    data-action="sign-out-retry"
                    data-autofocus
                    disabled={busy}
                    onClick={() => void run(() => client.retrySignOut())}
                >
                    Try again
                </button>
            </div>
        </DeviceSheet>
    );
}
