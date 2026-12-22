/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// This browser's passkey for approvals: the Settings section that adds, sets up and removes it,
// and the line across the top of the app that offers it after a new sign-in. Neither shows on a
// journal that does not enrol passkeys.

import React, { useEffect, useState, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "./client";
import type { PasskeyView } from "./passkeys";

/** A first name for a new passkey, which the user can change: the browser and the system it runs on. */
export function defaultPasskeyName(
    userAgent: string = navigator.userAgent,
    platform: string = navigator.platform,
): string {
    const browser = /Edg\//.test(userAgent)
        ? "Edge"
        : /Firefox\//.test(userAgent)
          ? "Firefox"
          : /Chrome\//.test(userAgent)
            ? "Chrome"
            : /Safari\//.test(userAgent)
              ? "Safari"
              : "Browser";
    const system = /Mac/i.test(platform)
        ? "Mac"
        : /Win/i.test(platform)
          ? "Windows"
          : /iPhone|iPad/i.test(platform)
            ? "iOS"
            : /Android/i.test(userAgent)
              ? "Android"
              : /Linux/i.test(platform)
                ? "Linux"
                : "";
    return system ? `${browser} on ${system}` : browser;
}

function usePasskey(client: MatronJournalClient): { passkey?: PasskeyView; busy: boolean; error?: string } {
    const passkey = useSyncExternalStore(client.subscribe, () => client.getSnapshot().passkey);
    const busy = useSyncExternalStore(client.subscribe, () => client.getSnapshot().passkeyBusy === true);
    const error = useSyncExternalStore(client.subscribe, () => client.getSnapshot().passkeyError);
    return { passkey, busy, error };
}

/** "Chrome on Mac · fingerprint 1a2b3c4d": the fingerprint is the one the phone or Mac shows. */
function PasskeyLabel({ passkey }: { passkey: PasskeyView }): React.ReactElement | null {
    if (!passkey.key) return null;
    return (
        <>
            {passkey.key.name} · fingerprint <code data-passkey-fingerprint>{passkey.key.fingerprint}</code>
        </>
    );
}

/**
 * Settings → Passkey. What it offers follows where the passkey stands: add one, wait for a phone or
 * Mac to approve it, set it up on this sign-in, or remove it. A passkey that is ready removes
 * itself with its own signature; one this sign-in cannot use can only be forgotten by this browser.
 */
export function PasskeySettings({ client }: { client: MatronJournalClient }): React.ReactElement | null {
    const { passkey, busy, error } = usePasskey(client);
    const [name, setName] = useState(() => defaultPasskeyName());
    const [adding, setAdding] = useState(false);
    const [removing, setRemoving] = useState(false);
    const phase = passkey?.phase;
    // Account in the new look has no other reader of the approval keys: ask when this shows.
    // A failed read keeps its retry alert until a read succeeds, so it is not asked for again here.
    useEffect(() => {
        const known = client.getSnapshot();
        if (known.approvalKeysError || known.approvalKeyLock !== undefined) return;
        void client.loadApprovalKeys();
    }, [client]);
    useEffect(() => {
        if (phase !== "none") setAdding(false);
        if (phase !== "ready") setRemoving(false);
    }, [phase]);
    if (!passkey || (!passkey.offered && passkey.phase === "none")) return null;

    let status: React.ReactNode;
    let actions: React.ReactNode = null;
    let existing: NonNullable<PasskeyView["existing"]> = [];
    switch (passkey.phase) {
        case "none":
            status = passkey.hasDeviceKey
                ? "Answer questions that need your approval key from this browser, with a passkey. Your iPhone or Mac approves it first."
                : "A passkey needs an approval key on your iPhone or Mac to approve it. Add one there first.";
            existing = passkey.hasDeviceKey ? (passkey.existing ?? []) : [];
            actions =
                passkey.hasDeviceKey && !adding ? (
                    <button
                        type="button"
                        className="mj_SettingsSheet_clear"
                        data-action="passkey-add"
                        onClick={() => setAdding(true)}
                    >
                        Add Passkey…
                    </button>
                ) : null;
            break;
        case "awaiting_enrol":
            status = (
                <>
                    Approve this passkey on your iPhone or Mac. Check that it shows the same fingerprint.
                    <br />
                    <PasskeyLabel passkey={passkey} />
                </>
            );
            actions = (
                <button
                    type="button"
                    className="mj_SettingsSheet_clear"
                    data-action="passkey-forget"
                    disabled={busy}
                    onClick={() => client.forgetPasskey()}
                >
                    Cancel
                </button>
            );
            break;
        case "needs_attach":
            status = (
                <>
                    Not set up on this sign-in yet. Your iPhone or Mac approves it after each new sign-in.
                    <br />
                    <PasskeyLabel passkey={passkey} />
                </>
            );
            actions = (
                <>
                    <button
                        type="button"
                        className="mj_SettingsSheet_clear"
                        data-action="passkey-attach"
                        disabled={busy}
                        onClick={() => void client.attachPasskey()}
                    >
                        Use Passkey
                    </button>
                    <button
                        type="button"
                        className="mj_SettingsSheet_clear"
                        data-action="passkey-forget"
                        disabled={busy}
                        onClick={() => client.forgetPasskey()}
                    >
                        Forget
                    </button>
                </>
            );
            break;
        case "awaiting_attach":
            status = (
                <>
                    Approve this passkey on your iPhone or Mac to use it on this sign-in.
                    <br />
                    <PasskeyLabel passkey={passkey} />
                </>
            );
            break;
        case "suspended":
            status = (
                <>
                    Suspended: it may have been copied. Confirm or remove it on your iPhone or Mac.
                    <br />
                    <PasskeyLabel passkey={passkey} />
                </>
            );
            break;
        case "ready":
            status = (
                <>
                    Ready. Questions that need your approval key can be answered here.
                    <br />
                    <PasskeyLabel passkey={passkey} />
                </>
            );
            actions = removing ? null : (
                <button
                    type="button"
                    className="mj_SettingsSheet_clear"
                    data-action="passkey-remove"
                    disabled={busy}
                    onClick={() => setRemoving(true)}
                >
                    Remove…
                </button>
            );
            break;
    }

    return (
        <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-passkey" data-passkey={passkey.phase}>
            <h3 id="mj-settings-passkey" className="mj_SettingsSheet_groupTitle">
                Passkey
            </h3>
            <div className="mj_SettingsSheet_rows">
                <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                    <span className="mj_SettingsSheet_switchText">
                        <span>Approve with a passkey</span>
                        <span className="mj_SettingsSheet_help" role="status">
                            {status}
                        </span>
                    </span>
                    {actions ? <span className="mj_SettingsSheet_rowActions">{actions}</span> : null}
                </div>
                {existing.map((found) => (
                    <div
                        key={found.keyId}
                        className="mj_SettingsSheet_row mj_PasskeySettings_form"
                        data-passkey-existing
                    >
                        <span className="mj_SettingsSheet_help">
                            Already on your account: {found.name} · fingerprint <code>{found.fingerprint}</code>. If
                            this browser can reach it, use it here.
                        </span>
                        <span className="mj_SettingsSheet_rowActions">
                            <button
                                type="button"
                                className="mj_SettingsSheet_rowButton"
                                data-action="passkey-use-existing"
                                disabled={busy}
                                onClick={() => client.usePasskey(found.keyId)}
                            >
                                Use This One
                            </button>
                        </span>
                    </div>
                ))}
                {passkey.phase === "none" && adding ? (
                    <form
                        className="mj_SettingsSheet_row mj_PasskeySettings_form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void client.enrolPasskey(name);
                        }}
                    >
                        <label htmlFor="mj-settings-passkey-name">Name</label>
                        <input
                            id="mj-settings-passkey-name"
                            className="mj_SettingsSheet_select mj_SettingsSheet_input"
                            data-setting="passkey-name"
                            value={name}
                            maxLength={40}
                            autoComplete="off"
                            disabled={busy}
                            onChange={(event) => setName(event.target.value)}
                        />
                        <span className="mj_SettingsSheet_rowActions">
                            <button
                                type="submit"
                                className="mj_SettingsSheet_rowButton"
                                data-action="passkey-create"
                                disabled={busy || !name.trim()}
                            >
                                {busy ? "Waiting…" : "Create"}
                            </button>
                            <button
                                type="button"
                                className="mj_SettingsSheet_rowButton"
                                disabled={busy}
                                onClick={() => setAdding(false)}
                            >
                                Cancel
                            </button>
                        </span>
                    </form>
                ) : null}
                {passkey.phase === "ready" && removing ? (
                    <div className="mj_SettingsSheet_row mj_PasskeySettings_form">
                        <span className="mj_SettingsSheet_help">
                            Remove this passkey from your account? Your passkey signs the removal.
                        </span>
                        <span className="mj_SettingsSheet_rowActions">
                            <button
                                type="button"
                                className="mj_SettingsSheet_rowButton mj_SettingsSheet_rowButton_critical"
                                data-action="passkey-remove-confirm"
                                disabled={busy}
                                onClick={() => void client.removePasskey()}
                            >
                                Remove
                            </button>
                            <button
                                type="button"
                                className="mj_SettingsSheet_rowButton"
                                disabled={busy}
                                onClick={() => setRemoving(false)}
                            >
                                Keep
                            </button>
                        </span>
                    </div>
                ) : null}
            </div>
            <p className="mj_SettingsSheet_help">
                A passkey answers questions an agent marked as needing your approval key. Your iPhone or Mac still
                approves everything else, such as work on a protected box or a change to your account.
            </p>
            {error ? (
                <p className="mj_SettingsSheet_error" role="alert" data-passkey-error>
                    {error}
                </p>
            ) : null}
        </section>
    );
}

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
