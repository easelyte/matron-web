/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState } from "react";
import { LinkIcon } from "../../icons";
import { PillButton } from "../primitives/primitives";
import { googleLink, shortLink, validEmail, type GoogleFile, type GoogleRole } from "./google-api";
import { AccessChoice, type Access } from "./GoogleForm";
import type { GoogleStore, Tap } from "./google-store";
import { CopyButton, RoleMenu } from "./google-ui";
import { missedPeople } from "./google-words";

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
    const missed = missedPeople(tap).filter((address) => !people.some((person) => person.email === address));
    const outside = (file.external_access ?? []).flatMap(({ email }) => email ?? []);
    const save = (access: Partial<Access>, added?: string) =>
        store.tap("doc", {
            kind: "set_access",
            path: store.path + "/access",
            method: "PUT",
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
    async function add(address: string) {
        if (!validEmail(address) || busy) return;
        const others = people.filter((person) => person.email !== address);
        if (await save({ people: [...others, { email: address, role }] }, address)) {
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
            {outside.length > 0 && (
                <p className="mn_DocShare_shareExplanation">Added in Google: {outside.join(", ")}</p>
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
                <PillButton
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                        void save(
                            { people: [...people, ...missed.map((email) => ({ email, role }))] },
                            missed.join(", "),
                        )
                    }
                >
                    Try {missed.length === 1 ? missed[0] : `${missed.length} people`} again
                </PillButton>
            )}
        </>
    );
}
