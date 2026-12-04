/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The answer buttons on person-to-person cards: in the new Chats look the filled answer
 * (Approve, Accept) comes first, before Decline, in the DOM as on screen. The current look keeps
 * Decline first.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { type Look, reloadLooks } from "../look";
import { PeopleCardView, parsePeopleCard } from "../people-card";
import type { Grant, JournalEvent } from "../types";

const HANDOVER: JournalEvent = {
    convo_id: "c1",
    seq: 4,
    ts: Date.UTC(2026, 10, 7, 12),
    type: "permission_request",
    sender: "agent:box-a",
    payload: {
        kind: "mission_handover",
        direction: "in",
        grant_id: "g1",
        person: { name: "bob" },
        subject: { kind: "mission" },
    },
} as JournalEvent;

const INVITE_ASK: JournalEvent = {
    convo_id: "c1",
    seq: 5,
    ts: Date.UTC(2026, 10, 7, 12),
    type: "permission_request",
    sender: "agent:box-a",
    payload: { kind: "contact_invite", direction: "out", ask_id: "ask_1", from_name: "box-a" },
} as JournalEvent;

/** A hand-over waiting on this side's answer. */
const OPEN_GRANT = {
    id: "g1",
    direction: "in",
    subject_kind: "mission",
    level: "owner",
    state: "pending",
} as Grant;

describe("Answer buttons on people cards", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    beforeEach(() => {
        localStorage.clear();
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        localStorage.clear();
        reloadLooks({ fresh: true });
    });

    const setLook = (look: Look): void => {
        localStorage.setItem("matron-look.chats", look);
        reloadLooks({ fresh: true });
    };
    const answers = (): string[] =>
        [...container.querySelectorAll<HTMLButtonElement>(".mj_HandoverOptions button")].map(
            (button) => button.textContent ?? "",
        );

    it.each<[Look, string[]]>([
        ["new", ["Accept", "Decline"]],
        ["current", ["Decline", "Accept"]],
    ])("orders a hand-over's answers in the %s Chats look", async (look, order) => {
        setLook(look);
        const answerGrant = jest.fn(async () => ({ ...OPEN_GRANT, state: "active" }) as Grant);
        await act(async () =>
            root.render(
                <PeopleCardView
                    event={HANDOVER}
                    card={parsePeopleCard(HANDOVER.payload)!}
                    findItem={async () => null}
                    onOpenItem={() => undefined}
                    loadGrant={async () => OPEN_GRANT}
                    answerGrant={answerGrant}
                />,
            ),
        );

        expect(answers()).toEqual(order);
        const filled = container.querySelector<HTMLButtonElement>(".mj_HandoverOptions .mj_PromptOption_affirmative")!;
        expect(filled.textContent).toBe("Accept");
        // Keyboard order is screen order: the filled answer is the first button reached.
        expect(container.querySelector(".mj_HandoverOptions button") === filled).toBe(look === "new");
        await act(async () => filled.click());
        expect(answerGrant).toHaveBeenCalledWith("g1", expect.objectContaining({ decision: "approve" }));
    });

    it.each<[Look, string[]]>([
        ["new", ["Approve", "Decline"]],
        ["current", ["Decline", "Approve"]],
    ])("orders an invite ask's answers in the %s Chats look", async (look, order) => {
        setLook(look);
        const answer = jest.fn(async () => ({ ask: { id: "ask_1", state: "declined" as const } }));
        await act(async () =>
            root.render(
                <PeopleCardView
                    event={INVITE_ASK}
                    card={parsePeopleCard(INVITE_ASK.payload)!}
                    findItem={async () => null}
                    onOpenItem={() => undefined}
                    answerInviteAsk={answer}
                />,
            ),
        );

        expect(answers()).toEqual(order);
        expect(container.querySelector(".mj_HandoverOptions button")!.getAttribute("data-action")).toBe(
            look === "new" ? "approve-invite-ask" : null,
        );
        const decline = [...container.querySelectorAll<HTMLButtonElement>(".mj_HandoverOptions button")].find(
            (button) => button.textContent === "Decline",
        )!;
        await act(async () => decline.click());
        expect(answer).toHaveBeenCalledWith("ask_1", "decline");
    });
});
