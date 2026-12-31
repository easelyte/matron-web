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

import React, {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentProps,
    type ComponentType,
} from "react";
import { createPortal } from "react-dom";

import { NavRail } from "./NavRail";
import { ChevronLeftIcon, CloseIcon } from "./icons";
import { ErrorView } from "./error-view";
import { deferred } from "./lazy";
import { hasStoredSession } from "./client";
import { loadChatsSkin } from "./chats-look";
import { useTasksLook } from "./tasks-look";
import { onResetPath } from "./reset-link";
import { getLook, lookAttribute, useLook } from "./look";
import type { SignInView } from "./new/signin/types";
import "./new/signin/signin-frame.pcss";
import { chatOverlayQuery } from "./new/shell/shell-layout";
import { PREVIEW_ESCAPE_OWNERS } from "./new/side-panel/escape-owners";
import { ShellHistoryArrows } from "./new/shell/HistoryArrows";

type SettingsSheetProps = ComponentProps<typeof import("./SettingsSheet").ConnectedSettingsSheet>;
type NewSessionSheetProps = ComponentProps<typeof import("./NewSessionSheet").NewSessionSheet>;
type AcceptInviteSheetProps = ComponentProps<typeof import("./PeopleSettings").AcceptInviteSheet>;
type MintedInviteSheetProps = ComponentProps<typeof import("./PeopleSettings").MintedInviteSheet>;
type InviteAskSectionProps = ComponentProps<typeof import("./invite-ask").InviteAskSection>;
type CoordinatorChooserProps = ComponentProps<typeof import("./CoordinatorSheets").CoordinatorChooserSheet>;
type RoutinesSheetProps = ComponentProps<typeof import("./CoordinatorSheets").RoutinesSheet>;
type PinDialogProps = ComponentProps<typeof import("./PinDialogs").PinDialog>;
type SignOutUnsavedProps = ComponentProps<typeof import("./SignOutPrompt").SignOutUnsavedSheet>;
type ChatTasksPaneProps = ComponentProps<typeof import("./tracker/ChatTasksPane").ChatTasksPane>;
type TrackerPaneProps = ComponentProps<typeof import("./tracker/TrackerPane").TrackerPane>;
type BoxesPageProps = ComponentProps<typeof import("./new/boxes/BoxesPage").BoxesPage>;
type TwoFactorSignInProps = ComponentProps<typeof import("./TwoFactor").TwoFactorSignIn>;
type ForgotPasswordFormProps = ComponentProps<typeof import("./PasswordReset").ForgotPasswordForm>;
type ResetPasswordPageProps = ComponentProps<typeof import("./PasswordReset").ResetPasswordPage>;
type NewSessionSheetNewProps = ComponentProps<typeof import("./new/newsession/NewSessionSheetNew").NewSessionSheetNew>;
type ShortcutSheetProps = ComponentProps<typeof import("./new/shell/ShortcutSheet").ShortcutSheet>;
type SearchMountProps = ComponentProps<typeof import("./new/search/SearchMount").SearchMount>;
type SignInScreenProps = ComponentProps<typeof import("./new/signin/SignInScreen").SignInScreen>;
type WelcomeScreenProps = ComponentProps<typeof import("./new/signin/SignInScreen").WelcomeScreen>;

const LOAD_FAILED = "Couldn't load this. Check your connection and try again.";

export function DeferredLoadFailure({
    retry,
    children = LOAD_FAILED,
}: {
    retry: () => void;
    children?: string;
}): React.ReactElement {
    return (
        <div className="mj_DeferredFailed" role="alert">
            {children}{" "}
            <button type="button" className="mj_TrackerTextButton" onClick={retry}>
                Retry
            </button>
        </div>
    );
}

/**
 * Escape closes a modal frame. Tab stays on the opener while loading, then cycles through the
 * failure controls if loading fails. Restore the opener before the loaded sheet takes focus.
 */
function useModalKeys(onClose: () => void, active = true, frame?: React.RefObject<HTMLElement | null>): void {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    useLayoutEffect(() => {
        if (!active) return;
        const opener = frame && document.activeElement;
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key === "Tab") {
                event.preventDefault();
                const buttons = frame?.current?.querySelectorAll("button");
                if (!buttons?.length) return;
                const current = Array.from(buttons).findIndex((button) => button === document.activeElement);
                const next = current < 0 ? 0 : (current + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
                buttons[next]?.focus();
            } else if (event.key === "Escape") {
                event.preventDefault();
                onCloseRef.current();
            }
        };
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("keydown", onKeyDown);
            if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, [active, frame]);
}

