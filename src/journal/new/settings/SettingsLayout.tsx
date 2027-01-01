/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings in the new look. The screen keeps the current look's sections and their logic
 * (SettingsSheet.tsx builds them, including both Coordinator consent switches); this lays
 * them out. Loaded only in the new look.
 *
 * Wide: a side list of groups and the chosen group beside it. Narrow (a container query, so
 * nothing measures the window): the list of groups alone, and a group in its place once opened,
 * with a back button; focus moves to the group's heading on open and back to its list entry.
 *
 * Wide, only one group is mounted at a time, so a group loads its data when it is opened. The phone
 * screen shows Account and New chats inline. A search that
 * matches one group shows it; one that matches several lists them to open, rather than mounting
 * (and loading) them all at once.
 *
 * The open group is remembered for the page load, so Settings reopens where it was left, e.g.
 * after choosing a Coordinator conversation from it.
 *
 * Sign out asks first, in place: the button gives way to "Sign out of this device?" with Cancel
 * and Sign out, focus on Cancel. Escape there cancels the question and keeps Settings open (the
 * screen closes on an Escape that reaches the document, so this one stops short of it).
 */

import { EmptyState } from "../primitives/EmptyState";
import React, { useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ChevronLeftIcon, ChevronRightIcon } from "../../icons";
import { SearchCapsule } from "../primitives/primitives";
import { useWindowAtMost, SHELL_PHONE_MAX } from "../shell/shell-layout";
import { DetailBack } from "../shell/BackHistory";
import { ShellHistoryArrows } from "../shell/HistoryArrows";
import { ListSplitDivider, useListSplit } from "../shell/ListSplit";
import {
    FIRST_GROUP,
    INTEGRATIONS_GROUP,
    matchGroups,
    PEOPLE_CHATS_GROUP,
    SETTINGS_GROUPS,
    type SettingsGroupKey,
} from "./groups";
import "../legacy-palette.pcss";
import "./settings.pcss";

let lastGroup: SettingsGroupKey | undefined;

/** Forget the remembered group (tests; a new page load starts fresh anyway). */
export function resetSettingsGroup(): void {
    lastGroup = undefined;
}

/** Whether an element is laid out (the narrow layout hides the side list or the pane). */
function shown(element: HTMLElement | null): boolean {
    return !!element && element.getClientRects().length > 0;
}

