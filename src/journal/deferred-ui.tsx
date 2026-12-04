/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The sheets and panes that load in their own chunk (see lazy.tsx), each with the frame it shows
 * if it is opened before its chunk has arrived. Import them from here, never from their modules,
 * or the code lands back in the initial bundle.
 */

import React, { useEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

import { CloseIcon } from "./icons";
import { deferred } from "./lazy";
import { getLook } from "./look";
import { chatOverlayQuery } from "./new/shell/shell-layout";
import { ShellHistoryArrows } from "./new/shell/HistoryArrows";

type SettingsSheetProps = ComponentProps<typeof import("./SettingsSheet").SettingsSheet>;
type AcceptInviteSheetProps = ComponentProps<typeof import("./PeopleSettings").AcceptInviteSheet>;
type MintedInviteSheetProps = ComponentProps<typeof import("./PeopleSettings").MintedInviteSheet>;
type InviteAskSectionProps = ComponentProps<typeof import("./invite-ask").InviteAskSection>;
type CoordinatorChooserProps = ComponentProps<typeof import("./CoordinatorSheets").CoordinatorChooserSheet>;
type RoutinesSheetProps = ComponentProps<typeof import("./CoordinatorSheets").RoutinesSheet>;
type ChatTasksPaneProps = ComponentProps<typeof import("./tracker/ChatTasksPane").ChatTasksPane>;
type TrackerPaneProps = ComponentProps<typeof import("./tracker/TrackerPane").TrackerPane>;
type OpsPaneProps = ComponentProps<typeof import("./ops/OpsPane").OpsPane>;
type TwoFactorSignInProps = ComponentProps<typeof import("./TwoFactor").TwoFactorSignIn>;
type ForgotPasswordFormProps = ComponentProps<typeof import("./PasswordReset").ForgotPasswordForm>;
type ResetPasswordPageProps = ComponentProps<typeof import("./PasswordReset").ResetPasswordPage>;
type NewSessionSheetNewProps = ComponentProps<typeof import("./new/newsession/NewSessionSheetNew").NewSessionSheetNew>;
type ShortcutSheetProps = ComponentProps<typeof import("./new/shell/ShortcutSheet").ShortcutSheet>;
type SearchMountProps = ComponentProps<typeof import("./new/search/SearchMount").SearchMount>;
type SignInScreenProps = ComponentProps<typeof import("./new/signin/SignInScreen").SignInScreen>;
type WelcomeScreenProps = ComponentProps<typeof import("./new/signin/SignInScreen").WelcomeScreen>;

const LOAD_FAILED = "Couldn't load this. Check your connection and try again.";

/**
 * While a frame covers the page: Escape closes it, as on the real sheet or pane, and Tab is held,
 * so focus stays on the opener rather than moving to the page behind. The frame takes no focus
 * itself: the real component remembers the element focused when it mounts, to return to on close,
 * and that must still be the opener.
 */
function useModalKeys(onClose: () => void, active = true): void {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useEffect(() => {
        if (!active) return;
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key === "Tab") {
                event.preventDefault();
            } else if (event.key === "Escape") {
                event.preventDefault();
                onCloseRef.current();
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [active]);
}

/** An empty modal sheet in the given classes. */
export function SheetFrame({
    scrimClassName,
    sheetClassName,
    label,
    failed,
    onClose,
}: {
    scrimClassName: string;
    sheetClassName: string;
    label: string;
    failed: boolean;
    onClose: () => void;
}): React.ReactElement {
    useModalKeys(onClose);
    return createPortal(
        <div
            className={scrimClassName}
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div className={sheetClassName} role="dialog" aria-modal="true" aria-label={label} aria-busy={!failed}>
                {failed ? (
                    <p className="mj_DeferredFailed" role="alert">
                        {LOAD_FAILED}
                    </p>
                ) : null}
            </div>
        </div>,
        document.body,
    );
}

export const SettingsSheet = deferred<SettingsSheetProps>(
    () => import("./SettingsSheet").then((module) => module.SettingsSheet),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mj_SettingsScrim"
            sheetClassName="mj_SettingsSheet"
            label="Settings"
            failed={failed}
            onClose={props.onClose}
        />
    ),
);

export const CoordinatorChooserSheet = deferred<CoordinatorChooserProps>(
    () => import("./CoordinatorSheets").then((module) => module.CoordinatorChooserSheet),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_PinSheet"
            label="Coordinator"
            failed={failed}
            onClose={props.onClose}
        />
    ),
);

