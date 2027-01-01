/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState } from "react";
import { JournalApi } from "./api";
import { DeviceSheet } from "./DevicesSettings";
import { PillButton } from "./new/primitives/primitives";
import { agentName, peerOf } from "./people-chat-model";
import { Portrait } from "./people-portrait";
import type { JournalEvent, PeopleChat, Session } from "./types";

/** What the reader's own agent may do in this chat, in one or two sentences: the options in force,
 *  else the level. Only what is known to allow more reads as more: anything else is Strict. A journal
 *  that sends neither had no levels, and the agent did anything. */
function ownWork({ limits, level }: PeopleChat, name: string): string {
    const open = level === undefined || level === "open";
    const own = limits !== undefined ? limits?.own : open ? "anything" : level === "careful" ? "asks" : "files";
    const posts = limits !== undefined ? limits?.posts : open || level === "careful" ? "itself" : "ok";
    const approve = posts === "itself" ? "" : " You approve every post.";
    const can =
        own === "anything"
            ? "can work as in your other chats"
            : own === "asks"
              ? "asks you before a command, the web, a file outside this chat's folder or passing work on"
              : undefined;
    if (!can) return `${name} reads this chat's files and works on its documents, nothing else.${approve}`;
    return `${name} ${can}.${approve || " If it uses your mail, memories or other chats, you see the answer first."}`;
}

export function PeopleChatPanel({
    chat,
    agents,
    addressed,
    enabled,
    end,
    block,
    activity,
    hasSession,
}: {
    chat: PeopleChat;
    /** The ones that work here, as the header counts them. */
    agents: PeopleChat["agents"];
    /** The journal takes `to`: what the reader writes goes to their own agent first. */
    addressed: boolean;
    enabled: boolean;
    end: () => void;
    block: () => void;
    activity: (name: string, id: string) => void;
    /** The reader's own agent works in this chat itself, with all it has elsewhere. */
    hasSession: boolean;
}) {
    const peer = peerOf(chat).name;
    const people = [...chat.people].sort((a, b) => Number(b.me) - Number(a.me));
    return (
        <div className="mj_PeoplePanelContent">
            <section aria-label="People">
                <h2 className="mj_PeopleSectionHeading">People</h2>
                {people.map((person) => (
                    <div className="mj_PeopleMember" key={String(person.me)}>
                        <Portrait name={person.name} starter={person.me === (chat.role === "starter")} />
                        <span className="mj_PeopleIdentity">
                            <strong dir="auto">
                                {person.name}
                                {person.me && " (you)"}
                            </strong>
                            {person.address && person.address !== person.name && (
                                <small dir="auto">{person.address}</small>
                            )}
                        </span>
                    </div>
                ))}
            </section>
            {agents.length > 0 && (
                <section aria-label="Agents">
                    <h2 className="mj_PeopleSectionHeading">Agents</h2>
                    {agents.map((agent) => {
                        const name = agentName(agent);
                        return (
                            <div className="mj_PeoplePanelAgent" key={agent.ref}>
                                <div className="mj_PeopleMember">
                                    <Portrait name={name} agent starter={agent.mine === (chat.role === "starter")} />
                                    <span className="mj_PeopleIdentity">
                                        <strong dir="auto">{name}</strong>
                                        {agent.mine && (
                                            <small dir="auto">your agent{agent.box && ` · ${agent.box}`}</small>
                                        )}
                                    </span>
                                </div>
                                <p>
                                    {addressed
                                        ? agent.mine
                                            ? hasSession
                                                ? `Gets what you write unless you tap ${peer}. ${ownWork(chat, name)} ${peer} can read everything it posts.`
                                                : `Gets what you write unless you tap ${peer}. It can only post here or send you a card. It can't see your other chats, files or memories. ${peer} can read everything it posts.`
                                            : hasSession
                                              ? `${peer}'s agent does things for you only when ${peer} says yes.`
                                              : `Only ${peer} can ask it.`
                                        : agent.mine
                                          ? `Joins only when you @mention it. It can only reply here, or send you a card. It can't see your other chats, files or memories. ${peer} reads everything it posts.`
                                          : `Only ${peer} can ask it in.`}
                                </p>
                                {agent.mine && agent.agent_convo_id && (
                                    <PillButton variant="outline" onClick={() => activity(name, agent.agent_convo_id!)}>
                                        {name}'s activity
                                    </PillButton>
                                )}
                            </div>
                        );
                    })}
                </section>
            )}
            {enabled && chat.state !== "ended" && (
                <div className="mj_PeopleBanner_actions">
                    <PillButton variant="outline" onClick={end}>
                        End chat
                    </PillButton>
                    <PillButton variant="outline" onClick={block}>
                        Block
                    </PillButton>
                </div>
            )}
        </div>
    );
}

export function PeopleActivity({
    name,
    id,
    session,
    close,
}: {
    name: string;
    id: string;
    session: Session;
    close: () => void;
}) {
    const [events, setEvents] = useState<JournalEvent[]>([]);
    const [paging, setPaging] = useState(false);
    const [more, setMore] = useState(false);
    const [error, setError] = useState(false);
    const [load, setLoad] = useState<{ before?: number }>({});
    useEffect(() => {
        const abort = new AbortController();
        const api = new JournalApi(session.serverUrl, session.token);
        setError(false);
        setPaging(true);
        void api.messages(id, load.before, 80, abort.signal).then(
            (page) => {
                if (abort.signal.aborted) return;
                setEvents((rows) => [...page.events, ...rows].sort((a, b) => a.seq - b.seq));
                setMore(page.events.length === 80);
                setPaging(false);
            },
            () => {
                if (!abort.signal.aborted) {
                    setError(true);
                    setPaging(false);
                }
            },
        );
        return () => abort.abort();
    }, [session, id, load]);
    const lines = events.filter(
        (event) => event.sender === "journal" && event.type === "text" && typeof event.payload.body === "string",
    );
    return (
        <DeviceSheet id="mj-people-activity" title={`${name}'s activity`} look="new" showClose onClose={close}>
            {error && <p role="alert">Couldn’t load the activity log.</p>}
            {error || more ? (
                <PillButton variant="outline" disabled={paging} onClick={() => setLoad({ before: events[0]?.seq })}>
                    {error ? "Retry" : "Load earlier activity"}
                </PillButton>
            ) : null}
            {paging && <p role="status">Loading activity…</p>}
            {!paging && !error && !lines.length && <p>No activity yet.</p>}
            <ul className="mj_PeopleActivity">
                {lines.map((line) => (
                    <li key={line.seq} dir="auto">
                        {String(line.payload.body)}
                    </li>
                ))}
            </ul>
        </DeviceSheet>
    );
}
