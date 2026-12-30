/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { contactName, sortContacts, type Contact } from "../../contacts";
import { CheckIcon } from "../../icons";
import { deferred } from "../../lazy";
import { DOC_SHARE_ASK, type DocsGoogleAsk, type DocShareAsk } from "../../types";
import "../page/segment.pcss";
import "../sharing/share-sheet.pcss";
import "./docs-share.pcss";
import { PillButton, SearchCapsule, Sheet } from "../primitives/primitives";
import { DOC_GOOGLE_ASK, docAskOn } from "./doc-asks";
import type { FormState } from "./GoogleForm";
import { docPath, type OwnerSharing, type ShareApi, type ShareRole } from "./share-api";
import { useShareView } from "./share-view";
import { commentUnavailable, useShareWrites } from "./share-write";

const GoogleShare = deferred<ComponentProps<typeof import("./GoogleShare").default>>(
    () => import(/* webpackChunkName: "docs-google" */ "./google").then((ui) => ui.GoogleShare),
    (_, failed) => <p role="status">{failed ? "Couldn’t load Google Docs. Check your connection." : "Loading…"}</p>,
    false,
);

/** What the window offers beside contacts when the journal can share as a Google Doc. */
export interface GoogleChoice {
    first?: boolean;
    only?: boolean;
    ask?: DocsGoogleAsk;
}

interface Props {
    client: MatronJournalClient;
    api?: ShareApi;
    id: string;
    title?: string;
    version?: number;
    askContact?: string;
    /** The agent's request this window answers. */
    ask?: DocShareAsk | DocsGoogleAsk;
    google?: GoogleChoice;
    close: () => void;
    done: () => void;
}

export function DocShareAskWindow({ client, ask }: { client: MatronJournalClient; ask: DocShareAsk | DocsGoogleAsk }) {
    const close = () => client.closeDocShareAsk();
    return (
        <SharePicker
            client={client}
            id={ask.doc_id}
            ask={ask}
            close={close}
            done={() => {
                close();
                void client.loadInbox();
            }}
        />
    );
}

export default function SharePicker({ ask, ...props }: Props) {
    if (!ask) return <ShareWindow {...props} />;
    const google = "email" in ask;
    if (!docAskOn(props.client.getSnapshot(), google ? DOC_GOOGLE_ASK : DOC_SHARE_ASK)) return null;
    return <ShareWindow {...props} {...(google ? { google: { only: true, ask } } : { askContact: ask.contact_id })} />;
}

function ShareWindow({ google, ...props }: Omit<Props, "ask">) {
    const { client, id, close } = props;
    const [tab, choose] = useState<"matron" | "google">(google?.first || google?.only ? "google" : "matron");
    const [footer, setFooter] = useState<HTMLElement | null>(null);
    const [busy, setBusy] = useState(false);
    const [title, setTitle] = useState(props.title);
    const [form, setForm] = useState<FormState>();
    const { session } = client.getSnapshot();
    const editing = useSyncExternalStore(client.subscribe, () => client.getSnapshot().docsEditEnabled === true);
    const tabButton = (value: typeof tab, label: string) => (
        <button
            type="button"
            className={`mn_Seg_item${value === tab ? " mn_Seg_item_on" : ""}`}
            aria-pressed={value === tab}
            disabled={busy}
            onClick={() => choose(value)}
        >
            {label}
        </button>
    );
    return (
        <Sheet
            className={`mn_DocShare_picker mn_DocShare_sharePicker${tab === "google" ? " mn_Google_sheet" : ""}`}
            confirmation
            title={title ? `Share “${title}”` : "Share document"}
            busy={busy}
            onClose={close}
            footer={<div ref={setFooter} style={{ display: "contents" }} />}
        >
            {google && !google.only && (
                <div className="mn_Seg mn_DocShare_tabs" role="group" aria-label="Where to share">
                    {tabButton("matron", "Matron")}
                    {tabButton("google", "Google Docs")}
                </div>
            )}
            {google && session && tab === "google" ? (
                <GoogleShare
                    client={client}
                    account={session}
                    id={id}
                    ask={google.ask}
                    footer={footer}
                    close={close}
                    onTitle={props.title ? undefined : setTitle}
                    form={form}
                    setForm={setForm}
                />
            ) : (
                <MatronShare
                    key={String(editing)}
                    {...props}
                    editing={editing}
                    footer={footer}
                    onBusy={setBusy}
                    onTitle={setTitle}
                />
            )}
        </Sheet>
    );
}

