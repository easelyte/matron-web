/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { ConversationsIcon, PinIcon } from "../../icons";
import { pinGlyph } from "../../pins";
import { TrackerGlyph } from "../../tracker/glyphs";
import { splitTitle } from "../../boxes";
import { conversationTitle } from "../../types";
import { boxInitial, boxSlot, isRoomConversation } from "../chats/model";
import { PopoverMenu } from "../primitives/primitives";
import { recentVisits, type Visit } from "./BackHistory";
import "../chats/boxes.pcss";
import "./back-history-menu.pcss";

function VisitIcon({ icon }: Pick<Visit, "icon">): React.ReactElement {
    if (!icon) return <ConversationsIcon />;
    if ("kind" in icon) return <TrackerGlyph kind={icon.kind} />;
    const { pin, conversation, boxName } = icon;
    const room = conversation && isRoomConversation(conversation);
    return (
        <span
            className={`mn_ChatAvatar${pin ? " mn_ChatAvatar_pin" : room ? " mn_ChatAvatar_room" : ""}`}
            data-box={boxName && !room && !pin ? boxSlot(boxName) : undefined}
            aria-hidden="true"
        >
            {pin === true ? <PinIcon /> : pin ? pinGlyph(pin) : room ? <ConversationsIcon /> : boxInitial(boxName)}
        </span>
    );
}

function visitLabel({ title, icon }: Visit): string {
    const routeTitle = title.replace(/ — Matron$/, "");
    if (!icon) return routeTitle;
    if ("kind" in icon) return `#${icon.num} ${routeTitle}`;
    if (icon.pin && icon.pin !== true) return icon.pin.label;
    return icon.conversation ? splitTitle(conversationTitle(icon.conversation)).title || routeTitle : routeTitle;
}

export function BackHistoryMenu({
    visits,
    current,
    onChoose,
    ...props
}: Pick<React.ComponentProps<typeof PopoverMenu>, "at" | "anchor" | "onClose"> & {
    visits: Visit[];
    current?: string;
    onChoose?: () => void;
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
                icon: <VisitIcon icon={visit.icon} />,
                onSelect: () => {
                    onChoose?.();
                    visit.go();
                },
            }))}
        />
    );
}
