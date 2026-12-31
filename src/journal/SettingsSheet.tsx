/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings as the Mac app lays them out (unify step 6): a sheet, not a popover, with grouped
 * sections — Account (user, server, device) and Appearance (System / Light / Dark) — and Sign out.
 * The theme choice lives here now, as on the Mac, instead of a toggle in the chrome.
 * New chats holds the user's default model and effort (journal GET/PUT /defaults), which every
 * bridge applies to a chat started without a choice of its own.
 * Boxes holds each agent box's own defaults (journal PUT /devices/:id/defaults): the agent, model
 * and effort a session started there gets when nobody names them.
 * Security (TwoFactor.tsx): two-factor sign-in with an authenticator app — set up, new recovery
 * codes, move to a new app, turn off, and (admins) require it for everyone.
 * Devices (DevicesSettings.tsx) is the Mac's Devices tab: rename, tag and revoke each device, and
 * the Add Agent and Link a Device pairing flows.
 * People (PeopleSettings.tsx): contacts with their full address, and contacts on other journals by
 * invite link — make one, withdraw an open one, or open one someone sent.
 *
 * For you: the journal's per-user `notices` setting (agents file things to read as items with a
 * Seen button instead of leaving them in chat). The sheet asks the client to load it on open; the
 * switch is hidden until the value is known and on a journal without settings (GET /settings 404).
 *
 * Coordinator: the Coordinator conversation (`convo_id` on GET/PUT /coordinator) with Change…
 * and Clear, the journal's consent-approval switch (`consent`, hidden on a journal that does not
 * return it), and Routines…, as on the Mac.
 *
 * Notifications: desktop notifications in this browser while a tab is open (notifications.ts).
 * Turning them on asks the browser for permission, so it must happen on the click itself.
 */

import React, { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { remembersLastChoices, setRememberLastChoices } from "./new-session";
import { usePinSuccessorHint } from "./pin-successor-hint";
import { EFFORT_CHOICES } from "./status";
import type { MatronJournalClient } from "./client";
import { UsersSettings } from "./AccountEmail";
import { DevicesSettings } from "./DevicesSettings";
import { PasskeySettings } from "./PasskeySettings";
import { PeopleSettings } from "./PeopleSettings";
import { SecuritySettings } from "./TwoFactor";
import {
    activeOverrides,
    convoNotifyState,
    convoNotifySummary,
    type DesktopNotificationsState,
    NOTIFY_DEVICE_LEVEL_TITLES,
    NOTIFY_EVENT_TITLES,
    NOTIFY_EVENTS,
    NOTIFY_MODE_TITLES,
    notificationsFor,
    type NotifyDeviceLevel,
    type NotifyMode,
} from "./notifications";
import { COORDINATOR_LOCKED } from "./coordinator-consent";
import { CoordinatorAvatar } from "./CoordinatorAvatar";
import { IntegrationsPage } from "./deferred-ui";
import { AVATAR_PICTURE_TYPES, prepareAvatarPicture } from "./avatar-image";
import { ChevronDownIcon, PersonCheckIcon } from "./icons";
import { isValidZone } from "./date-format";
import { displayTitle } from "./SessionTag";
import { DISPLAY_MODES, useDisplayMode } from "./display-mode";
import { lookAttribute, useLook, useNewSettings } from "./look";
import type { SettingsGroupKey } from "./new/settings/groups";
import { CoordinatorIcon } from "./new/shell/rail-icons";
import { SHELL_PHONE_MAX, shellTabBarVisible, useWindowAtMost } from "./new/shell/shell-layout";
import { dispatchShortcutCommand } from "./shortcuts";
import { getSnapshot, setTheme, subscribe, type ThemePref } from "./theme";
import type { BoxDefaults, BoxDefaultsState, DefaultsState, Session, UserDefaultKey } from "./types";

/** The auto-archive choices offered in Settings, in days (0 = off). */
export const AUTO_ARCHIVE_CHOICES: readonly number[] = [0, 14, 30, 90];

/** "Off", "After 30 days" … for a stored value, including one this build does not offer. */
export function autoArchiveLabel(days: number): string {
    return days === 0 ? "Off" : `After ${days} day${days === 1 ? "" : "s"}`;
}

// The new look's layout and styles load only when that look is on, so the default look's chunks
// do not carry them.
const SettingsLayout = lazy(() =>
    import("./new/settings/SettingsLayout").then((module) => ({ default: module.SettingsLayout })),
);

const APPEARANCE: ReadonlyArray<{ value: "system" | "light" | "dark"; label: string; pref: ThemePref }> = [
    { value: "system", label: "System", pref: null },
    { value: "light", label: "Light", pref: "light" },
    { value: "dark", label: "Dark", pref: "dark" },
];

// The new look lists them as the design does.
const APPEARANCE_ORDER_NEW = [APPEARANCE[1], APPEARANCE[2], APPEARANCE[0]];

type Choice = { value: string; label: string };

// "" is "Box default" (null on the wire): each bridge then uses its own MATRON_DEFAULT_* setting.
const BOX_DEFAULT = "";
// Shown, disabled, until the first GET /defaults answers (or after it failed).
const NOT_LOADED = "not-loaded";

const MODEL_CHOICES: ReadonlyArray<Choice> = [
    { value: BOX_DEFAULT, label: "Box default" },
    { value: "opus", label: "Opus" },
    { value: "sonnet", label: "Sonnet" },
    { value: "haiku", label: "Haiku" },
    { value: "opusplan", label: "Opus Plan" },
    { value: "fable", label: "Fable" },
];

// Not offered: Opus and Sonnet already run with a 1M context window, so these would be the same
// models twice. Still a valid stored default, so they keep a readable name.
const UNLISTED_MODEL_CHOICES: ReadonlyArray<Choice> = [
    { value: "opus[1m]", label: "Opus 1M" },
    { value: "sonnet[1m]", label: "Sonnet 1M" },
];

const DEFAULT_EFFORT_CHOICES: ReadonlyArray<Choice> = [
    { value: BOX_DEFAULT, label: "Box default" },
    ...EFFORT_CHOICES.filter((choice) => choice.value !== "minimal"),
];

const DEFAULT_FIELDS: ReadonlyArray<{ key: UserDefaultKey; label: string; choices: ReadonlyArray<Choice> }> = [
    { key: "default_model", label: "Default model", choices: MODEL_CHOICES },
    { key: "default_effort", label: "Default effort", choices: DEFAULT_EFFORT_CHOICES },
];
// The new look leads with effort, as the design does.
const DEFAULT_FIELDS_NEW = [DEFAULT_FIELDS[1], DEFAULT_FIELDS[0]];

// ── Boxes ─────────────────────────────────────────────────────────────────────────────────────
// "" is null on the wire: the bridge's own fallback (its MATRON_DEFAULT_* setting).

const BOX_AGENT_CHOICES: ReadonlyArray<Choice> = [
    { value: BOX_DEFAULT, label: "Box default" },
    { value: "claude", label: "Claude" },
    { value: "codex", label: "Codex" },
];

// A box's model and effort belong to its default agent. With no agent set the box most likely
// runs Claude (the bridge's own fallback), so it gets the Claude lists.
const BOX_CLAUDE_MODEL_CHOICES: ReadonlyArray<Choice> = [
    { value: BOX_DEFAULT, label: "Default" },
    ...MODEL_CHOICES.slice(1),
];
const BOX_CLAUDE_EFFORT_CHOICES: ReadonlyArray<Choice> = [
    { value: BOX_DEFAULT, label: "Default" },
    ...DEFAULT_EFFORT_CHOICES.slice(1),
];
// Codex has "minimal" and no "max" (the journal takes minimal…max for a box).
const BOX_CODEX_EFFORT_CHOICES: ReadonlyArray<Choice> = [
    { value: BOX_DEFAULT, label: "Default" },
    ...EFFORT_CHOICES.filter((choice) => choice.value !== "max"),
];

// A stored value outside the list (a full claude-* name another app or an agent wrote, or a model
// no longer offered) is kept as an extra option, so the select shows what is really set.
function choicesFor(choices: ReadonlyArray<Choice>, stored: string | null): ReadonlyArray<Choice> {
    const selected = stored ?? BOX_DEFAULT;
    if (choices.some((choice) => choice.value === selected)) return choices;
    const unlisted = UNLISTED_MODEL_CHOICES.find((choice) => choice.value === selected);
    return [...choices, unlisted ?? { value: selected, label: selected }];
}

function NewChatDefaults({
    client,
    fullscreen,
}: {
    client: MatronJournalClient;
    fullscreen?: boolean;
}): React.ReactElement {
    const session = useSyncExternalStore(client.subscribe, () => client.getSnapshot().session);
    const [offerPinSuccessor, setOfferPinSuccessor] = usePinSuccessorHint(session);
    const [, refreshRemember] = useState(0);
    const defaults: DefaultsState | undefined = useSyncExternalStore(
        client.subscribe,
        () => client.getSnapshot().defaults,
    );

    useEffect(() => client.showDefaults(), [client]);
    const newSettings = useNewSettings();
    const fresh = process.env.MATRON_FIXTURES === "false" || newSettings;

    const value = defaults?.value;
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-new-chats">
            <h3 id="mj-settings-new-chats" className="mj_SettingsSheet_groupTitle">
                New chats
            </h3>
            {defaults?.unsupported ? (
                <p className="mj_SettingsSheet_help">This journal does not support default settings yet.</p>
            ) : (
                <>
                    <div className="mj_SettingsSheet_rows">
                        {(fresh && !fullscreen ? DEFAULT_FIELDS_NEW : DEFAULT_FIELDS).map((field) => {
                            const stored = value ? value[field.key] : undefined;
                            return (
                                <label key={field.key} className="mj_SettingsSheet_row">
                                    <span className={fullscreen ? "mj_SettingsSheet_switchText" : undefined}>
                                        <span>{field.label}</span>
                                        {fullscreen && field.key === "default_model" && (
                                            <span className="mj_SettingsSheet_help">
                                                Used when a new chat starts without a choice of its own. Box default
                                                uses each box&apos;s setting.
                                            </span>
                                        )}
                                    </span>
                                    <select
                                        className="mj_SettingsSheet_select"
                                        data-setting={field.key}
                                        value={stored === undefined ? NOT_LOADED : (stored ?? BOX_DEFAULT)}
                                        disabled={stored === undefined}
                                        onChange={(event) =>
                                            void client.setDefault(field.key, event.target.value || null)
                                        }
                                    >
                                        {stored === undefined ? (
                                            <option value={NOT_LOADED}>
                                                {defaults?.error ? "Unavailable" : "Loading…"}
                                            </option>
                                        ) : (
                                            choicesFor(field.choices, stored).map((choice) => (
                                                <option key={choice.value} value={choice.value}>
                                                    {choice.label}
                                                </option>
                                            ))
                                        )}
                                    </select>
                                </label>
                            );
                        })}
                    </div>
                    {!fullscreen && (
                        <p className="mj_SettingsSheet_help">
                            Used when a new chat starts without a choice of its own. Box default uses each box&apos;s
                            setting.
                        </p>
                    )}
                    {defaults?.error && (
                        <p className="mj_SettingsSheet_error" role="alert">
                            {defaults.error}
                        </p>
                    )}
                </>
            )}
            <div className="mj_SettingsSheet_rows">
                {[
                    {
                        id: "pin-successor-hint",
                        label: "Offer to move pins to a new session",
                        caption: "Show a suggestion when a pinned chat has a new session.",
                        checked: offerPinSuccessor,
                        change: setOfferPinSuccessor,
                    },
                    {
                        id: "remember-last-choices",
                        label: "Remember my last choices",
                        caption: "New chat starts with the folder, agent and model you last used on each box.",
                        checked: remembersLastChoices(session),
                        change: (enabled: boolean) => {
                            if (session) setRememberLastChoices(session, enabled);
                            refreshRemember((version) => version + 1);
                        },
                    },
                ].map(({ id, label, caption, checked, change }) => (
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow" key={id}>
                        <span className="mj_SettingsSheet_switchText">
                            <span id={id}>{label}</span>
                            <span id={`${id}-help`} className="mj_SettingsSheet_help">
                                {caption}
                            </span>
                        </span>
                        <button
                            type="button"
                            role="switch"
                            className="mj_SettingsSheet_switch"
                            data-setting={id}
                            aria-checked={checked}
                            aria-labelledby={id}
                            aria-describedby={`${id}-help`}
                            onClick={() => change(!checked)}
                        />
                    </div>
                ))}
            </div>
        </section>
    );
}

