/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

type IconProps = React.SVGProps<SVGSVGElement>;

export function Icon({ children, ...props }: IconProps): React.ReactElement {
    return (
        <svg
            viewBox="0 0 24 24"
            width="1em"
            height="1em"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            {...props}
        >
            {children}
        </svg>
    );
}

/** The 15px glyph that leads a prompt card's line or marks a choice. Not aria-hidden, as before. */
export function PromptGlyph({ strokeWidth = "1.7", ...props }: IconProps): React.ReactElement {
    return <Icon width="15" height="15" strokeWidth={strokeWidth} aria-hidden={undefined} {...props} />;
}

export function SettingsIcon(props: IconProps): React.ReactElement {
    // v3 mock uses a sliders/faders glyph (not the cog) for settings.
    return (
        <Icon {...props}>
            <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
            <circle cx="15" cy="8" r="2" />
            <circle cx="9" cy="16" r="2" />
        </Icon>
    );
}

export function ComposeIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 20h8" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
        </Icon>
    );
}

export function FileEditIcon(props: IconProps): React.ReactElement {
    return (
        <Icon width={16} height={16} {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <path d="M15.5 12.5a2.1 2.1 0 0 1 3 3L12 22l-4 1 1-4Z" />
        </Icon>
    );
}

export function SearchIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
        </Icon>
    );
}

export function MarkAllReadIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m3 12 4 4 8-9" />
            <path d="m11 15 2 2 8-9" />
        </Icon>
    );
}

export function ChecklistIcon(props: IconProps): React.ReactElement {
    // Tracker entry point — a checklist glyph (two checked rows) distinct from the flag/cards.
    return (
        <Icon {...props}>
            <path d="m3 6 1.5 1.5L7 5" />
            <path d="m3 13 1.5 1.5L7 12" />
            <path d="M11 6h10M11 13h10M11 20h10" />
            <path d="m3 20 1.5 1.5L7 19" />
        </Icon>
    );
}

export function PulseIcon(props: IconProps): React.ReactElement {
    // Ops entry point: a heartbeat trace, read as "how the boxes are doing".
    return (
        <Icon {...props}>
            <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
        </Icon>
    );
}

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

/** The new frame's For you: an inbox tray, the design prototype's mark. */
export function InboxTrayIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="0 0.05 24 24" {...props}>
            <path d="M4 13l2.4-7.2a1 1 0 0 1 .95-.7h9.3a1 1 0 0 1 .95.7L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
            <path d="M4 13h4.6l1.1 2.2h4.6l1.1-2.2H20" />
        </Icon>
    );
}

/** The new frame's Channels: three lines and a dot, the design prototype's mark. */
export function ChannelLinesIcon(props: IconProps): React.ReactElement {
    return (
        <Icon viewBox="0 0.8 24 24" {...props}>
            <path d="M4 7h16M4 12h16M4 17h10" />
            <circle cx="18" cy="17" r="1.6" fill="currentColor" stroke="none" />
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

export function MarkReadIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m5 12 4 4 10-10" />
        </Icon>
    );
}

export function CheckIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m5 12 4 4 10-10" />
        </Icon>
    );
}

export function InactiveIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="12" r="7" />
            <path d="M9 12h6" />
        </Icon>
    );
}

export function AnthropicMark(props: IconProps): React.ReactElement {
    return (
        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true" {...props}>
            <path d="M13.7 3h3.1L22 21h-3.5l-1.4-5h-6.7l1-3h4.9l-2-7.1L9.4 21H6L12.2 3h1.5ZM5.6 8.2 9.9 21H6.5L2 8.2h3.6Z" />
        </svg>
    );
}

export function OpenAIMark(props: IconProps): React.ReactElement {
    return (
        <svg viewBox="-4 -4 32 32" width="1em" height="1em" fill="currentColor" aria-hidden="true" {...props}>
            <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
        </svg>
    );
}

export function InterruptedIcon(props: IconProps): React.ReactElement {
    return (
        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true" {...props}>
            <path d="M4 5.5h5V8H4zM11 5.5h2V8h-2zM15 5.5h5V8h-5zM4 10.75h3.5v2.5H4zM9.5 10.75H14v2.5H9.5zM16 10.75h4v2.5h-4zM4 16h5v2.5H4zM11 16h2v2.5h-2zM15 16h5v2.5h-5z" />
        </svg>
    );
}

export function FailedIcon(props: IconProps): React.ReactElement {
    return (
        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true" {...props}>
            <path
                fillRule="evenodd"
                d="M10.3 3a2 2 0 0 1 3.4 0l8 14A2 2 0 0 1 20 20H4a2 2 0 0 1-1.7-3l8-14ZM12 7a1 1 0 0 0-1 1v5a1 1 0 1 0 2 0V8a1 1 0 0 0-1-1Zm0 8.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"
                clipRule="evenodd"
            />
        </svg>
    );
}

export function PinIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M9 4h6l-1 6 3 3H7l3-3-1-6Z" />
            <path d="M12 16v4" />
        </Icon>
    );
}

