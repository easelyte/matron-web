/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { isRemoteContact, type Contact } from "../../contacts";
import type { ProjectSharePreview } from "../../types";
import { JournalApiError } from "../../api";
import { CheckIcon, KebabIcon } from "../../icons";
import { PillButton, PopoverMenu } from "../primitives/primitives";
import {
    canWithdrawRaise,
    contactsChanged,
    ownerSharesChanged,
    watchSharingReads,
    grantRow,
    levelChoices,
    lowerNeedsReshare,
    levelLabel,
    rowLabel,
    sessionRow,
    sharingChanged,
    type Level,
    type Row,
} from "./share-model";
import { LevelLine, ProjectShareWarning } from "./ProjectShareWarning";
import { ShareModal } from "./ShareModal";

export interface ShareSurfaceProps {
    client: MatronJournalClient;
    kind: "mission" | "project" | "session";
    id: string;
    /** Sessions open from a menu; missions and projects mount their section on the page. */
    initial?: "pick" | "info";
    onClose?: () => void;
    transfer?: boolean;
    projectShare?: "manage" | "pick" | true;
    projectOffers?: boolean;
    projectClosed?: boolean;
    onProjectShareClose?: () => void;
    onProjectShareChange?: () => void;
    projectMissionIds?: string[];
    onTransferClose?: () => void;
}

const recent = new WeakMap<MatronJournalClient, string[]>();
const contactName = (c: Contact): string => c.display_name || c.peer_user;
const refused = (e: unknown, reason: string): boolean =>
    e instanceof JournalApiError && e.status === 409 && (e.code === reason || e.body?.blocked_by === reason);
const levelUnavailable = (e: unknown): boolean => refused(e, "level_unavailable");
const closedReason = "This project is closed. You can lower or end existing access.";
const message = (e: unknown): string => {
    if (refused(e, "project_closed")) return closedReason;
    if (refused(e, "private_mission")) return "This includes work from a private computer, so it stays with you.";
    return levelUnavailable(e)
        ? "This access level is unavailable for that contact."
        : "Unable to update sharing. Try again.";
};
const Avatar = ({ name }: { name: string }): React.ReactElement => (
    <span className="mn_ShareAvatar" aria-hidden="true">
        {name.slice(0, 1).toUpperCase()}
    </span>
);

function ShareRow({
    row,
    busy,
    onChange,
    onRemove,
    onDecline,
    projectShare,
    canRaise,
}: {
    row: Row;
    busy: boolean;
    onChange: (level: Level) => void;
    onRemove: () => void;
    onDecline: () => void;
    projectShare?: boolean;
    canRaise: boolean;
}): React.ReactElement {
    const trigger = useRef<HTMLButtonElement>(null);
    const [at, setAt] = useState<{ x: number; y: number } | null>(null);
    // The menu primitive handles arrow keys, Escape and outside dismissal.
    const choices = levelChoices(row).filter((level) => canRaise || level !== "contribute");
    return (
        <div className="mn_ShareRow">
            <Avatar name={row.name} />
            <span className="mn_SharePersonText">
                <b>{row.name}</b>
                <small>{rowLabel(row)}</small>
            </span>
            <button
                type="button"
                className="mn_ShareIcon"
                ref={trigger}
                data-share-id={row.id}
                disabled={busy}
                aria-label={`More for ${row.name}`}
                aria-haspopup="menu"
                aria-expanded={!!at}
                onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setAt(at ? null : { x: r.right, y: r.bottom });
                }}
            >
                <KebabIcon />
            </button>
            {at && (
                <PopoverMenu
                    at={at}
                    align="end"
                    className="mn_ShareRowMenu"
                    anchor={trigger}
                    label={`Access for ${row.name}`}
                    onClose={(reason) => {
                        setAt(null);
                        if (reason !== "outside") trigger.current?.focus();
                    }}
                    items={[
                        ...choices.map((level) => ({
                            label: levelLabel(level),
                            checked: row.level === level,
                            onSelect: () => {
                                if (row.level !== level) onChange(level);
                            },
                        })),
                        ...(row.requestedState === "awaiting_owner"
                            ? [{ label: "Decline request", onSelect: onDecline }]
                            : canWithdrawRaise(row)
                              ? [{ label: "Withdraw Editor request", onSelect: () => onChange("read") }]
                              : []),
                        {
                            label:
                                row.state === "active"
                                    ? projectShare
                                        ? "Stop sharing"
                                        : "Remove"
                                    : "Withdraw request",
                            destructive: true,
                            separated:
                                choices.length > 0 || canWithdrawRaise(row) || row.requestedState === "awaiting_owner",
                            onSelect: onRemove,
                        },
                    ]}
                />
            )}
        </div>
    );
}

