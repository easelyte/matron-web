/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useMemo, type ComponentProps } from "react";

import { NavRail, type NavKey } from "../../NavRail";
import {
    BoxesIcon,
    ChannelLinesIcon,
    ChatBubbleIcon,
    InboxTrayIcon,
    LensIcon,
    LayersIcon,
    MemoryMarkIcon,
    CoordinatorIcon,
    GearIcon,
} from "./rail-icons";

import { useInstalledWindow } from "./installed-window";
import { isMacPlatform } from "../../jump-to-message";
import { formatShortcut, type ShellDestination } from "./shell-shortcuts";
import { destinationAriaKeyShortcut, destinationShortcutLabel } from "./rail-shortcuts";

/** The rail's entries and the shell destination each one's digit key reaches. */
/** The new frame's rail: Conversations is Chats, and Ops is Boxes (the Ops page's boxes). */
const NEW_RAIL_LABELS: Partial<Record<NavKey, string>> = { conversations: "Chats", ops: "Boxes" };
const RAIL_DESTINATIONS: ReadonlyArray<[NavKey | "coordinator", ShellDestination]> = [
    ["coordinator", "coordinator"],
    ["projects", "projects"],
    ["decisions", "forYou"],
    ["conversations", "chats"],
    ["memories", "memories"],
    ["ops", "ops"],
];

const icons = {
    coordinator: CoordinatorIcon,
    projects: LayersIcon,
    decisions: InboxTrayIcon,
    conversations: ChatBubbleIcon,
    search: LensIcon,
    channels: ChannelLinesIcon,
    memories: MemoryMarkIcon,
    ops: BoxesIcon,
};

export function NewNavRail(props: ComponentProps<typeof NavRail>): React.ReactElement {
    // The new frame's rail tooltips carry each destination's key, as the shortcut list shows it:
    // Alt (Option) digits in a browser tab, ⌘ / Ctrl digits and ⌘, for Settings in the installed window.
    // The installed window follows its display mode (going full screen, folding the title bar);
    // the platform doesn't change while the page is up.
    const installedWindow = useInstalledWindow();
    const mac = useMemo(() => isMacPlatform(), []);
    const { railShortcuts, settingsKey } = useMemo(() => {
        const shellKeys = { installed: installedWindow, mac };
        return {
            railShortcuts: Object.fromEntries(
                RAIL_DESTINATIONS.map(([nav, destination]) => [
                    nav,
                    {
                        label: destinationShortcutLabel(destination, shellKeys),
                        aria: destinationAriaKeyShortcut(destination, shellKeys),
                    },
                ]),
            ),
            settingsKey: installedWindow ? ` (${formatShortcut({ mod: "primary", key: "," }, mac)})` : "",
        };
    }, [installedWindow, mac]);

    const coordinator = props.coordinator;
    const needs = coordinator?.needsYou ?? 0;
    const coordinatorEntry =
        coordinator && needs > 0
            ? {
                  ...coordinator,
                  needsBadge: (
                      <span className="mj_NavRail_badge mj_NavRail_badge_needs">{needs > 99 ? "99+" : needs}</span>
                  ),
                  accessibleName:
                      `Coordinator, ${needs} need${needs === 1 ? "s" : ""} you` +
                      (coordinator.unread > 0 ? `, ${coordinator.unread} unread` : ""),
              }
            : coordinator;
    const connectionName = props.connection === "online" ? "connected" : props.connection;
    return (
        <NavRail
            {...props}
            labels={NEW_RAIL_LABELS}
            shortcuts={railShortcuts}
            icons={icons}
            coordinator={coordinatorEntry}
            footer={
                <button
                    className="mj_NavRail_entry mj_NavRail_settings"
                    data-nav="settings"
                    aria-current={props.active === "settings" ? "page" : undefined}
                    type="button"
                    aria-label={`Settings, ${connectionName}`}
                    title={`Settings${settingsKey} · ${props.connection === "connecting" ? "connecting…" : connectionName}`}
                    onClick={props.onSettings}
                >
                    <span className="mj_NavRail_icon" aria-hidden="true">
                        <GearIcon />
                        <span
                            className={`mj_NavRail_status mj_NavRail_status_${props.connection}`}
                            aria-hidden="true"
                        />
                    </span>
                    <span className="mj_NavRail_label" aria-hidden="true">
                        Settings
                    </span>
                </button>
            }
        />
    );
}
