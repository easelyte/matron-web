/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import React, { useEffect, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Contact } from "../../contacts";
import type { Grant, SessionShare } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import "./sharing.pcss";
import { displayAddress } from "./address";

export type SharingTarget = { kind: "mission" | "project" | "session"; id: string; title: string };
export function SharingSheet({
    client,
    target,
    onClose,
}: {
    client: MatronJournalClient;
    target?: SharingTarget;
    onClose: () => void;
}): React.ReactElement {
    const [contacts, setContacts] = useState<Contact[]>([]);
    const [grants, setGrants] = useState<Grant[]>([]);
    const [sessions, setSessions] = useState<SessionShare[]>([]);
    const [contact, setContact] = useState("");
    const [level, setLevel] = useState<Grant["level"]>(target?.kind === "project" ? "owner" : "read");
    const [brief, setBrief] = useState("");
    const [keep, setKeep] = useState(true);
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [confirm, setConfirm] = useState<{ id: string; session: boolean; label: string }>();
    const [revision, setRevision] = useState(0);
    const [notice, setNotice] = useState("");
    useEffect(() => {
        let live = true;
        setLoading(true);
        setError("");
        Promise.all([
            target ? client.listContacts() : Promise.resolve([]),
            target?.kind === "session" ? Promise.resolve([]) : client.listGrants(),
            !target || target.kind === "session" ? client.listSessionShares(target?.id) : Promise.resolve([]),
        ]).then(
            ([people, rows, shares]) => {
                if (!live) return;
                setContacts(people.filter((c) => c.state === "active" && !c.key_changed));
                setGrants(
                    rows.filter(
                        (g) =>
                            !target ||
                            (g.subject_kind === target.kind &&
                                (g.subject_id === target.id ||
                                    g.mission?.id === target.id ||
                                    g.project?.id === target.id)),
                    ),
                );
                setSessions(shares);
                setLoading(false);
            },
            () => {
                if (live) {
                    setError("Unable to load sharing.");
                    setLoading(false);
                }
            },
        );
        return () => {
            live = false;
        };
    }, [client, target?.id, target?.kind, revision]);
    async function run(action: () => Promise<void>): Promise<void> {
        if (busy) return;
        setBusy(true);
        setError("");
        setNotice("");
        try {
            await action();
            setRevision((r) => r + 1);
        } catch {
            setError("The change could not be saved. Try again.");
        } finally {
            setBusy(false);
        }
    }
    const host = client.getSnapshot().session?.serverUrl;
    const selected = contacts.find((c) => c.id === contact);
    const canShare =
        !!target &&
        !!selected &&
        (level !== "owner" ||
            target.kind === "session" ||
            (!!brief.trim() && !selected.peer_journal && !selected.address.includes("@")));
    const title = target ? (target.kind === "project" ? "Hand over project" : `Share ${target.kind}`) : "Sharing";
    return (
        <Sheet
            title={title}
            onClose={() => {
                if (!busy) onClose();
            }}
            footer={
                <PillButton variant="outline" disabled={busy} onClick={onClose}>
                    Done
                </PillButton>
            }
        >
            <div className="mn_SharingSheet">
                {target && <strong>{target.title}</strong>}
                {loading ? (
                    <p role="status">Loading sharing…</p>
                ) : (
                    <>
                        {target && (
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    if (!canShare || busy) return;
                                    void run(async () => {
                                        if (target.kind === "session") await client.shareSession(target.id, contact);
                                        else
                                            await client.shareSubject(target.kind, target.id, {
                                                contact,
                                                level,
                                                ...(level === "owner"
                                                    ? { brief: brief.trim(), keep_level: keep ? "contribute" : "read" }
                                                    : {}),
                                            });
                                        setNotice(
                                            level === "owner" && target.kind !== "session"
                                                ? "Hand-over offered"
                                                : "Share requested",
                                        );
                                        setContact("");
                                        setBrief("");
                                    });
                                }}
                            >
                                <label>
                                    Person
                                    <select
                                        required
                                        value={contact}
                                        onChange={(e) => setContact(e.target.value)}
                                        disabled={busy}
                                    >
                                        <option value="">Choose a contact</option>
                                        {contacts.map((c) => (
                                            <option key={c.id} value={c.id}>
                                                {displayAddress(c.address, host)}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                {target.kind === "mission" && (
                                    <label>
                                        Access
                                        <select
                                            value={level}
                                            onChange={(e) => setLevel(e.target.value as Grant["level"])}
                                            disabled={busy}
                                        >
                                            <option value="read">Read</option>
                                            <option value="contribute">Contribute</option>
                                            <option value="owner">Owner</option>
                                        </select>
                                    </label>
                                )}
                                {target.kind !== "session" && level === "owner" && (
                                    <>
                                        <label>
                                            Brief
                                            <textarea
                                                required
                                                value={brief}
                                                onChange={(e) => setBrief(e.target.value)}
                                                disabled={busy}
                                            />
                                        </label>
                                        <label className="mn_SharingKeep">
                                            <input
                                                type="checkbox"
                                                role="switch"
                                                checked={keep}
                                                onChange={(e) => setKeep(e.target.checked)}
                                                disabled={busy}
                                            />
                                            Continue contributing
                                        </label>
                                        <p>
                                            Ownership goes to the recipient after they accept.{" "}
                                            {keep ? "You retain contribution access." : "You retain read access."}
                                        </p>
                                        {(selected?.peer_journal || selected?.address.includes("@")) && (
                                            <p>Hand-over is available only on this journal.</p>
                                        )}
                                    </>
                                )}
                                <button className="mn_SharingPrimary" type="submit" disabled={!canShare || busy}>
                                    {level === "owner" && target.kind !== "session" ? "Offer hand-over" : "Share"}
                                </button>
                            </form>
                        )}
                        <h3>Shared by you</h3>
                        {!grants.length && !sessions.length && <p>No current shares.</p>}
                        {grants.map((g) => {
                            const subject = g.mission?.title || g.project?.title || g.subject_kind;
                            const person = displayAddress(g.grantee?.address || g.grantee?.name || "Contact", host);
                            return (
                                <div className="mn_SharingRow" key={g.id}>
                                    <div>
                                        <strong>{subject}</strong>
                                        <small>
                                            {person} · {g.level} · {g.state}
                                            {g.pending_level && g.pending_state
                                                ? ` · ${g.pending_level} (${g.pending_state})`
                                                : ""}
                                        </small>
                                    </div>
                                    <button
                                        disabled={busy}
                                        onClick={() =>
                                            setConfirm({ id: g.id, session: false, label: subject + " · " + person })
                                        }
                                    >
                                        Revoke
                                    </button>
                                </div>
                            );
                        })}
                        {sessions.map((s) => (
                            <div className="mn_SharingRow" key={s.id}>
                                <div>
                                    <strong>{s.title}</strong>
                                    <small>
                                        {displayAddress(s.contact || "", host)} · {s.state}
                                    </small>
                                </div>
                                <button
                                    disabled={busy}
                                    onClick={() =>
                                        setConfirm({ id: s.id, session: true, label: s.title + " · " + s.contact })
                                    }
                                >
                                    Revoke
                                </button>
                            </div>
                        ))}
                        {confirm && (
                            <div className="mn_SharingConfirm" role="group" aria-label="Confirm revoke">
                                <p>Stop sharing {confirm.label}?</p>
                                <button disabled={busy} onClick={() => setConfirm(undefined)}>
                                    Cancel
                                </button>
                                <button
                                    disabled={busy}
                                    onClick={() =>
                                        void run(async () => {
                                            if (confirm.session) await client.unshareSession(confirm.id);
                                            else await client.revokeGrant(confirm.id);
                                            setConfirm(undefined);
                                        })
                                    }
                                >
                                    Revoke access
                                </button>
                            </div>
                        )}
                    </>
                )}
                {notice && <p role="status">{notice}</p>}
                {error && (
                    <p role="alert">
                        {error}{" "}
                        <button disabled={busy} onClick={() => setRevision((r) => r + 1)}>
                            Reload
                        </button>
                    </p>
                )}
            </div>
        </Sheet>
    );
}
