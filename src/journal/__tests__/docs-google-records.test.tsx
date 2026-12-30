/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act } from "react";
import { googleHarness, googleTestSetup, type GoogleHarness } from "./docs-google-harness";

/* What was sent is kept as it was sent, and only its own window acts on it. */

let h: GoogleHarness;
beforeEach(() => {
    googleTestSetup();
    h = googleHarness();
});
afterEach(async () => {
    await h.close();
    jest.restoreAllMocks();
});
const more = "More Google sharing options";
const movedText = "The document changed, so nothing was done. Look at it and try again.";
const settle = async () => {
    for (let turn = 0; turn < 3; turn++) await h.wait(20);
};
const changed = async () => {
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: h.journal.state.revision });
    await settle();
};
async function openMenu(item: string) {
    await h.click(more);
    await h.click(item);
    await settle();
}
/** Loses the next request to an address before the journal gets it. */
function loseRequest(address: RegExp) {
    const lost: unknown[] = [];
    h.before = (method, path, { body }) => {
        if (!address.test(`${method} ${path}`)) return;
        h.before = undefined;
        lost.push(body);
        throw new TypeError("Failed to fetch");
    };
    return lost;
}
const unknown = {
    state: "claimed" as const,
    error: { code: "outcome_unknown", retry_after_ms: null, email: null },
};
const refusedInvitation = {
    state: "partial" as const,
    result: {
        published: null,
        not_added: [{ email: "leo@bloom.example", code: "recipient_refused" }],
        view_only_complete: null,
        external_people: null,
        posted_ids: [],
    },
};

it("tries a refused invitation again only on the Google Doc it was for", async () => {
    await h.open({ sent: 2 });
    await openMenu("Change who can open it");
    h.journal.state.endings.set_access = refusedInvitation;
    await h.type('input[aria-label="Add another person"]', "leo@bloom.example");
    await h.press("Share");
    const { people } = h.journal.state.file!;
    h.journal.settle();
    h.journal.state.file!.people = people;
    await h.wait(1050);
    expect(h.dialog()).toContain("Google couldn’t add leo@bloom.example.");
    expect(h.button(/^Try leo@bloom.example again/)).toBeDefined();
    // Another device stops this one and shares a new one.
    h.journal.state.file = {
        ...h.journal.state.file!,
        file_id: "g_2",
        people: [{ email: "zoe@bloom.example", role: "reader" }],
    };
    await changed();
    expect(h.dialog()).toContain("zoe@bloom.example");
    expect(h.button(/^Try leo@bloom.example again/)).toBeUndefined();
    expect(h.dialog()).not.toContain("Google couldn’t add");
});

describe("a confirmation while another change is open", () => {
    /** Another entry point changes who can open it while Stop is being confirmed here, and loses the answer. */
    async function stopBeside(kind: "set_access" | "stop", first?: () => Promise<void>) {
        await h.open({ sent: 2 });
        const { state } = h.journal;
        state.older = [{ ...state.file!, file_id: "g_a", copied_version: 1 }];
        await changed();
        await openMenu("Stop sharing");
        await first?.();
        // The same store, as another window would use it.
        const { useGoogleDoc } = await import("../new/docs/google-store");
        let store: ReturnType<typeof useGoogleDoc>["store"];
        const Probe = () => {
            store = useGoogleDoc(h.client, h.account, "doc").store;
            return null;
        };
        const { createRoot } = await import("react-dom/client");
        const root = createRoot(document.createElement("div"));
        await act(async () => root.render(<Probe />));
        loseRequest(kind === "stop" ? /DELETE/ : /PUT/);
        await act(async () => {
            await store.tap(
                "doc",
                kind === "stop"
                    ? { kind, body: { file_id: "g_a" } }
                    : {
                          kind,
                          body: {
                              file_id: "g_1",
                              people: [],
                              anyone: "reader",
                              shown: { people: state.file!.people, anyone: null },
                          },
                      },
            );
        });
        await settle();
        return () => act(async () => root.unmount());
    }

    it.each([
        ["set_access", "Another change got no answer: Saving who can open it."],
        ["stop", "Another change got no answer: Stopping."],
    ] as const)("doesn't take a lost %s for its own", async (kind, words) => {
        const done = await stopBeside(kind);
        expect(h.dialog()).toContain("Stop sharing with Maya?");
        const own = h.inDialog("Stop sharing")!;
        expect(own.disabled).toBe(true);
        expect(h.dialog()).toContain(words);
        const retry = h.inDialog("Retry")!;
        expect(retry.closest(".mn_Sheet_footer")).toBeNull();
        await h.press("Retry");
        // The other one went out; this window is still asking.
        expect(h.sent(kind === "stop" ? "DELETE" : "PUT", /./)).toHaveLength(1);
        if (kind === "stop") expect(h.sent("DELETE", /./)[0].body).toMatchObject({ file_id: "g_a" });
        else expect(h.sent("DELETE", /./)).toHaveLength(0);
        expect(h.dialog()).toContain("Stop sharing with Maya?");
        await done();
    });

    it("doesn't after its own request was refused either", async () => {
        const done = await stopBeside("set_access", async () => {
            h.before = (method) => {
                if (method !== "DELETE") return;
                h.before = undefined;
                return { status: 409, body: { error: "busy" } };
            };
            await h.press("Stop sharing");
            await settle();
            expect(h.dialog()).toContain("A Google change is already in progress.");
        });
        expect(h.inDialog("Stop sharing")!.disabled).toBe(true);
        expect(h.dialog()).toContain("Another change got no answer: Saving who can open it.");
        await done();
    });
});

