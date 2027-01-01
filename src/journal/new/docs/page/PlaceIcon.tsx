/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { Icon } from "../../../icons";
import { ChatBubbleIcon, LayersIcon } from "../../shell/rail-icons";
import type { DocOrigin } from "./model";

/** The mission's flag (tracker/glyphs.tsx). The new look draws layers for it elsewhere, which here are the project's. */
function MissionIcon(props: React.SVGProps<SVGSVGElement>): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M6 4v16" />
            <path d="M6 5h11l-2 3.5L17 12H6z" />
        </Icon>
    );
}

const ICONS = { chat: ChatBubbleIcon, mission: MissionIcon, project: LayersIcon };

/** Tells a chat, a mission and a project apart wherever one is named without saying which it is. */
export function PlaceIcon({ kind }: { kind: keyof DocOrigin }): React.ReactElement {
    const Drawing = ICONS[kind];
    return <Drawing className="mn_DocPlaceIcon" aria-hidden />;
}
