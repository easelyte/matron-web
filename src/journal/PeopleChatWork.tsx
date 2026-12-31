/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A people chat linked to a mission: the lines of the work done from it, the mission in the chat's
 * details, and the sheet that picks a mission or a work chat. Drawn only where the journal offers it.
 */

import React, { useEffect, useRef, useState } from "react";

import { isTrackerNotFound } from "./api";
import { useChatsSkin } from "./chats-look";
import type { MatronJournalClient } from "./client";
import { MessageTime } from "./components";
import { DeviceSheet } from "./DevicesSettings";
import { ShieldCheckIcon } from "./icons";
import { MarkdownBody } from "./markdown";
import { PillButton, StatusGlyph } from "./new/primitives/primitives";
import { PrototypeIcon } from "./new/prototype-icon";
import { peerOf } from "./people-chat-model";
import { finishedWork, workError, workLine, workPlace, type WorkItem } from "./people-chat-work";
import { NameLine, Row } from "./people-chat-row";
import type { JournalEvent, MissionItemRef, PeopleChat, PeopleChatLink, PeopleWorkChat } from "./types";

export interface PeopleWork {
    /** The chat as it is after a tap here, until the journal's own copy arrives. */
    chat: PeopleChat;
    client: MatronJournalClient;
    /** Changes can be made: online, and the chat is open. */
    enabled: boolean;
    /** Sends a change to the chat's routes and takes the chat the journal answers with. */
    request: (method: "PUT" | "POST" | "DELETE", path: string, body?: object) => Promise<void>;
    pick: (what: "mission" | "chat") => void;
    openItem: (id: string) => Promise<void>;
}

/** Opens an item the work is about: the reader's own, or one on the other person's mission. */
export async function openWorkItem(
    client: MatronJournalClient,
    id: string,
    chat: { id: string; peer: string },
): Promise<void> {
    const { item } = await client.timelineApi().item(id);
    // Only another person's item says whose it is.
    const shared = "owner" in item && !!item.owner;
    const projects = shared && item.mission_id ? await import("./new/projects/ProjectsMount") : undefined;
    const { selectedConversationId, trackerView } = client.getSnapshot();
    if (selectedConversationId !== chat.id || trackerView) return;
    if (!shared) client.openTrackerItem(item.num);
    else if (projects) projects.openSharedItem(client, item.mission_id!, id, chat);
    else throw new Error("The item is on no shared mission.");
}

/** A button that waits for its own request and says when it failed. */
function useTap(peer: string): [busy: boolean, error: string | undefined, tap: (run: () => Promise<void>) => void] {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const pending = useRef(false);
    const tap = (run: () => Promise<void>): void => {
        if (pending.current) return;
        pending.current = true;
        setBusy(true);
        setError(undefined);
        run()
            .catch((reason: unknown) => setError(workError(reason, peer)))
            .finally(() => {
                pending.current = false;
                setBusy(false);
            });
    };
    return [busy, error, tap];
}

function Link({ children, onClick }: { children: React.ReactNode; onClick: () => void }): React.ReactElement {
    return (
        <button type="button" className="mj_PeopleLink" onClick={onClick}>
            {children}
        </button>
    );
}

function Unread({ retry }: { retry: () => void }): React.ReactElement {
    return (
        <div className="mj_PeopleBanner_actions" role="alert">
            Couldn’t load the list.
            <PillButton variant="outline" onClick={retry}>
                Retry
            </PillButton>
        </div>
    );
}

export function ChangeWorkChat({ work }: { work: PeopleWork }): React.ReactElement | null {
    return work.enabled && work.chat.link ? <Link onClick={() => work.pick("chat")}>Change work chat</Link> : null;
}

