/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings groups in the new look: the side list's order and what search matches. Search is a
 * case-insensitive substring match over a group's name and the labels of its rows, so typing
 * "coordinator" or "transfers" finds the group that holds that row.
 *
 * The groups and their rows follow the design: email, password and two-factor sit in Account. The
 * design's Security group holds only App lock, which the Mac and iPhone apps have and a browser
 * does not, so the list leaves Security out and a search for it finds Account.
 */

export type SettingsGroupKey =
    | "integrations"
    | "newChats"
    | "boxes"
    | "coordinator"
    | "notifications"
    | "account"
    | "appearance"
    | "forYou"
    | "archive"
    | "security"
    | "devices"
    | "people"
    | "peopleChats"
    | "users"
    | "developer";

export interface SettingsGroup {
    key: SettingsGroupKey;
    label: string;
    /** Row labels and other words a search should find this group by. */
    keywords: string;
}

export const INTEGRATIONS_GROUP: SettingsGroup = {
    key: "integrations",
    label: "Integrations",
    keywords: "connected services tools",
};

export const PEOPLE_CHATS_GROUP: SettingsGroup = {
    key: "peopleChats",
    label: "People chats",
    keywords: "safety open careful strict custom adjust posting",
};

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroup> = [
    {
        key: "newChats",
        label: "New chats",
        keywords: "default effort default model offer to move pins to a new session remember my last choices",
    },
    { key: "boxes", label: "Boxes", keywords: "box defaults agent model effort claude codex" },
    {
        key: "coordinator",
        label: "Coordinator",
        keywords:
            "coordinator conversation picture avatar pick choose change clear approve chats spawns file transfers auto-approve routines home time zone approval key",
    },
    {
        key: "notifications",
        label: "Notifications",
        keywords:
            "mode synced every session custom desktop notifications play sound this device level needs-me only events overrides browser alerts",
    },
    {
        key: "account",
        label: "Account",
        keywords:
            "account email change password two-factor authentication authenticator passkey recovery codes security user server device connection",
    },
    {
        key: "appearance",
        label: "Appearance",
        keywords: "appearance light dark system theme keyboard shortcuts",
    },
    { key: "forYou", label: "For you", keywords: "send things i need to read notices seen" },
    { key: "archive", label: "Archive", keywords: "archive idle chats auto-archive" },
    {
        key: "devices",
        label: "Devices",
        keywords: "this device rename revoke sign out tag link a device qr code add agent pair refresh",
    },
    { key: "people", label: "People", keywords: "contacts invite link other journals" },
    { key: "users", label: "Users", keywords: "admin users accounts" },
    { key: "developer", label: "Display mode", keywords: "quiet standard developer tool steps commands" },
];

/** The group the side list opens on. */
export const FIRST_GROUP: SettingsGroupKey = "account";

/** The groups a search matches, in list order; every group for an empty query. */
export function matchGroups(query: string, groups: ReadonlyArray<SettingsGroup> = SETTINGS_GROUPS): SettingsGroup[] {
    const q = query.trim().toLowerCase();
    if (!q) return [...groups];
    return groups.filter((group) => `${group.label} ${group.keywords}`.toLowerCase().includes(q));
}
