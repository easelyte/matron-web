/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState } from "react";
import { LinkIcon } from "../../icons";
import { PillButton } from "../primitives/primitives";
import {
    accessKey,
    googleLink,
    oneLine,
    roles,
    shortLink,
    validEmail,
    type GoogleFile,
    type GoogleRole,
} from "./google-api";
import { AccessChoice, type Access } from "./GoogleForm";
import type { GoogleStore, Tap } from "./google-store";
import { CopyButton, ProblemNote, RoleMenu } from "./google-ui";
import { missedPeople, movedText } from "./google-words";

/** After the first share: the link, who has it, and room for one more. Each choice saves on its own. */
export function GoogleAccess({
    file,
    store,
    tap,
    busy,
}: {
    file: GoogleFile;
    store: GoogleStore;
    tap?: Tap;
    busy: boolean;
}) {
    const [email, setEmail] = useState("");
    const [role, setRole] = useState<GoogleRole>("commenter");
    const { people, anyone } = file;
    const fixed = file.state !== "active";
    const typed = email.trim().toLowerCase();
    const missed = missedPeople(tap, file.file_id).filter(
        ({ email }) => !people.some((person) => person.email === email),
    );
    const target = accessKey(file);
    const [moved, setMoved] = useState(false);
    const outside = (file.external_access ?? []).flatMap(({ email }) => email ?? []);
    const save = (access: Partial<Access>, added?: string) => {
        setMoved(false);
        return store.tap("doc", {
            kind: "set_access",
            about: { email: added },
            body: {
                file_id: file.file_id,
                people,
                anyone,
                ...access,
                notify: !!added,
                message: null,
                // What this window showed. The journal refuses when it has changed since.
                shown: { people: people.map(({ email, role }) => ({ email, role })), anyone },
            },
        });
    };
    async function add(address: string) {
        if (!validEmail(address) || busy) return;
        const others = people.filter((person) => person.email !== address);
        const sent = await save({ people: [...others, { email: address, role }] }, address);
        if (sent && !sent.refused) {
            setEmail("");
            setRole("commenter");
        }
    }
    return (
        <>
            <div className="mn_Google_field">
                <span className="mn_Google_label" role="status">
                    Google Doc from {file.account.company}
                </span>
                <div className="mn_Google_link">
                    <LinkIcon aria-hidden />
                    <span title={googleLink(file.link)}>{shortLink(file.link)}</span>
                    <CopyButton key={file.link} text={file.link} />
                </div>
            </div>
            {!fixed && (
                <AccessChoice
                    anyone={!!anyone}
                    disabled={busy}
                    onChange={(open) => void save({ anyone: open ? "reader" : null })}
                />
            )}
            {(anyone || people.length > 0) && (
                <ul className="mn_Google_people" aria-label="People who can open it">
                    {anyone && (
                        <li className="mn_Google_person">
                            <span>Anyone with the link</span>
                            <RoleMenu
                                who="Anyone with the link"
                                value={anyone}
                                disabled={busy || fixed}
                                onChange={(next) => void save({ anyone: next })}
                            />
                        </li>
                    )}
                    {people.map((person) => {
                        const others = people.filter((other) => other !== person);
                        return (
                            <li className="mn_Google_person" key={person.email}>
                                <span>{person.email}</span>
                                <RoleMenu
                                    who={person.email}
                                    value={person.role}
                                    disabled={busy || fixed}
                                    target={target}
                                    moved={() => setMoved(true)}
                                    onChange={(next) =>
                                        void save({
                                            people: people.map((other) =>
                                                other === person ? { ...other, role: next } : other,
                                            ),
                                        })
                                    }
                                    remove={() => void save({ people: others })}
                                />
                            </li>
                        );
                    })}
                </ul>
            )}
            {moved && <ProblemNote problem={{ text: movedText }} dismiss={() => setMoved(false)} />}
            {outside.length > 0 && (
                <p className="mn_DocShare_shareExplanation">Added in Google: {outside.map(oneLine).join(", ")}</p>
            )}
            {!fixed && (
                <div className="mn_Google_recipient">
                    <input
                        aria-label="Add another person"
                        type="email"
                        autoComplete="off"
                        placeholder="Add another person"
                        value={email}
                        disabled={busy}
                        onChange={(event) => setEmail(event.target.value)}
                        onKeyDown={(event) => event.key === "Enter" && void add(typed)}
                    />
                    {email ? (
                        <PillButton disabled={busy || !validEmail(typed)} onClick={() => void add(typed)}>
                            Share
                        </PillButton>
                    ) : (
                        <RoleMenu value={role} onChange={setRole} disabled={busy} />
                    )}
                </div>
            )}
            {!fixed && missed.length > 0 && (
                <>
                    {missed.length > 1 && (
                        <ul className="mn_Google_people">
                            {missed.map(({ email, role }) => (
                                <li className="mn_Google_person" key={email}>
                                    <span>{email}</span>
                                    <span>{roles[role]}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                    <PillButton
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                            void save({ people: [...people, ...missed] }, missed.map(({ email }) => email).join(", "))
                        }
                    >
                        Try{" "}
                        {missed.length === 1
                            ? `${missed[0].email} again (${roles[missed[0].role].toLowerCase()})`
                            : `${missed.length} people again`}
                    </PillButton>
                </>
            )}
        </>
    );
}