// The Codex model is free text (Codex ids are open-ended): saved on Enter or on leaving the field,
// trimmed, and an empty field is "Codex default" (null). The draft follows the stored value.
function CodexModelInput({
    stored,
    onSave,
}: {
    stored: string | null;
    onSave: (value: string | null) => void;
}): React.ReactElement {
    const [draft, setDraft] = useState(stored ?? "");
    useEffect(() => setDraft(stored ?? ""), [stored]);
    const commit = (): void => {
        const value = draft.trim() || null;
        if (value !== stored) onSave(value);
    };
    return (
        <input
            className="mj_SettingsSheet_select mj_SettingsSheet_input"
            data-box-setting="model"
            type="text"
            value={draft}
            placeholder="Codex default"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key === "Enter") {
                    event.preventDefault();
                    commit();
                }
            }}
        />
    );
}

function BoxDefaultsRows({
    client,
    deviceId,
    defaults,
}: {
    client: MatronJournalClient;
    deviceId: number;
    defaults: BoxDefaults;
}): React.ReactElement {
    const codex = defaults.agent === "codex";
    const efforts = codex ? BOX_CODEX_EFFORT_CHOICES : BOX_CLAUDE_EFFORT_CHOICES;
    const options = (choices: ReadonlyArray<Choice>, stored: string | null): React.ReactNode =>
        choicesFor(choices, stored).map((choice) => (
            <option key={choice.value} value={choice.value}>
                {choice.label}
            </option>
        ));
    return (
        <>
            <label className="mj_SettingsSheet_row">
                <span>Agent</span>
                <select
                    className="mj_SettingsSheet_select"
                    data-box-setting="agent"
                    value={defaults.agent ?? BOX_DEFAULT}
                    onChange={(event) =>
                        void client.setBoxDefaults(deviceId, { default_agent: event.target.value || null })
                    }
                >
                    {options(BOX_AGENT_CHOICES, defaults.agent)}
                </select>
            </label>
            <label className="mj_SettingsSheet_row">
                <span>Model</span>
                {codex ? (
                    <CodexModelInput
                        stored={defaults.model}
                        onSave={(value) => void client.setBoxDefaults(deviceId, { default_model: value })}
                    />
                ) : (
                    <select
                        className="mj_SettingsSheet_select"
                        data-box-setting="model"
                        value={defaults.model ?? BOX_DEFAULT}
                        onChange={(event) =>
                            void client.setBoxDefaults(deviceId, { default_model: event.target.value || null })
                        }
                    >
                        {options(BOX_CLAUDE_MODEL_CHOICES, defaults.model)}
                    </select>
                )}
            </label>
            <label className="mj_SettingsSheet_row">
                <span>Effort</span>
                <select
                    className="mj_SettingsSheet_select"
                    data-box-setting="effort"
                    value={defaults.effort ?? BOX_DEFAULT}
                    onChange={(event) =>
                        void client.setBoxDefaults(deviceId, { default_effort: event.target.value || null })
                    }
                >
                    {options(efforts, defaults.effort)}
                </select>
            </label>
        </>
    );
}

