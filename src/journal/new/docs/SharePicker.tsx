/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { contactName, sortContacts, type Contact } from "../../contacts";
import { CheckIcon } from "../../icons";
import "../sharing/share-sheet.pcss";
import "./docs-share.pcss";
import { PillButton, SearchCapsule, Sheet } from "../primitives/primitives";
import { docPath, type OwnerSharing, type ShareApi } from "./share-api";
import { useShareView } from "./share-view";
import { commentUnavailable, useShareWrites } from "./share-write";

export default function SharePicker({
    client,
    api: givenApi,
    id,
    askContact,
    title,
    version,
    close,
    done,
}: {
    client: MatronJournalClient;
    api?: ShareApi;
    id: string;
    title?: string;
    version?: number;
    askContact?: string;
    close: () => void;
    done: () => void;
}) {
    const [contacts, setContacts] = useState<Contact[]>();
    const [failed, setFailed] = useState(false);
    const [query, search] = useState("");
    const [selected, select] = useState(askContact);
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
    const rows = contacts?.filter((row) =>
        `${contactName(row)} ${row.address}`.toLowerCase().includes(query.trim().toLowerCase()),
    );
    return (
        <Sheet
            className="mn_DocShare_picker mn_DocShare_sharePicker"
            confirmation
            title={heading ? `Share “${heading}”` : "Share document"}
            busy={!!write.busy}
            onClose={close}
            footer={
                <>
                    <PillButton variant="outline" onClick={close} disabled={!!write.busy}>
                        Cancel
                    </PillButton>
                    <PillButton
                        disabled={!contact || !baseVersion || !!unavailable || !!write.busy}
                        onClick={() => {
                            if (write.retry) return void write.run();
                            if (!contact || !baseVersion || !api || unavailable) return;
                            let body: { contact_id: string; base_version: number; mutation_key: string } | undefined;
                            void write.run(async (signal) => {
                                body ??= {
                                    contact_id: contact.id,
                                    base_version: write.stale
                                        ? (await api<OwnerSharing>(path + "/sharing", { signal })).version
                                        : baseVersion,
                                    mutation_key: crypto.randomUUID(),
                                };
                                await api(path + "/share", { method: "POST", body, signal });
                                if (!signal.aborted) done();
                            });
                        }}
                    >
                        {write.retry || write.stale ? "Retry" : "Share"}
                    </PillButton>
                </>
            }
        >
            <SearchCapsule value={query} onChange={search} placeholder="Search contacts" />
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
            {name && (
                <p className="mn_DocShare_shareExplanation">
                    {name} can read this document, see new versions as they come, comment and download it. This chat and
                    your other documents stay private.
                </p>
            )}
            {(unavailable || write.error) && (
                <p role="alert">
                    {unavailable ??
                        (write.error === commentUnavailable ? "Document or contact unavailable." : write.error)}
                </p>
            )}
        </Sheet>
    );
}
