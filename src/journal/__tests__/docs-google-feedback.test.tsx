/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act } from "react";
import { googleHarness, googleTestSetup, plain, type GoogleHarness } from "./docs-google-harness";

let h: GoogleHarness;
let screen: { observe: Set<Element>; show: (ids: string[] | "all", showing?: boolean) => Promise<void> };
beforeEach(() => {
    googleTestSetup();
    h = googleHarness();
    const observed = new Set<Element>();
    let report: IntersectionObserverCallback = () => undefined;
    window.IntersectionObserver = class {
        constructor(callback: IntersectionObserverCallback) {
            report = callback;
        }
        observe(entry: Element) {
            observed.add(entry);
        }
        disconnect() {
            observed.clear();
        }
        unobserve() {}
        takeRecords = () => [];
        root = null;
        rootMargin = "";
        thresholds = [];
    } as unknown as typeof IntersectionObserver;
    screen = {
        observe: observed,
        async show(ids, showing = true) {
            const entries = [...observed]
                .filter(
                    (target) => ids === "all" || ids.some((id) => (target as HTMLElement).dataset.seen!.endsWith(id)),
                )
                .map((target) => ({
                    target,
                    isIntersecting: showing,
                    intersectionRatio: showing ? 1 : 0,
                    intersectionRect: { height: showing ? 50 : 0 },
                    rootBounds: { height: 800 },
                }));
            await act(async () => report(entries as unknown as IntersectionObserverEntry[], undefined as never));
            await h.wait(650);
        },
    };
});
afterEach(async () => {
    await h.close();
    Reflect.deleteProperty(window, "IntersectionObserver");
    jest.restoreAllMocks();
});
const seen = () => h.sent("POST", /seen$/);
const entry = (text: string) =>
    [...document.querySelectorAll<HTMLElement>(".mn_Google_point")].find((point) => point.textContent!.includes(text))!;
async function press(within: HTMLElement, label: string) {
    const target = [...within.querySelectorAll("button")].find(({ textContent }) => textContent === label);
    if (!target) throw new Error(`No ${label} in: ${within.textContent}`);
    await act(async () => target.click());
    await h.wait(5);
}
async function review(sample = {}) {
    await h.open({ version: 4, sent: 2, feedback: true, ...sample });
    await h.click("Review");
    await h.wait(20);
}

it("shows what the client said, and marks nothing seen until it was on screen", async () => {
    await review();
    expect(h.dialog()).toContain("Maya’s feedback");
    expect(document.querySelector(".mn_Google_point del")?.textContent).toBe("2 March");
    expect(document.querySelector(".mn_Google_point ins")?.textContent).toBe("9 March");
    // A browser first reports every point, also those below the edge of the window.
    await screen.show("all", false);
    expect(seen()).toHaveLength(0);
    await screen.show(["posters"]);
    expect(seen()).toHaveLength(1);
    expect(seen()[0].body).toMatchObject({ point_ids: ["posters"], mark_all: false, review_revision: 1 });
    expect(h.journal.state.shown).toBeNull();
    await screen.show("all");
    expect(seen()[1].body.point_ids).toEqual(["edit-delivery", "welcome"]);
    await h.wait(20);
    expect(h.journal.state.shown).toBe(1);
    expect(h.line()).toMatch(/^Your text .+, Maya’s copy .+$/);
});

it("marks nothing seen in a hidden page, or where the browser can't tell", async () => {
    await review();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    try {
        await screen.show("all");
        expect(seen()).toHaveLength(0);
    } finally {
        Reflect.deleteProperty(document, "visibilityState");
    }
});

it("marks everything seen on one tap, and sends the same request again after a lost answer", async () => {
    await review();
    h.loseAnswer = /seen$/;
    await h.click("Mark all as seen");
    await h.wait(5);
    expect(h.dialog()).toContain("Google sharing is temporarily unavailable. Try again.");
    await h.click("Mark all as seen");
    const [first, second] = seen();
    expect(first.body).toMatchObject({ mark_all: true });
    expect(second.body.mutation_key).toBe(first.body.mutation_key);
    await h.wait(20);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(h.loadInbox).toHaveBeenCalled();
});

it.each([
    ["on screen", () => screen.show(["posters"])],
    ["all at once", () => h.click("Mark all as seen")],
])("tells the journal about words that came after a lost receipt (%s)", async (_, look) => {
    await review();
    h.loseAnswer = /seen$/;
    await look();
    const { state } = h.journal;
    // The journal has that receipt. Then Maya changes the comment.
    state.points = state.points.map((point) =>
        point.id === "posters" ? { ...point, source_revision: "later", text: "And flyers?", state: "new" } : point,
    );
    Object.assign(state, { revision: 2, shown: null });
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 2 });
    await h.wait(20);
    expect(h.dialog()).toContain("And flyers?");
    await look();
    await h.wait(20);
    const [first, again, fresh] = seen().map(({ body }) => body);
    expect(again).toEqual(first);
    expect(fresh).toMatchObject({ review_revision: 2, mark_all: first.mark_all, point_ids: first.point_ids });
    expect(fresh.mutation_key).not.toBe(first.mutation_key);
    expect(state.points.find(({ id }) => id === "posters")!.state).toBe("seen");
});

