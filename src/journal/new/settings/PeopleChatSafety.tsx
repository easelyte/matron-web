/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings → People chats: how much the reader's agent may do in chats with other people
 * (journal /settings `people_chat`). The options count only for the contacts the journal names in
 * `people_chat_with`; every other chat is strict. A change saves at once (a "never" half a second
 * later), and goes back with the error line when saving fails.
 */

import React, { useEffect, useState, useSyncExternalStore } from "react";

import { JournalApi } from "../../api";
import { errorMessage, type MatronJournalClient } from "../../client";
import { SettingsSelect } from "../../SettingsSelect";
import type { PeopleChatMix, PeopleChatView } from "../../types";

/** "Priya", "Priya and Sam", "Priya and 2 others"; nothing when nobody is covered. */
export function peopleChatNames(names: readonly string[]): string | undefined {
    const [first, second, ...rest] = names;
    if (!first || !second) return first;
    return rest.length ? `${first} and ${rest.length + 1} others` : `${first} and ${second}`;
}

/** A "never" ends for good what was approved, and arrow keys pass it on their way elsewhere. */
const NEVER_WAITS_MS = 500;

interface Pick {
    mix: PeopleChatMix;
    /** The journal's last word when it was sent: once saved, the pick stands in for the next one. */
    over?: PeopleChatView;
    /** As the answer to the save said. */
    waits?: boolean;
}

/** The saves of one sign-in. They outlive the page, which can be left before a save ends. */
interface Saves {
    shown: { pick?: Pick; error?: string };
    /** The last pick the journal took, to go back to when a later one fails. */
    saved?: Pick;
    newest: number;
    queue: Promise<void>;
    listeners: Set<() => void>;
}

const allSaves = new WeakMap<MatronJournalClient, Map<string, Saves>>();

function savesOf(client: MatronJournalClient): Saves {
    const token = client.getSnapshot().session?.token ?? "";
    const sessions = allSaves.get(client) ?? new Map<string, Saves>();
    allSaves.set(client, sessions);
    const saves = sessions.get(token) ?? { shown: {}, newest: 0, queue: Promise.resolve(), listeners: new Set() };
    sessions.set(token, saves);
    return saves;
}

/** Shows the pick at once. Saves go out one at a time, and one a newer pick replaced not at all. */
function save(client: MatronJournalClient, saves: Saves, mix: PeopleChatMix): void {
    const { session } = client.getSnapshot();
    if (!session) return;
    const api = new JournalApi(session.serverUrl, session.token);
    const show = (shown: Saves["shown"]): void => {
        saves.shown = shown;
        saves.listeners.forEach((listener) => listener());
    };
    const mine = ++saves.newest;
    show({ pick: { mix } });
    saves.queue = saves.queue.then(async () => {
        if (mix.theirs === "never") await new Promise((resolve) => setTimeout(resolve, NEVER_WAITS_MS));
        if (mine !== saves.newest) return;
        const over = client.getSnapshot().userSettings?.people_chats;
        try {
            const answer: Record<string, unknown> = await api.patchSettings({ people_chat: mix });
            saves.saved = { mix, over, waits: !!answer.people_chat_needs_update };
            if (mine === saves.newest) show({ pick: saves.saved });
        } catch (reason) {
            if (mine !== saves.newest) return;
            show({ pick: saves.saved, error: errorMessage(reason) });
            // It may have taken the change all the same.
            void client.loadSettings();
        }
    });
}

/** What is stored, or picked and not yet said back by the journal. */
function useMix(client: MatronJournalClient) {
    const view = useSyncExternalStore(client.subscribe, () => client.getSnapshot().userSettings?.people_chats);
    const saves = savesOf(client);
    const { pick, error } = useSyncExternalStore(
        (listener) => {
            saves.listeners.add(listener);
            return () => void saves.listeners.delete(listener);
        },
        () => saves.shown,
    );
    const saving = !!pick && !pick.over;
    const standsIn = !!pick?.over && pick.over === view;
    return {
        covered: view?.people_chat_with,
        waits: standsIn ? pick.waits : view?.people_chat_needs_update,
        stored: saving || standsIn ? pick!.mix : view?.people_chat,
        save: (mix: PeopleChatMix) => save(client, saves, mix),
        error,
    };
}

/** The journal's value as three options: nothing stored is Open, one that is unreadable or only
 *  half there is Strict. */
function readMix(raw: unknown): PeopleChatMix {
    if (raw === null) return LEVELS[0].mix;
    const { own, theirs, posts } = (raw ?? {}) as Partial<PeopleChatMix>;
    const known = ROWS.every((row) => row.choices.some((choice) => choice.value === { own, theirs, posts }[row.key]));
    return known ? ({ own, theirs, posts } as PeopleChatMix) : LEVELS[2].mix;
}

const LEVELS: ReadonlyArray<{ value: string; label: string; help: string; mix: PeopleChatMix }> = [
    {
        value: "open",
        label: "Open",
        help: "Your agent does what you ask and posts by itself.",
        mix: { own: "anything", theirs: "files", posts: "itself" },
    },
    {
        value: "careful",
        label: "Careful",
        help: "Like Open, but asks before a command, the web, files outside this chat's folder or passing work on.",
        mix: { own: "asks", theirs: "files", posts: "itself" },
    },
    {
        value: "strict",
        label: "Strict",
        help: "Only this chat's documents and files. You approve every post.",
        mix: { own: "files", theirs: "never", posts: "ok" },
    },
];

