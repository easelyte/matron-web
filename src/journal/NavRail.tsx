/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Mac app's navigation rail (MacNavColumn.swift): a fixed 72px column of large icons with
 * labels beneath, a red count badge on entries that need the user (on Conversations, the people
 * chats with something new, marked as unread rather than needing the user), and the app's
 * chrome (theme, settings, account) at its foot. Entries route to the tracker views or back to
 * the conversation list; the parent owns that routing, so this component knows nothing about
 * the client. The Mac's Coordinator entry is omitted: the web has no Coordinator conversation
 * setting to open (decision on the tracker).
 */

import React from "react";

import type { MatronJournalClient } from "./client";
import { CoordinatorAvatar } from "./CoordinatorAvatar";
import { shortcutLabel } from "./shortcuts";
import {
    ConversationsIcon,
    DecisionsIcon,
    FileIcon,
    MemoriesIcon,
    PersonCheckIcon,
    ProjectsIcon,
    PulseIcon,
    SearchIcon,
    SettingsIcon,
} from "./icons";

export type NavKey = "search" | "projects" | "docs" | "decisions" | "conversations" | "memories" | "ops";

/** `conversations` is the journal's count of people chats with something new, never of messages. */
export type NavCounts = Partial<Record<NavKey, number>>;

/** Width of the rail in CSS px; the list panel's resizer subtracts it. */
export const NAV_RAIL_WIDTH = 72;

