/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import React, { useContext, useEffect, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { ChatsLookContext } from "../../chats-look";
import { formatClockTime } from "../../date-format";
import { PeopleCardView, parsePeopleCard, PromptPeopleGlyph, type PeopleCard } from "../../people-card";
import { HandoverSection } from "../../handover-card";
import { JournalApiError } from "../../api";
import { asString, type JournalEvent, type GrantAnswer } from "../../types";
import { useLook } from "../../look";
import { agentKindName } from "../../agent-name";
import "./sharing.pcss";
import { displayAddress } from "./address";
import { watchSharingReads } from "./share-model";
import { ProjectShareWarning } from "./ProjectShareWarning";

type Props = { client: MatronJournalClient; event: JournalEvent; readOnly: boolean };

export function SharingCard({ client, event, readOnly }: Props): React.ReactElement | null {
    const newLook = useContext(ChatsLookContext);
    const card = parsePeopleCard(event.payload);
    if (!card) return null;
    // A share's card reads the item filed for it, not one of an earlier ask under the same link.
    const own: [number?] = card.kind === "mission_share" ? [event.ts] : [];
    if (!newLook || card.kind === "contact_request" || card.kind === "contact_invite" || card.talk) {
        return (
            <PeopleCardView
                event={event}
                card={card}
                findItem={(id, url) => client.findConsentItem(id, url, ...own)}
                onOpenItem={(num) => client.openTrackerItem(num)}
                loadGrant={(id) => client.loadGrant(id)}
                answerGrant={readOnly ? undefined : (id, body) => client.answerGrant(id, body)}
                answerInviteAsk={readOnly ? undefined : (id, decision) => client.answerInviteAsk(id, decision)}
                loadConsentItem={(id, url) => client.findConsentItemRow(id, url, ...own)}
            />
        );
    }
    return <NewSharingCard client={client} event={event} card={card} readOnly={readOnly} />;
}

function valueOf(value: unknown, key: string): string {
    return value && typeof value === "object" ? asString((value as Record<string, unknown>)[key]) : "";
}

export function NewSharingCard({ client, event, card, readOnly }: Props & { card: PeopleCard }): React.ReactElement {
    const payload = event.payload;
    const id = asString(payload.grant_id || payload.session_share_id || payload.room_link_id);
    const [status, setStatus] = useState("loading");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);
    const out = card.direction === "out";
    const share = card.kind === "mission_share";
    const room = card.kind === "person_room";
    const handover = card.handover;
    const wholeProject = share && valueOf(payload.subject, "kind") === "project";
    // With sharing off a waiting project offer can still be declined, not accepted.
    const offerOff = wholeProject && !client.getSnapshot().projectShareEnabled;
    const projectTitle = valueOf(payload.subject, "title");
    const projectsLook = useLook("projects");
    const preview = payload.preview as Partial<import("../../types").ProjectSharePreview> | undefined;
    useEffect(() => {
        if (handover) return;
        let live = true;
        async function load(): Promise<string> {
            if (!id) return "ended";
            const item = card.consentUrl
                ? await client.findConsentItemRow(event.convo_id, card.consentUrl, share ? event.ts : 0)
                : null;
            if (item?.state === "closed") {
                const chosen = item.chosen_actions?.[0]?.toLowerCase();
                if (chosen === "approve" || chosen === "accept") return "active";
                if (chosen === "decline") return "declined";
                if (item.resolution === "cancelled") return "ended";
            }
            if (share) {
                const grant = await client.loadGrant(id);
                const level = asString(payload.level);
                const state =
                    grant.pending_level === level ? grant.pending_state : grant.level === level ? grant.state : null;
                if (!state) return "ended";
                // Answered, and the share has moved on since: this card's ask is not the current one.
                if (item?.state === "closed" && (grant.updated_at ?? 0) > (item.closed_at ?? Infinity) + 1000)
                    return "answered";
                return state === (out ? "awaiting_owner" : "pending") ? "open" : state;
            }
            if (room) {
                const row = await client.loadPersonRoom(id);
                return row.state === (out ? "awaiting_owner" : "awaiting_guest") ? "open" : row.state;
            }
            // The journal lists live session shares only; the durable mirror records settled asks.
            if (item?.state === "open") return "open";
            const chosen = item?.chosen_actions?.[0];
            if (chosen) return chosen.toLowerCase() === "approve" ? "active" : "declined";
            if (item?.resolution) return item.resolution;
            const rows = await client.listSessionShares(event.convo_id);
            const row = rows.find((s) => s.id === id);
            return row?.state === "awaiting_owner" ? "open" : row?.state || "ended";
        }
        load().then(
            (s) => {
                if (live) {
                    setStatus(s);
                    setError("");
                }
            },
            (failure: unknown) => {
                if (live) {
                    if (failure instanceof JournalApiError && failure.status === 404) {
                        setStatus("ended");
                        setError("");
                    } else {
                        setStatus("unknown");
                        setError("Couldn't load this request.");
                    }
                }
            },
        );
        return () => {
            live = false;
        };
    }, [client, id, revision, event.convo_id]);
    // Answered on another device, withdrawn or asked again: read where it stands now.
    useEffect(
        () =>
            watchSharingReads(
                client,
                (frame) => {
                    const { kind, grant_id } = frame as { kind?: string; grant_id?: string };
                    return kind === "people" && (!grant_id || grant_id === id);
                },
                () => setRevision((n) => n + 1),
            ),
        [client, id],
    );
    async function answer(decision: GrantAnswer["decision"]): Promise<void> {
        if (busy || status !== "open" || readOnly) return;
        setBusy(true);
        setError("");
        try {
            const level = payload.level;
            const row = share
                ? await client.answerGrant(id, {
                      decision,
                      level: level === "read" || level === "contribute" || level === "owner" ? level : undefined,
                  })
                : room
                  ? await client.answerPersonRoom(id, decision)
                  : await client.answerSessionShare(id, decision);
            setStatus(
                decision === "decline"
                    ? "declined"
                    : row.state === "pending" || row.state === "awaiting_guest"
                      ? "sent"
                      : "active",
            );
        } catch (e) {
            if (e instanceof JournalApiError && e.status === 404) {
                setStatus("ended");
            } else if (e instanceof JournalApiError && e.status === 409) {
                if (e.code === "offer_changed") setStatus("ended");
                else if (e.body?.blocked_by === "expired") setStatus("expired");
                else {
                    setStatus("loading");
                    setRevision((n) => n + 1);
                }
            } else setError("Your answer didn't send. Try again.");
        } finally {
            setBusy(false);
        }
    }
    const peer = out ? payload.grantee : payload.owner;
    const person = valueOf(peer, "address") || valueOf(payload.person, "address") || card.person;
    const address = displayAddress(person, client.getSnapshot().session?.serverUrl);
    const access = handover ? "Gives it to you" : payload.level === "contribute" ? "Editor" : "Viewer";
    const raise = !out && payload.raise === true && payload.from_level === "read" && payload.level === "contribute";
    const raiseWords = raise ? " You’re a Viewer now. This makes you an Editor." : "";
    const fields = [
        ...(share || handover ? [[out ? "To" : "From", address]] : []),
        ...(!wholeProject && card.topic ? [[card.topicLabel === "About" ? "Topic" : card.topicLabel, card.topic]] : []),
        ...(share || handover ? [["Access", access]] : []),
        ...(card.why ? [["Why", card.why]] : []),
    ];
    const open = status === "open";
    const outcome =
        (
            {
                active: share && !out ? "Accepted" : "Approved",
                pending: "Awaiting acceptance",
                awaiting_guest: "Awaiting acceptance",
                sent: "Awaiting acceptance",
                starting: "Approved",
                declined: "Declined",
                answered: "Answered",
                expired: "Expired",
                revoked: "Withdrawn",
                withdrawn: "Withdrawn",
                ended: "No longer available",
                left: "Ended",
            } as Record<string, string>
        )[status] || status.replace(/_/g, " ");
    return (
        <article className="mn_SharingCard" data-card={card.kind} data-state={status}>
            <header className="mn_SharingHeader">
                <PromptPeopleGlyph />
                <strong>{wholeProject ? "Project share" : card.label}</strong>
                {(share || handover) && open && <span className="mn_SharingNeed">Needs you</span>}
                <time>{formatClockTime(event.ts)}</time>
            </header>
            <section className="mn_SharingBody">
                <p className="mn_SharingHeadline">
                    {wholeProject
                        ? out
                            ? `${agentKindName(client.getSnapshot().conversations.find(({ id }) => id === event.convo_id)?.agent_kind)} wants to share the whole project “${projectTitle}” with ${valueOf(peer, "name") || card.person}`
                            : `${valueOf(peer, "name") || card.person} wants to share the whole project “${projectTitle}” with you.${raiseWords || ` You will see its ${preview?.missions ?? 0} missions, and new ones as they are added.`}`
                        : `${card.headline}${raiseWords && `.${raiseWords}`}`}
                </p>
                {wholeProject && out && preview && (
                    <ProjectShareWarning
                        name={valueOf(peer, "name") || card.person}
                        preview={{
                            missions: preview.missions ?? 0,
                            finished: preview.finished ?? 0,
                            kept_out: preview.kept_out,
                        }}
                        level={payload.level === "contribute" ? "contribute" : "read"}
                    />
                )}
                {fields.length > 0 && (
                    <dl className="mn_SharingFields">
                        {fields.map(([label, value]) => (
                            <React.Fragment key={label}>
                                <dt>{label}</dt>
                                <dd>{value}</dd>
                            </React.Fragment>
                        ))}
                    </dl>
                )}
                {offerOff && open && !readOnly && <p>Sharing projects is off. You can only decline.</p>}
                {handover && (
                    <HandoverSection
                        card={card}
                        details={handover}
                        onPhase={setStatus}
                        loadGrant={(id) => client.loadGrant(id)}
                        answerGrant={
                            readOnly ? undefined : (id, body) => client.answerGrant(id, { ...body, level: "owner" })
                        }
                    />
                )}
            </section>
            {!handover &&
                (open && !readOnly ? (
                    <footer className="mn_SharingActions">
                        {!offerOff && (
                            <button
                                className="mn_SharingPrimary"
                                disabled={busy}
                                onClick={() => void answer("approve")}
                            >
                                {share && !out ? "Accept" : "Approve"}
                            </button>
                        )}
                        <button disabled={busy} onClick={() => void answer("decline")}>
                            Decline
                        </button>
                    </footer>
                ) : (
                    <div className="mn_SharingOutcome" role="status">
                        {status === "loading"
                            ? "Checking…"
                            : open
                              ? "Awaiting answer"
                              : status === "unknown"
                                ? "Status unavailable"
                                : outcome}
                    </div>
                ))}
            {share && !out && status === "active" && projectsLook === "new" && (
                <footer className="mn_SharingActions">
                    <button className="mn_SharingPrimary" onClick={() => client.openShare(id)}>
                        {wholeProject ? "Open project" : "Open mission"}
                    </button>
                </footer>
            )}
            {error && (
                <div className="mn_SharingError" role="alert">
                    {error}
                    {status === "unknown" && <button onClick={() => setRevision((n) => n + 1)}>Retry</button>}
                </div>
            )}
        </article>
    );
}
