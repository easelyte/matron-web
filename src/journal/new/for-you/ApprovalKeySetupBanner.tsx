/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState } from "react";

import { normalizeServerUrl, type Session } from "../../types";

export const APPROVAL_SETUP_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;

export function approvalSetupStorageKey({ serverUrl, userId }: Pick<Session, "serverUrl" | "userId">): string {
    return `matron-approval-setup:${encodeURIComponent(normalizeServerUrl(serverUrl))}:${userId}`;
}

// If storage is blocked, keep the dismissal across For you navigation within this page.
const localDismissals = new Map<string, number>();

function readExpiry(key: string): number {
    let saved = 0;
    try {
        saved = Number(localStorage.getItem(key));
    } catch {
        // The current page can still snooze the invitation.
    }
    return Math.max(Number.isFinite(saved) ? saved : 0, localDismissals.get(key) ?? 0);
}

export function ApprovalKeySetupBanner({
    storageKey,
    twoFactorOff,
}: {
    storageKey: string;
    twoFactorOff?: boolean;
}): React.ReactElement | null {
    const [snoozed, setSnoozed] = useState(() => readExpiry(storageKey) > Date.now());

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        const update = (): void => {
            clearTimeout(timer);
            const remaining = readExpiry(storageKey) - Date.now();
            setSnoozed(remaining > 0);
            if (remaining > 0) timer = setTimeout(update, Math.min(remaining, APPROVAL_SETUP_SNOOZE_MS));
        };
        const onStorage = (event: StorageEvent): void => {
            if (event.key === storageKey || event.key === null) update();
        };
        update();
        window.addEventListener("storage", onStorage);
        window.addEventListener("focus", update);
        document.addEventListener("visibilitychange", update);
        return () => {
            clearTimeout(timer);
            window.removeEventListener("storage", onStorage);
            window.removeEventListener("focus", update);
            document.removeEventListener("visibilitychange", update);
        };
    }, [storageKey, snoozed]);

    const dismiss = (event: React.MouseEvent<HTMLButtonElement>): void => {
        const expiry = Date.now() + APPROVAL_SETUP_SNOOZE_MS;
        try {
            localStorage.setItem(storageKey, String(expiry));
        } catch {
            localDismissals.set(storageKey, expiry);
        }
        event.currentTarget
            .closest(".mn_FyList")
            ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
            ?.focus();
        setSnoozed(true);
    };

    if (snoozed) return null;
    return (
        <section className="mn_FyApprovalSetup" aria-label="Set up an approval key">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
                <path
                    fillRule="evenodd"
                    d="M12 2.5 20 5.4v5.9c0 4.9-3.3 8-8 10.2-4.7-2.2-8-5.3-8-10.2V5.4z M9.5 10v-1a2.5 2.5 0 0 1 5 0v1a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 14.5v-3A1.5 1.5 0 0 1 9.5 10zm1.4 0h2.2V9a1.1 1.1 0 1 0-2.2 0z"
                />
            </svg>
            <div>
                <h2>Set up an approval key</h2>
                <p>
                    On your iPhone or Mac, open Matron and go to Settings › Approval keys. Use Face ID or Touch ID to
                    open protected secrets and approve risky actions.
                </p>
                {twoFactorOff && <p>Turn on two-factor sign-in with an authenticator app before setting up a key.</p>}
                <button type="button" onClick={dismiss}>
                    Not Now
                </button>
            </div>
        </section>
    );
}