/** An empty modal sheet in the given classes. */
export function SheetFrame({
    scrimClassName,
    sheetClassName,
    label,
    failed,
    retry,
    onClose,
    newLook,
}: {
    newLook?: boolean;
    scrimClassName: string;
    sheetClassName: string;
    label: string;
    failed: boolean;
    retry?: () => void;
    onClose: () => void;
}): React.ReactElement {
    const frame = useRef<HTMLDivElement>(null);
    useModalKeys(onClose, true, failed ? frame : undefined);
    return createPortal(
        <div
            className={scrimClassName}
            data-look={(newLook ?? getLook("shell") === "new") ? "new" : undefined}
            data-deferred-sheet=""
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                ref={frame}
                className={sheetClassName}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                aria-busy={!failed}
            >
                {failed && retry && <DeferredLoadFailure retry={retry} />}
            </div>
        </div>,
        document.body,
    );
}

type MediaBrowserSheetProps = ComponentProps<typeof import("./media-browser").MediaBrowserSheet>;

export const MediaBrowserSheet = deferred<MediaBrowserSheetProps>(
    () => import("./media-browser").then((module) => module.MediaBrowserSheet),
    (props, failed, retry) => (
        <SheetFrame
            scrimClassName="mj_MediaBrowser_scrim"
            sheetClassName="mj_MediaBrowser"
            label="Media, files and links"
            newLook={getLook("chats") === "new"}
            failed={failed}
            retry={retry}
            onClose={props.onClose}
        />
    ),
);

export const SignOutUnsavedSheet = deferred<SignOutUnsavedProps>(
    () => import("./SignOutPrompt").then((module) => module.SignOutUnsavedSheet),
    () => null,
);

/** The Messages section under the chat list, shown once a search has been sent to the journal. */
export const MessageSearchResults = deferred<
    ComponentProps<typeof import("./MessageSearchResults").MessageSearchResults>
>(
    () => import("./MessageSearchResults").then((module) => module.MessageSearchResults),
    (_props, failed, retry) =>
        failed ? (
            <div className="mj_ConversationListEmpty">
                <DeferredLoadFailure retry={retry}>Search is unavailable right now.</DeferredLoadFailure>
            </div>
        ) : null,
);

/** The item, mission or project a number typed into the chat search names, above the chat list. */
export const NumberSearchResult = deferred<ComponentProps<typeof import("./number-lookup").NumberSearchResult>>(
    () => import("./number-lookup").then((module) => module.NumberSearchResult),
    () => null,
);

export const IntegrationsPage = deferred<
    ComponentProps<typeof import("./new/integrations/IntegrationsPage").IntegrationsPage>
>(
    () => import("./new/integrations/IntegrationsPage").then((module) => module.IntegrationsPage),
    (props, failed, retry) => (
        <div className="mj_TrackerEmpty" role="status">
            {props.onClose && (
                <button className="mj_RetryButton" onClick={props.onClose}>
                    Back to More
                </button>
            )}
            {failed ? <DeferredLoadFailure retry={retry}>Couldn't load this</DeferredLoadFailure> : "Loading…"}
        </div>
    ),
    false,
);

export const SettingsSheet = deferred<SettingsSheetProps>(
    () => import("./SettingsSheet").then((module) => module.ConnectedSettingsSheet),
    (props, failed, retry) =>
        props.fullscreen ? (
            <TrackerFrame close={props.onClose} failed={failed} retry={retry} settings />
        ) : (
            <SheetFrame
                scrimClassName="mj_SettingsScrim"
                sheetClassName="mj_SettingsSheet"
                label="Settings"
                newLook={getLook("settings") === "new"}
                failed={failed}
                retry={retry}
                onClose={props.onClose}
            />
        ),
    // Settings is not needed on the conversation list, even during startup idle gaps.
    false,
);

export const NewSessionSheet = deferred<NewSessionSheetProps>(
    () => import("./NewSessionSheet").then((module) => module.NewSessionSheet),
    (props, failed, retry) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet"
            label={props.title ?? "New session"}
            newLook={false}
            failed={failed}
            retry={retry}
            onClose={props.onClose}
        />
    ),
    false,
);

