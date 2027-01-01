/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ComponentType,
    type CSSProperties,
    type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon, CloseIcon, LinkIcon } from "../../../icons";
import {
    BulletsIcon,
    ChecksIcon,
    DividerIcon,
    HeadingIcon,
    MarkdownIcon,
    QuoteIcon,
    SubheadingIcon,
    TableIcon,
    TextIcon,
} from "./icons";

export type Choice = { id: string; label: string; icon: ComponentType };
export const STYLES: Choice[] = [
    { id: "p", label: "Text", icon: TextIcon },
    { id: "h2", label: "Heading", icon: HeadingIcon },
    { id: "h3", label: "Subheading", icon: SubheadingIcon },
];
export const BLOCKS: Choice[] = [
    { id: "h2", label: "Heading", icon: HeadingIcon },
    { id: "ul", label: "List", icon: BulletsIcon },
    { id: "check", label: "Checklist", icon: ChecksIcon },
    { id: "table", label: "Table", icon: TableIcon },
    { id: "blockquote", label: "Quote", icon: QuoteIcon },
    { id: "hr", label: "Divider", icon: DividerIcon },
    { id: "markdown", label: "Edit as Markdown", icon: MarkdownIcon },
];

/** Keeps the words selected and the keyboard up while a control is pressed. */
const hold = {
    onPointerDown: (event: { preventDefault(): void }) => event.preventDefault(),
    onMouseDown: (event: MouseEvent) => event.preventDefault(),
};

export function Control({
    label,
    icon: Glyph,
    text,
    more,
    pressed,
    onClick,
}: {
    label: string;
    icon?: ComponentType;
    /** Shown beside the icon; without it the icon stands alone. */
    text?: string;
    more?: boolean;
    pressed?: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            className="mn_DocTool"
            data-text={!!text || undefined}
            aria-label={label}
            title={label}
            aria-pressed={pressed}
            aria-haspopup={more ? "menu" : undefined}
            {...hold}
            onClick={onClick}
        >
            {Glyph && <Glyph />}
            {text}
            {more && <ChevronDownIcon aria-hidden />}
        </button>
    );
}

export function BlockMenu({
    items,
    label,
    current,
    at,
    pick,
    close,
}: {
    items: Choice[];
    label: string;
    current?: string;
    at: CSSProperties;
    pick: (id: string) => void;
    close: () => void;
}) {
    const [index, setIndex] = useState(() =>
        Math.max(
            0,
            items.findIndex(({ id }) => id === current),
        ),
    );
    const active = Math.min(index, items.length - 1);
    const menu = useRef<HTMLDivElement>(null);
    // The caret stays in the page, so the keys are taken before the page sees them.
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (event.isComposing) return;
            if (step) setIndex((active + step + items.length) % items.length);
            else if (event.key === "Enter") pick(items[active].id);
            else if (event.key === "Escape") close();
            else return;
            event.preventDefault();
            event.stopPropagation();
        };
        const away = (event: PointerEvent) => {
            if (!(event.target as Element).closest(".mn_DocBlocks, .mn_DocBar")) close();
        };
        document.addEventListener("keydown", key, true);
        document.addEventListener("pointerdown", away, true);
        return () => {
            document.removeEventListener("keydown", key, true);
            document.removeEventListener("pointerdown", away, true);
        };
    }, [items, active, pick, close]);
    // Near the bottom of the window it moves up to stay whole.
    useLayoutEffect(() => {
        const node = menu.current;
        if (!node) return;
        node.style.translate = "";
        const over = node.getBoundingClientRect().bottom - (window.innerHeight - 8);
        if (over > 0) node.style.translate = `0 ${-Math.round(over)}px`;
    });
    return createPortal(
        <div
            ref={menu}
            data-look="new"
            className="mn_Menu mn_Menu_opaque mn_DocBlocks"
            role="menu"
            aria-label={label}
            style={at}
            onClick={(event) => event.stopPropagation()}
        >
            {items.map(({ id, label: name, icon: Glyph }, at) => (
                <button
                    key={id}
                    type="button"
                    role={current ? "menuitemradio" : "menuitem"}
                    aria-checked={current ? current === id : undefined}
                    className="mn_Menu_item"
                    data-active={at === active || undefined}
                    onPointerMove={() => setIndex(at)}
                    {...hold}
                    onClick={() => pick(id)}
                >
                    <span className="mn_Menu_icon" aria-hidden>
                        <Glyph />
                    </span>
                    {name}
                </button>
            ))}
        </div>,
        document.body,
    );
}

/** The bar while an address is typed: one field in the same place, at the same height. */
export function LinkField({
    start,
    width,
    add,
    close,
}: {
    start: string;
    width?: number;
    add: (address: string) => void;
    close: () => void;
}) {
    const [address, setAddress] = useState(start);
    return (
        <form
            className="mn_DocLink"
            style={{ minWidth: width }}
            onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (address.trim()) add(address.trim());
            }}
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                close();
            }}
        >
            <span className="mn_DocTool">
                <LinkIcon aria-hidden />
            </span>
            <input
                type="text"
                inputMode="url"
                enterKeyHint="go"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                aria-label="Web address"
                placeholder="Web address"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
            />
            <button type="submit" className="mn_DocTool" data-text disabled={!address.trim()} {...hold}>
                Add
            </button>
            <Control label="Cancel" icon={CloseIcon} onClick={close} />
        </form>
    );
}