export const RoutinesSheet = deferred<RoutinesSheetProps>(
    () => import("./CoordinatorSheets").then((module) => module.RoutinesSheet),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_RoutinesSheet"
            label="Routines"
            failed={failed}
            onClose={props.onClose}
        />
    ),
);

export const ChatTasksPane = deferred<ChatTasksPaneProps>(
    () => import("./tracker/ChatTasksPane").then((module) => module.ChatTasksPane),
    (props, failed) => <ChatTasksFrame close={() => props.client.toggleChatTasks(false)} failed={failed} />,
);

/**
 * The tasks pane's header, with its close button: on a narrow window the pane covers the whole
 * chat, including the button that opened it, so the frame must be closable on its own.
 */
export function ChatTasksFrame({ close, failed }: { close: () => void; failed: boolean }): React.ReactElement {
    // Beside the chat the pane is not modal; covering it (a narrow window) it is.
    // The tasks pane's own width line (chatOverlayQuery): below it the pane covers the chat.
    const [overlay] = useState(() => window.matchMedia?.(chatOverlayQuery()).matches ?? false);
    useModalKeys(close, overlay);
    return (
        <aside className="mj_ChatTasks" aria-label="Tasks and decisions" aria-busy={!failed}>
            <header className="mj_ChatTasks_header">
                <h1 className="mj_ChatTasks_title">Tasks &amp; decisions</h1>
                <button
                    type="button"
                    className="mj_IconButton mj_ChatTasks_close"
                    aria-label="Close tasks and decisions"
                    title="Close"
                    onClick={close}
                >
                    <CloseIcon aria-hidden />
                </button>
                <ShellHistoryArrows at="tasks" />
            </header>
            {failed ? (
                <p className="mj_DeferredFailed" role="alert">
                    {LOAD_FAILED}
                </p>
            ) : null}
        </aside>
    );
}

export const TrackerPane = deferred<TrackerPaneProps>(
    () => import("./tracker/TrackerPane").then((module) => module.TrackerPane),
    (props, failed) => <TrackerFrame close={() => props.client.closeTrackerView()} failed={failed} />,
);

export const OpsPane = deferred<OpsPaneProps>(
    () => import("./ops/OpsPane").then((module) => module.OpsPane),
    (props, failed) => (
        <div className="mj_OpsPane" aria-busy={!failed}>
            <div className="mj_TrackerPane_top mj_OpsPane_top">
                <button
                    type="button"
                    className="mj_IconButton mj_TrackerPane_close"
                    aria-label="Close ops"
                    onClick={() => props.client.closeOpsView()}
                >
                    <CloseIcon />
                </button>
                <h1 className="mj_TrackerPane_title">Ops</h1>
                <ShellHistoryArrows at="ops" />
            </div>
            {failed ? (
                <p className="mj_DeferredFailed" role="alert">
                    {LOAD_FAILED}
                </p>
            ) : null}
        </div>
    ),
);

/** The tracker's top bar, with its close button. */
export function TrackerFrame({ close, failed }: { close: () => void; failed: boolean }): React.ReactElement {
    return (
        <div className="mj_TrackerPane" aria-busy={!failed}>
            <div className="mj_TrackerPane_top">
                <button
                    type="button"
                    className="mj_IconButton mj_TrackerPane_close"
                    aria-label="Close tracker"
                    onClick={close}
                >
                    <CloseIcon />
                </button>
                <h1 className="mj_TrackerPane_title">Tracker</h1>
                <ShellHistoryArrows at="tracker" />
            </div>
            {failed ? (
                <div className="mj_TrackerEmpty" role="alert">
                    <p className="mj_TrackerEmpty_title">{LOAD_FAILED}</p>
                </div>
            ) : null}
        </div>
    );
}

/**
 * The sign-in screen's code step. Only two-factor accounts reach it, so it stays out of the first
 * download; the screen starts fetching it when the password is submitted.
 */
export const TwoFactorSignIn = deferred<TwoFactorSignInProps>(
    () => import("./TwoFactor").then((module) => module.TwoFactorSignIn),
    (props, failed) => (
        <div className="mj_LoginForm mj_TwoFactorStep" aria-busy={!failed}>
            {failed ? (
                <div className="mj_Error mj_Login_error" role="alert">
                    {LOAD_FAILED}
                </div>
            ) : (
                <p className="mj_TwoFactorStep_text" role="status">
                    Loading…
                </p>
            )}
            <button className="mj_TwoFactorStep_back" type="button" onClick={() => props.onBack()}>
                Back
            </button>
        </div>
    ),
);