// Hidden on a journal without per-box defaults, and while there is no agent box to show and no
// error to say why (a failed load shows the group with its error).
function BoxesDefaults({ client }: { client: MatronJournalClient }): React.ReactElement | null {
    const state: BoxDefaultsState | undefined = useSyncExternalStore(
        client.subscribe,
        () => client.getSnapshot().boxDefaults,
    );

    useEffect(() => client.showBoxDefaults(), [client]);

    if (!state || state.unsupported || (state.boxes.length === 0 && !state.error)) return null;
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-boxes">
            <h3 id="mj-settings-boxes" className="mj_SettingsSheet_groupTitle">
                Boxes
            </h3>
            {state.boxes.map((box) => (
                <div
                    key={box.device_id}
                    className="mj_SettingsSheet_rows mj_SettingsSheet_box"
                    data-box={box.device_id}
                >
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_boxName">
                        {box.name ?? `Box ${box.device_id}`}
                    </div>
                    <BoxDefaultsRows client={client} deviceId={box.device_id} defaults={box.defaults} />
                </div>
            ))}
            <p className="mj_SettingsSheet_help">
                What a new session on each box runs when nobody names an agent, model or effort. Box default uses the
                box&apos;s own setting.
            </p>
            {state.error && (
                <p className="mj_SettingsSheet_error" role="alert">
                    {state.error}
                </p>
            )}
        </section>
    );
}

// For a browser that cannot list its zones. Keyed by the saved zone, so a change from another
// device clears the text and its error together.
function ZoneNameInput({ value, save }: { value: string | null; save: (zone: string) => void }): React.ReactElement {
    const [invalid, setInvalid] = useState(false);
    return (
        <>
            <input
                className="mj_SettingsSheet_select mj_SettingsSheet_input"
                data-setting="time_zone"
                defaultValue={value ?? ""}
                aria-invalid={invalid}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onBlur={(event) => {
                    const name = event.target.value.trim();
                    if (!name && value === null) {
                        setInvalid(false);
                        return;
                    }
                    const valid = isValidZone(name);
                    setInvalid(!valid);
                    if (valid && name !== value) save(name);
                }}
            />
            {invalid && (
                <span className="mj_SettingsSheet_error" role="alert">
                    Enter a time zone name.
                </span>
            )}
        </>
    );
}

function HomeTimeZone({ value, save }: { value: string | null; save: (zone: string) => void }) {
    const [zones] = useState(() => Intl.supportedValuesOf?.("timeZone"));
    return (
        <label className="mj_SettingsSheet_row">
            <span className="mj_SettingsSheet_switchText">
                <span>Home time zone</span>
                <span className="mj_SettingsSheet_help">
                    New routines use this. Everything else follows your device.
                </span>
            </span>
            {zones ? (
                <span className="mj_SettingsSheet_rowButton mj_SettingsSheet_zone">
                    <span aria-hidden="true">{value?.split("/").pop()?.replaceAll("_", " ") ?? "Choose…"}</span>
                    <ChevronDownIcon />
                    <select
                        aria-label="Home time zone"
                        data-setting="time_zone"
                        value={value ?? ""}
                        onChange={(event) => save(event.target.value)}
                    >
                        {value === null && (
                            <option value="" disabled>
                                Choose…
                            </option>
                        )}
                        {[...new Set(["UTC", ...zones, ...(value ? [value] : [])])].map((name) => (
                            <option key={name}>{name}</option>
                        ))}
                    </select>
                </span>
            ) : (
                <ZoneNameInput key={value ?? ""} value={value} save={save} />
            )}
        </label>
    );
}