/** Documents and files of this chat: the same for the reader's own requests and the other person's. */
const THIS_CHAT_ONLY = "Reads this chat's files, writes none. Changes documents you both have here, or creates one.";

const ROWS: ReadonlyArray<{
    key: keyof PeopleChatMix;
    label: string;
    choices: ReadonlyArray<{ value: string; label: string; help: string }>;
}> = [
    {
        key: "own",
        label: "When you ask your agent",
        choices: [
            { value: "anything", label: "Anything", help: "Commands, the web and files." },
            {
                value: "asks",
                label: "Ask first",
                help: "Asks before a command, the web, a file outside this chat's folder, or passing work to another session.",
            },
            { value: "files", label: "Files only", help: THIS_CHAT_ONLY },
        ],
    },
    {
        key: "theirs",
        label: "When they ask your agent",
        choices: [
            { value: "files", label: "Files only", help: THIS_CHAT_ONLY },
            { value: "never", label: "Never", help: "Your agent does nothing for them." },
        ],
    },
    {
        key: "posts",
        label: "Posting to the chat",
        choices: [
            { value: "itself", label: "By itself", help: "Asks first if it used private things." },
            {
                value: "ok",
                label: "After my OK",
                help: "You approve every post, and every change to what they can see.",
            },
        ],
    },
];

const levelOf = (mix: PeopleChatMix): string =>
    LEVELS.find((level) => ROWS.every((row) => level.mix[row.key] === mix[row.key]))?.value ?? "custom";

export function PeopleChatSafety({ client }: { client: MatronJournalClient }): React.ReactElement | null {
    const { covered, waits, stored, save: choose, error } = useMix(client);
    const [adjusting, setAdjusting] = useState(false);
    // Who is covered can have changed since the welcome.
    useEffect(() => {
        void client.loadSettings();
    }, [client]);
    if (stored === undefined) return null;
    const mix = readMix(stored);
    const names = peopleChatNames(
        Array.isArray(covered) ? covered.filter((name) => typeof name === "string" && !!name.trim()) : [],
    );
    const level = levelOf(mix);
    const choices =
        level === "custom"
            ? [...LEVELS, { value: "custom", label: "Custom", help: "Your own mix, set below.", mix }]
            : LEVELS;
    const titleId = "mj-settings-people-chats";
    const title = (
        <h3 id={titleId} className="mj_SettingsSheet_groupTitle">
            People chats
        </h3>
    );
    // Only an empty list says so: without one, who is covered isn't known.
    if (Array.isArray(covered) && !covered.length) {
        return (
            <section className="mj_SettingsSheet_group" aria-labelledby={titleId}>
                {title}
                <p className="mj_SettingsSheet_help">
                    Nobody you chat with is on a server you trust yet, so every chat is Strict.
                </p>
            </section>
        );
    }
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby={titleId}>
            {title}
            <p className="mj_SettingsSheet_help">
                For chats with {names ?? "people on a server you trust"}. With anyone else, it&apos;s always Strict.
            </p>
            {waits && (
                <p className="mj_SettingsSheet_help" role="status">
                    <strong>Strict until your computer is updated.</strong>
                </p>
            )}
            <div className="mj_SettingsSheet_rows" role="radiogroup" aria-labelledby={titleId}>
                {choices.map((choice) => (
                    <label key={choice.value} className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                        <span className="mj_SettingsSheet_switchText">
                            <span>{choice.label}</span>
                            <span id={`${titleId}-${choice.value}-help`} className="mj_SettingsSheet_help">
                                {choice.help}
                            </span>
                        </span>
                        <input
                            type="radio"
                            name={titleId}
                            value={choice.value}
                            data-setting="people-chat-level"
                            checked={level === choice.value}
                            aria-describedby={`${titleId}-${choice.value}-help`}
                            onChange={() => choose(choice.mix)}
                        />
                    </label>
                ))}
            </div>
            <div className="mj_SettingsSheet_rows">
                <div className="mj_SettingsSheet_row mj_SettingsSheet_switchRow">
                    <span className="mj_SettingsSheet_switchText">
                        <span>Change one at a time</span>
                    </span>
                    <button
                        type="button"
                        className="mj_SettingsSheet_rowButton"
                        data-setting="people-chat-adjust"
                        aria-expanded={adjusting}
                        onClick={() => setAdjusting(!adjusting)}
                    >
                        {adjusting ? "Hide" : "Adjust"}
                    </button>
                </div>
                {adjusting &&
                    ROWS.map((row) => (
                        <label key={row.key} className="mj_SettingsSheet_row">
                            <span className="mj_SettingsSheet_switchText">
                                <span>{row.label}</span>
                                <span className="mj_SettingsSheet_help">
                                    {row.choices.find((choice) => choice.value === mix[row.key])?.help}
                                </span>
                            </span>
                            <SettingsSelect
                                data-setting={`people-chat-${row.key}`}
                                value={mix[row.key]}
                                options={row.choices}
                                onChange={(value) => choose({ ...mix, [row.key]: value } as PeopleChatMix)}
                            />
                        </label>
                    ))}
            </div>
            <p className="mj_SettingsSheet_help">
                Your agent acts for someone else only after your Yes. They never see its steps.
            </p>
            {error && (
                <p className="mj_SettingsSheet_error" role="alert">
                    {error}
                </p>
            )}
        </section>
    );
}