/** The item an agent worked on: a video plays here, anything else opens the item. */
function WorkTile({
    work,
    event,
    item,
    title,
    note,
}: {
    work: PeopleWork;
    event: JournalEvent;
    item: WorkItem;
    title: string;
    note: string;
}): React.ReactElement {
    const [failure, setFailure] = useState<string>();
    const open = (): void => {
        setFailure(undefined);
        work.openItem(item.id).catch((error: unknown) =>
            setFailure(isTrackerNotFound(error) ? "Not available any more" : "Couldn't open it. Retry"),
        );
    };
    const { file } = item;
    const Media = useChatsSkin()?.MediaTile;
    return (
        <div className="mn_MediaCard mn_MediaCard_captioned mj_PeopleTile">
            {Media && file?.mime?.startsWith("video/") ? (
                <Media
                    client={work.client}
                    event={{ ...event, type: "file", payload: { content_type: file.mime } }}
                    anchorSeq={event.seq}
                    item={{
                        mediaId: file.blob_ref,
                        kind: "video",
                        fileKind: "video",
                        isImageEvent: false,
                        filename: file.name,
                        contentType: file.mime,
                        size: file.size,
                    }}
                />
            ) : (
                <span className="mj_PeopleTile_cover" onClick={open}>
                    <PrototypeIcon name="file" />
                </span>
            )}
            <button type="button" className="mj_PeopleIdentity" onClick={open}>
                <strong dir="auto">{title}</strong>
                <small role={failure ? "alert" : undefined}>{failure ?? note}</small>
            </button>
        </div>
    );
}

/** A step of the work: a quiet line, or the answer, which only the reader sees until they show it. */
export function WorkRow({
    event,
    work,
    shown,
}: {
    event: JournalEvent;
    work: PeopleWork;
    shown: boolean;
}): React.ReactElement {
    const { chat, client } = work;
    const line = workLine(event)!;
    const { item, state, text } = line;
    const peer = peerOf(chat).name;
    const [busy, error, tap] = useTap(peer);
    const [sent, setSent] = useState(false);
    const tile = item?.file && (
        <WorkTile
            work={work}
            event={event}
            item={item}
            title={item.file.name}
            note={`On ${item.title}.${item.shared ? ` ${peer} can open it.` : ""}`}
        />
    );
    if (!text)
        return (
            <Row kind="mj_EventTile_systemNotice" seq={event.seq}>
                <div className="mj_QuietLine">
                    <span dir="auto">{line.body}</span>{" "}
                    {line.convoId && (state === "needs_ok" || state === "no_answer") && (
                        <Link onClick={() => void client.selectConversation(line.convoId!)}>Open work chat</Link>
                    )}
                    {state === "cannot_report" && <ChangeWorkChat work={work} />}
                </div>
                {state === "done" && tile}
            </Row>
        );
    const name = chat.link?.agent ?? "Your agent";
    return (
        <Row
            kind="mj_EventTile_lastInSection mj_PeopleMessage"
            seq={event.seq}
            before={
                <NameLine name={name} agent time={<MessageTime seq={event.seq} ts={event.ts} now={event.ts} />}>
                    <span className="mj_SenderName_side mj_PeoplePrivate">
                        <ShieldCheckIcon /> Only you see this
                    </span>
                    {state !== "done" && <span className="mj_SenderName_detail">{line.body}</span>}
                </NameLine>
            }
            after={
                <div className="mj_PeopleAnswer">
                    {tile}
                    {shown || sent ? (
                        <small role="status">Shown to {peer}</small>
                    ) : (
                        work.enabled &&
                        chat.link &&
                        state !== "progress" && (
                            <PillButton
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                    tap(async () => {
                                        await work.request("POST", `/work/${encodeURIComponent(line.id)}/show`, {
                                            seq: event.seq,
                                        });
                                        setSent(true);
                                    })
                                }
                            >
                                Show {peer}
                            </PillButton>
                        )
                    )}
                    {error && <small role="alert">{error}</small>}
                </div>
            }
        >
            <div className="mj_Markdown" dir="auto">
                <MarkdownBody text={text} label={`${event.convo_id}:${event.seq}`} chatMessage />
            </div>
        </Row>
    );
}