// Coordinator, as on the Mac: the Coordinator conversation with Change… and Clear (or Choose…
// when none is set), the journal's consent-approval switch, and Routines…. The conversation row
// shows once GET /coordinator answers; the switch is hidden on a journal without it. The chooser
// and the Routines sheet are the parent's to open: they replace this sheet while they show.
function CoordinatorSettings({
    client,
    onChooseCoordinator,
    onOpenRoutines,
}: {
    client: MatronJournalClient;
    onChooseCoordinator?: () => void;
    onOpenRoutines?: () => void;
}): React.ReactElement | null {
    const state = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorConsent);
    const transferState = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorTransferConsent);
    const ownBoxState = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorOwnBoxTransfers);
    const convoId = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorConvoId);
    const conversations = useSyncExternalStore(client.subscribe, () => client.getSnapshot().conversations);
    const userSettings = useSyncExternalStore(client.subscribe, () => client.getSnapshot().userSettings);
    const autoSpawns = userSettings?.auto_approve_coordinator_spawns;
    const picture = userSettings?.coordinator_avatar;
    const unsupported = useSyncExternalStore(client.subscribe, () => client.getSnapshot().userSettingsUnsupported);
    const zone = unsupported ? undefined : userSettings?.time_zone;
    const zoneError = useSyncExternalStore(client.subscribe, () => client.getSnapshot().timeZoneError);
    const autoSpawnsError = useSyncExternalStore(client.subscribe, () => client.getSnapshot().spawnApprovalError);
    // The Coordinator and its approval switches stay disabled until the approval-key state is
    // known to be open: a change sent unsigned to an account with a key is refused anyway.
    const keyLock = useSyncExternalStore(client.subscribe, () => client.getSnapshot().approvalKeyLock);
    const keysError = useSyncExternalStore(client.subscribe, () => client.getSnapshot().approvalKeysError);
    const locked = keyLock !== false;
    const lockText = keyLock ? COORDINATOR_LOCKED : keyLock === undefined && !keysError ? "Checking…" : "";
    const [saveError, setSaveError] = useState<string>();
    // The new Settings look sets the approval-key notes apart from the rows around them, and names
    // the conversation row as the design does.
    const newSettings = useNewSettings();
    const fresh = process.env.MATRON_FIXTURES === "false" || newSettings;
    const note = `mj_SettingsSheet_help mj_SettingsSheet_lockNote${fresh ? " mn_SetNote" : ""}`;

    useEffect(() => {
        void client.loadCoordinatorConsent();
        // A read that already failed (Account asks too) keeps its retry alert until Retry succeeds.
        if (!client.getSnapshot().approvalKeysError) void client.loadApprovalKeys();
        // A key enrolled or revoked on another device meanwhile: read it again when the page is
        // shown again, rather than on a timer.
        const onVisible = (): void => {
            if (document.visibilityState === "visible") void client.loadApprovalKeys();
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, [client]);

    const enabled = state?.enabled;
    const transfers = transferState?.enabled;
    const ownBox = ownBoxState?.enabled;
    const known = convoId !== undefined;
    if (
        enabled === undefined &&
        transfers === undefined &&
        ownBox === undefined &&
        !known &&
        picture === undefined &&
        zone === undefined
    )
        return null;
    const conversation = convoId ? conversations.find((candidate) => candidate.id === convoId) : undefined;
    const title = convoId ? (conversation ? displayTitle(conversation) : convoId) : undefined;
    const clear = async (): Promise<void> => {
        setSaveError(await client.setCoordinator(null));
    };
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-coordinator">
            <h3 id="mj-settings-coordinator" className="mj_SettingsSheet_groupTitle">
                Coordinator
            </h3>
            <div className="mj_SettingsSheet_rows">
                {known && (
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_coordinatorRow" data-setting="coordinator">
                        {title ? (
                            <>
                                <span className="mj_SettingsSheet_switchText">
                                    <span>{fresh ? "Coordinator conversation" : "Conversation"}</span>
                                    <span className="mj_SettingsSheet_help mj_SettingsSheet_coordinatorTitle">
                                        {title}
                                    </span>
                                </span>
                                <span className="mj_SettingsSheet_rowActions">
                                    {onChooseCoordinator && (
                                        <button
                                            type="button"
                                            className="mj_SettingsSheet_rowButton"
                                            disabled={locked}
                                            onClick={onChooseCoordinator}
                                        >
                                            Change…
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="mj_SettingsSheet_rowButton mj_SettingsSheet_rowButton_critical"
                                        disabled={locked}
                                        onClick={() => void clear()}
                                    >
                                        Clear
                                    </button>
                                </span>
                            </>
                        ) : (
                            <>
                                {fresh ? (
                                    <span className="mj_SettingsSheet_switchText">
                                        <span>Coordinator conversation</span>
                                        <span className="mj_SettingsSheet_help">
                                            Pick the conversation that hands out your work as missions
                                        </span>
                                    </span>
                                ) : (
                                    <span className="mj_SettingsSheet_help">No coordinator conversation yet.</span>
                                )}
                                {onChooseCoordinator && (
                                    <button
                                        type="button"
                                        className="mj_SettingsSheet_rowButton"
                                        disabled={locked}
                                        onClick={onChooseCoordinator}
                                    >
                                        Choose…
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                )}
                {picture !== undefined && <CoordinatorPictureSetting client={client} picture={picture} fresh={fresh} />}
                {enabled !== undefined && (
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                        <span className="mj_SettingsSheet_switchText">
                            <span id="mj-settings-coordinator-consent">
                                Let the Coordinator approve chats and spawns
                            </span>
                            <span id="mj-settings-coordinator-consent-help" className="mj_SettingsSheet_help">
                                Each request it answers says so on its card, with the reason.
                            </span>
                        </span>
                        <button
                            type="button"
                            role="switch"
                            className="mj_SettingsSheet_switch"
                            data-setting="coordinator-consent"
                            disabled={locked}
                            aria-checked={enabled}
                            aria-labelledby="mj-settings-coordinator-consent"
                            aria-describedby="mj-settings-coordinator-consent-help"
                            onClick={() => void client.setCoordinatorConsent(!enabled)}
                        />
                    </div>
                )}
                {transfers !== undefined && (
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                        <span className="mj_SettingsSheet_switchText">
                            <span id="mj-settings-coordinator-transfers">
                                Let the Coordinator approve file transfers
                            </span>
                            <span id="mj-settings-coordinator-transfers-help" className="mj_SettingsSheet_help">
                                Files it had another session send. Flagged files, user-only boxes and its own sends stay
                                yours.
                            </span>
                        </span>
                        <button
                            type="button"
                            role="switch"
                            className="mj_SettingsSheet_switch"
                            data-setting="coordinator-transfer-consent"
                            disabled={locked}
                            aria-checked={transfers}
                            aria-labelledby="mj-settings-coordinator-transfers"
                            aria-describedby="mj-settings-coordinator-transfers-help"
                            onClick={() => void client.setCoordinatorTransferConsent(!transfers)}
                        />
                    </div>
                )}
                {ownBox !== undefined && (
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                        <span className="mj_SettingsSheet_switchText">
                            <span id="mj-settings-coordinator-own-box">
                                Let the Coordinator approve file transfers between my own boxes
                            </span>
                            <span id="mj-settings-coordinator-own-box-help" className="mj_SettingsSheet_help">
                                Files between your own boxes and sessions, including ones the Coordinator sends itself.
                                Flagged files, user-only boxes and anything involving another person stay yours.
                            </span>
                        </span>
                        <button
                            type="button"
                            role="switch"
                            className="mj_SettingsSheet_switch"
                            data-setting="coordinator-own-box-transfers"
                            disabled={locked}
                            aria-checked={ownBox}
                            aria-labelledby="mj-settings-coordinator-own-box"
                            aria-describedby="mj-settings-coordinator-own-box-help"
                            onClick={() => void client.setCoordinatorOwnBoxTransfers(!ownBox)}
                        />
                    </div>
                )}
                {enabled !== undefined && autoSpawns !== undefined && (
                    <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                        <span id="mj-settings-auto-spawns">Auto-approve spawns and chat invites I ask for</span>
                        <button
                            type="button"
                            role="switch"
                            className="mj_SettingsSheet_switch"
                            data-setting="auto_approve_coordinator_spawns"
                            disabled={!enabled}
                            aria-checked={autoSpawns}
                            aria-labelledby="mj-settings-auto-spawns"
                            onClick={() =>
                                void client.patchUserSettings({ auto_approve_coordinator_spawns: !autoSpawns })
                            }
                        />
                    </div>
                )}
                {/* Always mounted, so a lock that arrives later is announced; empty it takes no room. */}
                <p className={lockText ? note : "mj_SrOnly"} data-setting="approval-lock" role="status">
                    {lockText}
                </p>
                {keysError && keyLock === undefined && (
                    <p className={`${note} mj_SettingsSheet_lockNote_retry`} role="alert">
                        <span>{keysError}</span>
                        <button
                            type="button"
                            className="mj_SettingsSheet_rowButton"
                            data-setting="approval-keys-retry"
                            onClick={() => void client.loadApprovalKeys()}
                        >
                            Retry
                        </button>
                    </p>
                )}
                {zone !== undefined && (
                    <HomeTimeZone value={zone} save={(time_zone) => void client.patchUserSettings({ time_zone })} />
                )}
                {onOpenRoutines && (
                    <div className="mj_SettingsSheet_row">
                        <span>Routines</span>
                        <button
                            type="button"
                            className="mj_SettingsSheet_rowButton"
                            data-setting="routines"
                            onClick={onOpenRoutines}
                        >
                            Routines…
                        </button>
                    </div>
                )}
            </div>
            {state?.error ? (
                <p className="mj_SettingsSheet_error" role="alert">
                    Couldn't save: {state.error}
                </p>
            ) : null}
            {transferState?.error ? (
                <p className="mj_SettingsSheet_error" role="alert">
                    Couldn't save: {transferState.error}
                </p>
            ) : null}
            {ownBoxState?.error ? (
                <p className="mj_SettingsSheet_error" role="alert">
                    Couldn't save: {ownBoxState.error}
                </p>
            ) : null}
            {autoSpawnsError ? (
                <p className="mj_SettingsSheet_error" role="alert">
                    Couldn't save: {autoSpawnsError}
                </p>
            ) : null}
            {zoneError && (
                <p className="mj_SettingsSheet_error" role="alert">
                    Couldn't save: {zoneError}
                </p>
            )}
            {saveError ? (
                <p className="mj_SettingsSheet_error" role="alert">
                    {saveError}
                </p>
            ) : null}
        </section>
    );
}

function CoordinatorPictureSetting({
    client,
    picture,
    fresh,
}: {
    client: MatronJournalClient;
    picture: string | null;
    fresh: boolean;
}): React.ReactElement {
    const input = useRef<HTMLInputElement>(null);
    const saving = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorAvatarSaving);
    const error = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorAvatarError);
    return (
        <div
            className="mj_SettingsSheet_row mj_SettingsSheet_coordinatorRow"
            data-setting="coordinator-picture"
            aria-busy={saving}
        >
            <span className="mj_SettingsSheet_switchText">
                <span>Picture</span>
                {error && (
                    <span className="mj_SettingsSheet_error" role="alert">
                        {error}
                    </span>
                )}
            </span>
            <span className="mj_SettingsSheet_rowActions">
                <span className="mj_SettingsSheet_coordinatorPicture">
                    <CoordinatorAvatar picture client={client} fallback={fresh ? CoordinatorIcon : PersonCheckIcon} />
                </span>
                <input
                    ref={input}
                    type="file"
                    accept={AVATAR_PICTURE_TYPES}
                    aria-label="Coordinator picture"
                    hidden
                    disabled={saving}
                    onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void client.setCoordinatorAvatar(() => prepareAvatarPicture(file));
                    }}
                />
                <button
                    type="button"
                    className="mj_SettingsSheet_rowButton"
                    disabled={saving}
                    onClick={() => input.current?.click()}
                >
                    Choose…
                </button>
                {picture !== null && (
                    <button
                        type="button"
                        className="mj_SettingsSheet_rowButton mj_SettingsSheet_rowButton_critical"
                        disabled={saving}
                        onClick={() => void client.setCoordinatorAvatar(null)}
                    >
                        Remove
                    </button>
                )}
            </span>
        </div>
    );
}

const PERMISSION_HELP: Record<DesktopNotificationsState["permission"], string> = {
    unsupported: "This browser can't show notifications.",
    default: "Your browser will ask to allow notifications from Matron.",
    granted: "Allowed in this browser.",
    denied: "Blocked in this browser. Allow notifications for this site in the browser's settings to turn them on.",
};

function DesktopNotifications({ client }: { client: MatronJournalClient }): React.ReactElement {
    const notifier = notificationsFor(client);
    const state = useSyncExternalStore(notifier.subscribe, notifier.getSnapshot);
    const blocked = state.permission === "unsupported" || state.permission === "denied";
    const newSettings = useNewSettings();
    const fresh = process.env.MATRON_FIXTURES === "false" || newSettings;
    const desktop = (
        <>
            <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                <span className="mj_SettingsSheet_switchText">
                    <span id="mj-settings-desktop-notifications">Desktop notifications</span>
                    <span
                        id="mj-settings-desktop-notifications-help"
                        className="mj_SettingsSheet_help"
                        data-permission={state.permission}
                    >
                        {PERMISSION_HELP[state.permission]}
                    </span>
                </span>
                <button
                    type="button"
                    role="switch"
                    className="mj_SettingsSheet_switch"
                    data-setting="desktop-notifications"
                    aria-checked={state.enabled}
                    aria-labelledby="mj-settings-desktop-notifications"
                    aria-describedby="mj-settings-desktop-notifications-help"
                    disabled={blocked}
                    onClick={() => (state.enabled ? notifier.disable() : void notifier.enable())}
                />
            </div>
            <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                <span className="mj_SettingsSheet_switchText">
                    <span id="mj-settings-notification-sound">Play sound</span>
                </span>
                <button
                    type="button"
                    role="switch"
                    className="mj_SettingsSheet_switch"
                    data-setting="notification-sound"
                    aria-checked={state.enabled && state.sound}
                    aria-labelledby="mj-settings-notification-sound"
                    disabled={!state.enabled}
                    onClick={() => notifier.setSound(!state.sound)}
                />
            </div>
        </>
    );
    const shownWhile = (
        <p className="mj_SettingsSheet_help">
            Shown while Matron is open in a tab, for what your notification settings send to this device. Nothing shows
            for the conversation you are looking at.
        </p>
    );
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-notifications">
            <h3 id="mj-settings-notifications" className="mj_SettingsSheet_groupTitle">
                Notifications
            </h3>
            {fresh ? (
                // The new look orders the rows as the design does: Mode, the two desktop rows, This device.
                <NotifySettingsRows client={client} desktop={desktop} shownWhile={shownWhile} />
            ) : (
                <>
                    <div className="mj_SettingsSheet_rows">{desktop}</div>
                    {shownWhile}
                    <NotifySettingsRows client={client} />
                </>
            )}
        </section>
    );
}

const NOTIFY_MODES: readonly NotifyMode[] = ["coordinator", "all", "custom"];
const NOTIFY_DEVICE_LEVELS: readonly NotifyDeviceLevel[] = ["all", "needs_me", "off"];
// The new look's shorter segment labels, as the design has them.
const NOTIFY_MODE_SHORT: Record<NotifyMode, string> = {
    coordinator: "Coordinator",
    all: "Every session",
    custom: "Custom",
};
const NOTIFY_DEVICE_SHORT: Record<NotifyDeviceLevel, string> = { all: "All", needs_me: "Needs-me only", off: "Off" };

/**
 * What may notify the user, as the Mac's Settings → Notifications edits it (journal GET/PUT
 * /notify): the mode, the event switches and the per-conversation overrides are synced per user,
 * so a change here reaches the phone and the Mac at once; "On this device" is this browser's own.
 * Every change shows at once and is taken back if the journal refuses it.
 *
 * In the new look (`desktop` given) the mode and this device's level are segmented rows around the
 * desktop rows, in one list, with the rest below.
 */
function NotifySettingsRows({
    client,
    desktop,
    shownWhile,
}: {
    client: MatronJournalClient;
    desktop?: React.ReactNode;
    shownWhile?: React.ReactNode;
}): React.ReactElement | null {
    const notifier = notificationsFor(client);
    const { view, error, now } = useSyncExternalStore(notifier.subscribeSettings, notifier.getSettingsSnapshot);
    const conversations = useSyncExternalStore(client.subscribe, () => client.getSnapshot().conversations);
    const peopleChats = useSyncExternalStore(client.subscribe, () => client.getSnapshot().peopleChatEnabled);
    const fresh = process.env.MATRON_FIXTURES === "false" || desktop !== undefined;
    // On opening as well as on every connect: a change missed while the socket was down is caught here.
    useEffect(() => {
        void notifier.refreshSettings();
    }, [notifier]);

    if (view === null || view === undefined) {
        // Not read yet, or the read failed: a note, not an alert — nothing was lost.
        const note =
            view === null ? (
                <p className="mj_SettingsSheet_help">This server doesn't support notification settings yet.</p>
            ) : error ? (
                <p className="mj_SettingsSheet_help">{error}.</p>
            ) : null;
        if (!fresh) return note;
        return (
            <>
                <div className="mj_SettingsSheet_rows">{desktop}</div>
                {shownWhile}
                {note}
            </>
        );
    }
    const overrides = activeOverrides(view, now);
    const titleOf = (convoId: string): string => {
        const conversation = conversations.find((candidate) => candidate.id === convoId);
        return conversation ? displayTitle(conversation) : convoId;
    };
    const modes = NOTIFY_MODES.map((mode) => (
        <label key={mode} className="mj_SettingsSheet_row mj_SettingsSheet_radioRow">
            <input
                type="radio"
                name="mj-settings-notify-mode"
                data-notify-mode={mode}
                checked={view.mode === mode}
                onChange={() => void notifier.changeSettings({ kind: "mode", mode })}
            />
            <span className="mj_SettingsSheet_switchText">
                <span>{fresh ? NOTIFY_MODE_SHORT[mode] : NOTIFY_MODE_TITLES[mode].title}</span>
                {!fresh && <span className="mj_SettingsSheet_help">{NOTIFY_MODE_TITLES[mode].subtitle}</span>}
            </span>
        </label>
    ));
    const coordinatorNote = view.mode === "coordinator" && !view.has_coordinator && (
        <p className="mj_SettingsSheet_help">Until a Coordinator is set, Coordinator mode acts as Every session.</p>
    );
    const setLevel = (level: NotifyDeviceLevel): void => void notifier.changeSettings({ kind: "device_level", level });
    const rest = (
        <>
            <h4 className="mj_SettingsSheet_groupTitle">Events</h4>
            <div className="mj_SettingsSheet_rows">
                {NOTIFY_EVENTS.filter((event) => event !== "people" || peopleChats).map((event) => {
                    const id = `mj-settings-notify-event-${event}`;
                    const locked = event === "prompts";
                    const checked = view.events[event] ?? event === "people";
                    return (
                        <div key={event} className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                            <span className="mj_SettingsSheet_switchText">
                                <span id={id}>{NOTIFY_EVENT_TITLES[event]}</span>
                                {locked && (
                                    <span className="mj_SettingsSheet_help">
                                        Always on: an unanswered prompt blocks an agent.
                                    </span>
                                )}
                            </span>
                            <button
                                type="button"
                                role="switch"
                                className="mj_SettingsSheet_switch"
                                data-notify-event={event}
                                aria-checked={locked || checked}
                                aria-labelledby={id}
                                disabled={locked}
                                onClick={() => void notifier.changeSettings({ kind: "event", event, on: !checked })}
                            />
                        </div>
                    );
                })}
            </div>
            {view.mode !== "custom" && <p className="mj_SettingsSheet_help">Changing a switch moves you to Custom.</p>}
        </>
    );
    const tail = (
        <>
            {overrides.length > 0 && (
                <>
                    <h4 className="mj_SettingsSheet_groupTitle">Conversation overrides</h4>
                    <div className="mj_SettingsSheet_rows">
                        {overrides.map((row) => (
                            <div
                                key={row.convo_id}
                                className="mj_SettingsSheet_row mj_SettingsSheet_switchRow"
                                data-notify-override={row.convo_id}
                            >
                                <span className="mj_SettingsSheet_switchText">
                                    <span className="mj_SettingsSheet_overrideTitle">{titleOf(row.convo_id)}</span>
                                    <span className="mj_SettingsSheet_help">
                                        {convoNotifySummary(convoNotifyState(view, row.convo_id, now), now)}
                                    </span>
                                </span>
                                <button
                                    type="button"
                                    className={fresh ? "mj_SettingsSheet_rowButton" : "mj_SettingsSheet_clear"}
                                    aria-label={`Clear the override for ${titleOf(row.convo_id)}`}
                                    onClick={() =>
                                        void notifier.changeSettings({ kind: "clear_convo", convoId: row.convo_id })
                                    }
                                >
                                    Clear
                                </button>
                            </div>
                        ))}
                    </div>
                </>
            )}
            <p className="mj_SettingsSheet_help">
                Events that don't notify still update the lists and unread dots. Each conversation's own level and mute
                are in the bell menu in its header.
            </p>
            {error && (
                <p className="mj_SettingsSheet_error" role="alert">
                    {error}
                </p>
            )}
        </>
    );

    if (fresh) {
        return (
            <>
                <div className="mj_SettingsSheet_rows">
                    <div className="mj_SettingsSheet_row mn_SetSegmentsRow" data-row="notify-mode">
                        <span className="mj_SettingsSheet_switchText">
                            <span id="mj-settings-notify-mode">Mode</span>
                            <span className="mj_SettingsSheet_help">Synced across your devices</span>
                            <span className="mj_SettingsSheet_help" data-mode-help>
                                {NOTIFY_MODE_TITLES[view.mode].subtitle}
                            </span>
                        </span>
                        <div className="mn_SetSegments" role="radiogroup" aria-labelledby="mj-settings-notify-mode">
                            {modes}
                        </div>
                    </div>
                    {desktop}
                    <div className="mj_SettingsSheet_row mn_SetSegmentsRow">
                        <span className="mj_SettingsSheet_switchText">
                            <span id="mj-settings-notify-device">This device</span>
                            <span className="mj_SettingsSheet_help">Level for this device</span>
                        </span>
                        <div
                            className="mn_SetSegments"
                            role="radiogroup"
                            aria-labelledby="mj-settings-notify-device"
                            data-setting="notify-device-level"
                        >
                            {NOTIFY_DEVICE_LEVELS.map((level) => (
                                <label key={level}>
                                    <input
                                        type="radio"
                                        name="mj-settings-notify-device"
                                        data-notify-level={level}
                                        checked={view.device_level === level}
                                        onChange={() => setLevel(level)}
                                    />
                                    <span className="mj_SettingsSheet_switchText">
                                        <span>{NOTIFY_DEVICE_SHORT[level]}</span>
                                    </span>
                                </label>
                            ))}
                        </div>
                    </div>
                </div>
                {shownWhile}
                {coordinatorNote}
                {rest}
                {tail}
            </>
        );
    }
    return (
        <>
            <h4 id="mj-settings-notify-mode" className="mj_SettingsSheet_groupTitle">
                Notify me about
            </h4>
            <div className="mj_SettingsSheet_rows" role="radiogroup" aria-labelledby="mj-settings-notify-mode">
                {modes}
            </div>
            {coordinatorNote}
            {rest}
            <div className="mj_SettingsSheet_rows">
                <label className="mj_SettingsSheet_row">
                    <span>On this device</span>
                    <select
                        className="mj_SettingsSheet_select"
                        data-setting="notify-device-level"
                        value={view.device_level}
                        onChange={(event) => setLevel(event.target.value as NotifyDeviceLevel)}
                    >
                        {NOTIFY_DEVICE_LEVELS.map((level) => (
                            <option key={level} value={level}>
                                {NOTIFY_DEVICE_LEVEL_TITLES[level]}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {tail}
        </>
    );
}

/** Read the registered name from the same roster as Devices, whenever Account opens. */
function AccountDeviceValue({
    client,
    deviceId,
}: {
    client: MatronJournalClient;
    deviceId: number;
}): React.ReactElement {
    const [name, setName] = useState<string>();
    useEffect(() => {
        let active = true;
        void client.listDevices().then(
            (devices) => {
                if (active) setName(devices.find((device) => device.device_id === deviceId)?.name?.trim());
            },
            () => {
                // Older journals may not expose a device roster.
            },
        );
        return () => {
            active = false;
        };
    }, [client, deviceId]);

    return <span title={String(deviceId)}>{name || `Device ${deviceId}`}</span>;
}

/** Bind the account's settings only when the sheet or page actually opens. */
export function ConnectedSettingsSheet({
    setAccountOpen,
    setCoordinatorSheet,
    ...props
}: Pick<React.ComponentProps<typeof SettingsSheet>, "client" | "fullscreen" | "onClose"> & {
    setAccountOpen: (open: boolean) => void;
    setCoordinatorSheet: (sheet: { kind: "chooser" | "routines"; fromSettings: true }) => void;
}): React.ReactElement {
    const { client } = props;
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const phone = useWindowAtMost(SHELL_PHONE_MAX);
    const shell = useLook("shell");
    const openCoordinator = (kind: "chooser" | "routines"): void => {
        setAccountOpen(false);
        setCoordinatorSheet({ kind, fromSettings: true });
    };
    return (
        <SettingsSheet
            {...props}
            phoneSectionTabs={shell === "new" && phone && shellTabBarVisible(state)}
            onChooseCoordinator={() => openCoordinator("chooser")}
            onOpenRoutines={() => openCoordinator("routines")}
            onChatOpened={() => setAccountOpen(false)}
            onSignOut={() => {
                setAccountOpen(false);
                void client.signOut();
            }}
            integrationsEnabled={state.features?.integrations_v1 === true}
            session={state.session}
            connection={state.connection}
            notices={state.userSettingsUnsupported ? undefined : state.userSettings?.notices}
            noticesError={state.userSettingsError}
            autoArchiveDays={state.userSettingsUnsupported ? undefined : state.userSettings?.auto_archive_days}
            autoArchiveError={state.autoArchiveError}
            onAutoArchiveChange={(days) => void client.setAutoArchiveDays(days)}
            onLoadSettings={() => void client.loadSettings()}
            onNoticesChange={(value) => void client.setNoticesSetting(value)}
        />
    );
}

/** Settings → Display mode: how much of the agents' work shows (the journal's `display_mode`). */
function DisplayModeGroup({ client, suffix }: { client: MatronJournalClient; suffix: string }): React.ReactElement {
    const mode = useDisplayMode(client);
    const error = useSyncExternalStore(client.subscribe, () => client.getSnapshot().displayModeError);
    const titleId = `mj-settings-display-mode${suffix}`;
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby={titleId}>
            <h3 id={titleId} className="mj_SettingsSheet_groupTitle">
                Display mode
            </h3>
            <div className="mj_SettingsSheet_rows" role="radiogroup" aria-labelledby={titleId}>
                {DISPLAY_MODES.map((choice) => (
                    <label key={choice.value} className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                        <span className="mj_SettingsSheet_switchText">
                            <span>{choice.label}</span>
                            <span id={`${titleId}-${choice.value}-help`} className="mj_SettingsSheet_help">
                                {choice.help}
                            </span>
                        </span>
                        <input
                            type="radio"
                            name={titleId}
                            value={choice.value}
                            data-setting="display-mode"
                            checked={mode === choice.value}
                            aria-describedby={`${titleId}-${choice.value}-help`}
                            onChange={() => void client.setDisplayMode(choice.value)}
                        />
                    </label>
                ))}
            </div>
            {error ? (
                <p className="mj_SettingsSheet_error" role="alert">
                    Couldn't save: {error}
                </p>
            ) : null}
        </section>
    );
}

export function SettingsSheet({
    client,
    session,
    connection,
    notices,
    noticesError,
    autoArchiveDays,
    autoArchiveError,
    onAutoArchiveChange,
    onLoadSettings,
    onNoticesChange,
    onChooseCoordinator,
    onOpenRoutines,
    onSignOut,
    onClose,
    onChatOpened,
    phoneSectionTabs = false,
    integrationsEnabled = false,
    fullscreen = false,
}: {
    client: MatronJournalClient;
    session?: Session;
    connection: string;
    /** The notices setting; undefined hides the switch (not known yet, or an older journal). */
    notices?: boolean;
    /** The last failed save of the setting. */
    noticesError?: string;
    /** Days before an idle chat is archived (0 = off); undefined hides the row (an older journal). */
    autoArchiveDays?: number;
    /** The last failed save of the auto-archive setting. */
    autoArchiveError?: string;
    onAutoArchiveChange?: (days: number) => void;
    /** Fetch the settings (on open). */
    onLoadSettings?: () => void;
    onNoticesChange?: (notices: boolean) => void;
    /** Settings → Coordinator → Change… / Choose…: the parent opens the chooser in this sheet's place. */
    onChooseCoordinator?: () => void;
    /** Settings → Coordinator → Routines…: the parent opens the Routines sheet in this sheet's place. */
    onOpenRoutines?: () => void;
    onSignOut: () => void;
    onClose: () => void;
    onChatOpened?: () => void;
    phoneSectionTabs?: boolean;
    integrationsEnabled?: boolean;
    fullscreen?: boolean;
}): React.ReactElement {
    const preference = useSyncExternalStore(subscribe, getSnapshot);
    const shellLook = useLook("shell");
    const settingsLook = useLook("settings");
    const sheetRef = useRef<HTMLDivElement>(null);
    const [listPage, setListPage] = useState(true);
    const withTabs = phoneSectionTabs && settingsLook === "new" && listPage;
    const withTabsRef = useRef(withTabs);
    withTabsRef.current = withTabs;
    // The latest onClose without re-running the focus effect when a caller passes a new function.
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const pressStartedOnScrim = useRef(false);
    const onLoadSettingsRef = useRef(onLoadSettings);
    onLoadSettingsRef.current = onLoadSettings;
    // Bumped by a password change, so Devices re-reads a roster that may have lost devices.
    const [devicesRevision, setDevicesRevision] = useState(0);

    useEffect(() => {
        onLoadSettingsRef.current?.();
    }, []);

    useEffect(() => {
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        sheetRef.current?.focus();
        if (fullscreen) return;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape" && !event.defaultPrevented) {
                event.preventDefault();
                onCloseRef.current();
                return;
            }
            if (event.key !== "Tab") return;
            // A modal: Tab cycles inside the sheet (same pattern as the event-source sheet).
            const focusable = [
                ...(sheetRef.current?.querySelectorAll<HTMLElement>(
                    "button:not([disabled]), select:not([disabled]), input:not([disabled])",
                ) ?? []),
            ];
            if (withTabsRef.current) {
                // Settings and the section tabs are one phone destination. Keep focus on
                // that page (not on the covered destination) and include its navigation.
                const controls = [
                    ...focusable,
                    ...document.querySelectorAll<HTMLElement>('[data-testid="shell-tab-bar"] button'),
                ].filter((element) => element.getClientRects().length > 0);
                if (!controls.length) return;
                const index = controls.indexOf(document.activeElement as HTMLElement);
                const next =
                    index < 0
                        ? event.shiftKey
                            ? controls.length - 1
                            : 0
                        : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
                event.preventDefault();
                controls[next].focus();
                return;
            }
            if (focusable.length === 0) return;
            // The control Tab would leave from, and the one it wraps to (reversed for Shift+Tab).
            const [from, to] = event.shiftKey
                ? [focusable[0], focusable[focusable.length - 1]]
                : [focusable[focusable.length - 1], focusable[0]];
            // On the dialog itself (where focus lands on open, or after a click on the sheet chrome)
            // counts as outside the controls: either direction would otherwise step out of the sheet.
            if (document.activeElement === from || !focusable.includes(document.activeElement as HTMLElement)) {
                event.preventDefault();
                to.focus();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("keydown", onKey);
            if (opener?.isConnected) opener.focus();
        };
    }, []);

    const connectionLabel =
        connection === "online" ? "Connected" : connection === "connecting" ? "Connecting…" : "Offline";

    const fresh = process.env.MATRON_FIXTURES === "false" || settingsLook === "new";
    const accountRows: ReadonlyArray<[string, React.ReactNode]> = [
        ["User", session?.username ?? "Signed out"],
        ["Server", session?.serverUrl ? (fullscreen ? new URL(session.serverUrl).host : session.serverUrl) : "—"],
        [
            "Device",
            session ? <AccountDeviceValue key={session.deviceId} client={client} deviceId={session.deviceId} /> : "—",
        ],
        ["Connection", connectionLabel],
    ];
    const securitySettings = (
        <>
            <SecuritySettings
                accountFirst={fullscreen}
                client={client}
                onPasswordChanged={() => setDevicesRevision((n) => n + 1)}
            >
                {fresh &&
                    accountRows.map(([label, value]) => (
                        <div key={label} className="mj_SettingsSheet_row">
                            <span>{label}</span>
                            <span className="mn_SetValue">{value}</span>
                        </div>
                    ))}
            </SecuritySettings>
            <PasskeySettings client={client} />
        </>
    );

    const developerGroup = (suffix = ""): React.ReactElement => <DisplayModeGroup client={client} suffix={suffix} />;

    const groups: Record<Exclude<SettingsGroupKey, "integrations">, React.ReactNode> = {
        // The new look follows the design: email, password and two-factor lead Account, then who
        // and where this is; Security keeps nothing a browser can set (app lock is the apps' own).
        account: fresh ? (
            securitySettings
        ) : (
            <>
                <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-account">
                    <h3 id="mj-settings-account" className="mj_SettingsSheet_groupTitle">
                        Account
                    </h3>
                    <dl className="mj_SettingsSheet_rows">
                        <div className="mj_SettingsSheet_row">
                            <dt>User</dt>
                            <dd>{session?.username ?? "Signed out"}</dd>
                        </div>
                        <div className="mj_SettingsSheet_row">
                            <dt>Server</dt>
                            <dd>{session?.serverUrl ?? "—"}</dd>
                        </div>
                        <div className="mj_SettingsSheet_row">
                            <dt>Device</dt>
                            <dd>{session ? session.deviceId : "—"}</dd>
                        </div>
                        <div className="mj_SettingsSheet_row">
                            <dt>Connection</dt>
                            <dd>{connectionLabel}</dd>
                        </div>
                    </dl>
                </section>
            </>
        ),
        appearance: (
            <>
                <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-appearance">
                    <h3 id="mj-settings-appearance" className="mj_SettingsSheet_groupTitle">
                        Appearance
                    </h3>
                    {fresh ? (
                        <div className="mj_SettingsSheet_row mn_SetAppearanceRow">
                            <span className="mj_SettingsSheet_switchText">
                                <span>Appearance</span>
                                <span className="mj_SettingsSheet_help">Light, Dark or System</span>
                            </span>
                            <div
                                className="mj_TrackerSegment mj_SettingsSheet_appearance"
                                role="group"
                                aria-label="Appearance"
                            >
                                {(fresh ? APPEARANCE_ORDER_NEW : APPEARANCE).map((option) => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        data-theme={option.value}
                                        aria-pressed={preference === option.pref}
                                        onClick={() => setTheme(option.pref)}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div
                            className="mj_TrackerSegment mj_SettingsSheet_appearance"
                            role="group"
                            aria-label="Appearance"
                        >
                            {APPEARANCE.map((option) => (
                                <button
                                    key={option.value}
                                    type="button"
                                    data-theme={option.value}
                                    aria-pressed={preference === option.pref}
                                    onClick={() => setTheme(option.pref)}
                                >
                                    {option.label}
                                </button>
                            ))}
                        </div>
                    )}
                    {shellLook === "new" && (
                        <div className="mj_SettingsSheet_row">
                            <span>Keyboard shortcuts</span>
                            <button
                                type="button"
                                className="mj_SettingsSheet_rowButton"
                                data-setting="shortcuts"
                                onClick={() => {
                                    onClose();
                                    // Next frame: once this sheet is gone and focus is back on its
                                    // opener, so the list returns focus there, not to this button.
                                    requestAnimationFrame(() => dispatchShortcutCommand("showShortcuts"));
                                }}
                            >
                                Show…
                            </button>
                        </div>
                    )}
                </section>
            </>
        ),
        security: fresh ? null : securitySettings,
        devices: (
            <>
                <DevicesSettings client={client} session={session} revision={devicesRevision} />
            </>
        ),
        people: (
            <>
                <PeopleSettings client={client} session={session} onChatOpened={onChatOpened ?? onClose} />
            </>
        ),
        users: (
            <>
                <UsersSettings client={client} />
            </>
        ),
        notifications: (
            <>
                <DesktopNotifications client={client} />
            </>
        ),
        developer: developerGroup(),
        newChats: (
            <>
                <NewChatDefaults client={client} fullscreen={fullscreen} />
            </>
        ),
        boxes: (
            <>
                <BoxesDefaults client={client} />
            </>
        ),
        coordinator: (
            <>
                <CoordinatorSettings
                    client={client}
                    onChooseCoordinator={onChooseCoordinator}
                    onOpenRoutines={onOpenRoutines}
                />
            </>
        ),
        forYou:
            notices !== undefined && onNoticesChange ? (
                <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-foryou">
                    <h3 id="mj-settings-foryou" className="mj_SettingsSheet_groupTitle">
                        For you
                    </h3>
                    <div className="mj_SettingsSheet_rows">
                        <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                            <span className="mj_SettingsSheet_switchText">
                                <span id="mj-settings-notices">Send things I need to read to For you</span>
                                <span id="mj-settings-notices-help" className="mj_SettingsSheet_help">
                                    Agents file things you should read as items with a Seen button, instead of leaving
                                    them in chat.
                                </span>
                            </span>
                            <button
                                type="button"
                                role="switch"
                                className="mj_SettingsSheet_switch"
                                data-setting="notices"
                                aria-checked={notices}
                                aria-labelledby="mj-settings-notices"
                                aria-describedby="mj-settings-notices-help"
                                onClick={() => onNoticesChange(!notices)}
                            />
                        </div>
                    </div>
                    {noticesError ? (
                        <p className="mj_SettingsSheet_error" role="alert">
                            Couldn't save: {noticesError}
                        </p>
                    ) : null}
                </section>
            ) : null,
        archive:
            autoArchiveDays !== undefined && onAutoArchiveChange ? (
                <section className="mj_SettingsSheet_group" aria-labelledby="mj-settings-archive">
                    <h3 id="mj-settings-archive" className="mj_SettingsSheet_groupTitle">
                        Archive
                    </h3>
                    <div className="mj_SettingsSheet_rows">
                        <label className="mj_SettingsSheet_row">
                            <span>Archive idle chats</span>
                            <select
                                className="mj_SettingsSheet_select"
                                data-setting="auto_archive_days"
                                aria-describedby="mj-settings-archive-help"
                                value={autoArchiveDays}
                                onChange={(event) => onAutoArchiveChange(Number(event.target.value))}
                            >
                                {(AUTO_ARCHIVE_CHOICES.includes(autoArchiveDays)
                                    ? AUTO_ARCHIVE_CHOICES
                                    : [...AUTO_ARCHIVE_CHOICES, autoArchiveDays].sort((a, b) => a - b)
                                ).map((days) => (
                                    <option key={days} value={days}>
                                        {autoArchiveLabel(days)}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>
                    <p id="mj-settings-archive-help" className="mj_SettingsSheet_help">
                        Chats with no activity move to Archived. Pinned chats, running sessions and chats with open
                        missions or items stay. A new message brings a chat back.
                    </p>
                    {autoArchiveError ? (
                        <p className="mj_SettingsSheet_error" role="alert">
                            Couldn't save: {autoArchiveError}
                        </p>
                    ) : null}
                </section>
            ) : null,
    };

    const layoutGroups = {
        ...groups,
        integrations: integrationsEnabled ? <IntegrationsPage client={client} /> : undefined,
    };

    if (fullscreen)
        return (
            <div
                ref={sheetRef}
                className="mj_SettingsSheet mn_SettingsSheet mn_SettingsScreen"
                role="region"
                aria-labelledby="mj-settings-title"
                tabIndex={-1}
                {...lookAttribute("new")}
            >
                <Suspense fallback={null}>
                    <SettingsLayout
                        groups={layoutGroups}
                        phoneDeveloper={developerGroup("-phone")}
                        onClose={onClose}
                        onSignOut={onSignOut}
                        fullscreen
                    />
                </Suspense>
            </div>
        );

    return (
        <div
            className="mj_SettingsScrim"
            data-palette={settingsLook === "current" ? "current" : undefined}
            // Close only on a press that began on the scrim, so a text-selection drag out of the
            // sheet does not dismiss it.
            onPointerDown={(event) => {
                pressStartedOnScrim.current = event.target === event.currentTarget;
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget && pressStartedOnScrim.current) onClose();
            }}
        >
            <div
                ref={sheetRef}
                className={settingsLook === "new" ? "mj_SettingsSheet mn_SettingsSheet" : "mj_SettingsSheet"}
                role="dialog"
                aria-modal={!withTabs}
                aria-labelledby="mj-settings-title"
                tabIndex={-1}
                {...(settingsLook === "new" ? lookAttribute("new") : {})}
            >
                {settingsLook === "new" ? (
                    <Suspense fallback={null}>
                        <SettingsLayout
                            groups={layoutGroups}
                            phoneDeveloper={developerGroup("-phone")}
                            onClose={onClose}
                            onSignOut={onSignOut}
                            onListPageChange={setListPage}
                        />
                    </Suspense>
                ) : (
                    <>
                        <header className="mj_SettingsSheet_head">
                            <h2 id="mj-settings-title">Settings</h2>
                            <button type="button" className="mj_SettingsSheet_done" onClick={onClose}>
                                Done
                            </button>
                        </header>
                        {groups.account}
                        {groups.appearance}
                        {groups.security}
                        {groups.devices}
                        {groups.people}
                        {groups.users}
                        {groups.notifications}
                        {groups.developer}
                        {groups.newChats}
                        {groups.boxes}
                        {groups.coordinator}
                        {groups.forYou}
                        {groups.archive}
                        <button
                            type="button"
                            className="mj_SettingsSheet_signOut"
                            data-action="sign-out"
                            onClick={onSignOut}
                        >
                            Sign out
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}