export function SettingsLayout({
    groups,
    initialGroup,
    phoneDeveloper,
    onClose,
    onSignOut,
    onListPageChange,
    fullscreen = false,
}: {
    groups: Record<Exclude<SettingsGroupKey, "integrations" | "peopleChats">, React.ReactNode> & {
        integrations?: React.ReactNode;
        peopleChats?: React.ReactNode;
    };
    initialGroup?: SettingsGroupKey;
    phoneDeveloper?: React.ReactNode;
    onClose: () => void;
    onSignOut: () => void;
    fullscreen?: boolean;
    onListPageChange?: (list: boolean) => void;
}): React.ReactElement {
    const [selected, setSelectedState] = useState<SettingsGroupKey>(initialGroup ?? lastGroup ?? FIRST_GROUP);
    const setSelected = (key: SettingsGroupKey): void => {
        lastGroup = key;
        setSelectedState(key);
    };
    // Narrow only: whether a group is open in place of the list.
    const [opened, setOpened] = useState(false);
    const [query, setQuery] = useState("");
    // Typing stays responsive: the result list follows at React's pace, with no timer.
    const deferredQuery = useDeferredValue(query);

    const searching = deferredQuery.trim() !== "";
    const phone = useWindowAtMost(SHELL_PHONE_MAX);
    const inline = fullscreen && phone && !opened && !searching;
    useEffect(() => onListPageChange?.(!opened && !searching), [opened, searching, onListPageChange]);
    const integrations = !phone && Boolean(groups.integrations);
    const peopleChats = Boolean(groups.peopleChats);
    const available = SETTINGS_GROUPS.flatMap((group) => {
        if (integrations && group.key === "coordinator") return [group, INTEGRATIONS_GROUP];
        if (peopleChats && group.key === "people") return [group, PEOPLE_CHATS_GROUP];
        return [group];
    });
    const matches = matchGroups(deferredQuery, available);
    const gone = (selected === "integrations" && !integrations) || (selected === "peopleChats" && !peopleChats);
    const active = gone ? FIRST_GROUP : selected;
    const current = searching
        ? matches.length === 1
            ? matches[0]
            : undefined
        : available.find((group) => group.key === active);

    // Whether Sign out is asking for confirmation in place of its button.
    const [confirmingSignOut, setConfirmingSignOut] = useState(false);
    const signOutArea = useRef<HTMLDivElement>(null);
    // Where focus goes once the sign-out area has re-rendered: the question's Cancel or the button.
    const signOutFocus = useRef<"cancel" | "button" | null>(null);
    useEffect(() => {
        const next = signOutFocus.current;
        signOutFocus.current = null;
        if (!next) return;
        signOutArea.current
            ?.querySelector<HTMLElement>(
                next === "cancel" ? '[data-action="sign-out-cancel"]' : '[data-action="sign-out"]',
            )
            ?.focus();
    });
    const askSignOut = (): void => {
        setConfirmingSignOut(true);
        signOutFocus.current = "cancel";
    };
    const cancelSignOut = (): void => {
        setConfirmingSignOut(false);
        signOutFocus.current = "button";
    };

    const grid = useRef<HTMLDivElement>(null);
    const split = useListSplit(grid, "matron-list-width.settings", 170, 150, 360);
    const pane = useRef<HTMLDivElement>(null);
    const nav = useRef<HTMLUListElement>(null);
    // Where focus goes after the next render: the open group's heading, or a list entry.
    const focusNext = useRef<{ to: "pane" } | { to: "nav"; key: SettingsGroupKey } | null>(null);
    useEffect(() => {
        const next = focusNext.current;
        focusNext.current = null;
        if (!next) return;
        if (next.to === "nav") {
            grid.current?.querySelector<HTMLElement>(`.mn_SetNav_item[data-group="${next.key}"]`)?.focus();
            return;
        }
        // Only when the list gave way to the group (narrow); a wide list keeps focus on its entry.
        if (shown(nav.current)) return;
        const heading = pane.current?.querySelector<HTMLElement>("h3, .mn_SetEmpty_title");
        if (!heading) return;
        heading.tabIndex = -1;
        heading.focus();
    });

    // A phone's group page is named in the header, so a page's only caption saying it again is left
    // to screen readers. The sections load in their own time, hence the observer.
    const named = fullscreen && phone && opened ? current?.label : undefined;
    useLayoutEffect(() => {
        const root = pane.current;
        if (!root || !named) return;
        const captions = (): Element[] => [
            ...root.querySelectorAll(".mn_SetGroup :is(.mj_SettingsSheet_groupTitle, .mn_People_heading)"),
        ];
        const mark = (): void => {
            const all = captions();
            for (const caption of all) {
                caption.classList.toggle("mj_SrOnly", all.length === 1 && caption.textContent?.trim() === named);
            }
        };
        mark();
        const observer = new MutationObserver(mark);
        observer.observe(root, { childList: true, subtree: true, characterData: true });
        return () => {
            observer.disconnect();
            for (const caption of captions()) caption.classList.remove("mj_SrOnly");
        };
    }, [named]);

    const open = (key: SettingsGroupKey): void => {
        setSelected(key);
        setOpened(true);
        setConfirmingSignOut(false);
        setQuery("");
        focusNext.current = { to: "pane" };
    };

    const back = (): void => {
        setOpened(false);
        setQuery("");
        focusNext.current = { to: "nav", key: selected };
    };
    useEffect(() => {
        if (!fullscreen) return;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            if (phone && (opened || searching)) {
                setOpened(false);
                setQuery("");
            } else onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [fullscreen, phone, opened, searching, onClose]);

    const renderNavList = (keys?: SettingsGroupKey[], primary = false): React.ReactElement => (
        <ul ref={primary ? nav : undefined} className="mn_SetNav_list">
            {(keys ? keys.flatMap((key) => matches.filter((group) => group.key === key)) : matches).map((group) => (
                <li key={group.key} data-group-entry={group.key}>
                    <button
                        type="button"
                        className="mn_SetNav_item"
                        data-group={group.key}
                        aria-current={!inline && !searching && group.key === current?.key ? "page" : undefined}
                        onClick={() => open(group.key)}
                    >
                        <span className="mn_SetNav_label">{group.label}</span>
                        <ChevronRightIcon className="mn_SetNav_chevron" aria-hidden="true" />
                    </button>
                </li>
            ))}
        </ul>
    );
    // Routed phone groups share the same title and glass Back, including People.
    const peoplePage = !(fullscreen && phone) && current?.key === "people" && (opened || searching);
    return (
        <div
            className="mn_Settings"
            data-page={opened || searching ? "group" : "list"}
            data-opened={opened || undefined}
            data-people-page={peoplePage || undefined}
        >
            <header className="mn_SetHead">
                {fullscreen && (
                    <DetailBack
                        className="mn_SetBack mn_SetScreenBack mn_Glass mn_Glass_capsule mn_Glass_header"
                        onClick={opened || searching ? back : onClose}
                        aria-label={opened || searching ? "Back to Settings" : "Back to More"}
                    >
                        <ChevronLeftIcon />
                    </DetailBack>
                )}
                <h2 id="mj-settings-title" className="mn_SetHead_title">
                    {fullscreen && phone && opened ? (current?.label ?? "Settings") : "Settings"}
                </h2>
                <span className="mn_SetHead_sub">Account, notifications, devices and people</span>
                <span className="mn_SetHead_space" />
                {fullscreen && !phone && <ShellHistoryArrows at="tracker" />}
                {!fullscreen && (
                    <button type="button" className="mn_SetButton mn_SetDone" onClick={onClose}>
                        Done
                    </button>
                )}
            </header>
            {peoplePage && (
                <header className="mn_SetPeopleHead">
                    <DetailBack
                        className="mn_SetBack"
                        onClick={back}
                        onChoose={onClose}
                        includeCurrent
                        aria-label="Settings"
                    >
                        <ChevronLeftIcon aria-hidden="true" /> <span className="mn_SetBack_label">Settings</span>
                    </DetailBack>
                    <h2>People</h2>
                </header>
            )}
            <div
                ref={grid}
                className="mn_SetGrid"
                style={{ "--mn-set-nav-width": `${split.width}px` } as React.CSSProperties}
            >
                <nav className="mn_SetNav" aria-label="Settings groups">
                    <div className="mn_SetSearch">
                        <SearchCapsule value={query} onChange={setQuery} placeholder="Search settings" />
                    </div>
                    {inline && <div className="mn_SetInlineAccount">{groups.account}</div>}
                    {renderNavList(
                        inline
                            ? ["devices", "people", "peopleChats", "boxes", "coordinator", "notifications", "users"]
                            : undefined,
                        true,
                    )}
                    {inline && (
                        <>
                            <div className="mn_SetInlineChats">{groups.newChats}</div>
                            {renderNavList(["forYou", "archive", "appearance"])}
                        </>
                    )}
                    {!searching && phoneDeveloper && <div className="mn_SetPhoneDeveloper">{phoneDeveloper}</div>}
                    <div ref={signOutArea} className="mn_SetSignOutArea">
                        {confirmingSignOut ? (
                            <div
                                className="mn_SetConfirm"
                                role="group"
                                aria-labelledby="mn-set-signout-question"
                                onKeyDown={(event) => {
                                    if (event.key !== "Escape") return;
                                    event.preventDefault();
                                    event.stopPropagation();
                                    cancelSignOut();
                                }}
                            >
                                <p id="mn-set-signout-question" className="mn_SetConfirm_question">
                                    Sign out of this device?
                                </p>
                                <div className="mn_SetConfirm_actions">
                                    <button
                                        type="button"
                                        className="mn_SetButton"
                                        data-action="sign-out-cancel"
                                        onClick={cancelSignOut}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        className="mn_SetButton mn_SetConfirm_destructive"
                                        data-action="sign-out-confirm"
                                        onClick={onSignOut}
                                    >
                                        Sign out
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <button
                                type="button"
                                className="mn_SetButton mn_SetSignOut"
                                data-action="sign-out"
                                onClick={askSignOut}
                            >
                                Sign out
                            </button>
                        )}
                    </div>
                </nav>
                <ListSplitDivider split={split} label="Resize settings navigation" />
                <div ref={pane} className="mn_SetPane">
                    <DetailBack
                        className="mn_SetBack"
                        onClick={back}
                        onChoose={onClose}
                        includeCurrent
                        aria-label="Settings"
                    >
                        <ChevronLeftIcon aria-hidden="true" />
                        <span className="mn_SetBack_label">Settings</span>
                    </DetailBack>
                    {inline ? null : current ? (
                        <div key={current.key} className="mn_SetGroupWrap">
                            <div className="mn_SetGroup" data-group={current.key}>
                                {groups[current.key]}
                            </div>
                            <div className="mn_SetEmpty">
                                <span className="mn_SetEmpty_title">{current.label}</span>
                                <EmptyState icon="file">Nothing to set here on this server.</EmptyState>
                            </div>
                        </div>
                    ) : matches.length === 0 ? (
                        <EmptyState icon="search">No settings match.</EmptyState>
                    ) : (
                        <ul className="mn_SetResults" aria-label="Matching groups">
                            {matches.map((group) => (
                                <li key={group.key}>
                                    <button
                                        type="button"
                                        className="mn_SetResult"
                                        data-result={group.key}
                                        onClick={() => open(group.key)}
                                    >
                                        <span className="mn_SetNav_label">{group.label}</span>
                                        <ChevronRightIcon className="mn_SetResult_chevron" aria-hidden="true" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
        </div>
    );
}