/** The other person's agent finished: which item, and the way to its new file. */
export function FinishedRow({ event, work }: { event: JournalEvent; work: PeopleWork }): React.ReactElement {
    const { item, file } = finishedWork(event)!;
    return (
        <Row kind="mj_EventTile_systemNotice" seq={event.seq}>
            <div className="mj_QuietLine">
                <span dir="auto">{String(event.payload.body ?? "")}</span>
            </div>
            {item && file && <WorkTile work={work} event={event} item={item} title={item.title} note="New file" />}
        </Row>
    );
}

const FEW = 8;

function Items({
    link,
    work,
    fresh,
    last,
}: {
    link: PeopleChatLink;
    work: PeopleWork;
    fresh: ReadonlySet<string>;
    /** Read again when a new line about the work comes in. */
    last: number;
}): React.ReactElement | null {
    const { client } = work;
    const id = link.mission_id;
    const mine = link.shared_by === "me";
    const [items, setItems] = useState<{ id: string; rows: MissionItemRef[] }>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [all, setAll] = useState(false);
    const [unopened, setUnopened] = useState<string>();
    useEffect(() => {
        if (!id) return;
        let live = true;
        setFailed(false);
        client
            .fetchSharedMission(id)
            .then(({ mission, items: open }) => {
                if (!live) return;
                setItems({ id, rows: open });
                // Finished ones follow; the list is good without them.
                void (
                    mine
                        ? client.fetchMissionClosedItems(mission, null, FEW)
                        : client.timelineApi().items({ scope: "shared", state: "closed" })
                )
                    .then(({ items: closed }) => {
                        const done = closed.filter((item) => item.mission_id === id);
                        if (live) setItems({ id, rows: [...open, ...done] });
                    })
                    .catch(() => undefined);
            })
            .catch(() => live && setFailed(true));
        return () => {
            live = false;
        };
    }, [client, id, mine, last, attempt]);
    if (!id) return null;
    const rows = items?.id === id ? items.rows : undefined;
    if (!rows) return failed ? <Unread retry={() => setAttempt(attempt + 1)} /> : <small role="status">Loading…</small>;
    if (!rows.length) return <small>No items yet.</small>;
    return (
        <>
            <ul className="mj_PeopleItems">
                {[...(all ? rows : rows.slice(0, FEW))]
                    .sort((a, b) => a.num - b.num)
                    .map((item) => {
                        const done = item.state === "closed";
                        const file = !done && fresh.has(item.id);
                        return (
                            <li key={item.id}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setUnopened(undefined);
                                        work.openItem(item.id).catch(() => setUnopened(item.id));
                                    }}
                                >
                                    {file ? (
                                        <PrototypeIcon name="file" />
                                    ) : (
                                        <StatusGlyph status={done ? "done" : "working"} />
                                    )}
                                    <span dir="auto">
                                        {item.title} · {done ? "Done" : file ? "New file" : "Open"}
                                    </span>
                                </button>
                                {unopened === item.id && <small role="alert">Couldn’t open it. Tap to retry.</small>}
                            </li>
                        );
                    })}
            </ul>
            {!all && rows.length > FEW && <Link onClick={() => setAll(true)}>Show all {rows.length}</Link>}
        </>
    );
}

/** The mission in the chat's details, or the way to link one. */
export function LinkedMission({
    work,
    fresh,
    last,
    unlink,
}: {
    work: PeopleWork;
    fresh: ReadonlySet<string>;
    last: number;
    unlink: () => void;
}): React.ReactElement | null {
    const { chat, enabled } = work;
    const { link } = chat;
    const peer = peerOf(chat).name;
    if (!link)
        return enabled ? (
            <section aria-label="Mission">
                <h2 className="mj_PeopleSectionHeading">Mission</h2>
                <div className="mj_PeopleBanner_actions">
                    <PillButton variant="outline" onClick={() => work.pick("mission")}>
                        Link to a mission
                    </PillButton>
                </div>
            </section>
        ) : null;
    return (
        <section className="mj_PeopleLinked" aria-label={link.title}>
            <div className="mj_PeopleIdentity">
                <h2 dir="auto">{link.title}</h2>
                <small>Shared by {link.shared_by === "me" ? "you" : peer}</small>
            </div>
            <Items link={link} work={work} fresh={fresh} last={last} />
            {link.can_work && (
                <div className="mj_PeopleLinked_row">
                    <span dir="auto">
                        {workPlace(link)}
                        {link.work_chat?.can_report === false && <small>It can’t report back. Pick another.</small>}
                    </span>
                    {enabled && <Link onClick={() => work.pick("chat")}>Change</Link>}
                </div>
            )}
            <div className="mj_PeopleLinked_row">
                <small>Linked by {link.linked_by === "me" ? "you" : peer}</small>
                {enabled && (
                    <span className="mj_PeopleBanner_actions">
                        <PillButton variant="outline" onClick={unlink}>
                            Unlink
                        </PillButton>
                    </span>
                )}
            </div>
        </section>
    );
}

