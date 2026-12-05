/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { PrototypeIcon, type PrototypeIconName } from "../prototype-icon";
import "./screen-empty.pcss";

/** Muted, centred empty treatment for screens and cards. Tasks uses a distinct left-aligned treatment. */
export function ScreenEmpty({
    icon,
    children,
    action,
}: {
    icon: PrototypeIconName | "okc";
    children: React.ReactNode;
    action?: React.ReactNode;
}): React.ReactElement {
    return (
        <div className="mn_ScreenEmpty" role="status">
            {icon === "okc" ? (
                <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                >
                    <circle cx="12" cy="12" r="9" />
                    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
                </svg>
            ) : (
                <PrototypeIcon name={icon} />
            )}
            <span>{children}</span>
            {action}
        </div>
    );
}