it("stays open to other taps after a change succeeded, though the next read fails", async () => {
    await h.open({ version: 4, sent: 4 });
    h.journal.state.endings.agree = "stay";
    // Another device started it: this page only read about it.
    h.journal.answer("POST", "/docs/doc/google/agree", {
        request_id: "elsewhere",
        file_id: "g_1",
        version: 4,
        review_revision: 0,
        view_only: true,
    });
    h.journal.state.shown = 0;
    h.journal.answer("POST", "/docs/doc/google/agree", { request_id: "elsewhere2", file_id: "g_1" });
    await changed();
    expect(h.line()).toBe("Saving the agreed version…");
    delete h.journal.state.endings.agree;
    h.before = (method, path) => {
        if (method === "GET" && path.endsWith("/google")) throw new TypeError("Failed to fetch");
    };
    await h.finish();
    await h.wait(1050);
    expect([...h.journal.state.ops.values()][0].op.state).toBe("succeeded");
    expect(h.line()).not.toBe("Saving the agreed version…");
    await h.click(more);
    expect((h.button("Stop sharing") as HTMLButtonElement).disabled).toBe(false);
    await h.wait(1050);
    expect(h.line()).not.toBe("Saving the agreed version…");
});

describe("Start a new draft", () => {
    const begin = () => h.sent("POST", /new-draft$/);
    beforeEach(async () => {
        await h.open({ version: 4, sent: 4, agreed: true });
    });

    it("goes on to the draft when the document says a lost one went through", async () => {
        h.loseAnswer = /new-draft/;
        await h.click("Start a new draft");
        await settle();
        await changed();
        expect(h.journal.state.newRound).toBe(true);
        expect(h.button("Retry")).toBeUndefined();
        expect(h.readings).toEqual([false]);
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Message");
        expect(begin()).toHaveLength(1);
    });

    it("sends the same request again, though the draft has changed since", async () => {
        const lost = loseRequest(/new-draft/);
        await h.click("Start a new draft");
        await settle();
        h.journal.state.version = 5;
        await changed();
        await h.click("Retry");
        expect(lost).toHaveLength(1);
        expect(begin()[0].body).toEqual(lost[0]);
        expect(begin()[0].body).toMatchObject({ file_id: "g_1", base_version: 4 });
        expect(h.readings).toEqual([false]);
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Message");
    });
});

describe("a draft reply whose answer was lost", () => {
    const saves = () => h.sent("PUT", /drafts/);
    const field = () => document.querySelector<HTMLTextAreaElement>(".mn_Google_draft textarea")!;
    beforeEach(async () => {
        await h.open({ version: 5, sent: 2, feedback: true, prepared: true });
        await h.click("Send v5");
        await settle();
    });

    it.each(["there", "back"])("goes out again as it was, then the newer words (lost on the way %s)", async (way) => {
        const lost = way === "there" ? loseRequest(/PUT/) : undefined;
        if (!lost) h.loseAnswer = /PUT/;
        await h.type(".mn_Google_draft textarea", "First words");
        await h.wait(620);
        const first = lost?.[0] ?? saves()[0].body;
        const before = saves().length;
        await h.type(".mn_Google_draft textarea", "Second words");
        await h.click("Retry");
        await settle();
        const [again, newer] = saves().slice(before);
        expect(again.body).toEqual(first);
        expect(again.body).toMatchObject({ text: "First words" });
        expect(newer.body).toMatchObject({ text: "Second words", revision: 2 });
        expect(newer.body.mutation_key).not.toBe(again.body.mutation_key);
        expect(field().value).toBe("Second words");
        expect(h.text()).not.toContain("Not saved.");
    });

    it("isn't forgotten when the first words are typed back", async () => {
        const words = field().value;
        h.loseAnswer = /PUT/;
        await h.type(".mn_Google_draft textarea", "First words");
        await h.wait(620);
        const before = saves().length;
        await h.type(".mn_Google_draft textarea", words);
        await h.wait(620);
        await settle();
        expect(
            saves()
                .slice(before)
                .map(({ body }) => body.text),
        ).toEqual(["First words", words]);
        expect(h.text()).not.toContain("Not saved.");
    });
});

