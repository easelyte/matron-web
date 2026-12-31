/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { Icon } from "../../icons";

type IconProps = React.SVGProps<SVGSVGElement>;

/** The new frame's Boxes entry (the Ops page's boxes): an isometric box. */
export function BoxesIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
            <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
        </Icon>
    );
}

/** The new frame's Projects: stacked layers, the design prototype's mark. */
export function LayersIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 4l8 4-8 4-8-4z" />
            <path d="M4 12l8 4 8-4" />
            <path d="M4 16l8 4 8-4" />
        </Icon>
    );
}

/** The new frame's Docs: the sheet the chat header shows for a chat's documents, centred as its neighbours. */
export function DocsIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="0.5 0 24 24" {...props}>
            <path d="M7 3.5h7l4.5 4.5V20a.5.5 0 0 1-.5.5H7a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z" />
            <path d="M14 3.5V8h4.5" />
        </Icon>
    );
}

/** The new frame's For you: an inbox tray, the design prototype's mark. */
export function InboxTrayIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="0 0.05 24 24" {...props}>
            <path d="M4 13l2.4-7.2a1 1 0 0 1 .95-.7h9.3a1 1 0 0 1 .95.7L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
            <path d="M4 13h4.6l1.1 2.2h4.6l1.1-2.2H20" />
        </Icon>
    );
}

/** The new frame's Memories: two halves of a brain, the design prototype's mark. */
export function MemoryMarkIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="0 0.169 24 24" {...props}>
            <path d="M9 5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.3A3.2 3.2 0 0 0 9 18.5V5zM15 5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.3 3.2 3.2 0 0 1-4.5 5.2V5z" />
            <path d="M9 11h2M15 11h-2" />
        </Icon>
    );
}

/** The new frame's Chats: one speech bubble, the design prototype's mark. */
export function ChatBubbleIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="-0.004 -0.5 24 24" {...props}>
            <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 4v-4h-.5A2.5 2.5 0 0 1 5 12.5z" />
        </Icon>
    );
}

/** The new frame's Search: a lens, the design prototype's mark. */
export function LensIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="0.5 0.5 24 24" {...props}>
            <circle cx="11" cy="11" r="6" />
            <path d="M15.5 15.5L20 20" />
        </Icon>
    );
}

/** The new frame's Settings tile: a gear. */
export function GearIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="12" r="3" />
            <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M18 6l-1.6 1.6M7.6 16.4L6 18" />
        </Icon>
    );
}

/**
 * The Coordinator's avatar glyph in the new frame: a filled robot head in the current colour. Its
 * eyes are cut out in the avatar's own colour (mn_CoordinatorGlyph_eye, set by the stylesheet).
 */
export function CoordinatorIcon(props: IconProps): React.ReactElement {
    return (
        <svg viewBox="0 0 64 64" width="1em" height="1em" aria-hidden="true" className="mn_CoordinatorGlyph" {...props}>
            <path d="M32 17V10" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="5" />
            <circle cx="32" cy="8" r="5.5" fill="currentColor" />
            <rect x="8" y="17" width="48" height="39" rx="15" fill="currentColor" />
            <circle cx="22.5" cy="36" r="7" className="mn_CoordinatorGlyph_eye" />
            <circle cx="41.5" cy="36" r="7" className="mn_CoordinatorGlyph_eye" />
        </svg>
    );
}