/**
 * The sign-in screen's Forgot password? step. The screen starts fetching it once the server says
 * it sends mail, so it is usually here before the link is pressed.
 */
export const ForgotPasswordForm = deferred<ForgotPasswordFormProps>(
    () => import("./PasswordReset").then((module) => module.ForgotPasswordForm),
    (props, failed) => (
        <div className="mj_LoginForm mj_TwoFactorStep" aria-busy={!failed}>
            {failed ? (
                <div className="mj_Error mj_Login_error" role="alert">
                    {LOAD_FAILED}
                </div>
            ) : (
                <p className="mj_TwoFactorStep_text" role="status">
                    Loading…
                </p>
            )}
            <button className="mj_TwoFactorStep_back" type="button" onClick={() => props.onBack()}>
                Back to sign in
            </button>
        </div>
    ),
);

/** /app/reset-password: only a reset link opens it. */
export const ResetPasswordPage = deferred<ResetPasswordPageProps>(
    () => import("./PasswordReset").then((module) => module.ResetPasswordPage),
    (props, failed) => (
        <div className="mj_Login" aria-busy={!failed}>
            <main className="mj_Login_column">
                <img className="mj_Login_logo" src={props.logo} alt={props.brand} />
                {failed ? (
                    <div className="mj_Error mj_Login_error" role="alert">
                        {LOAD_FAILED}
                    </div>
                ) : (
                    <p className="mj_TwoFactorStep_text" role="status">
                        Loading…
                    </p>
                )}
            </main>
        </div>
    ),
);

export const AcceptInviteSheet = deferred<AcceptInviteSheetProps>(
    () => import("./PeopleSettings").then((module) => module.AcceptInviteSheet),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim mj_DeviceSheet_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_DeviceSheet"
            label="Contact invite"
            failed={failed}
            onClose={props.onClose}
        />
    ),
);

/**
 * The journal hands a minted link over once, so until the sheet's chunk arrives (or if it never
 * does) the frame shows the link as text, and closing it only drops a link already on screen.
 */
export const MintedInviteSheet = deferred<MintedInviteSheetProps>(
    () => import("./PeopleSettings").then((module) => module.MintedInviteSheet),
    (props) => <MintedInviteFrame {...props} />,
);