// Load the next sheet with either chooser so choosing New coordinator chat can mount it immediately.
const preloadCoordinatorNewChat = (): Promise<void> =>
    NewSessionSheet.preload().then(
        () => undefined,
        () => undefined,
    );

// Only the design harness and tests can select the old shell. Exclude its
// dialogs from the shipped dependency graph, including their idle preloads.
const legacyShell = process.env.NODE_ENV === "test" || process.env.MATRON_FIXTURES === "true";
const CurrentCoordinatorChooserSheet = legacyShell
    ? deferred<CoordinatorChooserProps>(
          async () => {
              const [module] = await Promise.all([import("./CoordinatorSheets"), preloadCoordinatorNewChat()]);
              return module.CoordinatorChooserSheet;
          },
          (props, failed, retry) => (
              <SheetFrame
                  scrimClassName="mj_UploadConfirm_scrim"
                  sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_PinSheet"
                  label="Coordinator"
                  failed={failed}
                  retry={retry}
                  onClose={props.onClose}
              />
          ),
      )
    : undefined;

const CurrentRoutinesSheet = legacyShell
    ? deferred<RoutinesSheetProps>(
          () => import("./CoordinatorSheets").then((module) => module.RoutinesSheet),
          (props, failed, retry) => (
              <SheetFrame
                  scrimClassName="mj_UploadConfirm_scrim"
                  sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_RoutinesSheet"
                  label="Routines"
                  failed={failed}
                  retry={retry}
                  onClose={props.onClose}
              />
          ),
      )
    : undefined;

/*
 * The Coordinator sheets and the pin dialogs in the new look follow the new frame (look.shell):
 * with it on they open from their own chunk, fetched on first use and never by the idle preload;
 * with it off they are the sheets above, unchanged.
 */
const loadNewCoordinatorSheets = (): Promise<typeof import("./new/coordinator/CoordinatorSheetsNew")> =>
    import("./new/coordinator/CoordinatorSheetsNew");

/** The new look's frame while its chunk is on the way: bare, with Escape to close. */
function NewSheetFrame({
    label,
    failed,
    retry,
    onClose,
}: {
    label: string;
    failed: boolean;
    retry?: () => void;
    onClose: () => void;
}): React.ReactElement {
    return (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet"
            label={label}
            failed={failed}
            retry={retry}
            onClose={onClose}
        />
    );
}

const NewCoordinatorChooserSheet = deferred<CoordinatorChooserProps>(
    async () => {
        const [module] = await Promise.all([loadNewCoordinatorSheets(), preloadCoordinatorNewChat()]);
        return module.CoordinatorChooserSheetNew;
    },
    (props, failed, retry) => (
        <NewSheetFrame label="Coordinator" failed={failed} retry={retry} onClose={props.onClose} />
    ),
    false,
);

const NewRoutinesSheet = deferred<RoutinesSheetProps>(
    () => loadNewCoordinatorSheets().then((module) => module.RoutinesSheetNew),
    (props, failed, retry) => <NewSheetFrame label="Routines" failed={failed} retry={retry} onClose={props.onClose} />,
    false,
);

const CurrentPinDialog = legacyShell
    ? deferred<PinDialogProps>(
          () => import("./PinDialogs").then((module) => module.PinDialog),
          (props, failed, retry) => (
              <SheetFrame
                  scrimClassName="mj_UploadConfirm_scrim"
                  sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_PinSheet"
                  label={props.target.kind === "move" ? "Move pin" : "Pin"}
                  failed={failed}
                  retry={retry}
                  onClose={props.onClose}
              />
          ),
      )
    : undefined;

const NewPinDialog = deferred<PinDialogProps>(
    () => loadNewCoordinatorSheets().then((module) => module.PinDialogNew),
    (props, failed, retry) => <NewSheetFrame label="Pin" failed={failed} retry={retry} onClose={props.onClose} />,
    false,
);

export function CoordinatorChooserSheet(props: CoordinatorChooserProps): React.ReactElement {
    const Sheet =
        useLook("shell") !== "new" && CurrentCoordinatorChooserSheet
            ? CurrentCoordinatorChooserSheet
            : NewCoordinatorChooserSheet;
    return <Sheet {...props} />;
}

export function RoutinesSheet(props: RoutinesSheetProps): React.ReactElement {
    const Sheet = useLook("shell") !== "new" && CurrentRoutinesSheet ? CurrentRoutinesSheet : NewRoutinesSheet;
    return <Sheet {...props} />;
}