export interface LinkChoices {
    missions: { mission_id: string; num: number; title: string; shared_by: "me" | "peer" }[];
    work_chats: PeopleWorkChat[];
}

/** Picks the mission to link, or the chat the reader's agent works in. */
export function LinkSheet({
    what,
    work,
    load,
    close,
}: {
    what: "mission" | "chat";
    work: PeopleWork;
    load: (signal: AbortSignal) => Promise<LinkChoices>;
    close: () => void;
}): React.ReactElement {
    const { chat, client } = work;
    const peer = peerOf(chat).name;
    const [choices, setChoices] = useState<LinkChoices>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [busy, error, tap] = useTap(peer);
    const loading = useRef(load);
    loading.current = load;
    useEffect(() => {
        const abort = new AbortController();
        setFailed(false);
        loading
            .current(abort.signal)
            .then((rows) => !abort.signal.aborted && setChoices(rows))
            .catch(() => !abort.signal.aborted && setFailed(true));
        return () => abort.abort();
    }, [attempt]);
    const row = (key: string, title: string, note: string, path: string, body: object, off = false, on = false) => (
        <button
            type="button"
            className="mj_PeoplePickerRow"
            key={key}
            disabled={busy || off}
            aria-disabled={off || undefined}
            aria-current={on || undefined}
            onClick={() =>
                tap(async () => {
                    await work.request("PUT", path, body);
                    close();
                })
            }
        >
            <span className="mj_PeopleIdentity">
                <strong dir="auto">{title}</strong>
                <small dir="auto">{note}</small>
            </span>
        </button>
    );
    const current = chat.link?.work_chat?.convo_id;
    return (
        <DeviceSheet
            id="mj-people-link"
            title={what === "mission" ? "Link to a mission" : `Where ${chat.link?.agent ?? "your agent"} works`}
            look="new"
            showClose
            onClose={close}
        >
            {failed ? (
                <Unread retry={() => setAttempt(attempt + 1)} />
            ) : !choices ? (
                <p role="status">Loading…</p>
            ) : what === "chat" ? (
                <>
                    {row("", "New work chat", "On your computer", "/work-chat", { new: true })}
                    {choices.work_chats.map(({ convo_id: id, title, box, can_report: reports }) =>
                        row(
                            id,
                            title,
                            reports ? (box ?? "") : "Can’t report back",
                            "/work-chat",
                            { convo_id: id },
                            !reports,
                            id === current,
                        ),
                    )}
                </>
            ) : choices.missions.length ? (
                choices.missions.map((mission) =>
                    row(
                        mission.mission_id,
                        mission.title,
                        `Shared by ${mission.shared_by === "me" ? "you" : peer}`,
                        "/link",
                        { mission_id: mission.mission_id },
                    ),
                )
            ) : (
                <>
                    <p>You don’t share a mission with {peer} yet. Share one from its page, then link it here.</p>
                    <div className="mj_PeopleBanner_actions">
                        <PillButton
                            onClick={() =>
                                client.openTrackerView({
                                    view: "missions",
                                    itemId: null,
                                    missionId: null,
                                    projectId: null,
                                })
                            }
                        >
                            Open Projects
                        </PillButton>
                    </div>
                </>
            )}
            {error && <p role="alert">{error}</p>}
        </DeviceSheet>
    );
}