function MintedInviteFrame({ link, onClose }: MintedInviteSheetProps): React.ReactElement {
    useModalKeys(onClose);
    return createPortal(
        <div className="mj_UploadConfirm_scrim mj_DeviceSheet_scrim">
            <div
                className="mj_UploadConfirm mj_NewSessionSheet mj_DeviceSheet"
                role="dialog"
                aria-modal="true"
                aria-label="Invite link"
            >
                <div className="mj_InviteLink">
                    <p className="mj_InviteLink_url" data-invite-link>
                        {link}
                    </p>
                </div>
                <div className="mj_UploadConfirm_actions">
                    <button type="button" className="mj_UploadConfirm_send" onClick={onClose}>
                        Done
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** An invite ask's buttons on its card: nothing until its chunk arrives. */
export const InviteAskSection = deferred<InviteAskSectionProps>(
    () => import("./invite-ask").then((module) => module.InviteAskSection),
    () => null,
);

/** The new frame's shortcut list ("?"). Its styles come with its chunk, so the frame is bare. */
export const ShortcutSheet = deferred<ShortcutSheetProps>(
    () => import("./new/shell/ShortcutSheet").then((module) => module.ShortcutSheet),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mn_ShortcutSheet_scrim"
            sheetClassName="mn_ShortcutSheet"
            label="Keyboard shortcuts"
            failed={failed}
            onClose={props.onClose}
        />
    ),
);

/**
 * The new frame's phone tab bar: only look.shell=new draws it, so it is fetched on first use. If
 * its chunk fails, the app frame keeps the rail on phones (SignedInApp reads the chunk's status)
 * and the chunk is fetched again when the browser comes back online.
 */
export const ShellTabBar = deferred<ComponentProps<typeof import("./new/shell/ShellTabBar").ShellTabBar>>(
    () => import("./new/shell/ShellTabBar").then((module) => module.ShellTabBar),
    () => null,
    false,
);

/** The new frame's pinned chats in the rail: only look.shell=new has them, so fetched on first use. */
export const RailPins = deferred<ComponentProps<typeof import("./new/shell/RailPins").RailPins>>(
    () => import("./new/shell/RailPins").then((module) => module.RailPins),
    () => null,
    false,
);

/**
 * Channels in the new look (the new frame's Channels destination) and its channel header. One
 * chunk, loaded only when the look is on: the frame's preload below, or the first visit.
 */
type ChannelsModule = typeof import("./new/channels/ChannelsMount");
export const ChannelsMount = deferred<ComponentProps<ChannelsModule["ChannelsMount"]>>(
    () => import("./new/channels/ChannelsMount").then((module) => module.ChannelsMount),
    (_props, failed) => <p role="status">{failed ? LOAD_FAILED : "Loading…"}</p>,
    false,
);
export const ChannelChatHeader = deferred<ComponentProps<ChannelsModule["ChannelChatHeader"]>>(
    () => import("./new/channels/ChannelsMount").then((module) => module.ChannelChatHeader),
    () => null,
    false,
);

/** With the new frame on, its rail pins and tab bar load at once: both show on the first screen. */
export function preloadShellChunks(): Promise<void> {
    if (getLook("shell") !== "new") return Promise.resolve();
    const channels = getLook("channels") === "new" ? [ChannelsMount.preload(), ChannelChatHeader.preload()] : [];
    return Promise.all([ShellTabBar.preload(), RailPins.preload(), ...channels]).then(
        () => undefined,
        () => undefined,
    );
}
void preloadShellChunks();

/**
 * Search in the new look. Its chunk (and its styles) load only when the look is switched on, so
 * it stays out of the idle preload; until then the page says it is loading.
 */
export const NewSearchScreen = deferred<SearchMountProps>(
    () => import("./new/search/SearchMount").then((module) => module.SearchMount),
    (_props, failed) =>
        failed ? (
            <div className="mj_TrackerEmpty" role="alert">
                <p className="mj_TrackerEmpty_title">{LOAD_FAILED}</p>
            </div>
        ) : (
            <div className="mj_TrackerEmpty" role="status">
                <p className="mj_TrackerEmpty_title">Loading…</p>
            </div>
        ),
    false,
);

/** The opt-in timeline is fetched only when the new Projects look is opened. */
export const ProjectsMount = deferred<ComponentProps<typeof import("./new/projects/ProjectsMount").ProjectsMount>>(
    () => import("./new/projects/ProjectsMount").then((module) => module.ProjectsMount),
    (_props, failed) => <p role="status">{failed ? LOAD_FAILED : "Loading…"}</p>,
    false,
);

/** The New session sheet in the new look: fetched only when look.newsession is `new`. */
export const NewSessionSheetNew = deferred<NewSessionSheetNewProps>(
    () =>
        import(/* webpackChunkName: "newsession-new" */ "./new/newsession/NewSessionSheetNew").then(
            (module) => module.NewSessionSheetNew,
        ),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet"
            label="New Chat"
            failed={failed}
            onClose={() => props.onClose(false)}
        />
    ),
    false,
);

/**
 * Sign-in and the welcome screen in the new look: one chunk, fetched only when look.signin is
 * `new` (at start-up when the choice is already saved, else on first use). Until it arrives the
 * page stays blank; if it cannot be fetched, the current look shows instead, so signing in never
 * depends on the new code.
 */
export const NewSignInScreen = deferred<SignInScreenProps & { currentLook: React.ReactNode }>(
    () =>
        import(/* webpackChunkName: "signin-new" */ "./new/signin/SignInScreen").then((module) => module.SignInScreen),
    (props, failed) => (failed ? props.currentLook : <div className="mj_Login" aria-busy="true" />),
    false,
);

export const NewWelcomeScreen = deferred<WelcomeScreenProps & { currentLook: React.ReactNode }>(
    () =>
        import(/* webpackChunkName: "signin-new" */ "./new/signin/SignInScreen").then((module) => module.WelcomeScreen),
    (props, failed) =>
        failed ? props.currentLook : <main className="mj_HomePage mj_HomePage_default" aria-busy="true" />,
    false,
);

if (getLook("signin") === "new") NewSignInScreen.preload().catch(() => undefined);
