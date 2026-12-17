/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { APPROVAL_SETUP_SNOOZE_MS, approvalSetupStorageKey } from "../src/journal/new/for-you/ApprovalKeySetupBanner";
import type { ClientState, Session } from "../src/journal/types";

export function approvalSetupFixture(mode: string | null, session: Session): Partial<ClientState> {
    switch (mode) {
        case "snoozed":
        case "expired":
        case "eligible":
        case "empty":
        case "no-2fa":
        case "revoked-only": {
            // Give each interactive mode its own fixture account for snooze storage.
            const userId = -1 - ["snoozed", "eligible", "expired", "empty", "no-2fa", "revoked-only"].indexOf(mode);
            const fixtureSession = { ...session, userId };
            if (mode === "snoozed" || mode === "expired") {
                const expiry = Date.now() + (mode === "snoozed" ? APPROVAL_SETUP_SNOOZE_MS : -1);
                localStorage.setItem(approvalSetupStorageKey(fixtureSession), String(expiry));
            }
            return {
                session: fixtureSession,
                approvalSetupEligible: true,
                approvalKeyLock: false,
                ...(mode === "empty" ? { inboxItems: [] } : {}),
            };
        }
        case "keyed":
        case "detached":
            return { approvalSetupEligible: false, approvalKeyLock: true };
        case "disabled":
        case "malformed":
            return { approvalSetupEligible: false, approvalKeyLock: false };
        case "404":
            return { approvalKeyLock: false };
        case "401":
        case "423":
        case "offline":
            return { approvalKeysError: "Couldn't check approval keys." };
        default:
            return {};
    }
}