const ENTRIES: ReadonlyArray<{
    key: NavKey;
    label: string;
    Icon: (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;
}> = [
    { key: "projects", label: "Projects", Icon: ProjectsIcon },
    // "For you" (was "Decisions"): questions, things to read and secret requests. The key stays.
    { key: "decisions", label: "For you", Icon: DecisionsIcon },
    { key: "conversations", label: "Conversations", Icon: ConversationsIcon },
    { key: "docs", label: "Docs", Icon: FileIcon },
    { key: "memories", label: "Memories", Icon: MemoriesIcon },
    // Host health and usage.
    { key: "ops", label: "Ops", Icon: PulseIcon },
];

/** A rail entry's keyboard shortcut: shown in its tooltip ("⌥3") and named for assistive tech ("Alt+3"). */
export interface NavRailShortcut {
    label: string;
    aria: string;
}

/** The Coordinator entry: whether its conversation is on screen, its counts, and the tap. */
export interface NavRailCoordinator {
    client?: MatronJournalClient;
    selected: boolean;
    unread: number;
    /** Open items in the Coordinator's chat waiting on the user (the new frame shows them). */
    needsYou?: number;
    /** New-look badge and accessible name, prepared by the deferred rail. */
    needsBadge?: React.ReactNode;
    accessibleName?: string;
    onOpen: () => void;
}

type NavIcon = (props: React.SVGProps<SVGSVGElement>) => React.ReactElement;

const badgeCount = (n: number): string => (n > 99 ? "99+" : String(n));

/**
 * An entry's tooltip and key. Without a shortcut the button keeps its plain title. With one, the
 * key reaches assistive tech once, through aria-keyshortcuts: a title on the button would also
 * become its accessible description (the name comes from aria-label) and read the key a second
 * time, so the tooltip goes on an aria-hidden layer over the entry instead.
 */
function entryHint(
    label: string,
    shortcut: NavRailShortcut | undefined,
): { button: { title?: string; "aria-keyshortcuts"?: string }; tip: React.ReactNode } {
    if (!shortcut) return { button: { title: label }, tip: null };
    return {
        button: { "aria-keyshortcuts": shortcut.aria },
        tip: <span className="mj_NavRail_tip" aria-hidden="true" title={`${label} (${shortcut.label})`} />,
    };
}

export function NavRail({
    active,
    counts,
    onSelect,
    coordinator,
    footer,
    labels,
    pins,
    shortcuts,
    icons,
    connection,
    onSettings,
    docs = false,
}: {
    /** The journal can list the person's documents, so the Docs page has something to show. */
    docs?: boolean;
    connection?: "online" | "connecting" | "offline";
    onSettings?: () => void;
    /** Per-entry glyph overrides (the new frame's Coordinator avatar and Boxes). */
    icons?: Partial<Record<NavKey | "coordinator", NavIcon>>;
    /** The new frame's destination shortcuts, added to count-aware tooltips; the accessible names stay as they are. */
    shortcuts?: Partial<Record<NavKey | "coordinator", NavRailShortcut>>;
    /** The new frame's pinned chats, under the Coordinator. */
    pins?: React.ReactNode;
    active: NavKey | "settings";
    /** Per-entry label overrides (the new frame calls Conversations "Chats"). */
    labels?: Partial<Record<NavKey, string>>;
    counts: NavCounts;
    onSelect: (key: NavKey) => void;
    coordinator?: NavRailCoordinator;
    footer?: React.ReactNode;
}): React.ReactElement {
    const connectionName = connection === "online" ? "connected" : connection;
    const settings = !footer && onSettings && (
        <button
            type="button"
            className="mj_IconButton mj_NavRail_settings"
            aria-label={`Settings, ${connectionName}`}
            title={`Settings · ${connection === "connecting" ? "connecting…" : connectionName}`}
            onClick={onSettings}
        >
            <SettingsIcon />
            <span className={`mj_NavRail_status mj_NavRail_status_${connection}`} aria-hidden="true" />
        </button>
    );
    const coordinatorName =
        coordinator?.accessibleName ??
        (coordinator?.unread ? `Coordinator, ${coordinator.unread} unread` : "Coordinator");
    // The new rail can hide its labels. Its hints must explain the counts as well as
    // identify the destination, even for entries without a digit shortcut.
    const coordinatorHint = entryHint(shortcuts ? coordinatorName : "Coordinator", shortcuts?.coordinator);
    const CoordinatorGlyph = icons?.coordinator ?? PersonCheckIcon;
    const SearchGlyph = icons?.search ?? SearchIcon;
    return (
        <nav className="mj_NavRail" aria-label="Sections" data-testid="nav-rail">
            {coordinator && (
                <button
                    type="button"
                    className="mj_NavRail_entry"
                    data-nav="coordinator"
                    aria-current={coordinator.selected ? "page" : undefined}
                    aria-label={coordinatorName}
                    {...coordinatorHint.button}
                    onClick={coordinator.onOpen}
                >
                    <span className="mj_NavRail_icon" aria-hidden="true">
                        <CoordinatorAvatar client={coordinator.client} fallback={CoordinatorGlyph} />
                        {coordinator.needsBadge}
                        {coordinator.unread > 0 && (
                            <span className="mj_NavRail_badge">{badgeCount(coordinator.unread)}</span>
                        )}
                    </span>
                    <span className="mj_NavRail_label" aria-hidden="true">
                        Coordinator
                    </span>
                    {coordinatorHint.tip}
                </button>
            )}
            {pins}
            {ENTRIES.filter(({ key }) => docs || key !== "docs").map(({ key, label: defaultLabel, Icon }) => {
                const label = labels?.[key] ?? defaultLabel;
                const count = counts[key] ?? 0;
                // The Coordinator's conversation is under Conversations, but its own entry is current.
                const selected = key === active && !(key === "conversations" && coordinator?.selected);
                const noun = key === "conversations" ? "unread" : "need you";
                const name = count > 0 ? `${label}, ${count} ${noun}` : label;
                const hint = entryHint(shortcuts ? name : label, shortcuts?.[key]);
                const Glyph = icons?.[key] ?? Icon;
                return (
                    <button
                        key={key}
                        type="button"
                        className="mj_NavRail_entry"
                        data-nav={key}
                        aria-current={selected ? "page" : undefined}
                        aria-label={name}
                        {...hint.button}
                        onClick={() => onSelect(key)}
                    >
                        <span className="mj_NavRail_icon" aria-hidden="true">
                            <Glyph />
                            {count > 0 && (
                                <span
                                    className={
                                        key === "conversations"
                                            ? "mj_NavRail_badge mn_ShellBadge_unread"
                                            : "mj_NavRail_badge"
                                    }
                                >
                                    {badgeCount(count)}
                                </span>
                            )}
                        </span>
                        <span className="mj_NavRail_label" aria-hidden="true">
                            {label}
                        </span>
                        {hint.tip}
                    </button>
                );
            })}
            <div className="mj_NavRail_spacer" />
            {/* Search sits at the foot, where the Mac had "Go to": it reaches every section and every number. */}
            <button
                type="button"
                className="mj_NavRail_entry mj_NavRail_search"
                data-nav="search"
                aria-current={active === "search" ? "page" : undefined}
                aria-label="Search"
                title={`Search (${shortcutLabel("k")})`}
                onClick={() => onSelect("search")}
            >
                <span className="mj_NavRail_icon" aria-hidden="true">
                    <SearchGlyph />
                </span>
                <span className="mj_NavRail_label" aria-hidden="true">
                    Search
                </span>
            </button>
            {(footer || settings) && <div className="mj_NavRail_footer">{footer || settings}</div>}
        </nav>
    );
}
