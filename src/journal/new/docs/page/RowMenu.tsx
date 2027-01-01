/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef } from "react";

import { TrashIcon } from "../../../icons";
import { createLongPressController } from "../../../longPress";
import { type MenuItem, PopoverMenu } from "../../primitives/primitives";
import type { DocsRow } from "./model";
import { PlaceIcon } from "./PlaceIcon";

export interface OpenMenu {
    row: DocsRow;
    at: { x: number; y: number };
    opener: HTMLElement;
}

/** What has the keyboard, or takes it: a table's row can't. */
const opener = (row: HTMLElement): HTMLElement =>
    row.contains(document.activeElement)
        ? (document.activeElement as HTMLElement)
        : (row.querySelector<HTMLElement>("[data-opens]") ?? row);

type Press = Pick<
    React.HTMLAttributes<HTMLElement>,
    "onContextMenu" | "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onClickCapture"
>;

/** Opens a row's menu as Chats does: a right click, or a long press on a touch screen. */
export function useRowPress(menu: OpenMenu | undefined, open: (menu: OpenMenu) => void): (row: DocsRow) => Press {
    const pressed = useRef<OpenMenu>(undefined);
    const press = useRef(
        createLongPressController({ delayMs: 500, onFire: () => pressed.current && open(pressed.current) }),
    ).current;
    useEffect(() => () => press.onPointerCancel(), [press]);
    useEffect(() => {
        // Not every browser sends a click after a long press, and the next press is not that one's.
        if (!menu && press.didFire) press.onPointerCancel();
    }, [menu, press]);
    return (row) =>
        !row.own
            ? {}
            : {
                  onContextMenu(event) {
                      event.preventDefault();
                      if (press.didFire) return;
                      const keys = event.clientX === 0 && event.clientY === 0;
                      const box = event.currentTarget.getBoundingClientRect();
                      const at = keys ? { x: box.left, y: box.bottom } : { x: event.clientX, y: event.clientY };
                      open({ row, at, opener: opener(event.currentTarget) });
                  },
                  onPointerDown(event) {
                      if (event.pointerType !== "touch") return;
                      const at = { x: event.clientX, y: event.clientY };
                      pressed.current = { row, at, opener: opener(event.currentTarget) };
                      press.onPointerDown(at.x, at.y);
                  },
                  onPointerMove: (event) => press.onPointerMove(event.clientX, event.clientY),
                  onPointerUp: () => press.onPointerUp(),
                  onPointerCancel: () => press.onPointerCancel(),
                  onClickCapture(event) {
                      if (!press.didFire) return;
                      event.preventDefault();
                      event.stopPropagation();
                      press.onPointerCancel();
                  },
              };
}

export function RowMenu({
    row,
    at,
    opener,
    onDelete,
    close,
}: OpenMenu & { onDelete?: (row: DocsRow) => void; close: () => void }): React.ReactElement {
    const { chat, mission, project } = row.from;
    const items: MenuItem[] = [];
    if (chat) items.push({ label: "Open chat", icon: <PlaceIcon kind="chat" />, onSelect: chat.open });
    if (mission) items.push({ label: "Open mission", icon: <PlaceIcon kind="mission" />, onSelect: mission.open });
    if (project) items.push({ label: "Open project", icon: <PlaceIcon kind="project" />, onSelect: project.open });
    if (onDelete)
        items.push({
            label: "Delete…",
            icon: <TrashIcon />,
            destructive: true,
            separated: items.length > 0,
            onSelect: () => onDelete(row),
        });
    return (
        <PopoverMenu
            at={at}
            label="Document actions"
            items={items}
            onClose={(reason) => {
                close();
                if (reason !== "outside") opener.focus();
            }}
        />
    );
}
