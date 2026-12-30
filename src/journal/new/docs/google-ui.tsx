/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "../../clipboard";
import { ChevronDownIcon } from "../../icons";
import { PillButton, PopoverMenu, type MenuItem } from "../primitives/primitives";
import { googleLink, oneLine, roles, shortLink, type GoogleRole } from "./google-api";
import { unknownOp, type GoogleStore, type Slot, type Tap } from "./google-store";
import type { Fix, Problem } from "./google-words";
import "../sharing/share-sheet.pcss";
import "./docs-google.pcss";

export function MenuButton({
    label,
    className,
    items,
    disabled,
    target,
    moved,
    children,
}: {
    label: string;
    className: string;
    items: MenuItem[];
    /** What the choices are about. The menu closes, and says so, when that changes under it. */
    target?: string;
    moved?: () => void;
    disabled?: boolean;
    children: ReactNode;
}) {
    const anchor = useRef<HTMLButtonElement>(null);
    const [at, setAt] = useState<{ x: number; y: number; target?: string }>();
    const stale = !!at && at.target !== target;
    const tell = useRef(moved);
    tell.current = moved;
    useEffect(() => {
        if (!stale) return;
        setAt(undefined);
        anchor.current?.focus();
        tell.current?.();
    }, [stale]);
    return (
        <>
            <button
                ref={anchor}
                type="button"
                className={className}
                aria-label={label}
                aria-expanded={!!at}
                aria-haspopup="menu"
                disabled={disabled}
                onClick={(event) => {
                    const box = event.currentTarget.getBoundingClientRect();
                    setAt(at ? undefined : { x: box.right, y: box.bottom, target });
                }}
            >
                {children}
            </button>
            {at && !stale && (
                <PopoverMenu
                    at={at}
                    align="end"
                    className="mn_Google_menu"
                    anchor={anchor}
                    label={label}
                    items={items}
                    onClose={(reason) => {
                        setAt(undefined);
                        if (reason !== "outside") anchor.current?.focus();
                    }}
                />
            )}
        </>
    );
}

export function RoleMenu({
    value,
    onChange,
    remove,
    disabled,
    who,
    target,
    moved,
}: {
    value: GoogleRole;
    onChange: (value: GoogleRole) => void;
    remove?: () => void;
    disabled?: boolean;
    who?: string;
    target?: string;
    moved?: () => void;
}) {
    return (
        <MenuButton
            label={who ? `${who}: ${roles[value]}` : roles[value]}
            className="mn_PillButton mn_PillButton_outline mn_Google_role"
            target={target}
            moved={moved}
            disabled={disabled}
            items={[
                ...(Object.keys(roles) as GoogleRole[]).map((role) => ({
                    label: roles[role],
                    checked: role === value,
                    onSelect: () => {
                        if (role !== value) onChange(role);
                    },
                })),
                ...(remove ? [{ label: "Remove", destructive: true, separated: true, onSelect: remove }] : []),
            ]}
        >
            {roles[value]}
            <ChevronDownIcon aria-hidden />
        </MenuButton>
    );
}

/** A name from outside: plain text on one line, cut short rather than wrapped. */
export const Name = ({ children }: { children: string }) => (
    <bdi className="mn_Google_name">{oneLine(children) || "Someone"}</bdi>
);

/** A way out to Google, or nothing for an address that isn't theirs. */
export function OutLink({ link, className = "mn_DocsRoute", children = shortLink(link) }: OutLinkProps) {
    const href = googleLink(link);
    return href ? (
        <a className={className} href={href} target="_blank" rel="noopener noreferrer">
            {children}
        </a>
    ) : null;
}
type OutLinkProps = { link: string; className?: string; children?: ReactNode };

/** Copies on tap and says so; `quiet` is the text button used in rows. */
export function CopyButton({ text, label = "Copy", quiet }: { text: string; label?: string; quiet?: boolean }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => setCopied(await copyText(text));
    return quiet ? (
        <button type="button" className="mn_DocsAction" onClick={copy}>
            {copied ? "Copied" : label}
        </button>
    ) : (
        <PillButton onClick={copy}>{copied ? "Copied" : label}</PillButton>
    );
}

const fixes: Record<Fix, string> = {
    reconnect: "Reconnect Google",
    connect: "Connect Google",
    review: "Review",
    access: "Check access",
    stop: "Stop sharing",
    copy: "Start a new copy",
    retry: "Retry",
};

/** A problem in plain words, with the step that gets past it. */
export function ProblemNote({
    problem,
    fix = {},
    dismiss,
    children,
}: {
    problem: Problem;
    fix?: Partial<Record<Fix, () => void>>;
    dismiss?: () => void;
    children?: ReactNode;
}) {
    const run = problem.fix && fix[problem.fix];
    return (
        <div className="mn_Google_note" role="alert">
            <p>{problem.text}</p>
            <div className="mn_DocShare_actions">
                {run && (
                    <PillButton variant="outline" className="mn_PillButton_answer" onClick={run}>
                        {fixes[problem.fix!]}
                    </PillButton>
                )}
                {children}
                {problem.unsent && <CopyButton text={problem.unsent} label="Copy the note" quiet />}
                {dismiss && problem.fix !== "retry" && (
                    <button type="button" className="mn_DocsAction" onClick={dismiss}>
                        Dismiss
                    </button>
                )}
            </div>
        </div>
    );
}

/** Google never confirmed a change: only the owner can say, after looking, how it ended. */
export function UnknownNote({ tap, slot, store }: { tap: Tap; slot: Slot; store: GoogleStore }) {
    const op = unknownOp(tap);
    if (!op) return null;
    // The change may have been about an earlier Google Doc.
    const { file, older_files = [] } = store.snapshot().value ?? {};
    const link = [file, ...older_files].find((entry) => entry && entry.file_id === op.file_id)?.link;
    const create = op.kind === "create_and_share" || op.kind === "new_copy";
    const busy = !!tap.resolving && !tap.resolving.failed;
    const say = (outcome: Parameters<GoogleStore["resolve"]>[1], label: string) => (
        <PillButton
            variant="outline"
            className="mn_PillButton_answer"
            disabled={busy}
            onClick={() => void store.resolve(slot, outcome)}
        >
            {label}
        </PillButton>
    );
    return (
        <div className="mn_Google_note" role="alert">
            <p>
                {create
                    ? "Google may have saved the change. Starting again makes a new Google Doc. A first copy, if there is one, stays private."
                    : op.kind === "connect_account"
                      ? "Google hasn’t confirmed the sign-in."
                      : "Google may have saved the change. Check the same link before trying again."}
            </p>
            {tap.resolving?.failed && <p>Couldn’t save your answer. Try again.</p>}
            <div className="mn_DocShare_actions">
                {create ? (
                    say("start_again", "Start again")
                ) : (
                    <>
                        {link && (
                            <OutLink link={link} className="mn_DocsAction">
                                Open the link
                            </OutLink>
                        )}
                        {say("went_through", "It went through")}
                        {say("did_not", "It didn’t")}
                    </>
                )}
            </div>
        </div>
    );
}
