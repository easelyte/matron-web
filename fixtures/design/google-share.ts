/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import type {
    GoogleDraft,
    GoogleFeedback,
    GoogleFile,
    GoogleKind,
    GoogleOp,
    GooglePoint,
    GoogleRole,
    GoogleVersion,
    OlderFile,
} from "../../src/journal/new/docs/google-api";

/* A journal that shares as a Google Doc, in memory. The design harness and the tests both talk to it. */

export const googleEmail = "maya@bloom.example";
const DAY = 86_400_000;

class Refusal extends Error {
    constructor(
        public status: number,
        public code: string,
        public extra: object = {},
    ) {
        super(code);
    }
}
export const refuse = (status: number, code: string, extra?: object): never => {
    throw new Refusal(status, code, extra);
};

export interface GoogleSample {
    docId: string;
    title: string;
    now: number;
    /** The draft in Matron now. */
    version: number;
    /** The version they have; none when nothing is shared yet. */
    sent?: number;
    agreed?: boolean;
    connected?: boolean;
    feedback?: boolean;
    /** The agent's v5 is ready, with a reply. */
    prepared?: boolean;
    people?: { email: string; role: GoogleRole }[];
    /** Called after each change, as the journal's live update would be. */
    changed?: () => void;
    /** Suggestions wait in Google: an edit may hold them, and another change can't be shown. */
    suggested?: boolean;
}

const studio = {
    id: "acct_1",
    email: "hello@studio.example",
    company: "Studio",
    state: "connected" as "connected" | "needs_sign_in",
    app_id: "studio",
};

type Body = Record<string, never> & { [key: string]: unknown };

