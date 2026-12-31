/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Settings → People chats against made-up journal answers: the `people_chat` setting with
 * `people_chat_with` beside it, behind the `people_chat_settings` feature.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApi } from "../api";
import { MatronJournalClient } from "../client";
import { MatronApp } from "../components";
import { reloadLooks } from "../look";
import { peopleChatNames } from "../new/settings/PeopleChatSafety";
import { resetSettingsGroup } from "../new/settings/SettingsLayout";
import type { ClientState, PeopleChatMix, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = { serverUrl: "https://chat.example", token: "t", deviceId: 1, userId: 2, username: "sam" };
const OPEN: PeopleChatMix = { own: "anything", theirs: "files", posts: "itself" };
const CAREFUL: PeopleChatMix = { own: "asks", theirs: "files", posts: "itself" };

const answer = (mix: unknown = null, names: unknown = ["Priya"]): Record<string, unknown> => ({
    notices: true,
    people_chat: mix,
    people_chat_with: names,
});

type Internal = {
    state: ClientState;
    api: Record<string, unknown>;
    handleReady(hello: unknown): Promise<void>;
    handleFrame(frame: unknown): Promise<void>;
};

it("names who the level is for: one, two, more, nobody", () => {
    expect(peopleChatNames(["Priya"])).toBe("Priya");
    expect(peopleChatNames(["Priya", "Sam"])).toBe("Priya and Sam");
    expect(peopleChatNames(["Priya", "Sam", "Ana"])).toBe("Priya and 2 others");
    expect(peopleChatNames([])).toBeUndefined();
});

describe("Settings → People chats", () => {
    let root: Root;
    let container: HTMLDivElement;
    let client: MatronJournalClient;
    let journal: Record<string, unknown>;
    let patchSettings: jest.Mock;

    const internal = (): Internal => client as unknown as Internal;
    const q = <T extends Element = HTMLElement>(selector: string): T | null => container.querySelector<T>(selector);
    const nav = (): HTMLButtonElement | null => q('.mn_SetNav_item[data-group="peopleChats"]');
    const group = (): HTMLElement => q('.mn_SetGroup[data-group="peopleChats"]')!;
    const radio = (value: string): HTMLInputElement =>
        q<HTMLInputElement>(`input[data-setting="people-chat-level"][value="${value}"]`)!;
    const checked = (): string | undefined =>
        q<HTMLInputElement>('input[data-setting="people-chat-level"]:checked')?.value;
    const adjust = (): HTMLButtonElement => q<HTMLButtonElement>('[data-setting="people-chat-adjust"]')!;
    const select = (key: keyof PeopleChatMix): HTMLSelectElement =>
        q<HTMLSelectElement>(`select[data-setting="people-chat-${key}"]`)!;
    const choose = async (element: HTMLSelectElement, value: string): Promise<void> => {
        await act(async () => {
            const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
            set.call(element, value);
            element.dispatchEvent(new Event("change", { bubbles: true }));
        });
    };

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
        Object.defineProperty(window, "matchMedia", {
            configurable: true,
            value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
        });
    });

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem("matron-look.settings", "new");
        reloadLooks({ fresh: true });
        resetSettingsGroup();
        jest.spyOn(JournalApi.prototype, "coordinator").mockResolvedValue({ convo_id: null });
        client = new MatronJournalClient();
        internal().state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            session: SESSION,
            conversations: [],
            events: [],
            pendingMessages: [],
            connection: "online",
        };
        journal = answer();
        patchSettings = jest.fn(async (change) => (journal = { ...journal, ...change }));
        internal().api = { settings: jest.fn(async () => journal) };
        jest.spyOn(JournalApi.prototype, "patchSettings").mockImplementation(patchSettings);
        Object.assign(client, {
            listDevices: jest.fn().mockResolvedValue([]),
            isAdmin: jest.fn().mockResolvedValue(false),
        });
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        localStorage.clear();
        reloadLooks({ fresh: true });
        jest.restoreAllMocks();
    });

    const hello = async (features: Record<string, unknown> = { people_chat_settings: 1 }): Promise<void> => {
        // Only what hello_ok says about features and settings; the rest of a welcome is not set up here.
        await act(async () => {
            await internal()
                .handleReady({ kind: "control", op: "hello_ok", features, settings: journal })
                .catch(() => undefined);
        });
    };

    async function openSettings(features?: Record<string, unknown>): Promise<void> {
        await act(async () => root.render(<MatronApp client={client} />));
        await hello(features);
        await act(async () => q<HTMLButtonElement>(".mj_NavRail_settings")!.click());
    }

    async function openPage(): Promise<void> {
        await openSettings();
        await act(async () => nav()!.click());
    }

    it("is not there without the feature, whatever the settings say", async () => {
        await openSettings({});
        expect(nav()).toBeNull();
    });

    it("is not there on a journal that sends the feature but no value", async () => {
        journal = { notices: true };
        await openSettings();
        expect(nav()).toBeNull();
    });

    it("shows Open when nothing is stored, and who it is for", async () => {
        await openPage();
        expect(checked()).toBe("open");
        expect(group().textContent).toContain("For chats with Priya. With anyone else, it's always Strict.");
        expect(radio("custom")).toBeNull();
    });

    it("reads an unreadable or half value as Strict", async () => {
        journal = answer({ own: "anything" });
        await openPage();
        expect(checked()).toBe("strict");
    });

    it("saves a level at once, all three keys together", async () => {
        await openPage();
        await act(async () => radio("careful").click());
        expect(patchSettings).toHaveBeenCalledWith({ people_chat: CAREFUL });
        expect(checked()).toBe("careful");
    });

    it("says what an approved request of the other person can reach, and nothing more", async () => {
        await openPage();
        await act(async () => adjust().click());
        expect(select("theirs").closest(".mj_SettingsSheet_row")!.textContent).toContain(
            "Reads this chat's files, writes none. Changes documents you both have here, or creates one.",
        );
    });

    it("says what Ask first asks before", async () => {
        await openPage();
        await act(async () => radio("careful").click());
        await act(async () => adjust().click());
        expect(select("own").closest(".mj_SettingsSheet_row")!.textContent).toContain(
            "Asks before a command, the web, a file outside this chat's folder, or passing work to another session.",
        );
    });

    it("saves one row and reads Custom", async () => {
        await openPage();
        await act(async () => adjust().click());
        await choose(select("posts"), "ok");
        expect(patchSettings).toHaveBeenLastCalledWith({ people_chat: { ...OPEN, posts: "ok" } });
        expect(checked()).toBe("custom");
        await choose(select("posts"), "itself");
        expect(checked()).toBe("open");
    });

    it("goes back to the old choice with the error line when saving fails", async () => {
        patchSettings.mockRejectedValueOnce(new Error("The journal is not answering."));
        await openPage();
        await act(async () => radio("strict").click());
        await pause();
        expect(checked()).toBe("open");
        expect(group().querySelector('[role="alert"]')?.textContent).toBe("The journal is not answering.");
        await act(async () => radio("careful").click());
        expect(group().querySelector('[role="alert"]')).toBeNull();
    });

    it("says the choice waits for an update of the computer, only as long as the journal does", async () => {
        journal = { ...answer(CAREFUL), people_chat_needs_update: true };
        await openPage();
        const line = "Strict until your computer is updated.";
        expect(group().textContent).toContain(line);
        // What was chosen stays chosen.
        expect(checked()).toBe("careful");
        const settings = answer(CAREFUL);
        await act(async () => internal().handleFrame({ kind: "control", op: "settings", settings }));
        expect(group().textContent).not.toContain(line);
        const waiting = { ...settings, people_chat_needs_update: true };
        await act(async () => internal().handleFrame({ kind: "control", op: "settings", settings: waiting }));
        expect(group().textContent).toContain(line);
    });

    /** Each PATCH waits to be answered or refused by the test. */
    const held = (): { answer: (body?: object) => Promise<void>; refuse: () => Promise<void> }[] => {
        const sent: ReturnType<typeof held> = [];
        patchSettings.mockImplementation(
            () =>
                new Promise((resolve, reject) =>
                    sent.push({
                        answer: (body) => act(async () => resolve(body ?? journal)),
                        refuse: () => act(async () => reject(new Error("The journal is not answering."))),
                    }),
                ),
        );
        return sent;
    };
    /** Longer than a pick of "never" waits. */
    const pause = (ms = 600): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
    const open_ = (group: string): Promise<void> =>
        act(async () => q<HTMLButtonElement>(`.mn_SetNav_item[data-group="${group}"]`)!.click());
    const away = (): Promise<void> => open_("account");
    const back = (): Promise<void> => open_("peopleChats");
    const frame = (settings: object): Promise<void> =>
        act(async () => internal().handleFrame({ kind: "control", op: "settings", settings }));
    const alert = (): string | undefined => group().querySelector('[role="alert"]')?.textContent ?? undefined;
    const sentMixes = (): unknown[] => patchSettings.mock.calls.map(([change]) => change.people_chat);
    const FILES_ONLY_ASKS: PeopleChatMix = { own: "files", theirs: "files", posts: "itself" };

    it("says that a save failed also when the page was left meanwhile", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        await away();
        await sent[0].refuse();
        await back();
        expect(checked()).toBe("open");
        expect(alert()).toBe("The journal is not answering.");
    });

    it("shows the pick still being saved, and keeps one queue, after the page was left", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        await away();
        await back();
        expect(checked()).toBe("careful");
        await act(async () => radio("open").click());
        expect(patchSettings).toHaveBeenCalledTimes(1);
        await sent[0].answer();
        expect(sentMixes()).toEqual([CAREFUL, OPEN]);
        expect(checked()).toBe("open");
    });

    it("keeps another device's newer choice that arrived before the answer", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        await frame(answer(OPEN));
        await sent[0].answer();
        expect(checked()).toBe("open");
    });

    it("asks the journal what it holds after a failed save", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        // It took the change, and only the answer was lost.
        journal = answer(CAREFUL);
        await sent[0].refuse();
        expect(checked()).toBe("careful");
        expect(alert()).toBe("The journal is not answering.");
    });

    it("goes back to the last saved choice, not the one before it, when the next save fails", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        await sent[0].answer();
        (internal().api.settings as jest.Mock).mockRejectedValue(new Error("offline"));
        await act(async () => adjust().click());
        await choose(select("own"), "files");
        await sent[1].refuse();
        expect(checked()).toBe("careful");
    });

    it("says from the answer itself that the choice waits for an update", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        await sent[0].answer({ ...answer(CAREFUL), people_chat_needs_update: true });
        expect(group().textContent).toContain("Strict until your computer is updated.");
    });

    it("sends only the last of the picks made while one is on its way", async () => {
        const sent = held();
        await openPage();
        await act(async () => radio("careful").click());
        await act(async () => adjust().click());
        await choose(select("own"), "files");
        await choose(select("own"), "anything");
        await sent[0].answer();
        expect(sentMixes()).toEqual([CAREFUL, OPEN]);
    });

    it("does not send a never that another pick replaces at once, as arrow keys do", async () => {
        journal = answer(FILES_ONLY_ASKS);
        await openPage();
        expect(checked()).toBe("custom");
        await act(async () => radio("strict").click());
        expect(checked()).toBe("strict");
        await pause(100);
        await act(async () => radio("careful").click());
        await pause();
        expect(sentMixes()).toEqual([CAREFUL]);
    });

    it("sends a never a moment later, also when the page is left at once", async () => {
        await openPage();
        await act(async () => radio("strict").click());
        expect(patchSettings).not.toHaveBeenCalled();
        await away();
        await pause();
        expect(sentMixes()).toEqual([{ own: "files", theirs: "never", posts: "ok" }]);
    });

    it("says nobody is covered only for an empty list, not for none at all", async () => {
        journal = { notices: true, people_chat: null };
        await openPage();
        expect(group().textContent).not.toContain("Nobody you chat with");
        expect(group().textContent).toContain(
            "For chats with people on a server you trust. With anyone else, it's always Strict.",
        );
        expect(checked()).toBe("open");
    });

    it("follows a change made on another device", async () => {
        await openPage();
        await act(async () =>
            internal().handleFrame({
                kind: "control",
                op: "settings",
                settings: answer({ own: "files", theirs: "never", posts: "ok" }, ["Priya", "Ana"]),
            }),
        );
        expect(checked()).toBe("strict");
        expect(group().textContent).toContain("For chats with Priya and Ana.");
    });

    const nobody = "Nobody you chat with is on a server you trust yet, so every chat is Strict.";
    const onlyTheSentence = (): void => {
        expect(group().querySelector(".mj_SettingsSheet_group")!.textContent).toBe(`People chats${nobody}`);
        expect(group().querySelector("input, select, button")).toBeNull();
    };

    it("says only that every chat is strict when nobody is covered", async () => {
        journal = answer(CAREFUL, []);
        await openPage();
        onlyTheSentence();
    });

    it("takes the options away when the last covered contact goes while they are open", async () => {
        await openPage();
        await act(async () => adjust().click());
        await act(async () => internal().handleFrame({ kind: "control", op: "settings", settings: answer(OPEN, []) }));
        onlyTheSentence();
    });
});
