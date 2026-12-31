/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { googleJournal, type GoogleJournal, type GoogleSample } from "../../../fixtures/design/google-share";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import type { ChatDocs } from "../new/docs/context";
import * as ui from "../new/docs/entrances";
import { textTime } from "../new/docs/google-words";
import DocsPanel from "../new/docs/panel";
import type { ClientState, ServerFrame, Session } from "../types";

type Options = NonNullable<Parameters<JournalApi["request"]>[1]>;
type Answer = { status: number; body: unknown };

const title = "Spring launch proposal";
/** Words as they read, without the marks that keep a name from outside in its place. */
export const plain = (text?: string | null) => (text ?? "").replace(/[\u2068\u2069]/g, "");

/** The document panel over a journal that shares as a Google Doc. */
export function googleHarness() {
    const account: Session = {
        serverUrl: "https://journal.example",
        token: "fixture",
        deviceId: 1,
        userId: 2,
        username: "Alex",
    };
    const container = document.body.appendChild(document.createElement("div"));
    container.className = "mj_App";
    const root: Root = createRoot(container);
    const client = new MatronJournalClient();
    const internal = client as unknown as { state: ClientState; patch: (state: Partial<ClientState>) => void };
    internal.state = {
        ...client.getSnapshot(),
        session: account,
        connection: "online",
        docsShareEnabled: false,
        googleDocsEnabled: true,
        conversations: [{ id: "chat", title: "Bloom Bakery" }] as ClientState["conversations"],
    };
    const loadInbox = jest.spyOn(client, "loadInbox").mockResolvedValue(undefined);
    const h = {
        account,
        client,
        root,
        loadInbox,
        journal: undefined as unknown as GoogleJournal,
        /** Runs before the journal answers; throw to lose the request, return to answer for it. */
        before: undefined as
            ((method: string, path: string, options: Options) => Answer | void | Promise<Answer | void>) | undefined,
        /** Loses the answer after the journal took the request. */
        loseAnswer: undefined as RegExp | undefined,
        readings: [] as boolean[],
        /** When a version was written, as the screens say it. */
        day: (version: number) =>
            textTime(h.journal.state.history.find((entry) => entry.version === version)!.updated_at),
        patch: (state: Partial<ClientState>) => act(async () => internal.patch(state)),
        frame: (frame: ServerFrame) =>
            act(async () => {
                for (const listener of (client as unknown as { liveListeners: Set<{ frame(f: ServerFrame): void }> })
                    .liveListeners)
                    listener.frame(frame);
            }),
        async open(sample: Partial<GoogleSample> = {}) {
            const version = sample.version ?? 2;
            h.journal = googleJournal({ docId: "doc", title, now: Date.now(), version, ...sample });
            await h.render();
        },
        async render() {
            const { version } = h.journal.state;
            const doc = {
                id: "doc",
                title,
                home: { kind: "chat" as const, id: "chat" },
                version,
                updated_at: 1,
                updated_by: "agent" as const,
                bytes: 5,
            };
            const state = client.getSnapshot();
            const host = { current: container };
            const docs: ChatDocs = {
                ui,
                Panel: DocsPanel,
                account,
                shareClient: state.docsShareEnabled ? client : undefined,
                editClient: state.docsEditEnabled ? client : undefined,
                googleClient: state.googleDocsEnabled ? client : undefined,
                agent: "Claude",
                conversationId: "chat",
                source: {
                    listDocs: () => [doc],
                    getVersion: async () => ({ ...doc, markdown: "Hello" }),
                    subscribe: () => () => undefined,
                    remove: async () => undefined,
                    retry: () => undefined,
                },
                documents: [doc],
                selected: doc,
                reading: true,
                narrow: true,
                setReading: (reading) => void h.readings.push(reading),
                close() {},
                open() {},
            };
            await act(async () =>
                root.render(
                    <>
                        <textarea className="mj_ComposerInput_input" aria-label="Message" />
                        <DocsPanel docs={docs} narrow host={host} />
                    </>,
                ),
            );
            await h.wait(20);
        },
        wait: (ms = 0) =>
            act(async () => {
                await new Promise((resolve) => setTimeout(resolve, ms));
            }),
        /** Lets the journal finish what it was asked, and the page notice. */
        async finish() {
            h.journal.settle();
            await h.wait(1050);
        },
        button: (name: string | RegExp) =>
            [...document.querySelectorAll<HTMLButtonElement>("button, a[href]")].find((entry) => {
                const label = plain(entry.getAttribute("aria-label") ?? entry.textContent).trim();
                return typeof name === "string" ? label === name : name.test(label);
            }),
        async click(name: string | RegExp) {
            const target = h.button(name);
            if (!target) throw new Error(`No button ${name} in: ${document.body.textContent}`);
            await act(async () => {
                target.focus();
                target.click();
            });
            await h.wait(5);
        },
        /** A button in the open window, where the page behind it has one with the same words. */
        inDialog: (label: string) =>
            [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(
                ({ textContent }) => textContent === label,
            ),
        async press(label: string) {
            const target = h.inDialog(label);
            if (!target) throw new Error(`No button ${label} in: ${h.dialog()}`);
            await act(async () => target.click());
            await h.wait(5);
        },
        async type(field: string, text: string) {
            const target = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(field);
            if (!target) throw new Error(`No field ${field} in: ${document.body.textContent}`);
            const kind = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
            await act(async () => {
                Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(target, text);
                target.dispatchEvent(new Event("input", { bubbles: true }));
            });
        },
        text: () => plain(document.body.textContent),
        dialog: () => plain(document.querySelector("[role=dialog]")?.textContent),
        line: () => document.querySelector(".mn_Google_row [role=status]")?.textContent ?? undefined,
        /** The bodies sent to one address. */
        sent: (method: string, path: RegExp) =>
            h.journal.state.log.filter((entry) => entry.method === method && path.test(entry.path)),
        async close() {
            await act(async () => root.unmount());
            container.remove();
        },
    };
    jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (address, options = {}) => {
        const method = options.method ?? "GET";
        const answer =
            (await h.before?.(method, address, options)) ?? h.journal.answer(method, address, options.body ?? {});
        if (h.loseAnswer?.test(`${method} ${address}`)) {
            h.loseAnswer = undefined;
            throw new TypeError("Failed to fetch");
        }
        if (!answer) throw new JournalApiError("", 404, "not_found");
        if (answer.status >= 400) {
            const body = answer.body as { error: string };
            throw new JournalApiError("", answer.status, body.error, undefined, body as Record<string, unknown>);
        }
        const bytes = new TextEncoder().encode(JSON.stringify(answer.body));
        return { status: answer.status, headers: new Headers(), body: bytes.buffer as ArrayBuffer };
    });
    return h;
}
export type GoogleHarness = ReturnType<typeof googleHarness>;

export function googleTestSetup() {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
    sessionStorage.clear();
}