it("shows outside words as plain text, whatever is in them", async () => {
    await h.open({ version: 4, sent: 2, feedback: true });
    const nasty = '<img src=x onerror="window.hacked=1"> [win](javascript:alert(1)) **bold** https://evil.example';
    Object.assign(h.journal.state.points[1], { author_label: nasty, quote: nasty, text: nasty });
    h.journal.state.points[2].author_label = "Maya\n\u202eevil\u2028name";
    Object.assign(h.journal.state.points[0], { quote: null, old_text: nasty, new_text: nasty });
    await h.click("Review");
    await h.wait(20);
    const list = document.querySelector(".mn_Google_points")!;
    expect(list.textContent!.split(nasty)).toHaveLength(6);
    expect(list.querySelectorAll("img, a, script")).toHaveLength(0);
    expect(entry("Love this part!").querySelector("bdi")!.textContent).toBe("Maya evil name");
    expect(list.querySelector("b, em, article strong strong")).toBeNull();
});

it("uses an edit and leaves another, building on the version it just made", async () => {
    await h.open({ version: 4, sent: 2, feedback: true });
    h.journal.state.points.push(
        h.journal.point("edit-price", 30, {
            kind: "edit",
            author_label: "Edited in Google Docs",
            old_text: "$600",
            new_text: "$650",
            can_use: true,
            thread_id: null,
        }),
    );
    await h.click("Review");
    await h.wait(20);
    h.loseAnswer = /use$/;
    await press(entry("9 March"), "Use it");
    await press(entry("9 March"), "Retry");
    const [lost, again] = h.sent("POST", /use$/);
    expect(lost.body).toEqual(again.body);
    expect(lost.body).toMatchObject({ base_version: 4, file_id: "g_1", review_revision: 1 });
});

it("shows a used edit at once, though reading Google takes long", async () => {
    await review();
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    h.before = async (method, path) => {
        if (method === "GET" && path.includes("/feedback")) await slow;
    };
    await press(entry("9 March"), "Use it");
    expect(entry("9 March").textContent).toContain("In your text");
    release();
    await h.wait(20);
    expect(entry("9 March").textContent).toContain("In your text");
});

it("hands an edit it can't apply to the agent", async () => {
    await review();
    h.before = (_, path) => (path.endsWith("/use") ? { status: 409, body: { error: "needs_agent" } } : undefined);
    await press(entry("9 March"), "Use it");
    expect(entry("9 March").textContent).toContain("Ask the agent to work this in");
    expect(entry("9 March").textContent).not.toContain("Use it");
    await press(entry("9 March"), "Leave it");
    expect(h.sent("POST", /leave$/)[0].body).not.toHaveProperty("base_version");
    expect(entry("9 March").textContent).toContain("Left out");
});

it("marks an edit that may hold suggested words, and offers no direct use of it", async () => {
    await review({ suggested: true });
    // Even one the journal wrongly called usable.
    h.journal.state.points[0] = { ...h.journal.state.points[0], can_use: true, source_revision: "again" };
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await h.wait(20);
    const edit = entry("9 March");
    expect(edit.textContent).toContain("May include suggested text");
    expect(edit.textContent).toContain("Ask the agent to work this in");
    expect(edit.textContent).not.toContain("Use it");
    expect(edit.textContent).toContain("Leave it");
    expect(entry("Love this part!").textContent).not.toContain("May include suggested text");
});

it("shows a change it has no words for, with the way to the Google Doc", async () => {
    await review({ suggested: true });
    const other = entry("Something changed");
    expect(other.textContent).toContain("Something changed that Matron can’t show. Open it in Google Docs.");
    expect(other.querySelector("a")!.getAttribute("href")).toBe("https://docs.google.com/document/d/1Bloom");
    expect(other.textContent).not.toContain("May include suggested text");
    expect(other.textContent).not.toContain("Use it");
    expect(other.textContent).not.toContain("Ask the agent");
    expect(other.textContent).toContain("Leave it");
});

it("says plainly that suggestions are still open, if a use is refused for them", async () => {
    await review();
    h.before = (_, path) =>
        path.endsWith("/use") ? { status: 409, body: { error: "suggestions_pending" } } : undefined;
    await press(entry("9 March"), "Use it");
    expect(h.dialog()).toContain("Someone’s suggestions are still open in Google. Accept or reject them there first.");
});

