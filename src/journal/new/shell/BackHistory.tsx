/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { createContext, useContext, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createLongPressController } from "../../longPress";
import { deferred } from "../../lazy";
import type { MenuItem } from "../primitives/primitives";

export interface Visit {
    key: string;
    title: string;
    icon: React.ReactNode;
    go(): void;
}

/** Keep the current visit plus five alternatives. Lists do not consume a slot. */
export function recordVisit(stack: Visit[], visit: Visit): Visit[] {
    return [visit, ...stack.filter((entry) => entry.key !== visit.key)].slice(0, 6);
}

export function recentVisits(stack: Visit[], current?: string): Visit[] {
    return stack.filter((entry) => entry.key !== current).slice(0, 5);
}

export const BackHistoryContext = createContext<{ current?: string; visits: Visit[] } | undefined>(undefined);

const Menu = deferred(
    () => import("../primitives/primitives").then((module) => module.PopoverMenu),
    () => null,
    false,
);

/** Shared detail Back. The old click action remains the short-press action. */
export function DetailBack({
    onClick,
    children,
    ref,
    enabled = true,
    onChoose,
    includeCurrent = false,
    ...props
}: React.ComponentPropsWithRef<"button"> & {
    enabled?: boolean;
    onChoose?: () => void;
    includeCurrent?: boolean;
}): React.ReactElement {
    const context = useContext(BackHistoryContext);
    const history = enabled ? context : undefined;
    const anchor = useRef<HTMLButtonElement>(null);
    useImperativeHandle(ref, () => anchor.current!, []);
    const [at, setAt] = useState<{ x: number; y: number }>();
    const held = useRef(false);
    const open = () => {
        const rect = anchor.current?.getBoundingClientRect();
        if (!rect) return;
        held.current = true;
        setAt({ x: rect.left, y: rect.bottom + 4 });
    };
    const [press] = useState(() => createLongPressController({ delayMs: 450, onFire: open }));
    useEffect(() => () => press.onPointerCancel(), [press]);
    useEffect(() => {
        setAt(undefined);
        press.onPointerCancel();
    }, [history?.current, Boolean(history), press]);
    const items: MenuItem[] = history
        ? recentVisits(history.visits, includeCurrent ? undefined : history.current).map((visit) => ({
              label: visit.title,
              icon: visit.icon,
              onSelect: () => {
                  onChoose?.();
                  visit.go();
              },
          }))
        : [];
    return (
        <>
            <button
                {...props}
                ref={anchor}
                type="button"
                data-back-history={history ? "" : undefined}
                aria-haspopup={history ? "menu" : undefined}
                aria-expanded={history ? Boolean(at) : undefined}
                onPointerDown={
                    history
                        ? (event) => {
                              held.current = false;
                              if (event.button !== 0 && event.button !== 2) return;
                              press.onPointerDown(event.clientX, event.clientY);
                          }
                        : undefined
                }
                onPointerMove={history ? (event) => press.onPointerMove(event.clientX, event.clientY) : undefined}
                onPointerUp={history ? () => press.onPointerUp() : undefined}
                onPointerLeave={history ? () => press.onPointerUp() : undefined}
                onPointerCancel={history ? () => press.onPointerCancel() : undefined}
                onContextMenu={
                    history
                        ? (event) => {
                              event.preventDefault();
                              press.onPointerUp();
                              open();
                          }
                        : undefined
                }
                onKeyDown={() => {
                    held.current = false;
                }}
                onClick={(event) => {
                    if (history && held.current) {
                        held.current = false;
                        event.preventDefault();
                        return;
                    }
                    setAt(undefined);
                    onClick?.(event);
                }}
            >
                {children}
            </button>
            {history && at && (
                <Menu
                    at={at}
                    anchor={anchor}
                    label="Recently visited"
                    heading="Recently visited"
                    empty="No recent chats or items"
                    className="mn_BackHistoryMenu"
                    items={items}
                    onClose={(reason) => {
                        setAt(undefined);
                        if (reason === "escape") anchor.current?.focus();
                    }}
                />
            )}
        </>
    );
}