export function ShareSurface({
    client,
    kind,
    id,
    initial,
    onClose,
    transfer,
    onTransferClose,
    projectShare,
    projectOffers = true,
    projectClosed = false,
    onProjectShareClose,
    onProjectShareChange,
    projectMissionIds,
}: ShareSurfaceProps): React.ReactElement {
    const [mode, setMode] = useState<"pick" | "info" | "transfer" | "remove" | null>(initial || null);
    const [rows, setRows] = useState<Row[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [contacts, setContacts] = useState<Contact[]>([]);
    const [contactsLoaded, setContactsLoaded] = useState(false);
    const [contactError, setContactError] = useState("");
    const [infoOpened, setInfoOpened] = useState(initial === "info");
    const [picked, setPicked] = useState("");
    const [search, setSearch] = useState("");
    const [level, setLevel] = useState<Level>("read");
    const [brief, setBrief] = useState("");
    const [removingId, setRemoving] = useState<string>();
    const removing = rows.find((r) => r.id === removingId);
    const [reshare, setReshare] = useState<Row>();
    const [error, setError] = useState("");
    const [loadError, setLoadError] = useState("");
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState("");
    const [activeRecipients, setActiveRecipients] = useState<Row[]>([]);
    const [preview, setPreview] = useState<ProjectSharePreview>();
    const [overlap, setOverlap] = useState<number>();
    const overlapRead = useRef(0);
    const shareScope = useRef(0);
    const wholeProject = kind === "project" && !!projectShare;
    const offers = wholeProject && projectOffers;
    const closed = projectClosed || preview?.reason === "closed";
    const canRaise = !wholeProject || (offers && !closed && preview?.can_share !== false);
    const seq = useRef(0);
    const contactSeq = useRef(0);
    const listSettled = useRef<{ promise: Promise<void>; resolve: () => void } | undefined>(undefined);
    const listRef = useRef<HTMLElement>(null);
    const shareButton = useRef<HTMLButtonElement>(null);
    const returnFocus = useRef<string | null>(null);
    const picker = mode === "pick" || mode === "transfer";
    const refresh = useCallback(() => {
        const n = ++seq.current;
        setLoaded(false);
        setLoadError("");
        // All overlapping reads settle together, when the newest generation
        // finishes. A discarded response cannot complete write reconciliation.
        if (!listSettled.current) {
            let resolve!: () => void;
            const promise = new Promise<void>((done) => {
                resolve = done;
            });
            listSettled.current = { promise, resolve };
        }
        const settled = listSettled.current;
        void (async () => {
            try {
                const details = wholeProject ? await client.projectShares(id) : undefined;
                const next =
                    kind === "session"
                        ? (await client.listSessionShares(id)).map(sessionRow)
                        : (details?.grants ?? (await client.listSubjectShares(kind, id)))
                              .map(grantRow)
                              .filter((r): r is Row => r !== null);
                if (n === seq.current) {
                    if (kind === "project")
                        setActiveRecipients(next.filter((row) => row.state === "active" && row.level !== "owner"));
                    setRows(kind === "project" && !wholeProject ? next.filter((row) => row.level === "owner") : next);
                    setPreview(details?.preview);
                    setLoaded(true);
                }
            } catch {
                if (n === seq.current) setLoadError("Unable to load sharing. Try again.");
            } finally {
                if (n === seq.current) {
                    listSettled.current = undefined;
                    settled.resolve();
                }
            }
        })();
        return settled.promise;
    }, [client, kind, id, wholeProject]);
    const refreshContacts = useCallback(async () => {
        const n = ++contactSeq.current;
        setContactsLoaded(false);
        try {
            const next = await client.listContacts("active");
            if (n === contactSeq.current) {
                setContacts(next.filter((c) => c.state === "active"));
                setContactsLoaded(true);
                setContactError("");
            }
        } catch {
            if (n === contactSeq.current) setContactError("Unable to load contacts. Try again.");
        }
    }, [client]);
    useEffect(() => {
        void refresh();
        const stop =
            kind === "project"
                ? watchSharingReads(client, ownerSharesChanged, refresh)
                : client.addLiveListener({
                      frame: (frame) => {
                          if (sharingChanged(frame)) void refresh();
                      },
                  });
        return () => {
            stop();
            seq.current++;
            listSettled.current?.resolve();
            listSettled.current = undefined;
        };
    }, [client, kind, refresh]);
    useEffect(() => {
        if (!picker) return;
        void refreshContacts();
        const stop =
            kind === "project"
                ? watchSharingReads(client, contactsChanged, refreshContacts)
                : client.addLiveListener({
                      frame: (frame) => {
                          if (contactsChanged(frame)) void refreshContacts();
                      },
                  });
        return () => {
            stop();
            contactSeq.current++;
        };
    }, [client, kind, picker, refreshContacts]);
    useEffect(() => {
        if (mode !== "info" || busy || !loaded || returnFocus.current === null) return;
        const target = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-share-id]") || [])].find(
            (b) => b.dataset.shareId === returnFocus.current,
        );
        (target || shareButton.current)?.focus();
        returnFocus.current = null;
    }, [mode, loaded, busy]);
    const open = useCallback(
        (handover = false): void => {
            setPicked("");
            setSearch("");
            setBrief("");
            setLevel("read");
            setError("");
            setSent("");
            setMode(handover || (kind === "project" && !wholeProject) ? "transfer" : "pick");
            if (kind !== "project" || !listSettled.current) void refresh();
        },
        [kind, refresh, wholeProject],
    );
    const wasProject = useRef(wholeProject);
    const hadOffers = useRef(offers);
    useLayoutEffect(() => {
        if (wasProject.current && !wholeProject) {
            shareScope.current++;
            overlapRead.current++;
            returnFocus.current = null;
            setRemoving(undefined);
            setError("");
            setSent("");
            if (mode !== "transfer") setMode(null);
        }
        if (hadOffers.current && !offers && wholeProject && mode === "pick") {
            shareScope.current++;
            setMode(projectShare === "manage" ? "info" : null);
        }
        hadOffers.current = offers;
        wasProject.current = wholeProject;
    }, [wholeProject, offers, mode, projectShare]);
    useEffect(() => {
        if (transfer && mode !== "transfer") open(true);
        // Keep the transfer form when the offer capability changes.
    }, [transfer, open]);
    const requestedProjectMode = projectShare === "pick" && !offers ? undefined : projectShare;
    useEffect(() => {
        if (transfer) return;
        if (requestedProjectMode === "manage") {
            setMode("info");
            if (!listSettled.current) void refresh();
        } else if (requestedProjectMode === "pick") open();
    }, [open, requestedProjectMode, refresh, transfer]);
    const close = (): void => {
        overlapRead.current++;
        setError("");
        setRemoving(undefined);
        if (projectShare === "manage" && picker) {
            backToList();
            return;
        }
        if (kind === "session" && infoOpened && picker) setMode("info");
        else if (onClose) onClose();
        else setMode(null);
        if (transfer) onTransferClose?.();
        onProjectShareClose?.();
    };
    const backToList = (): void => {
        overlapRead.current++;
        setError("");
        setRemoving(undefined);
        if (kind === "session") setInfoOpened(true);
        setMode(kind === "session" || typeof projectShare === "string" ? "info" : null);
        if (transfer) onTransferClose?.();
    };
    const chosen = contacts.find((c) => c.id === picked);
    const available = contacts
        .filter(
            (c) =>
                !rows.some(
                    (r) =>
                        (r.contactId === c.id || r.address === c.address) &&
                        (mode !== "transfer" || r.level === "owner" || r.requested === "owner"),
                ) && (contactName(c) + " " + c.address).toLowerCase().includes(search.toLowerCase()),
        )
        .sort((a, b) => {
            const order = recent.get(client) || [];
            const rank = (c: Contact): number => (order.includes(c.id) ? order.indexOf(c.id) : Infinity);
            return (
                rank(a) - rank(b) ||
                (b.accepted_at || 0) - (a.accepted_at || 0) ||
                contactName(a).localeCompare(contactName(b))
            );
        });
    const shareReason =
        mode === "pick" && wholeProject && (closed || preview?.can_share === false)
            ? closed
                ? closedReason
                : preview?.reason === "private_box"
                  ? "This project started on a private computer."
                  : "This project can’t be shared."
            : "";
    const contactReason = (contact: Contact) => {
        if (mode === "transfer") {
            if (
                kind === "project" &&
                (preview?.blocked_owner_ids?.some((id) => String(id) === contact.id || id === contact.peer_user_id) ||
                    activeRecipients.some((row) => row.contactId === contact.id || row.address === contact.address))
            )
                return "This contact already has access to the project.";
        }
        if (kind === "project" && isRemoteContact(contact))
            return mode === "transfer"
                ? "Ownership transfer is only available on your server."
                : "Project sharing is only available on your server.";
        return "";
    };
    const canShare =
        chosen &&
        available.includes(chosen) &&
        !shareReason &&
        (mode === "transfer" || !wholeProject || offers) &&
        !contactReason(chosen) &&
        (mode === "transfer" ? !!brief.trim() : !wholeProject || !!preview);
    const inFlight = useRef(false);
    // Mutation replies are snapshots from the time of the write, not authoritative
    // list updates. Never install them over a newer live refresh; re-read after every write.
    const perform = async (run: () => Promise<void>): Promise<void> => {
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setError("");
        const scope = shareScope.current;
        try {
            await run();
        } catch (e) {
            if (scope !== shareScope.current && mode !== "transfer") return;
            setError(
                kind === "session" && picker && e instanceof JournalApiError
                    ? e.body?.blocked_by === "private_session"
                        ? "Private-box sessions cannot be shared. The journal did not change sharing."
                        : e.status === 404
                          ? "This session may not be eligible for sharing. The journal did not change sharing."
                          : message(e)
                    : message(e),
            );
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    };
    const send = (): void => {
        if (!loaded || loadError || !contactsLoaded || contactError || !chosen || !canShare) return;
        const scope = shareScope.current;
        void perform(async () => {
            if (kind === "session") await client.shareSession(id, chosen.id);
            else {
                await client.shareSubject(kind, id, {
                    contact: chosen.id,
                    level: mode === "transfer" ? "owner" : level,
                    ...(mode === "transfer" ? { brief: brief.trim() } : {}),
                });
            }
            if (wholeProject && mode === "pick" && scope !== shareScope.current) return;
            recent.set(client, [chosen.id, ...(recent.get(client) || []).filter((x) => x !== chosen.id)]);
            await refresh();
            if (wholeProject && scope !== shareScope.current) {
                if (mode === "transfer") {
                    setSent("Request sent");
                    setMode(null);
                    onTransferClose?.();
                }
                return;
            }
            setSent(
                wholeProject && mode === "pick"
                    ? `Sent. Waiting for ${contactName(chosen)} to accept.`
                    : kind === "session"
                      ? "Session shared"
                      : "Request sent",
            );
            if (wholeProject) onProjectShareChange?.();
            backToList();
        });
    };
    const remove = (row: Row): void => {
        setError("");
        setReshare(undefined);
        if (kind === "session" || wholeProject) returnFocus.current = row.id;
        const read = ++overlapRead.current;
        setOverlap(undefined);
        if (wholeProject && row.state === "active" && row.contactId && projectMissionIds) {
            void client.listGrants().then(
                (grants) => {
                    if (read !== overlapRead.current) return;
                    setOverlap(
                        grants.filter(
                            (grant) =>
                                grant.state === "active" &&
                                grant.subject_kind === "mission" &&
                                grant.contact_id === row.contactId &&
                                projectMissionIds.includes(grant.subject_id ?? ""),
                        ).length,
                    );
                },
                () => {},
            );
        }
        setRemoving(row.id);
        setMode("remove");
    };
    const ShareButton = wholeProject && mode === "info" ? PillButton : "button";
    const list = (
        <section
            ref={listRef}
            className={wholeProject ? "mn_SharedList mn_ProjectSharedList" : "mn_SharedList"}
            aria-label="Shared with"
        >
            <header>
                <h4 aria-label="Shared with">Shared with</h4>
                {(!wholeProject || offers) && (
                    <ShareButton
                        ref={shareButton}
                        type="button"
                        className={wholeProject && mode === "info" ? "mn_ShareManageButton" : "mn_ShareButton"}
                        disabled={busy || (!loaded && !loadError)}
                        onClick={() => {
                            if (mode === "info") returnFocus.current = "";
                            open();
                        }}
                    >
                        {kind === "project" && !wholeProject ? "Transfer ownership" : "Share"}
                    </ShareButton>
                )}
                {wholeProject && mode !== "info" && (
                    <button className="mn_ShareButton" type="button" disabled={busy} onClick={() => open(true)}>
                        Transfer ownership
                    </button>
                )}
            </header>
            {wholeProject && closed && <p role="status">{closedReason}</p>}
            {loadError ? (
                <p role="alert">
                    {loadError}{" "}
                    <button className="mn_ShareButton" onClick={() => void refresh()}>
                        Retry
                    </button>
                </p>
            ) : !loaded ? (
                <p role="status">Updating sharing…</p>
            ) : rows.length === 0 ? (
                <p>Not shared</p>
            ) : (
                rows.map((row) => (
                    <ShareRow
                        key={row.id}
                        row={row}
                        projectShare={wholeProject}
                        canRaise={canRaise}
                        busy={busy}
                        onChange={(next) => {
                            setReshare(undefined);
                            if (lowerNeedsReshare(row, next)) return setReshare(row);
                            const scope = shareScope.current;
                            void perform(async () => {
                                try {
                                    if (wholeProject) await client.changeMissionShare(id, row.id, next, "project");
                                    else await client.changeMissionShare(id, row.id, next);
                                    if (scope !== shareScope.current) return;
                                    if (wholeProject) onProjectShareChange?.();
                                    await refresh();
                                } catch (e) {
                                    if (scope !== shareScope.current) return;
                                    if (next === "read" && levelUnavailable(e)) setReshare(row);
                                    else throw e;
                                }
                            });
                        }}
                        onRemove={() => remove(row)}
                        onDecline={() =>
                            void perform(async () => {
                                await client.answerGrant(row.id, { decision: "decline", level: row.requested });
                                await refresh();
                            })
                        }
                    />
                ))
            )}
            {loaded && !loadError && !busy && reshare && rows.some((r) => r.id === reshare.id) && (
                <p role="status" className="mn_ShareReshare">
                    To make them a Viewer, remove them and share again as Viewer.{" "}
                    <button type="button" className="mn_ShareButton mn_ShareDanger" onClick={() => remove(reshare)}>
                        Remove
                    </button>
                </p>
            )}
            {sent && (
                <span role="status" className="mn_ShareNotice">
                    {sent}
                </span>
            )}
            {!mode && error && <p role="alert">{error}</p>}
        </section>
    );
    return (
        <>
            {kind !== "session" && mode !== "info" && list}
            {picker && (mode === "transfer" || !wholeProject || offers) && (
                <ShareModal
                    title={mode === "transfer" ? "Transfer ownership" : `Share ${kind}`}
                    close={close}
                    busy={busy}
                    footer={
                        <>
                            {(kind === "mission" || wholeProject) && mode !== "transfer" && (
                                <button
                                    className="mn_ShareButton"
                                    disabled={busy}
                                    onClick={() => {
                                        if (wholeProject) open(true);
                                        else setMode("transfer");
                                        setError("");
                                    }}
                                >
                                    Transfer ownership
                                </button>
                            )}
                            <button
                                className="mn_ShareButton mn_SharePrimary"
                                disabled={
                                    busy || !loaded || !!loadError || !contactsLoaded || !!contactError || !canShare
                                }
                                onClick={send}
                            >
                                {mode === "transfer" ? "Transfer ownership" : "Share"}
                            </button>
                        </>
                    }
                >
                    <label className="mn_ShareLabel" htmlFor={`share-search-${id}`}>
                        Contact · recent first
                    </label>
                    <input
                        id={`share-search-${id}`}
                        className="mn_SearchInput"
                        placeholder="Search contacts"
                        aria-label="Search contacts"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                    <div className="mn_SharePeople">
                        {available.map((c) => (
                            <button
                                key={c.id}
                                type="button"
                                className="mn_SharePerson"
                                disabled={
                                    !contactsLoaded || !!contactError || busy || !!shareReason || !!contactReason(c)
                                }
                                aria-pressed={c.id === picked}
                                onClick={() => setPicked(c.id)}
                            >
                                <Avatar name={contactName(c)} />
                                <span className="mn_SharePersonText">
                                    <b>{contactName(c)}</b>
                                    <small>{contactReason(c) || c.address}</small>
                                </span>
                                {picked === c.id && <CheckIcon />}
                            </button>
                        ))}
                        {!contactsLoaded && !contactError ? (
                            <p role="status">Loading contacts…</p>
                        ) : (
                            contactsLoaded && !available.length && <p>No contacts found</p>
                        )}
                    </div>
                    {mode === "transfer" ? (
                        <label className="mn_ShareBrief">
                            Brief
                            <textarea
                                required
                                value={brief}
                                onChange={(e) => setBrief(e.target.value)}
                                placeholder="What should the new owner know?"
                            />
                        </label>
                    ) : kind === "session" ? (
                        <p className="mn_ShareSessionLine">Their agents can ask to talk to this session</p>
                    ) : (
                        <div className="mn_ShareSegment" role="group" aria-label="Access">
                            {(canRaise ? (["read", "contribute"] as const) : (["read"] as const)).map((l) => (
                                <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)}>
                                    {levelLabel(l)}
                                </button>
                            ))}
                        </div>
                    )}
                    {shareReason && <p role="status">{shareReason}</p>}
                    {kind === "mission" && mode === "pick" && chosen && (
                        <div className="mn_ShareWarning">
                            <LevelLine name={contactName(chosen)} level={level} status="its" />
                        </div>
                    )}
                    {wholeProject && mode === "pick" && chosen && preview && !shareReason && (
                        <ProjectShareWarning name={contactName(chosen)} preview={preview} level={level} />
                    )}
                    {wholeProject && mode === "pick" && loaded && !preview && (
                        <p role="alert">
                            Unable to load the share preview.{" "}
                            <button className="mn_ShareButton" onClick={() => void refresh()}>
                                Retry
                            </button>
                        </p>
                    )}
                    {!loaded && !loadError && <p role="status">Updating sharing…</p>}
                    {(contactError || loadError) && (
                        <p role="alert">
                            {contactError || loadError}{" "}
                            <button
                                onClick={() => {
                                    void refresh();
                                    void refreshContacts();
                                }}
                            >
                                Retry
                            </button>
                        </p>
                    )}
                    {error && <p role="alert">{error}</p>}
                </ShareModal>
            )}
            {mode === "info" && (
                <ShareModal title={wholeProject ? "Share project" : "Session info"} close={close} busy={busy}>
                    {list}
                    {error && <p role="alert">{error}</p>}
                </ShareModal>
            )}
            {mode === "remove" && (
                <ShareModal
                    title={
                        !removing
                            ? "Sharing changed"
                            : removing.state === "active"
                              ? `Stop sharing with ${removing.name}?`
                              : `Withdraw request to ${removing.name}?`
                    }
                    close={backToList}
                    busy={busy}
                    footer={
                        <>
                            <button className="mn_ShareButton" disabled={busy} onClick={backToList}>
                                Cancel
                            </button>
                            <button
                                className="mn_ShareButton mn_ShareDanger"
                                disabled={busy || !loaded || !removing}
                                onClick={() =>
                                    removing &&
                                    void perform(async () => {
                                        const scope = shareScope.current;
                                        if (kind === "session") await client.unshareSession(removing.id);
                                        else if (
                                            (kind === "project" && !wholeProject) ||
                                            removing.level === "owner" ||
                                            removing.requested === "owner"
                                        )
                                            await client.revokeGrant(removing.id);
                                        else if (wholeProject)
                                            await client.removeMissionShare(id, removing.id, "project");
                                        else await client.removeMissionShare(id, removing.id);
                                        if (scope !== shareScope.current) return;
                                        if (wholeProject) onProjectShareChange?.();
                                        await refresh();
                                        if (scope === shareScope.current) backToList();
                                    })
                                }
                            >
                                {removing?.state === "active" ? "Stop sharing" : "Withdraw request"}
                            </button>
                        </>
                    }
                >
                    <p>
                        {!removing
                            ? "This recipient is no longer in the sharing list."
                            : removing.state !== "active"
                              ? kind === "session"
                                  ? "This cancels the outstanding request. If already approved, it stops new requests; existing rooms are unaffected."
                                  : removing.level === "owner"
                                    ? "This cancels the outstanding request. A completed handover cannot be undone."
                                    : "This cancels the outstanding request. If already accepted, it ends their access."
                              : kind === "session"
                                ? "They can no longer make new requests to this session. Existing rooms are unaffected."
                                : wholeProject
                                  ? `They lose this project now. ${overlap ? `${overlap} ${overlap === 1 ? "mission you shared one by one stays" : "missions you shared one by one stay"} shared.` : "Any missions you shared one by one stay shared."}`
                                  : removing.requested
                                    ? "This ends their current access and cancels the outstanding request. Sharing again needs their accept."
                                    : "They lose access now. Sharing again needs their accept."}
                    </p>
                    {!loaded && !loadError && <p role="status">Updating sharing…</p>}
                    {loadError && (
                        <p role="alert">
                            {loadError} <button onClick={() => void refresh()}>Retry</button>
                        </p>
                    )}
                    {error && <p role="alert">{error}</p>}
                </ShareModal>
            )}
        </>
    );
}