export function googleJournal(sample: GoogleSample) {
    const { docId, now } = sample;
    const link = "https://docs.google.com/document/d/1Bloom";
    const at = (minutes: number) => now - minutes * 60_000;
    const point = (id: string, minutes: number, more: Partial<GooglePoint>): GooglePoint => ({
        id,
        kind: "comment",
        source_revision: "rev-" + id,
        author_label: "Maya",
        quote: null,
        text: "",
        old_text: null,
        new_text: null,
        occurred_at: at(minutes),
        state: "new",
        used_version: null,
        can_use: false,
        thread_id: id,
        ...more,
    });
    const s = {
        version: sample.version,
        title: sample.title,
        deleted: false,
        formats: ["doc"],
        apps: [{ id: "studio", company: "Studio" }],
        accounts: sample.connected === false ? [] : [{ ...studio }],
        unused: [] as { link: string }[],
        file: null as GoogleFile | null,
        /** Earlier Google Docs people can still open. */
        older: [] as OlderFile[],
        points: [] as GooglePoint[],
        drafts: [] as GoogleDraft[],
        review: null as GoogleFeedback["review"],
        // As the journal starts them: nothing said yet, and nothing looked at since the send.
        revision: 0,
        shown: null as number | null,
        newRound: false,
        checkError: null as string | null,
        /** They typed while the last version went out. */
        moved: false,
        checkedAt: at(1),
        removed: [] as object[],
        /** An older journal, which says neither what is unseen nor why a version can't be agreed. */
        plain: false,
        changes: undefined as string[] | undefined,
        ops: new Map<string, { op: GoogleOp; apply: () => void }>(),
        requests: new Map<string, unknown>(),
        /** What the next operation of a kind ends as, instead of succeeding. */
        endings: {} as Partial<Record<GoogleKind, Partial<GoogleOp> | "stay">>,
        history: [] as GoogleVersion[],
        cards: [] as object[],
        log: [] as { method: string; path: string; body: Body }[],
    };
    const days = [5, 2, 1, 0, 0];
    for (let version = sample.version; version > 0; version--)
        s.history.push({
            version,
            title: sample.title,
            updated_at: now - (days[version - 1] ?? 0) * DAY,
            updated_by: "agent",
            sent: [],
            agreed: [],
        });
    const row = (version: number) => s.history.find((entry) => entry.version === version);
    const pdf = () => ({
        file_id: "g_1",
        at: now,
        to: googleEmail,
        pdf_url: `/docs/${docId}/google/history/g_1/pdf`,
    });
    if (sample.sent) {
        const people = sample.people ?? [{ email: googleEmail, role: "commenter" as const }];
        s.file = {
            file_id: "g_1",
            format: "doc",
            account: { ...studio },
            link,
            people,
            anyone: people.length ? null : "reader",
            copied_version: sample.sent,
            state: sample.agreed ? "agreed" : "active",
            agreed_version: sample.agreed ? sample.sent : null,
            external_access: [],
        };
        for (const version of new Set([2, sample.sent]))
            row(version)?.sent.push({ file_id: "g_1", at: row(version)!.updated_at, to: googleEmail });
        if (sample.agreed) row(sample.sent)?.agreed.push(pdf());
    }
    if (sample.feedback) {
        s.points = [
            point("edit-delivery", 84, {
                kind: "edit",
                quote: "Delivery starts on 2 March.",
                old_text: "2 March",
                new_text: "9 March",
                text: "9 March",
                can_use: true,
                thread_id: null,
            }),
            point("posters", 81, {
                quote: "Launch · Photos + social posts",
                text: "Can the medium package include the window posters?",
            }),
            point("welcome", 78, {
                quote: "Let’s give your spring menu a warm welcome.",
                text: "Love this part!",
            }),
        ];
        s.revision = 1;
    }
    if (sample.suggested) {
        const edited = { kind: "edit" as const, author_label: "Edited in Google Docs", thread_id: null };
        s.points = s.points.map((entry) =>
            entry.kind === "edit" ? { ...entry, can_use: false, may_include_suggestions: true } : entry,
        );
        s.points.push(
            point("unshown", 75, {
                ...edited,
                text: "Something changed that Matron can’t show. Open it in Google Docs.",
                google_url: link,
            }),
        );
    }
    function prepare() {
        s.version = Math.max(s.version, 5);
        const ids = s.points.map(({ id }) => id);
        s.review = {
            id: "review-1",
            base_version: 4,
            prepared_version: s.version,
            point_ids: ids,
            used_ids: ids.slice(0, 2),
            state: "ready",
            changes: [
                "“Delivery starts on 2 March.” is now “Delivery starts on 9 March.”",
                "Packages: “Photos + social posts” is now “Photos, social posts + window posters”.",
            ],
        };
        s.points = s.points.map((entry, index) =>
            index < 2
                ? { ...entry, state: "used", used_version: s.version, can_use: false }
                : { ...entry, state: "left" },
        );
        s.drafts = [
            {
                id: "draft-1",
                point_id: "posters",
                text: "Yes, posters are included from the medium package.",
                revision: 1,
                state: "draft",
                prepared_version: s.version,
            },
        ];
        s.shown = s.revision;
    }
    if (sample.prepared) prepare();

    const changed = () => sample.changed?.();
    const live = () => s.points.filter(({ state }) => state === "new" || state === "seen");
    const counts = (points = live()) => ({
        comments: points.filter(({ kind }) => kind === "comment").length,
        suggestions: points.filter(({ kind }) => kind === "suggestion").length,
        edits: points.filter(({ kind }) => kind === "edit").length,
    });
    /** Why the version they have can't be agreed yet, the feedback nobody looked at apart. */
    const blocked = () => {
        if (s.file?.state !== "active") return null;
        if (s.checkError === "feedback_too_large") return s.checkError;
        if (s.moved) return "send_again_first";
        // An edit stays in the Google Doc until the next send, whatever the owner made of it.
        if (s.file.copied_version !== s.version || s.points.some(({ kind }) => kind === "edit")) return "changed_since";
        return s.points.some(({ kind }) => kind === "suggestion") ? "suggestions_pending" : null;
    };
    const pending = () => [...s.ops.values()].find(({ op }) => op.state === "queued" || op.state === "claimed");
    function enqueue(kind: GoogleKind, apply: () => Partial<NonNullable<GoogleOp["result"]>> | void, after?: string) {
        const op: GoogleOp = {
            op_id: `op_${s.ops.size + 1}`,
            after_op_id: after ?? null,
            kind,
            state: "queued",
            file_id: s.file?.file_id ?? null,
            error: null,
            result: null,
            authorize_url: null,
        };
        const entry = {
            op,
            apply: () => {
                const result = apply() ?? {};
                entry.op = {
                    ...entry.op,
                    // A new Google Doc is known by its id once it is made.
                    file_id: kind === "create_and_share" || kind === "new_copy" ? s.file!.file_id : entry.op.file_id,
                    state: "succeeded",
                    result: {
                        published: null,
                        not_added: [],
                        view_only_complete: null,
                        external_people: null,
                        posted_ids: [],
                        ...result,
                    },
                };
            },
        };
        s.ops.set(op.op_id, entry);
        return op;
    }
    /** One step of a queued change: taken, then finished. */
    function step(id: string) {
        const entry = s.ops.get(id);
        if (!entry) return refuse(404, "not_found");
        const { op } = entry;
        const ending = s.endings[op.kind];
        const waits = op.after_op_id && s.ops.get(op.after_op_id)?.op.state !== "succeeded";
        if (op.state === "queued" && !waits) entry.op = { ...op, state: "claimed" };
        else if (op.state === "claimed" && ending && ending !== "stay") {
            if (ending.state !== "failed" && ending.state !== "claimed") entry.apply();
            entry.op = { ...entry.op, ...ending } as GoogleOp;
            changed();
        } else if (op.state === "claimed" && !ending && !op.error) {
            entry.apply();
            changed();
        }
        return entry.op;
    }
    const settle = () => {
        for (let turn = 0; turn < 3; turn++) for (const id of s.ops.keys()) step(id);
    };

    function outgoing(body: Body) {
        const reply = body.reply as { point_id: string; text: string } | null;
        if (reply) return [{ kind: "reply", point_id: reply.point_id, text: reply.text.trim() }];
        const replies = (body.replies as { id: string; revision: number }[]).map(({ id, revision }) => {
            const draft = s.drafts.find((entry) => entry.id === id && entry.revision === revision);
            return draft ? { kind: "reply", point_id: draft.point_id, text: draft.text } : refuse(409, "changed_since");
        });
        return [...replies, ...(body.note ? [{ kind: "note", point_id: null, text: body.note as string }] : [])];
    }
    const sha = (body: Body) => JSON.stringify([body.version, body.review_revision, outgoing(body), s.removed]);
    const access = (body: Body) => ({
        people: body.people as GoogleFile["people"],
        anyone: body.anyone as GoogleRole | null,
    });
    const seenAll = () => {
        if (s.shown !== s.revision) refuse(409, "changed_since", { review_revision: s.revision });
    };

    function route(method: string, path: string, body: Body, query: URLSearchParams): unknown {
        const D = `/docs/${docId}/google`;
        const op = /^\/google\/ops\/([^/]+)(\/resolve)?$/.exec(path);
        if (op) {
            if (!op[2]) return { op: step(op[1]) };
            const entry = s.ops.get(op[1])!;
            if (body.outcome === "went_through") entry.apply();
            entry.op = {
                ...entry.op,
                state: body.outcome === "went_through" ? "partial" : "failed",
                error: { code: "outcome_unknown", retry_after_ms: null, email: null },
            };
            s.ops.delete(op[1]);
            changed();
            return { op: entry.op };
        }
        if (path === "/google/accounts") return { apps: s.apps, accounts: s.accounts, unused_files: s.unused };
        if (path === "/google/accounts/connect") {
            if (s.apps.length > 1 && !body.app_id) refuse(400, "invalid");
            const app = s.apps.find(({ id }) => id === (body.app_id ?? "studio"))!;
            return {
                op: enqueue("connect_account", () => {
                    s.accounts = [{ ...studio, app_id: app.id, company: app.company }];
                }),
            };
        }
        if (path === "/docs/google-feedback-cards") return { cards: s.cards, next_cursor: null };
        if (!path.startsWith(D)) return undefined;
        const rest = path.slice(D.length);
        if (rest === "" && method === "GET")
            return {
                version: s.deleted ? null : s.version,
                formats: s.formats,
                file: s.file,
                older_files: s.older,
                review_revision: s.file && s.revision,
                shown_revision: s.file && s.shown,
                counts: counts(),
                ...(!s.plain && {
                    unseen: counts(s.points.filter(({ state }) => state === "new")),
                    agree_blocked: blocked(),
                }),
                checked_at: s.file && s.checkedAt,
                check_error: s.checkError,
                changed_while_sending: s.moved,
                new_round: s.newRound,
                op: pending()?.op ?? null,
            };
        if (rest === "/history") return { versions: s.history };
        if (rest === "" && method === "DELETE")
            return {
                op: enqueue("stop", () => {
                    if (body.file_id !== s.file?.file_id) {
                        s.older = s.older.filter((entry) => entry.file_id !== body.file_id);
                        return { external_people: 0 };
                    }
                    s.file = { ...s.file!, state: "stopped", people: [], anyone: null };
                    s.cards = [];
                    return { external_people: 0 };
                }),
            };
        if (rest === "" || rest === "/copy") {
            if (pending()) refuse(409, "busy");
            if (s.file?.state === "active") refuse(409, "already_shared");
            if (body.version !== s.version) refuse(409, "stale_version", { current_version: s.version });
            return {
                op: enqueue(rest ? "new_copy" : "create_and_share", () => {
                    const id = `g_${Number(s.file?.file_id.slice(2) ?? 0) + 1}`;
                    s.file = {
                        file_id: id,
                        format: "doc",
                        account: s.accounts[0],
                        link: rest ? `https://docs.google.com/document/d/v${s.version}Bloom` : link,
                        ...access(body),
                        copied_version: s.version,
                        state: "active",
                        agreed_version: null,
                        external_access: [],
                    };
                    s.newRound = false;
                    s.points = [];
                    s.revision = 0;
                    s.shown = null;
                    row(s.version)?.sent.push({ file_id: id, at: now, to: s.file.people[0]?.email ?? "Google Doc" });
                    return { published: true };
                }),
            };
        }
        if (!s.file) return refuse(404, "not_found");
        if (rest === "/access") {
            const shown = body.shown as ReturnType<typeof access> | undefined;
            if (!shown) refuse(400, "invalid");
            if (JSON.stringify(shown) !== JSON.stringify({ people: s.file.people, anyone: s.file.anyone }))
                refuse(409, "changed_since");
            return {
                op: enqueue("set_access", () => {
                    s.file = { ...s.file!, ...access(body) };
                }),
            };
        }
        if (rest === "/outward-preview") {
            if (body.version !== null && body.version !== s.version) refuse(409, "stale_version");
            return {
                preview_sha256: sha(body),
                account: { id: studio.id, company: studio.company, email: studio.email },
                messages: outgoing(body),
                removed_edits: body.reply ? [] : s.removed,
                ...(s.changes && !body.reply && { changes: s.changes }),
            };
        }
        if (rest === "/send") {
            seenAll();
            if (body.preview_sha256 !== sha(body)) refuse(409, "changed_since", { review_revision: s.revision });
            const version = body.version as number;
            const ops = [
                enqueue("send_version", () => {
                    s.file = { ...s.file!, copied_version: version };
                    s.points = s.points.filter(({ kind }) => kind !== "edit");
                    s.shown = null;
                    s.moved = false;
                    if (s.review) s.review = { ...s.review, state: "sent" };
                    row(version)?.sent.push({ file_id: s.file.file_id, at: now, to: googleEmail });
                    return { published: true };
                }),
            ];
            for (const { point_id } of outgoing(body))
                ops.push(
                    enqueue(
                        "reply",
                        () => {
                            s.points = s.points.map((entry) =>
                                entry.id === point_id ? { ...entry, state: "answered" } : entry,
                            );
                            s.drafts = s.drafts.map((entry) =>
                                entry.point_id === point_id ? { ...entry, state: "sent" } : entry,
                            );
                            return { posted_ids: ["posted"] };
                        },
                        ops[ops.length - 1].op_id,
                    ),
                );
            return { ops };
        }
        if (rest === "/reply")
            return {
                op: enqueue("reply", () => {
                    s.points = s.points.map((entry) =>
                        entry.id === (body.point_id as string) ? { ...entry, state: "answered" } : entry,
                    );
                    return { posted_ids: ["posted"] };
                }),
            };
        if (rest === "/agree") {
            seenAll();
            const code = blocked();
            if (code) refuse(409, code);
            return {
                op: enqueue("agree", () => {
                    s.file = { ...s.file!, state: "agreed", agreed_version: s.file!.copied_version };
                    row(s.file.copied_version)?.agreed.push(pdf());
                    return { view_only_complete: true };
                }),
            };
        }
        if (rest === "/new-draft") {
            if (s.file.state === "active") refuse(409, "stop_first");
            s.newRound = true;
            changed();
            return { new_round: true };
        }
        if (rest === "/feedback" && method === "GET") {
            if (query.get("file_id") !== s.file.file_id) refuse(404, "not_found");
            return {
                file_id: s.file.file_id,
                review_revision: s.revision,
                shown_revision: s.shown,
                points: s.points,
                check_error: s.checkError,
                changed_while_sending: s.moved,
                review: s.review && {
                    ...s.review,
                    state:
                        s.review.state === "ready" && s.review.prepared_version !== s.version
                            ? "stale"
                            : s.review.state,
                },
                drafts: s.drafts,
            } satisfies GoogleFeedback;
        }
        if (rest.startsWith("/drafts/")) {
            const id = rest.slice("/drafts/".length);
            const draft = s.drafts.find((entry) => entry.id === id);
            if (!draft || draft.revision !== body.revision) return refuse(409, "changed_since");
            const text = body.text as string;
            const next: GoogleDraft = {
                ...draft,
                text,
                revision: draft.revision + 1,
                state: text.trim() ? "draft" : "discarded",
            };
            s.drafts = s.drafts.map((entry) => (entry === draft ? next : entry)).filter((d) => d.state !== "discarded");
            return { draft: next };
        }
        if (body.review_revision !== s.revision) refuse(409, "changed_since", { review_revision: s.revision });
        if (rest === "/feedback/seen") {
            const ids = body.mark_all ? s.points.map(({ id }) => id) : (body.point_ids as string[]);
            s.points = s.points.map((entry) =>
                ids.includes(entry.id) && entry.state === "new" ? { ...entry, state: "seen" } : entry,
            );
            if (!s.points.some(({ state }) => state === "new")) {
                s.shown = s.revision;
                s.cards = [];
            }
            changed();
            return { shown_revision: s.shown, seen_revision: 1 };
        }
        if (rest === "/feedback/review") {
            s.review = {
                id: "review-1",
                base_version: s.version,
                prepared_version: null,
                point_ids: body.point_ids as string[],
                used_ids: [],
                state: "requested",
            };
            changed();
            return { review_id: "review-1" };
        }
        const decided = /^\/feedback\/([^/]+)\/(use|leave)$/.exec(rest);
        if (decided) {
            const use = decided[2] === "use";
            if (use && body.base_version !== s.version) refuse(409, "needs_agent");
            if (use) s.version++;
            s.points = s.points.map((entry) =>
                entry.id === decided[1]
                    ? {
                          ...entry,
                          state: use ? "used" : "left",
                          used_version: use ? s.version : null,
                          can_use: false,
                      }
                    : entry,
            );
            changed();
            return { point: s.points.find(({ id }) => id === decided[1]), doc: { id: docId, version: s.version } };
        }
        return refuse(404, "not_found");
    }

    return {
        state: s,
        prepare,
        settle,
        point,
        /** Undefined when the address isn't about Google. */
        answer(method: string, address: string, body: object = {}): { status: number; body: unknown } | undefined {
            const { pathname, searchParams } = new URL(address, "https://journal.example");
            const sent = body as Body;
            const key = (sent.request_id ?? sent.mutation_key) as string | undefined;
            const google = pathname.startsWith("/google/") || /^\/docs\/([^/]+\/google|google-)/.test(pathname);
            if (!google) return undefined;
            s.log.push({ method, path: pathname, body: sent });
            // The same tap again gets the same answer.
            if (key && s.requests.has(key)) return { status: 202, body: s.requests.get(key) };
            try {
                const value = route(method, pathname, sent, searchParams);
                if (value === undefined) return { status: 404, body: { error: "not_found" } };
                if (key) s.requests.set(key, value);
                return { status: 200, body: structuredClone(value) };
            } catch (error) {
                if (!(error instanceof Refusal)) throw error;
                return { status: error.status, body: { error: error.code, ...error.extra } };
            }
        },
    };
}
export type GoogleJournal = ReturnType<typeof googleJournal>;