it("asks the agent with every open point, once", async () => {
    await review();
    await h.click("Ask agent to work these in");
    expect(h.sent("POST", /feedback\/review$/)[0].body).toMatchObject({
        base_version: 4,
        point_ids: ["edit-delivery", "posters", "welcome"],
    });
    await h.wait(20);
    const working = h.button("Agent is working these in…") as HTMLButtonElement;
    expect(working.disabled).toBe(true);
});

it("shows the exact reply and the account before posting it", async () => {
    await review();
    await press(entry("window posters"), "Reply");
    h.before = (_, path, { body }) => {
        const { reply } = (body ?? {}) as { reply?: { text: string } };
        if (!path.endsWith("/outward-preview") || !body || !reply) return;
        const answer = h.journal.answer("POST", path, body)!;
        return {
            status: 200,
            body: {
                ...(answer.body as object),
                messages: [{ kind: "reply", point_id: "posters", text: reply.text.replace("internal.example", "") }],
            },
        };
    };
    await h.type(".mn_Google_draft textarea", "Yes. See internal.example");
    expect((h.button("Send reply") as HTMLButtonElement).disabled).toBe(true);
    await h.wait(420);
    expect(h.sent("POST", /outward-preview$/)[0].body).toEqual({
        file_id: "g_1",
        version: null,
        review_revision: 1,
        replies: [],
        note: null,
        reply: { point_id: "posters", text: "Yes. See internal.example" },
    });
    expect(entry("window posters").textContent).toContain("Goes out as: Yes. See ");
    expect(plain(entry("window posters").textContent)).toContain(
        "Replies appear in Google Docs as Studio (hello@studio.example)",
    );
    await h.click("Send reply");
    expect(h.dialog()).toContain("Posting in Google Docs…");
    expect(h.sent("POST", /google\/reply$/)[0].body).toMatchObject({ point_id: "posters", file_id: "g_1" });
    await h.finish();
    await h.wait(20);
    expect(entry("window posters").textContent).toContain("Answered");
});

it("keeps a reply being written when the feedback is closed", async () => {
    await review();
    await press(entry("window posters"), "Reply");
    await h.type(".mn_Google_draft textarea", "Yes, they are");
    await h.click("Close");
    expect(document.activeElement?.textContent).toBe("Review");
    await h.click("Review");
    await h.wait(20);
    await press(entry("window posters"), "Reply");
    expect(document.querySelector<HTMLTextAreaElement>(".mn_Google_draft textarea")?.value).toBe("Yes, they are");
});

it("shows the prepared draft, keeps changes to its reply, and only then sends", async () => {
    await review({ version: 5, prepared: true, sent: 2 }).catch(async () => {
        await h.click("Send");
        await h.wait(20);
    });
    expect(h.dialog()).toContain("A new version is ready, with 2 of Maya’s 3 points");
    expect(entry("Love this part!").textContent).toContain("No change needed");
    expect(entry("window posters").textContent).toContain("In the new version");
    await h.click("See changes");
    expect(h.dialog()).toContain("“Photos + social posts” is now “Photos, social posts + window posters”.");
    h.loseAnswer = /PUT .*drafts/;
    await h.type(".mn_Google_draft textarea", "Yes, both posters.");
    expect((h.button("Send with 1 reply") as HTMLButtonElement).disabled).toBe(true);
    await h.wait(620);
    expect(entry("window posters").textContent).toContain("Not saved.");
    await press(entry("window posters"), "Retry");
    const [first, second] = h.sent("PUT", /drafts/);
    expect(second.body).toEqual(first.body);
    await h.click("Edit first");
    expect(h.readings).toEqual([false]);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Message");
});

it("drops an answer about an older batch", async () => {
    await review();
    const old = h.journal.answer("GET", "/docs/doc/google/feedback?file_id=g_1")!;
    h.journal.state.points = [h.journal.point("late", 1, { text: "One more thing" })];
    h.journal.state.revision = 3;
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 3 });
    await h.wait(20);
    expect(h.dialog()).toContain("One more thing");
    h.before = (method, path) => (method === "GET" && path.includes("/feedback") ? old : undefined);
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 3 });
    await h.wait(20);
    expect(h.dialog()).toContain("One more thing");
    expect(h.dialog()).not.toContain("window posters");
});

it("reads whole when the journal gives neither the changes nor the sentence around an edit", async () => {
    await h.open({ version: 5, sent: 2, feedback: true, prepared: true });
    delete h.journal.state.review!.changes;
    const [edit] = h.journal.state.points;
    h.journal.state.points = [{ ...edit, quote: null }, ...h.journal.state.points.slice(1)];
    await h.click("Send");
    await h.wait(30);
    expect(h.dialog()).toContain("A new version is ready, with 2 of Maya’s 3 points");
    expect(h.button("See changes")).toBeUndefined();
    expect(document.querySelector(".mn_Google_ready ul")).toBeNull();
    const card = entry("9 March");
    expect(card.querySelector("blockquote")).toBeNull();
    expect(card.querySelector("del")!.parentElement!.textContent).toBe("2 March 9 March");
});