function MatronShare({
    client,
    api: givenApi,
    id,
    askContact,
    title,
    version,
    close,
    done,
    footer,
    editing,
    onBusy,
    onTitle,
}: Omit<Props, "google" | "ask"> & {
    footer: HTMLElement | null;
    editing: boolean;
    onBusy: (busy: boolean) => void;
    onTitle: (title?: string) => void;
}) {
    const [contacts, setContacts] = useState<Contact[]>();
    const [failed, setFailed] = useState(false);
    const [query, search] = useState("");
    const [selected, select] = useState(askContact);
    const [role, setRole] = useState<ShareRole>("comment");

    const contact = contacts?.find(({ id }) => id === selected);
    const path = docPath(id);
    const view = useShareView<OwnerSharing>(
        client,
        client.getSnapshot().session,
        askContact ? path + "/sharing" : undefined,
        { docId: id },
    );
    const api = givenApi ?? view.api;
    const current = view.state.value;
    const baseVersion = current?.version ?? version;
    const heading = current?.title ?? title;
    const unavailable =
        askContact &&
        (view.state.ended || view.state.paused || view.state.failed
            ? "Document unavailable"
            : current?.share
              ? "This document is already shared."
              : contacts && !contacts.some(({ id }) => id === askContact)
                ? "Contact unavailable"
                : undefined);
    const name = contact && contactName(contact);
    const write = useShareWrites({
        editing: role === "edit",
        peer: name,
        refresh: askContact ? view.refresh : undefined,
        staleMessage: "The document changed. Retry to share the current version.",
    })();
    useEffect(() => {
        let open = true;
        void client.listContacts("active").then(
            (list) => {
                if (open) setContacts(sortContacts(list.filter((row) => row.state === "active" && !row.key_changed)));
            },
            () => {
                if (open) setFailed(true);
            },
        );
        return () => {
            open = false;
        };
    }, [client]);
    const busy = !!write.busy;
    useLayoutEffect(() => onBusy(busy), [busy, onBusy]);
    useLayoutEffect(() => onTitle(heading), [heading, onTitle]);
    const rows = contacts?.filter((row) =>
        `${contactName(row)} ${row.address}`.toLowerCase().includes(query.trim().toLowerCase()),
    );
    return (
        <>
            {footer &&
                createPortal(
                    <>
                        {!editing && (
                            <PillButton variant="outline" onClick={close} disabled={!!write.busy}>
                                Cancel
                            </PillButton>
                        )}
                        <PillButton
                            disabled={!contact || !baseVersion || !!unavailable || !!write.busy}
                            onClick={() => {
                                if (write.retry) return void write.run();
                                if (!contact || !baseVersion || !api || unavailable) return;
                                let body: object | undefined;
                                void write.run(async (signal) => {
                                    body ??= {
                                        contact_id: contact.id,
                                        base_version: write.stale
                                            ? (await api<OwnerSharing>(path + "/sharing", { signal })).version
                                            : baseVersion,
                                        mutation_key: crypto.randomUUID(),
                                        ...(editing && { role }),
                                    };
                                    await api(path + "/share", { method: "POST", body, signal });
                                    if (!signal.aborted) done();
                                });
                            }}
                        >
                            {write.retry || write.stale ? "Retry" : "Share"}
                        </PillButton>
                    </>,
                    footer,
                )}
            {(!editing || (contacts?.length ?? 0) > 1) && (
                <SearchCapsule value={query} onChange={search} placeholder="Search contacts" />
            )}
            <div className="mn_DocShare_contacts" aria-label="Contacts" role="group">
                {rows?.map((row) => (
                    <button
                        type="button"
                        className="mn_DocShare_contact"
                        key={row.id}
                        aria-pressed={row.id === contact?.id}
                        disabled={!!write.busy}
                        onClick={() => {
                            write.reset();
                            select(row.id);
                        }}
                    >
                        <span className="mn_ShareAvatar" aria-hidden>
                            {Array.from(contactName(row))[0]?.toLocaleUpperCase()}
                        </span>
                        <span>
                            <strong>{contactName(row)}</strong>
                            <small>{row.address}</small>
                        </span>
                        {row.id === contact?.id && <CheckIcon aria-hidden />}
                    </button>
                ))}
                {!rows?.length && (
                    <p role="status">
                        {failed ? "Couldn’t load contacts." : contacts ? "No contacts found." : "Loading contacts…"}
                    </p>
                )}
            </div>
            {name && editing && (
                <div className="mn_Seg mn_DocShare_tabs mn_DocShare_roles" role="group" aria-label="Access">
                    {(["comment", "edit"] as const).map((choice) => (
                        <button
                            key={choice}
                            type="button"
                            className={`mn_Seg_item${choice === role ? " mn_Seg_item_on" : ""}`}
                            aria-pressed={choice === role}
                            disabled={busy}
                            onClick={() => {
                                if (choice === role) return;
                                write.reset();
                                setRole(choice);
                            }}
                        >
                            Can {choice}
                        </button>
                    ))}
                </div>
            )}
            {name && (
                <p className="mn_DocShare_shareExplanation">
                    {editing
                        ? role === "edit"
                            ? `${name} and ${name}'s agent can also change the text. You see every change and can go back. `
                            : `${name} and ${name}'s agent can read this document and see new versions. ${name} can comment and download it. `
                        : `${name} can read this document, see new versions as they come, comment and download it. `}
                    This chat and your other documents stay private.
                </p>
            )}
            {name && editing && (
                <p className="mn_DocShare_shareExplanation">
                    Private links are hidden. Notes you typed in the document are not.
                </p>
            )}
            {(unavailable || write.error) && (
                <p role="alert">
                    {unavailable ??
                        (write.error === commentUnavailable ? "Document or contact unavailable." : write.error)}
                </p>
            )}
        </>
    );
}
