/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { lazy, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import {
    contactCaption,
    contactName,
    inviteCaption,
    refusalText,
    unreachableCaption,
    type Contact,
    type ContactInvite,
} from "../../contacts";
import { DeviceSheet } from "../../DevicesSettings";
import { CheckIcon, CloseIcon, LinkIcon } from "../../icons";
import { PrototypeIcon } from "../prototype-icon";
import { PillButton, PopoverMenu } from "../primitives/primitives";
import "./page.pcss";

const PersonShares = lazy(() => import("../docs/PersonShares"));

type Action = Parameters<MatronJournalClient["contactAction"]>[1];

function ContactRow({
    contact,
    busy,
    onAction,
    onReview,
    onMessage,
    onProfile,
}: {
    contact: Contact;
    busy: boolean;
    onAction: (action: Action) => void;
    onReview: () => void;
    onMessage?: () => void;
    onProfile?: () => void;
}): React.ReactElement {
    const anchor = useRef<HTMLButtonElement>(null);
    const [menu, setMenu] = useState<{ x: number; y: number }>();
    const name = contactName(contact);
    const blocked = contact.state === "blocked";
    const active = contact.state === "active";
    const pending = !active && !blocked;
    const review = contact.state === "pending_in";
    const tone = blocked ? "blocked" : active ? "connected" : "pending";
    const status = blocked ? "Blocked" : active ? "Connected" : "Pending";
    const note = blocked
        ? "They cannot contact you or your agents."
        : review
          ? "Contact request received"
          : pending
            ? contactCaption(contact)
            : "";
    const warning = contact.key_changed ? contactCaption(contact) : "";
    const unreachable = unreachableCaption(contact);
    return (
        <li
            className="mn_People_row mn_People_contact"
            data-contact={contact.address}
            data-state={contact.state}
            data-tone={tone}
        >
            <span className="mn_People_avatar" aria-hidden="true">
                {name.slice(0, 1).toUpperCase()}
            </span>
            <div className="mn_People_text">
                {onProfile ? (
                    <button className="mn_People_name mn_People_profile" type="button" onClick={onProfile}>
                        {name}
                    </button>
                ) : (
                    <span className="mn_People_name">{name}</span>
                )}
                <span className="mn_People_address">{contact.address}</span>
                {note && !warning && <span className="mn_People_note">{note}</span>}
                <span className="mn_People_statusLine">
                    <i />
                    {status}
                    {pending && note && !warning ? " · " + note : ""}
                </span>
                {warning && <span className="mn_People_warning">{warning}</span>}
                {unreachable && <span className="mn_People_warning">{unreachable}</span>}
            </div>
            {review && (
                <button type="button" className="mn_People_button mn_People_review" disabled={busy} onClick={onReview}>
                    Review
                </button>
            )}
            {onMessage && active && !contact.key_changed && (
                <PillButton onClick={onMessage} disabled={busy}>
                    Message {name}
                </PillButton>
            )}
            <span className="mn_People_status">{status}</span>
            <button
                type="button"
                className="mn_People_more"
                ref={anchor}
                aria-label={`More for ${name}`}
                aria-haspopup="menu"
                aria-expanded={!!menu}
                disabled={busy}
                onClick={() => {
                    const box = anchor.current!.getBoundingClientRect();
                    setMenu(menu ? undefined : { x: box.right, y: box.bottom });
                }}
            >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="19" cy="12" r="1.6" />
                </svg>
            </button>
            {menu && (
                <PopoverMenu
                    at={menu}
                    align="end"
                    className="mn_PeopleMenu"
                    anchor={anchor}
                    label={`${name} · ${contact.address}`}
                    onClose={(reason) => {
                        setMenu(undefined);
                        if (reason !== "outside") anchor.current?.focus();
                    }}
                    items={[
                        ...(review
                            ? [{ label: "Review invite…", icon: <PrototypeIcon name="users" />, onSelect: onReview }]
                            : []),
                        {
                            label: blocked ? "Unblock" : "Block",
                            icon: blocked ? (
                                <CheckIcon />
                            ) : (
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <circle cx="12" cy="12" r="9" />
                                    <path d="m6 6 12 12" />
                                </svg>
                            ),
                            onSelect: () => onAction(blocked ? "unblock" : "block"),
                        },
                        ...(!blocked
                            ? [
                                  {
                                      label: "Remove",
                                      icon: <CloseIcon />,
                                      destructive: true,
                                      onSelect: () => onAction("remove"),
                                  },
                              ]
                            : []),
                    ]}
                />
            )}
        </li>
    );
}

function Empty({ title, detail }: { title: string; detail: string }): React.ReactElement {
    return (
        <div className="mn_People_empty">
            <strong>{title}</strong>
            <span>{detail}</span>
        </div>
    );
}

export function PeoplePage({
    client,
    contacts,
    invites,
    error,
    inviteError,
    refresh,
    withdraw,
    onInvite,
    onPaste,
    onMessage,
    onChatOpened,
}: {
    client: MatronJournalClient;
    contacts?: Contact[];
    invites: ContactInvite[];
    error?: string;
    inviteError?: string;
    refresh: () => Promise<void>;
    withdraw: (invite: ContactInvite) => Promise<void>;
    onInvite: () => void;
    onPaste: () => void;
    onMessage?: (contact: Contact) => void;
    onChatOpened?: () => void;
}): React.ReactElement {
    const sharing = useSyncExternalStore(client.subscribe, () => {
        const state = client.getSnapshot();
        return state.docsShareEnabled ? state.session : undefined;
    });
    const [profile, setProfile] = useState<Contact>();
    useLayoutEffect(() => setProfile(undefined), [sharing]);
    const [busy, setBusy] = useState<string>();
    const [actionError, setActionError] = useState<string>();
    const [review, setReview] = useState<Contact>();
    const [removing, setRemoving] = useState<Contact>();
    const act = async (contact: Contact, action: Action): Promise<void> => {
        setBusy(contact.id);
        setActionError(undefined);
        try {
            await client.contactAction(contact.id, action);
            setReview(undefined);
        } catch (failure) {
            setActionError(refusalText(failure));
        } finally {
            await refresh();
            setBusy(undefined);
        }
    };
    return (
        <>
            {profile && sharing && (
                <Suspense fallback={null}>
                    <PersonShares
                        client={client}
                        account={sharing}
                        contact={profile}
                        close={() => setProfile(undefined)}
                        onChat={onChatOpened}
                    />
                </Suspense>
            )}
            <div className="mn_People_group">
                {error ? (
                    <div className="mn_People_error" role="alert">
                        <svg
                            viewBox="0 0 24 24"
                            width="14"
                            height="14"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            aria-hidden="true"
                        >
                            <path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 17a4 4 0 0 1 6 0M2 2l20 20" />
                        </svg>
                        <span>{error}</span>
                        <button className="mn_People_button" type="button" onClick={() => void refresh()}>
                            Retry
                        </button>
                    </div>
                ) : !contacts ? (
                    <p role="status">Loading…</p>
                ) : contacts.length === 0 ? (
                    <Empty
                        title="No contacts yet"
                        detail="Make an invite link for someone on another Matron, or open one you received."
                    />
                ) : (
                    <ul className="mn_People_list">
                        {contacts.map((contact) => (
                            <ContactRow
                                key={contact.id}
                                contact={contact}
                                onProfile={
                                    sharing && contact.state === "active" && !contact.key_changed
                                        ? () => setProfile(contact)
                                        : undefined
                                }
                                onMessage={onMessage && (() => onMessage(contact))}
                                busy={busy !== undefined}
                                onAction={(action) => {
                                    if (action === "remove") setRemoving(contact);
                                    else void act(contact, action);
                                }}
                                onReview={() => {
                                    setActionError(undefined);
                                    setReview(contact);
                                }}
                            />
                        ))}
                    </ul>
                )}
                {!review && actionError && (
                    <p className="mn_People_error" role="alert">
                        {actionError}
                    </p>
                )}
            </div>
            <h3 className="mn_People_heading">Add people</h3>
            <ul className="mn_People_group mn_People_list mn_PeopleActions">
                <li className="mn_People_row mn_People_way">
                    <div className="mn_People_text">
                        <span id="mn-people-invite">Make an open invite link</span>
                        <small>A single-use link to share yourself</small>
                    </div>
                    <button
                        className="mn_People_button"
                        type="button"
                        data-action="invite-remote"
                        aria-labelledby="mn-people-invite"
                        onClick={onInvite}
                    >
                        Make link
                    </button>
                </li>
                <li className="mn_People_row mn_People_way">
                    <div className="mn_People_text">
                        <span id="mn-people-paste">Open an invite link</span>
                        <small>Paste the link someone sent you.</small>
                    </div>
                    <button
                        className="mn_People_button"
                        type="button"
                        data-action="paste-invite"
                        aria-labelledby="mn-people-paste"
                        onClick={onPaste}
                    >
                        Open
                    </button>
                </li>
            </ul>
            {!error && (
                <>
                    <h3 className="mn_People_heading">Open invites</h3>
                    <div className="mn_People_group">
                        {invites.length ? (
                            <ul className="mn_People_list">
                                {invites.map((invite) => (
                                    <li
                                        key={invite.id}
                                        className="mn_People_row mn_People_invite"
                                        data-invite={invite.id}
                                    >
                                        <span className="mn_People_linkIcon">
                                            <LinkIcon aria-hidden="true" />
                                        </span>
                                        <div className="mn_People_text">
                                            <span className="mn_People_name">Invite link</span>
                                            <span className="mn_People_note">{inviteCaption(invite)}</span>
                                        </div>
                                        <button
                                            className="mn_People_button"
                                            type="button"
                                            data-action="withdraw-invite"
                                            disabled={busy !== undefined}
                                            onClick={async () => {
                                                setBusy(invite.id);
                                                try {
                                                    await withdraw(invite);
                                                } finally {
                                                    setBusy(undefined);
                                                }
                                            }}
                                        >
                                            Withdraw
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <Empty title="No open invites" detail="Links you make appear here until used or expired." />
                        )}
                        {inviteError && (
                            <p className="mn_People_error" role="alert">
                                {inviteError}
                            </p>
                        )}
                    </div>
                </>
            )}
            {removing && (
                <DeviceSheet
                    id="mn-contact-remove-title"
                    title={`Remove ${removing.display_name?.trim() || removing.address}?`}
                    look="new"
                    className="mn_PeopleRemove"
                    role="alertdialog"
                    describedBy="mn-contact-remove-body"
                    onClose={() => setRemoving(undefined)}
                >
                    <p id="mn-contact-remove-body">You&apos;ll need a new invite to reconnect.</p>
                    <div className="mj_UploadConfirm_actions">
                        <button type="button" data-autofocus onClick={() => setRemoving(undefined)}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="mj_DeviceSheet_destructive"
                            onClick={() => {
                                setRemoving(undefined);
                                void act(removing, "remove");
                            }}
                        >
                            Remove
                        </button>
                    </div>
                </DeviceSheet>
            )}
            {review && (
                <DeviceSheet
                    id="mn-contact-review-title"
                    title="Contact invite"
                    look="new"
                    className="mn_PeopleSheet"
                    onClose={() => {
                        if (!busy) setReview(undefined);
                    }}
                >
                    <p>
                        <strong>{review.address}</strong> wants to be contacts with you.
                    </p>
                    {actionError && (
                        <p className="mj_UploadConfirm_error" role="alert">
                            {actionError}
                        </p>
                    )}
                    <div className="mj_UploadConfirm_actions">
                        <button type="button" disabled={!!busy} onClick={() => void act(review, "decline")}>
                            Decline
                        </button>
                        <button
                            type="button"
                            data-autofocus
                            className="mj_UploadConfirm_send"
                            disabled={!!busy}
                            onClick={() => void act(review, "approve")}
                        >
                            Accept
                        </button>
                    </div>
                </DeviceSheet>
            )}
        </>
    );
}