export function StarIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.9 7.2 19l.9-5.4L4.2 9.7l5.4-.8L12 4Z" />
        </Icon>
    );
}

export function StarFilledIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props} fill="currentColor">
            <path d="M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.9 7.2 19l.9-5.4L4.2 9.7l5.4-.8L12 4Z" />
        </Icon>
    );
}

export function MarkUnreadIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="17" cy="7" r="3" fill="currentColor" stroke="none" />
            <path d="M4 7h7M4 12h16M4 17h16" />
        </Icon>
    );
}

export function ArchiveIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M4 7h16v13H4Z" />
            <path d="M3 4h18v3H3ZM9 11h6" />
        </Icon>
    );
}

export function UnarchiveIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M4 7h16v13H4Z" />
            <path d="M3 4h18v3H3ZM12 16v-5m-3 3 3-3 3 3" />
        </Icon>
    );
}

export function KebabIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props} fill="currentColor" stroke="none">
            <circle cx="5" cy="12" r="1.5" />
            <circle cx="12" cy="12" r="1.5" />
            <circle cx="19" cy="12" r="1.5" />
        </Icon>
    );
}

export function ChevronLeftIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m15 18-6-6 6-6" />
        </Icon>
    );
}

export function MicOnIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" />
        </Icon>
    );
}

export function StopIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props} fill="currentColor" stroke="none">
            <rect x="6" y="6" width="12" height="12" rx="1" />
        </Icon>
    );
}

export function TrashIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" />
        </Icon>
    );
}

export function SendIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props} fill="currentColor" stroke="none">
            <path d="M3.4 3.2 21 11.3a.8.8 0 0 1 0 1.4L3.4 20.8a.8.8 0 0 1-1.1-.9L4 13l9-1-9-1-1.7-6.9a.8.8 0 0 1 1.1-.9Z" />
        </Icon>
    );
}

export function CompactIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            {/* two arrows collapsing inward — compress, matches apple's arrow.down.right.and.arrow.up.left */}
            <path d="M9 9 4 4M4 8V4h4" />
            <path d="m15 15 5 5M20 16v4h-4" />
        </Icon>
    );
}

export function ChevronDownIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m6 9 6 6 6-6" />
        </Icon>
    );
}

export function ChevronUpIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m18 15-6-6-6 6" />
        </Icon>
    );
}

// "Jump to my last message": an arrow rising to a bar.
export function ArrowUpToLineIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M5 4h14M12 20V9M7 13l5-5 5 5" />
        </Icon>
    );
}

export function CloseIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M18 6 6 18M6 6l12 12" />
        </Icon>
    );
}

// Document glyph for the upload file-info row (folded-corner sheet, design *-upload-* statics).
export function FileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
        </Icon>
    );
}

// File-kind affordances: the file tile picks one of these from payload.content_type via
// fileKindFromMime(). All share the folded-sheet silhouette plus a kind mark; unknown MIME
// falls back to the plain FileIcon above.
export function ImageFileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <circle cx="9" cy="13" r="1.3" />
            <path d="m8 19 3-3 2 2 2-2 3 3" />
        </Icon>
    );
}

export function PdfFileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <path d="M8 13v5M8 13h1.5a1.3 1.3 0 0 1 0 2.6H8M13 13v5M13 13h2M13 15.5h1.5M17.5 13v5M17.5 13h1.8" />
        </Icon>
    );
}

export function TextFileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <path d="M8 13h8M8 16h8M8 19h5" />
        </Icon>
    );
}

export function AudioFileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <path d="M15 12v5.2a1.7 1.7 0 1 1-1.6-1.7H15M15 12l-4 1v4.2a1.7 1.7 0 1 1-1.6-1.7H11" />
        </Icon>
    );
}

export function VideoFileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <path d="m10 13 5 3-5 3Z" />
        </Icon>
    );
}

export function ArchiveFileIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
            <path d="M14 2v6h6" />
            <path d="M11 12v1M11 15v1M11 18v1.5a1 1 0 0 0 2 0V18M11 13h2M11 16h2" />
        </Icon>
    );
}

// Message-context-menu gutter icons (§10.7: every row carries an icon).
export function ClipboardIcon(props: IconProps): React.ReactElement {
    // Plain "Copy" — a clipboard/overlapping-sheets glyph (design light-message-menu).
    return (
        <Icon {...props}>
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M15 9V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h4" />
        </Icon>
    );
}

export function MarkdownIcon(props: IconProps): React.ReactElement {
    // "Copy as Markdown" — a document with the M/V markdown glyph.
    return (
        <Icon {...props}>
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <path d="M7 15V9l2.5 3L12 9v6M16 9v6M16 15h2.5" />
        </Icon>
    );
}

export function CodeBracketsIcon(props: IconProps): React.ReactElement {
    // "View source" — code angle-brackets (also the event-source header glyph).
    return (
        <Icon {...props}>
            <path d="m9 8-5 4 5 4M15 8l5 4-5 4" />
        </Icon>
    );
}

// Media-viewer glyphs. Chevron-right mirrors ChevronLeftIcon; the rest are the
// zoom + download affordances the lightbox needs.
export function ChevronRightIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="m9 18 6-6-6-6" />
        </Icon>
    );
}

