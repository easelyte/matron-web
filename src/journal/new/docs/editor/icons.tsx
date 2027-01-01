/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ReactNode } from "react";
import { Icon } from "../../../icons";

/* Drawn on the app's 24 grid with its round 1.5 line, so they sit beside the comment and link icons. */
const draw = (children: ReactNode) =>
    function EditorIcon() {
        return (
            <Icon strokeWidth="1.5" aria-hidden>
                {children}
            </Icon>
        );
    };

export const StyleIcon = draw(
    <path d="m3 18 5-12 5 12M4.7 14h6.6M21 11.5v6.5M21 14.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />,
);
export const BoldIcon = draw(<path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z" />);
export const ItalicIcon = draw(<path d="M18 5h-7M13 19H6M14.5 5l-5 14" />);
export const BulletsIcon = draw(<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />);
export const ChecksIcon = draw(<path d="M12 6h8M12 12h8M12 18h8M4 6.5 5.5 8 8.5 5M4 16.5 5.5 18l3-3" />);
/** The app's Ask mark, drawn to the size of the marks beside it. */
export const AskIcon = draw(<path d="M12 5a7 7 0 0 0 7 7 7 7 0 0 0-7 7 7 7 0 0 0-7-7 7 7 0 0 0 7-7Z" />);
export const PlusIcon = draw(<path d="M12 5v14M5 12h14" />);
export const UndoIcon = draw(<path d="M8.5 13.5 4 9l4.5-4.5M4 9h10.5a5.25 5.25 0 0 1 0 10.5H11" />);
export const TextIcon = draw(<path d="M4 6h16M4 12h16M4 18h9" />);
export const HeadingIcon = draw(<path d="M6 5v14M18 5v14M6 12h12" />);
export const SubheadingIcon = draw(<path d="M8 8v10M16 8v10M8 13h8" />);
export const TableIcon = draw(
    <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 9.5h18M3 14.75h18M10 9.5V20" />,
);
export const QuoteIcon = draw(<path d="M4 5v14M9 7h11M9 12h11M9 17h7" />);
export const DividerIcon = draw(<path d="M3 12h18M8 6h8M8 18h8" />);
export const MarkdownIcon = draw(<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5" />);
