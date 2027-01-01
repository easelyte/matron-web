/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Gallery entries for the new-look primitives: one entry per primitive, one state per variant.
 * A gallery or screenshot page mounts `GalleryStateView` for a state (inside a [data-look="new"]
 * root, in either theme). States marked `overlay` render a sheet, menu or toast into
 * document.body, so show those one at a time.
 *
 * Every string here is made-up demo data.
 */

import React, { useState } from "react";

import { CheckIcon, ChevronRightIcon, ClipboardIcon, CloseIcon } from "../../icons";
import {
    BoxChip,
    CountBadge,
    Glass,
    KindGlyph,
    PillButton,
    PopoverMenu,
    SearchCapsule,
    Sheet,
    StatusGlyph,
    StatusPill,
    Toast,
    type ItemKind,
    type StatusTone,
} from "./primitives";
import "./gallery.pcss";

export type GalleryState = {
    id: string;
    title: string;
    /** Renders into document.body (sheet, menu, toast): show one at a time. */
    overlay?: boolean;
    render: () => React.ReactNode;
};

export type GalleryEntry = {
    /** The component id in the design repository's components.md, where there is one. */
    id: string;
    title: string;
    states: GalleryState[];
};

const KINDS: ItemKind[] = ["question", "task", "decision", "notice", "approval"];
const STATUSES: StatusTone[] = ["needs-you", "working", "done", "failed"];
const noop = (): void => undefined;

function Row({ children }: { children: React.ReactNode }): React.ReactElement {
    return <div className="mn_GalleryRow">{children}</div>;
}

function SearchDemo({
    initial,
    variant,
    cancel,
}: {
    initial: string;
    variant: "field" | "glass";
    cancel?: boolean;
}): React.ReactElement {
    const [value, setValue] = useState(initial);
    return (
        <SearchCapsule
            value={value}
            onChange={setValue}
            variant={variant}
            placeholder={variant === "field" ? "Search For you" : "Search"}
            onCancel={cancel ? noop : undefined}
        />
    );
}

const MENU_ITEMS = [
    { label: "Split it out", icon: <CloseIcon />, onSelect: noop },
    { label: "Mark done", icon: <CheckIcon />, onSelect: noop },
    { label: "Open in detail", icon: <ChevronRightIcon />, onSelect: noop },
    { label: "Copy link", icon: <ClipboardIcon />, onSelect: noop },
    { label: "Dismiss", icon: <CloseIcon />, destructive: true, separated: true, onSelect: noop },
];