export function DownloadIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 3v12" />
            <path d="m7 11 5 4 5-4" />
            <path d="M5 20h14" />
        </Icon>
    );
}

export function ZoomInIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M6 12h12" />
            <path d="M12 6v12" />
        </Icon>
    );
}

export function ZoomOutIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M6 12h12" />
        </Icon>
    );
}

// Fit ↔ 100% toggle — four corner arrows folding inward.
export function FitIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M9 4H5a1 1 0 0 0-1 1v4" />
            <path d="M15 4h4a1 1 0 0 1 1 1v4" />
            <path d="M9 20H5a1 1 0 0 1-1-1v-4" />
            <path d="M15 20h4a1 1 0 0 0 1-1v-4" />
        </Icon>
    );
}

export function ResetIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M4 12a8 8 0 1 1 2.34 5.66" />
            <path d="M4 20v-4h4" />
        </Icon>
    );
}

/** Clockwise circular arrow (↻): ask for a fresh copy. */
export function RefreshIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M20 12a8 8 0 1 1-2.34-5.66" />
            <path d="M20 4v4h-4" />
        </Icon>
    );
}

/* Nav rail entries (the Mac's SF Symbols redrawn in this set's 24px stroke style). */
export function ProjectsIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M5 21V4" />
            <path d="M5 4h12l-2 4 2 4H5" />
        </Icon>
    );
}

export function DecisionsIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="m8 12 3 3 5-6" />
        </Icon>
    );
}

export function ConversationsIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M4 5h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H9l-4 3v-3a2 2 0 0 1-2-2V7a2 2 0 0 1 1-2z" />
            <path d="M18 9h1a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3v3l-4-3h-3" />
        </Icon>
    );
}

export function MemoriesIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 4v16" />
            <path d="M9.5 4A3 3 0 0 0 6 7a3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3.5 3H12V4z" />
            <path d="M14.5 4A3 3 0 0 1 18 7a3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3.5 3H12V4z" />
        </Icon>
    );
}

/* Tool-card status glyphs (Mac: checkmark.circle.fill / xmark.octagon.fill), drawn as outlines in this set. */
export function CheckCircleIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="m8 12 3 3 5-6" />
        </Icon>
    );
}

export function XOctagonIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z" />
            <path d="m9 9 6 6M15 9l-6 6" />
        </Icon>
    );
}

/* Composer controls (Mac: plus.circle attach, arrow.up.circle.fill send). */
export function PlusCircleIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v8M8 12h8" />
        </Icon>
    );
}

export function ArrowUpCircleIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 16V8M8.5 11.5 12 8l3.5 3.5" />
        </Icon>
    );
}

/* Coordinator notice glyphs (Mac: person.crop.circle.badge.checkmark, alarm, exclamationmark.triangle,
   checkmark.shield / xmark.shield), drawn as outlines in this set. */
export function PersonCheckIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="10" cy="8" r="3.5" />
            <path d="M3.5 20a6.5 6.5 0 0 1 11-4.7" />
            <path d="m15 18.5 2 2 4-4.5" />
        </Icon>
    );
}

export function AlarmIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <circle cx="12" cy="13" r="7" />
            <path d="M12 9.5V13l2.5 1.5M4 5l3-2.5M20 5l-3-2.5" />
        </Icon>
    );
}

export function WarningTriangleIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
            <path d="M12 9.5v4M12 17h.01" />
        </Icon>
    );
}

export function ShieldCheckIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z" />
            <path d="m9 12 2 2 4-4.5" />
        </Icon>
    );
}

export function ShieldXIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z" />
            <path d="m9.5 9.5 5 5M14.5 9.5l-5 5" />
        </Icon>
    );
}

export function MediaBrowserIcon(props: IconProps): React.ReactElement {
    // The conversation's Media / Files / Links browser: a photo over a second, offset frame.
    return (
        <Icon {...props}>
            <rect x="7" y="3" width="14" height="12" rx="2" />
            <path d="M17 19H5a2 2 0 0 1-2-2V8" />
            <circle cx="11.5" cy="7.5" r="1.3" />
            <path d="m8 14 4-4 3 3 2-2 4 4" />
        </Icon>
    );
}

export function BranchIcon(props: IconProps): React.ReactElement {
    // A subagent: one line splitting into two.
    return (
        <Icon {...props}>
            <path d="M6 3v12" />
            <circle cx="6" cy="18" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <path d="M18 8.5a9 9 0 0 1-9 9" />
        </Icon>
    );
}

export function LinkIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
            <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
        </Icon>
    );
}

export function BellIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
            <path d="M10 20.5a2 2 0 0 0 4 0" />
        </Icon>
    );
}

export function BellSlashIcon(props: IconProps): React.ReactElement {
    return (
        <Icon {...props}>
            <path d="M8.5 5.9A6 6 0 0 1 18 11v4M6 11v5l-1.5 2H17" />
            <path d="M10 20.5a2 2 0 0 0 4 0M3 3l18 18" />
        </Icon>
    );
}
