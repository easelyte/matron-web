/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { deferred } from "../../lazy";
import { SheetFrame } from "../../deferred-ui";
import type { MatronJournalClient } from "../../client";
import type { ClientState } from "../../types";
import type { ConversationRoom } from "../../conversation-rooms";
import { NotifyMenuItems, RoomsMenuItems, onMenuKeyDown } from "../../ChatHeaderRooms";
import { trackOpeningPointer } from "../../use-dismissable-popover";
import { AlarmIcon, BellIcon, BellSlashIcon, CheckIcon, Icon } from "../../icons";

export function NotificationAction({
    silenced,
    onOpen,
}: {
    silenced: boolean;
    onOpen: (event: React.MouseEvent) => void;
}) {
    return (
        <button
            className="mj_ConversationMenu_item"
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            onPointerDown={trackOpeningPointer}
            onPointerCancel={trackOpeningPointer}
            onClick={onOpen}
        >
            {silenced ? <BellSlashIcon /> : <BellIcon />}
            {silenced ? "Notifications · off" : "Notifications"}
        </button>
    );
}

export function RoutinesAction({
    onOpen,
    fit,
}: {
    onOpen: (event: React.MouseEvent<HTMLButtonElement>) => void;
    fit?: { "data-header-item": "routines"; hidden: boolean };
}) {
    return (
        <button
            {...fit}
            className={fit ? "mj_IconButton mn_HeaderRoutines" : "mj_ConversationMenu_item"}
            type="button"
            role={fit ? undefined : "menuitem"}
            aria-label={fit ? "Routines" : undefined}
            aria-haspopup="dialog"
            title={fit ? "Routines" : undefined}
            onClick={onOpen}
        >
            <AlarmIcon />
            <span>Routines</span>
        </button>
    );
}

export function CoordinatorViewActions({
    allEvents,
    onAllEvents,
}: {
    allEvents: boolean;
    onAllEvents: (value: boolean) => void;
}) {
    return (
        <div className="mn_CoordinatorMenuShow" role="group" aria-label="Show">
            <div aria-hidden="true">Show</div>
            {[false, true].map((showAll) => (
                <button
                    key={String(showAll)}
                    className="mj_ConversationMenu_item"
                    type="button"
                    role="menuitemradio"
                    aria-checked={showAll === allEvents}
                    onClick={() => onAllEvents(showAll)}
                >
                    {showAll === allEvents ? <CheckIcon /> : <Icon />}
                    {showAll ? "Everything" : "Quiet"}
                </button>
            ))}
        </div>
    );
}

export function RequestsGlyph() {
    return (
        <Icon>
            <path d="M3 11a9 9 0 1 1 2.7 7M3 5v6h6m3-4v5l3 2" />
        </Icon>
    );
}

type RequestsProps = React.ComponentProps<typeof import("./YourRequests").YourRequests>;
export const RequestsBrowser = deferred<RequestsProps>(
    () => import(/* webpackChunkName: "your-requests" */ "./YourRequests").then((module) => module.YourRequests),
    ({ onClose }, failed) => (
        <SheetFrame
            label="Your requests"
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm"
            newLook
            failed={failed}
            onClose={onClose}
        />
    ),
    false,
);

export function QuietToggle({
    allEvents,
    onToggle,
    fit,
}: {
    allEvents: boolean;
    onToggle: () => void;
    /** The desktop row's fit attributes (see header-fit). */
    fit?: { "data-header-item"?: string; hidden?: boolean };
}) {
    return (
        <button
            {...fit}
            className="mj_IconButton"
            type="button"
            aria-label="Quiet view"
            aria-pressed={!allEvents}
            title={
                allEvents
                    ? "Showing everything. Click for Quiet view."
                    : "Background events are folded. Click to show everything."
            }
            onClick={onToggle}
        >
            <Icon>
                <path d="M4 6h16M7 12h10M10 18h4" />
            </Icon>
        </button>
    );
}

export function ModelEffortAction({ onOpen }: { onOpen: (event: React.MouseEvent) => void }) {
    return (
        <button
            className="mj_ConversationMenu_item"
            type="button"
            role="menuitem"
            onPointerDown={trackOpeningPointer}
            onPointerCancel={trackOpeningPointer}
            onClick={onOpen}
        >
            <Icon strokeWidth="1.5">
                <path d="M12 3.5l1.9 5.4 5.4 1.9-5.4 1.9L12 18.1l-1.9-5.4-5.4-1.9 5.4-1.9z" />
                <path d="M18.5 15.5v4M16.5 17.5h4" />
            </Icon>
            Model and effort…
        </button>
    );
}

type RowPosition = { left: number; top: number };
type PanelRef = React.RefObject<HTMLDivElement | null>;
type OpenerRef = React.RefObject<HTMLButtonElement | null>;

export function NotifyOverflowMenu({
    client,
    id,
    row,
    portal,
    notifyPanelRef,
    closeNotify,
    openerRef,
}: {
    client: MatronJournalClient;
    id: string;
    row?: RowPosition;
    portal: boolean;
    notifyPanelRef: PanelRef;
    closeNotify: () => void;
    openerRef: OpenerRef;
}) {
    return (
        <div
            ref={notifyPanelRef}
            style={
                row && !portal
                    ? {
                          position: "fixed",
                          right: "auto",
                          left: Math.max(8, Math.min(row.left, window.innerWidth - 280)),
                          top: Math.max(8, Math.min(row.top, window.innerHeight - 350)),
                      }
                    : undefined
            }
            className={`mj_HeaderMenu mj_NotifyMenu${portal ? " mj_HeaderMenu_portal" : ""}`}
            data-look="new"
            role="menu"
            aria-label="Notifications"
            onKeyDown={(event) => onMenuKeyDown(event, closeNotify, openerRef)}
        >
            <NotifyMenuItems
                client={client}
                convoId={id}
                newLook
                levelLabel="Notifications"
                onPick={(run) => {
                    closeNotify();
                    openerRef.current?.focus();
                    run();
                }}
            />
        </div>
    );
}

export function RoomsOverflowMenu({
    client,
    state,
    rooms,
    row,
    portal,
    roomsPanelRef,
    closeRooms,
    openerRef,
}: {
    client: MatronJournalClient;
    state: ClientState;
    rooms: ConversationRoom[];
    row?: RowPosition;
    portal: boolean;
    roomsPanelRef: PanelRef;
    closeRooms: () => void;
    openerRef: OpenerRef;
}) {
    return (
        <div
            ref={roomsPanelRef}
            style={
                row && !portal
                    ? {
                          position: "fixed",
                          left: Math.max(8, Math.min(row.left, window.innerWidth - 280)),
                          top: row.top,
                      }
                    : undefined
            }
            className={`mj_HeaderMenu mj_RoomsMenu mn_OverflowRoomsMenu${portal ? " mj_HeaderMenu_portal" : ""}`}
            data-look={portal ? "new" : undefined}
            role="menu"
            aria-label="Agent chat rooms"
            onKeyDown={(event) => onMenuKeyDown(event, closeRooms, openerRef)}
        >
            <RoomsMenuItems
                client={client}
                state={state}
                rooms={rooms}
                onPick={(run) => {
                    closeRooms();
                    run();
                }}
            />
        </div>
    );
}