export const GALLERY: GalleryEntry[] = [
    {
        id: "count-badge",
        title: "Count badge",
        states: [
            {
                id: "header",
                title: "Header: 1, 13, 100 and over",
                render: () => (
                    <Row>
                        <CountBadge count={1} />
                        <CountBadge count={13} />
                        <CountBadge count={240} />
                    </Row>
                ),
            },
            {
                id: "nav",
                title: "Navigation: needs you and accent",
                render: () => (
                    <Row>
                        <CountBadge count={2} size="nav" />
                        <CountBadge count={13} size="nav" tone="accent" />
                        <CountBadge count={90} size="nav" tone="accent" />
                    </Row>
                ),
            },
            {
                id: "zero",
                title: "Zero: hidden, or shown when asked",
                render: () => (
                    <Row>
                        <CountBadge count={0} />
                        <CountBadge count={0} showZero />
                    </Row>
                ),
            },
        ],
    },
    {
        id: "row-button",
        title: "Pill buttons",
        states: [
            {
                id: "filled",
                title: "Filled",
                render: () => (
                    <Row>
                        <PillButton>Keep it here</PillButton>
                        <PillButton>Approve</PillButton>
                        <PillButton>Seen</PillButton>
                    </Row>
                ),
            },
            {
                id: "recommended",
                title: "Recommended",
                render: () => (
                    <Row>
                        <PillButton variant="recommended">Keep it here</PillButton>
                        <PillButton variant="outline" className="mn_PillButton_answer">
                            Move it
                        </PillButton>
                    </Row>
                ),
            },
            {
                id: "outline",
                title: "Outline (no recommendation)",
                render: () => (
                    <Row>
                        <PillButton variant="outline">Keep it here</PillButton>
                        <PillButton variant="outline" disabled>
                            Decline
                        </PillButton>
                    </Row>
                ),
            },
        ],
    },
    {
        id: "status-pill",
        title: "Status pills",
        states: [
            {
                id: "tones",
                title: "Needs you, working, done, failed",
                render: () => (
                    <Row>
                        <StatusPill tone="needs-you">Needs you</StatusPill>
                        <StatusPill tone="working">Working</StatusPill>
                        <StatusPill tone="done">Done</StatusPill>
                        <StatusPill tone="failed">Failed</StatusPill>
                    </Row>
                ),
            },
        ],
    },
    {
        id: "kind-glyph",
        title: "Status glyphs",
        states: [
            {
                id: "kinds",
                title: "Item kinds",
                render: () => (
                    <Row>
                        {KINDS.map((kind) => (
                            <KindGlyph key={kind} kind={kind} label={kind} />
                        ))}
                    </Row>
                ),
            },
            {
                id: "statuses",
                title: "Statuses",
                render: () => (
                    <Row>
                        {STATUSES.map((status) => (
                            <StatusGlyph key={status} status={status} label={status} />
                        ))}
                    </Row>
                ),
            },
        ],
    },
    {
        id: "box-chip",
        title: "Box chip",
        states: [
            {
                id: "default",
                title: "Dot and name",
                render: () => (
                    <Row>
                        <BoxChip name="box-a" />
                        <BoxChip name="build-1" tone="needs-you" />
                        <BoxChip name="box-b" tone="done" />
                    </Row>
                ),
            },
        ],
    },
    {
        id: "search-field",
        title: "Search capsule",
        states: [
            { id: "empty", title: "Field, empty", render: () => <SearchDemo initial="" variant="field" /> },
            { id: "filled", title: "Field, filled", render: () => <SearchDemo initial="overnight" variant="field" /> },
            {
                id: "glass",
                title: "Glass capsule with Cancel",
                render: () => <SearchDemo initial="" variant="glass" cancel />,
            },
        ],
    },
    {
        id: "confirm-head",
        title: "Confirmation head",
        states: [
            {
                id: "default",
                title: "Title on the sunken fill",
                render: () => (
                    <div className="mn_Sheet_confirm" data-look="new">
                        <div className="mn_Sheet">
                            <div className="mn_Sheet_header">
                                <h2 className="mn_Sheet_title">Remove this pin?</h2>
                            </div>
                        </div>
                    </div>
                ),
            },
        ],
    },
    {
        id: "glass",
        title: "Glass",
        states: [
            {
                id: "shapes",
                title: "Card, capsule and sheet",
                render: () => (
                    <Row>
                        <Glass shape="card" className="mn_GallerySwatch">
                            Card
                        </Glass>
                        <Glass shape="capsule" className="mn_GallerySwatch">
                            Capsule
                        </Glass>
                        <Glass shape="sheet" className="mn_GallerySwatch">
                            Sheet
                        </Glass>
                    </Row>
                ),
            },
        ],
    },
    {
        id: "sheet",
        title: "Sheet",
        states: [
            {
                id: "open",
                title: "Open, with a footer",
                overlay: true,
                render: () => (
                    <Sheet
                        title="Model and effort"
                        onClose={noop}
                        footer={
                            <>
                                <PillButton variant="outline">Cancel</PillButton>
                                <PillButton>Save</PillButton>
                            </>
                        }
                    >
                        The next turn in this chat uses the model and effort you pick here.
                    </Sheet>
                ),
            },
        ],
    },
    {
        id: "row-menu",
        title: "Popover menu",
        states: [
            {
                id: "open",
                title: "Open at the pointer, first item focused",
                overlay: true,
                render: () => <PopoverMenu at={{ x: 120, y: 80 }} items={MENU_ITEMS} onClose={noop} label="Row" />,
            },
        ],
    },
    {
        id: "toast",
        title: "Toast",
        states: [
            {
                id: "done",
                title: "Done, with an action",
                overlay: true,
                render: () => (
                    <Toast tone="done" action={{ label: "Undo", onSelect: noop }} onDismiss={noop}>
                        Marked done
                    </Toast>
                ),
            },
            {
                id: "failed",
                title: "Failed",
                overlay: true,
                render: () => (
                    <Toast tone="failed" onDismiss={noop}>
                        Could not reach the server
                    </Toast>
                ),
            },
        ],
    },
];

/** Renders one gallery state. */
export function GalleryStateView({ state }: { state: GalleryState }): React.ReactElement {
    return <>{state.render()}</>;
}