it.each([
    ["Use it", "Leave it"],
    ["Leave it", "Use it"],
])("offers only the same choice again about an edit after a lost “%s”", async (choice, other) => {
    await h.open({ version: 4, sent: 2, feedback: true });
    await h.click("Review");
    await settle();
    const lost = loseRequest(/POST .*(use|leave)$/);
    await h.click(choice);
    await settle();
    expect(h.button(other)).toBeUndefined();
    expect(h.dialog()).toContain(`No answer yet to “${choice}”.`);
    await h.click("Retry");
    const [again] = h.sent("POST", /(use|leave)$/);
    expect(again.body).toEqual(lost[0]);
    expect(again.path).toMatch(choice === "Use it" ? /use$/ : /leave$/);
});

describe("how an unconfirmed change ended", () => {
    const answers = () => h.sent("POST", /resolve$/);
    beforeEach(async () => {
        await h.open({ sent: 2 });
        h.journal.state.endings.stop = unknown;
        await openMenu("Stop sharing");
        await h.press("Stop sharing");
        await h.finish();
    });

    it.each([
        ["It went through", "It didn’t", "went_through"],
        ["It didn’t", "It went through", "did_not"],
    ])(
        "keeps the answer “%s” until the journal has it",
        async (answer, other, outcome) => {
            const [first] = [loseRequest(/resolve$/)];
            await h.click(answer);
            await settle();
            expect((h.button(answer) as HTMLButtonElement).disabled).toBe(true);
            expect(h.button(other)).toBeUndefined();
            // Asking Google's side again meanwhile changes nothing about that.
            await h.wait(5100);
            expect(h.button(other)).toBeUndefined();
            await h.click("Retry");
            await settle();
            expect(answers()).toHaveLength(1);
            expect(answers()[0].body).toEqual(first[0]);
            expect(answers()[0].body).toMatchObject({ outcome });
            expect(h.text()).not.toContain("Google may have saved");
        },
        10_000,
    );
});

it("drops a lost answer once its change ended, and asks anew about the next one", async () => {
    await h.open({ version: 4, sent: 2 });
    const { state } = h.journal;
    Object.assign(state.endings, { send_version: unknown, reply: unknown });
    await h.click("Send v4");
    await settle();
    await h.type('textarea[aria-label="Note to Maya"]', "Hello");
    await h.wait(430);
    await h.press("Send v4");
    await h.finish();
    const lost = loseRequest(/resolve$/);
    await h.click("It didn’t");
    await settle();
    expect(lost).toHaveLength(1);
    expect(h.button("It went through")).toBeUndefined();
    // Google confirms the version after all. The note is what nobody knows about now.
    const [sending] = [...state.ops.values()];
    delete state.endings.send_version;
    sending.op = { ...sending.op, error: null };
    await h.wait(5100);
    await h.finish();
    await h.finish();
    expect(h.text()).toContain("Google may have saved the change.");
    expect(h.button("Retry")).toBeUndefined();
    expect(h.button("It didn’t")).toBeDefined();
    await h.click("It went through");
    await settle();
    const answers = h.sent("POST", /resolve$/);
    expect(answers.map(({ path }) => path)).toEqual(["/google/ops/op_2/resolve"]);
    expect(answers[0].body.outcome).toBe("went_through");
    expect(answers[0].body.request_id).not.toBe((lost[0] as { request_id: string }).request_id);
}, 15_000);

it("keeps Stop open while only the draft changes, and closes Send for that", async () => {
    await h.open({ version: 4, sent: 2 });
    await openMenu("Stop sharing");
    h.journal.state.version = 5;
    await changed();
    expect(h.dialog()).toContain("Stop sharing with Maya?");
    await h.press("Cancel");
    expect(h.text()).not.toContain(movedText);
    await h.click("Send v5");
    await settle();
    h.journal.state.version = 6;
    await changed();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(h.text()).toContain(movedText);
});
