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
            localStorage.setItem(approvalSetupStorageKey(session), String(Date.now() + APPROVAL_SETUP_SNOOZE_MS));
            return { approvalSetupEligible: true, approvalKeyLock: false };
        case "eligible":
            return { approvalSetupEligible: true, approvalKeyLock: false };
        case "keyed":
            return { approvalSetupEligible: false, approvalKeyLock: true };
        case "disabled":
            return { approvalSetupEligible: false, approvalKeyLock: false };
        default:
            return {};
    }
}