export function PinDialog(props: PinDialogProps): React.ReactElement {
    const Dialog = useLook("shell") !== "new" && CurrentPinDialog ? CurrentPinDialog : NewPinDialog;
    return <Dialog {...props} />;
}

type GoToNumberDialogProps = Pick<ComponentProps<typeof import("./GoToNumberDialog").GoToNumberDialog>, "client">;

const CurrentGoToNumberDialog = legacyShell
    ? deferred<GoToNumberDialogProps>(
          () => import("./GoToNumberDialog").then((module) => module.GoToNumberDialog),
          (props, failed, retry) => (
              <NewSheetFrame
                  label="Go to number"
                  failed={failed}
                  retry={retry}
                  onClose={() => props.client.closeGoToNumber()}
              />
          ),
      )
    : undefined;

const NewGoToNumberDialog = deferred<GoToNumberDialogProps>(
    () => loadNewCoordinatorSheets().then((module) => module.GoToNumberDialogNew),
    (props, failed, retry) => (
        <NewSheetFrame
            label="Go to number"
            failed={failed}
            retry={retry}
            onClose={() => props.client.closeGoToNumber()}
        />
    ),
    false,
);

export function GoToNumberDialog(props: GoToNumberDialogProps): React.ReactElement {
    const Dialog =
        useLook("shell") !== "new" && CurrentGoToNumberDialog ? CurrentGoToNumberDialog : NewGoToNumberDialog;
    return <Dialog {...props} />;
}

type MarkdownPreviewPanelProps = ComponentProps<typeof import("./markdown-preview-panel").MarkdownPreviewPanel>;

export const MarkdownPreviewPanel = deferred<MarkdownPreviewPanelProps>(
    () => import("./markdown-preview-panel").then((module) => module.MarkdownPreviewPanel),
    (props, failed, retry) => <MarkdownPreviewFrame {...props} failed={failed} retry={retry} />,
);

/** The preview's header, with its close button: on a phone the panel covers the whole view. */
function MarkdownPreviewFrame({
    target,
    onClose,
    failed,
    retry,
}: MarkdownPreviewPanelProps & { failed: boolean; retry?: () => void }): React.ReactElement {
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (document.querySelector(PREVIEW_ESCAPE_OWNERS)) return;
            event.preventDefault();
            onClose();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [onClose]);
    return (
        <aside className="mj_MdPreview" aria-label={`Preview of ${target.name}`} aria-busy={!failed}>
            <header className="mj_MdPreview_header">
                <span className="mj_MdPreview_name">{target.name}</span>
                <div className="mj_MdPreview_actions">
                    <button type="button" className="mj_MdPreview_close" aria-label="Close preview" onClick={onClose}>
                        <CloseIcon aria-hidden />
                    </button>
                </div>
            </header>
            <div className="mj_MdPreview_body">{failed && retry && <DeferredLoadFailure retry={retry} />}</div>
        </aside>
    );
}

export const ChatTasksPane = deferred<ChatTasksPaneProps>(
    () => import("./tracker/ChatTasksPane").then((module) => module.ChatTasksPane),
    (props, failed, retry) => (
        <ChatTasksFrame close={() => props.client.toggleChatTasks(false)} failed={failed} retry={retry} />
    ),
);

/**
 * The tasks pane's header, with its close button: on a narrow window the pane covers the whole
 * chat, including the button that opened it, so the frame must be closable on its own.
 */
export function ChatTasksFrame({
    close,
    failed,
    retry,
}: {
    close: () => void;
    failed: boolean;
    retry?: () => void;
}): React.ReactElement {
    // Beside the chat the pane is not modal; covering it (a narrow window) it is.
    // The tasks pane's own width line (chatOverlayQuery): below it the pane covers the chat.
    const [overlay] = useState(() => window.matchMedia?.(chatOverlayQuery()).matches ?? false);
    const frame = useRef<HTMLElement>(null);
    useModalKeys(close, overlay, failed ? frame : undefined);
    return (
        <aside ref={frame} className="mj_ChatTasks" aria-label="Tasks and decisions" aria-busy={!failed}>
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
            {failed && retry && <DeferredLoadFailure retry={retry} />}
        </aside>
    );
}

