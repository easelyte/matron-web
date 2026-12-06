/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { ConversationsIcon, PinIcon } from "../../icons";
import { TrackerGlyph } from "../../tracker/glyphs";
import { PopoverMenu } from "../primitives/primitives";
import { recentVisits, type Visit } from "./BackHistory";
import "../chats/boxes.pcss";
import "./back-history-menu.pcss";

function VisitIcon({ visit }: { visit: Visit }): React.ReactElement {
    if (visit.kind === "item") return <TrackerGlyph kind={visit.itemKind} />;
    const { pin, room, boxLetter, boxColor } = visit;
    return (
        <span
            className={`mn_ChatAvatar${pin ? " mn_ChatAvatar_pin" : room ? " mn_ChatAvatar_room" : ""}`}
            data-box={!room && !pin ? boxColor : undefined}
            aria-hidden="true"
        >
            {pin === true ? <PinIcon /> : pin ? pin : room ? <ConversationsIcon /> : boxLetter}
        </span>
    );
}

function visitLabel(visit: Visit): string {
    return visit.kind === "item" ? `#${visit.num} ${visit.title}` : visit.title;
}

export function BackHistoryMenu({
    visits,
    current,
    onChoose,
    ...props
}: Pick<React.ComponentProps<typeof PopoverMenu>, "at" | "anchor" | "onClose"> & {
    visits: Visit[];
    current?: string;
    onChoose: (visit: Visit) => void;
}): React.ReactElement {
    return (
        <PopoverMenu
            {...props}
            label="Recently visited"
            heading="Recently visited"
            empty="No recent chats or items"
            className="mn_BackHistoryMenu"
            items={recentVisits(visits, current).map((visit) => ({
                label: visitLabel(visit),
                icon: <VisitIcon visit={visit} />,
                onSelect: () => onChoose(visit),
            }))}
        />
    );
}
