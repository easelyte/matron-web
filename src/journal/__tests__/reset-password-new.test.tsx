/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { MatronApp } from "../components";
import { prefetchSignIn } from "../deferred-ui";
import { lookStorageKey, reloadLooks } from "../look";
import { PASSWORD_RESET_DONE, RESET_LINK_INVALID, resetTakenLinkForTests } from "../PasswordReset";
import type { ClientState, MatronConfig } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

function signedOutClient(config: MatronConfig = { journal_server_url: "https://chat.example.com" }) {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), phase: "signed-out", config };
    return client;
}

function type(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

let root: Root;
let container: HTMLDivElement;

const $ = <T extends Element = HTMLElement>(selector: string): T | null => container.querySelector<T>(selector);
const button = (text: string): HTMLButtonElement =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

/** Lets the lazy chunks (dynamic imports) resolve and mount. */
async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
}

async function render(client: MatronJournalClient): Promise<void> {
    await act(async () => root.render(<MatronApp client={client} />));
    await settle();
}

async function fill(next: string, confirm: string): Promise<void> {
    await act(async () => type($<HTMLInputElement>("#mj_ResetPassword_new")!, next));
    await act(async () => type($<HTMLInputElement>("#mj_ResetPassword_confirm")!, confirm));
}

async function submitForm(): Promise<void> {
    await act(async () => {
        $("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
}

function useNewLook(): void {
    localStorage.setItem(lookStorageKey("signin"), "new");
    reloadLooks({ fresh: true });
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
    Object.defineProperty(globalThis, "TextDecoder", { value: NodeTextDecoder, configurable: true });
});

beforeEach(() => {
    localStorage.clear();
    resetTakenLinkForTests();
    window.history.replaceState(null, "", "/app/reset-password#token=tok-1");
    reloadLooks({ fresh: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    window.history.replaceState(null, "", "/app/");
    reloadLooks({ fresh: true });
    jest.restoreAllMocks();
});

describe("reset-password page", () => {
    // First in the file: the page's own chunk has not been fetched yet.
    it("shows the new card's frame, with its title and a Loading… status, while the page's code loads", async () => {
        useNewLook();
        act(() => root.render(<MatronApp client={signedOutClient()} />));
        const frame = $(".mn_SignInPage");
        expect(frame?.getAttribute("data-look")).toBe("new");
        expect(frame?.querySelector(".mn_SignIn_card h1")?.textContent).toBe("Reset your password");
        expect(frame?.querySelector("[role=status]")?.textContent).toBe("Loading…");
        await settle();
        expect($("#mj_ResetPassword_new")).not.toBeNull();
    });

    it("renders the current look by default", async () => {
        await render(signedOutClient());
        expect($(".mj_Login[data-reset-password=form] h1")?.textContent).toBe("Reset your password");
        expect($(".mn_SignIn_card")).toBeNull();
        expect($("[data-look=new]")).toBeNull();
    });

    describe("in the new look", () => {
        beforeEach(useNewLook);

        it("shows the form inside the new card", async () => {
            await render(signedOutClient());
            const card = $(".mn_SignInPage .mn_SignIn_card");
            expect(card?.querySelector("h1")?.textContent).toBe("Reset your password");
            expect(
                card?.querySelector(".mn_SignIn_step [data-reset-password=form] #mj_ResetPassword_new"),
            ).not.toBeNull();
            expect($(".mj_Login_column")).toBeNull();
            // No sign-in form or server note: the page has its own fields.
            expect($("#mj_LoginForm_username")).toBeNull();
            expect($(".mn_SignIn_note")).toBeNull();
            expect(document.activeElement).toBe($("#mj_ResetPassword_new"));
        });

        it("checks the passwords, resets with the link's token, and goes on to sign in", async () => {
            const client = signedOutClient();
            const reset = jest.spyOn(client, "resetPassword").mockResolvedValue(undefined);
            await render(client);
            expect($<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(true);

            await fill("short", "short");
            await submitForm();
            expect($(".mn_SignIn_card [role=alert]")?.textContent).toBe("Use at least 8 characters.");
            expect(reset).not.toHaveBeenCalled();

            await fill("new-secret", "new-secret");
            await submitForm();
            expect(reset).toHaveBeenCalledWith("https://chat.example.com", "tok-1", "new-secret");
            expect($(".mn_SignIn_card [data-reset-password=done] [role=status]")?.textContent).toBe(
                PASSWORD_RESET_DONE,
            );
            expect($(".mn_SignIn_message[role=status] svg")).not.toBeNull();
            await act(async () => button("Sign in").click());
            await settle();
            expect(window.location.pathname).toBe("/app/");
            expect($(".mn_SignIn_form #mj_LoginForm_password")).not.toBeNull();
        });

        it("shows a server error inside the card", async () => {
            const client = signedOutClient();
            jest.spyOn(client, "resetPassword").mockRejectedValue(new JournalApiError("x", 400, "weak_password"));
            await render(client);
            await fill("new-secret", "new-secret");
            await submitForm();
            expect($(".mn_SignIn_card [role=alert]")?.textContent).toBe("Use at least 8 characters.");
            expect($("[data-reset-password=form]")).not.toBeNull();
        });

        it("says a spent link has expired and leads to Forgot password?", async () => {
            const client = signedOutClient();
            jest.spyOn(client, "resetPassword").mockRejectedValue(new JournalApiError("x", 400, "invalid_token"));
            jest.spyOn(client, "forgotPasswordEnabled").mockResolvedValue(true);
            await render(client);
            await fill("new-secret", "new-secret");
            await submitForm();
            expect($(".mn_SignIn_card [data-reset-password=invalid] [role=alert]")?.textContent).toBe(
                RESET_LINK_INVALID,
            );
            expect($(".mn_SignIn_message[role=alert] svg")).not.toBeNull();
            await act(async () => button("Forgot password?").click());
            await settle();
            expect($(".mn_SignIn_step #mj_LoginForm_identifier")).not.toBeNull();
        });

        it("does not take focus from a field that has it", async () => {
            const outside = document.createElement("input");
            document.body.append(outside);
            outside.focus();
            await render(signedOutClient());
            expect($("#mj_ResetPassword_new")).not.toBeNull();
            expect(document.activeElement).toBe(outside);
            outside.remove();
        });
    });

    describe("prefetch at start-up", () => {
        const signIn = (): void =>
            localStorage.setItem(
                "matron_journal_session_v1",
                JSON.stringify({
                    serverUrl: "https://chat.example.com",
                    token: "t",
                    deviceId: 1,
                    userId: 2,
                    username: "alice",
                }),
            );

        it("starts on the reset page in the new look, signed in too", () => {
            useNewLook();
            signIn();
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(true);
            expect(preload).toHaveBeenCalledTimes(1);
        });

        it("does not start signed in on any other page", () => {
            useNewLook();
            signIn();
            window.history.replaceState(null, "", "/app/");
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(false);
        });

        it("does not start in the current look", () => {
            const preload = jest.fn().mockResolvedValue(undefined);
            expect(prefetchSignIn(preload)).toBe(false);
        });
    });
});