export const TrackerPane = deferred<TrackerPaneProps>(
    () => import("./tracker/TrackerPane").then((module) => module.TrackerPane),
    (props, failed, retry) => (
        <TrackerFrame close={() => props.client.closeTrackerView()} failed={failed} retry={retry} />
    ),
    true,
    true,
);

export const BoxesPage = deferred<BoxesPageProps>(
    () => import("./new/boxes/BoxesPage").then((module) => module.BoxesPage),
    (props, failed, retry) => {
        const newLook = getLook("shell") === "new";
        return (
            <div className="mj_BoxesPage" aria-busy={!failed} data-look={newLook ? "new" : undefined}>
                {newLook ? (
                    // The page's own styles load with its chunk, so the row is laid out inline until then.
                    <header
                        className="mn_Boxes_head"
                        style={{ display: "flex", justifyContent: "flex-end", padding: "var(--matron-space-5)" }}
                    >
                        <ShellHistoryArrows at="ops" />
                    </header>
                ) : (
                    <div className="mj_TrackerPane_top mj_BoxesPage_top">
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
                )}
                {failed && retry && <DeferredLoadFailure retry={retry} />}
            </div>
        );
    },
    // The Boxes and Usage screens are only needed when the operator opens that destination.
    false,
);

/** The tracker's top bar, with its close button. */
export function TrackerFrame({
    close,
    failed,
    retry,
    settings = false,
}: {
    close: () => void;
    failed: boolean;
    retry?: () => void;
    settings?: boolean;
}): React.ReactElement {
    return (
        <div className="mj_TrackerPane" aria-busy={!failed}>
            <header className={settings ? "mj_SettingsFallback_head" : "mj_TrackerPane_top"}>
                <button
                    type="button"
                    className="mj_IconButton mj_TrackerPane_close mj_RetryButton"
                    aria-label={settings ? "Back to More" : "Close tracker"}
                    onClick={close}
                >
                    {settings ? <ChevronLeftIcon /> : <CloseIcon />}
                </button>
                <h1 className={settings ? "mj_SettingsFallback_title" : "mj_TrackerPane_title"}>
                    {settings ? "Settings" : "Tracker"}
                </h1>
                <ShellHistoryArrows at="tracker" />
            </header>
            {settings && !failed && (
                <p className="mj_TrackerEmpty" role="status" aria-label="Settings" aria-busy="true">
                    Loading…
                </p>
            )}
            {failed &&
                retry &&
                (settings ? <ErrorView compact retry={retry} /> : <DeferredLoadFailure retry={retry} />)}
        </div>
    );
}

/**
 * The sign-in screen's code step. Only two-factor accounts reach it, so it stays out of the first
 * download; the screen starts fetching it when the password is submitted.
 */
function signInStepFrame(backLabel: string) {
    return ({ onBack }: { onBack: () => void }, failed: boolean, retry: () => void): React.ReactElement => (
        <div className="mj_LoginForm mj_TwoFactorStep" aria-busy={!failed}>
            {failed ? (
                <DeferredLoadFailure retry={retry} />
            ) : (
                <p className="mj_TwoFactorStep_text" role="status">
                    Loading…
                </p>
            )}
            <button className="mj_TwoFactorStep_back" type="button" onClick={() => onBack()}>
                {backLabel}
            </button>
        </div>
    );
}

export const TwoFactorSignIn = deferred<TwoFactorSignInProps>(
    () => import("./TwoFactor").then((module) => module.TwoFactorSignIn),
    signInStepFrame("Back"),
);

export const ForgotPasswordForm = deferred<ForgotPasswordFormProps>(
    () => import("./PasswordReset").then((module) => module.ForgotPasswordForm),
    signInStepFrame("Back to sign in"),
);

/**
 * /app/reset-password: only a reset link opens it. In the new sign-in look, the new card's frame
 * shows while its code loads.
 */
