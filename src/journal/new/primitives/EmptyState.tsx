/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { PrototypeIcon, type PrototypeIconName } from "../prototype-icon";
import "./empty-state.pcss";

export function EmptyState({
    icon,
    children,
}: {
    icon: PrototypeIconName;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <div className="mn_EmptyState" role="status">
            <PrototypeIcon name={icon} width="28" height="28" data-empty-icon={icon} />
            <span>{children}</span>
        </div>
    );
}
