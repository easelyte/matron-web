/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings groups in the new look: the side list's order and what search matches. Search is a
 * case-insensitive substring match over a group's name and the labels of its rows, so typing
 * "coordinator" or "transfers" finds the group that holds that row.
 */

export type SettingsGroupKey =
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
    | "users"
    | "developer";

export interface SettingsGroup {
    key: SettingsGroupKey;
    label: string;
    /** Row labels and other words a search should find this group by. */
    keywords: string;
}

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroup> = [
    { key: "newChats", label: "New chats", keywords: "default model default effort" },
    { key: "boxes", label: "Boxes", keywords: "box defaults agent model effort claude codex" },
    {
        key: "coordinator",
        label: "Coordinator",
        keywords:
            "coordinator conversation change clear choose approve chats spawns file transfers auto-approve routines approval key",
    },
    { key: "notifications", label: "Notifications", keywords: "desktop notifications sound browser alerts" },
    { key: "account", label: "Account", keywords: "user server device connection" },
    {
        key: "appearance",
        label: "Appearance",
        keywords:
            "theme light dark system plain tool cards look new for you settings boxes app frame navigation keyboard shortcuts",
    },
    { key: "forYou", label: "For you", keywords: "send things i need to read notices seen" },
    { key: "archive", label: "Archive", keywords: "archive idle chats auto-archive" },
    {
        key: "security",
        label: "Security",
        keywords: "password two-factor authenticator recovery codes email",
    },
    { key: "devices", label: "Devices", keywords: "rename revoke tag link a device add agent pair" },
    { key: "people", label: "People", keywords: "contacts invite link other journals" },
    { key: "users", label: "Users", keywords: "admin users accounts" },
    { key: "developer", label: "Developer", keywords: "developer view tool calls commands" },
];

/** The group the side list opens on. */
export const FIRST_GROUP: SettingsGroupKey = "account";

/** The groups a search matches, in list order; every group for an empty query. */
export function matchGroups(query: string, groups: ReadonlyArray<SettingsGroup> = SETTINGS_GROUPS): SettingsGroup[] {
    const q = query.trim().toLowerCase();
    if (!q) return [...groups];
    return groups.filter((group) => `${group.label} ${group.keywords}`.toLowerCase().includes(q));
}