export const ResetPasswordPage = deferred<ResetPasswordPageProps>(
    () => import("./PasswordReset").then((module) => module.ResetPasswordPage),
    (props, failed, retry) =>
        !failed && getLook("signin") === "new" ? (
            <SignInFrame title={RESET_TITLE} brand={props.brand} />
        ) : (
            <div className="mj_Login" aria-busy={!failed}>
                <main className="mj_Login_column">
                    <img className="mj_Login_logo" src={props.logo} alt={props.brand} />
                    {failed ? (
                        <DeferredLoadFailure retry={retry} />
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
    (props, failed, retry) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim mj_DeviceSheet_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet mj_DeviceSheet"
            label="Contact invite"
            newLook={props.look === "new"}
            failed={failed}
            retry={retry}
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

function MintedInviteFrame({ link, look, onClose }: MintedInviteSheetProps): React.ReactElement {
    useModalKeys(onClose);
    return createPortal(
        <div
            className="mj_UploadConfirm_scrim mj_DeviceSheet_scrim"
            data-look={look === "new" ? "new" : undefined}
            data-deferred-sheet=""
        >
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
    (props, failed, retry) => (
        <SheetFrame
            scrimClassName="mn_ShortcutSheet_scrim"
            sheetClassName="mn_ShortcutSheet"
            label="Keyboard shortcuts"
            failed={failed}
            retry={retry}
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

/** The prototype glyphs load only for the new frame; the current glyphs keep navigation usable meanwhile. */
export const NewNavRail = deferred<ComponentProps<typeof NavRail>>(
    () => import("./new/shell/ShellTabBar").then((module) => module.NewNavRail),
    (props) => <NavRail {...props} labels={{ conversations: "Chats", ops: "Boxes" }} />,
    false,
);
/** The new frame's pinned chats in the rail: only look.shell=new has them, so fetched on first use. */
export const RailPins = deferred<ComponentProps<typeof import("./new/shell/RailPins").ConversationRailPins>>(
    () => import("./new/shell/RailPins").then((module) => module.ConversationRailPins),
    () => null,
    false,
);

/** With the new frame on, its rail pins and tab bar load at once: both show on the first screen. */
export function preloadShellChunks(): Promise<void> {
    if (getLook("shell") !== "new") return Promise.resolve();
    return Promise.all([ShellTabBar.preload(), RailPins.preload(), NewNavRail.preload()]).then(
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
    (_props, failed, retry) =>
        failed ? (
            <DeferredLoadFailure retry={retry} />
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
    // The detail belongs to ProjectsScreen's layout. Rendering an interactive copy in
    // the Suspense fallback unmounts it (and any open menu/sheet) as the chunk arrives.
    // Wait for the real layout rather than offer controls whose state will be lost.
    (_props, failed, retry) => (failed ? <DeferredLoadFailure retry={retry} /> : <p role="status">Loading…</p>),
    false,
    true,
);

/** The New session sheet: fetched when it first opens. */
export const NewSessionSheetNew = deferred<NewSessionSheetNewProps>(
    () => import("./new/newsession/NewSessionSheetNew").then((module) => module.NewSessionSheetNew),
    (props, failed, retry) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_NewSessionSheet"
            label="New Chat"
            newLook
            failed={failed}
            retry={retry}
            onClose={() => props.onClose(false)}
        />
    ),
    false,
);

type SignInChunkProps = SignInScreenProps & { currentLook: React.ReactNode };

/** How long the sign-in screen waits for the new look's chunk before showing the current look. */
export const SIGNIN_CHUNK_TIMEOUT_MS = 3000;

/**
 * The new sign-in look's frame while its chunk loads: the card with the logo, the title and a
 * Loading… line, from signin-frame.pcss (in the first download).
 */
/** The reset-password page's title, in either look. */
export const RESET_TITLE = "Reset your password";

const signInTitle = (view: SignInView): string => view.title ?? `Sign in to ${view.brand}`;

function SignInFrame({ title, brand }: { title: string; brand: string }): React.ReactElement {
    return (
        <div className="mn_SignInPage" {...lookAttribute("new")}>
            <main className="mn_SignIn">
                <section className="mn_SignIn_card">
                    <header className="mn_SignIn_head">
                        <span className="mn_SignIn_logo mn_BrandMark" role="img" aria-label={brand} />
                        <h1 className="mn_SignIn_title">{title}</h1>
                    </header>
                    <p className="mn_SignIn_loading" role="status">
                        Loading…
                    </p>
                </section>
            </main>
        </div>
    );
}

/**
 * Sign-in in the new look, from `load` (its own chunk). The frame shows while the chunk loads.
 * If it fails, or has not arrived within SIGNIN_CHUNK_TIMEOUT_MS (a request that stalls as well as
 * one that fails), the current look shows instead and stays for as long as this screen is
 * mounted: a chunk that arrives later (or on coming back online) never replaces a form the user
 * may be typing in. Exported for tests; the app uses NewSignInScreen.
 */
export function signInScreenLoader(
    load: () => Promise<ComponentType<SignInChunkProps>>,
): ((props: SignInChunkProps) => React.ReactElement) & { preload: () => Promise<unknown> } {
    const Chunk = deferred<SignInChunkProps>(
        load,
        (props, failed) =>
            failed ? props.currentLook : <SignInFrame title={signInTitle(props.view)} brand={props.view.brand} />,
        false,
    );
    function SignInLoader(props: SignInChunkProps): React.ReactElement {
        const status = useSyncExternalStore(Chunk.subscribe, Chunk.status, Chunk.status);
        // Latched for this mount: once the current look is up, it stays.
        const [gaveUp, setGaveUp] = useState(() => Chunk.status() === "failed");
        const fallBack = gaveUp || status === "failed";
        useEffect(() => {
            if (fallBack) {
                if (!gaveUp) setGaveUp(true);
                return;
            }
            if (Chunk.status() === "loaded") return;
            Chunk.preload().catch(() => undefined);
            const timer = window.setTimeout(() => {
                if (Chunk.status() !== "loaded") setGaveUp(true);
            }, SIGNIN_CHUNK_TIMEOUT_MS);
            return () => window.clearTimeout(timer);
            // Started once per mount: a status change (idle, then loading) does not restart the clock.
        }, [fallBack]);
        if (fallBack) return <>{props.currentLook}</>;
        return <Chunk {...props} />;
    }
    SignInLoader.preload = Chunk.preload;
    return SignInLoader;
}

/** The sign-in screen is fetched only when look.signin is `new`. */
export const NewSignInScreen = signInScreenLoader(() =>
    import("./new/signin/SignInScreen").then((module) => module.SignInScreen),
);

/**
 * The welcome screen in the new look, from the same chunk. The current welcome shows until it
 * arrives (nothing to type there, so the swap loses nothing), and stays if it cannot load.
 */
export const NewWelcomeScreen = deferred<WelcomeScreenProps & { currentLook: React.ReactNode }>(
    () => import("./new/signin/SignInScreen").then((module) => module.WelcomeScreen),
    (props) => props.currentLook,
    false,
);

/**
 * Starts the signin-new chunk at start-up, alongside the main bundle, when the sign-in look is
 * `new` (saved, or ?look.signin=new) and the first screen uses it: the sign-in screen (this device
 * is signed out) or the reset-password page (signed in or not). Otherwise nothing is fetched
 * here. Returns whether it started. Reads storage and the URL only.
 */
export function prefetchSignIn(preload: () => Promise<unknown> = NewSignInScreen.preload): boolean {
    if (getLook("signin") !== "new" || (hasStoredSession() && !onResetPath())) return false;
    preload().catch(() => undefined);
    return true;
}
prefetchSignIn();

/** Start only the skins needed by the first signed-in screen, independently of the login request. */
export function preloadSignedInSkins(): Promise<unknown> {
    return Promise.allSettled([
        ...(getLook("chats") === "new" ? [loadChatsSkin()] : []),
        ...(getLook("tasks") === "new" ? [useTasksLook.preload()] : []),
    ]);
}

/** On a reload, fetch the skins alongside config/session hydration, not after the list mounts. */
export function prefetchSignedIn(preload: () => Promise<unknown> = preloadSignedInSkins): boolean {
    if (!hasStoredSession() || onResetPath()) return false;
    void preload();
    return true;
}
prefetchSignedIn();

/** The passkey offer is a banner some sign-ins never see: nothing shows while its code loads. */
export const PasskeyPrompt = deferred<ComponentProps<typeof import("./PasskeyPrompt").PasskeyPrompt>>(
    () => import("./PasskeyPrompt").then((module) => module.PasskeyPrompt),
    () => null,
    false,
);

export const DocShareAskWindow = deferred<ComponentProps<typeof import("./new/docs/SharePicker").DocShareAskWindow>>(
    () =>
        import(/* webpackChunkName: "doc-share-picker" */ "./new/docs/SharePicker").then((ui) => ui.DocShareAskWindow),
    () => null,
    false,
);

export const DocsController = deferred<ComponentProps<typeof import("./new/docs/controller").default>>(
    () => import("./new/docs/controller").then((module) => module.default),
    (_, failed, retry) => (failed ? <DeferredLoadFailure retry={retry}>Couldn’t load Docs</DeferredLoadFailure> : null),
    false,
);
