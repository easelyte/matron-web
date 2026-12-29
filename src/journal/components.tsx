/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { DOC_SHARE_ASK } from "./types";
import { reportChunkError } from "./chunk-error";
import { ShareSurface, preloadSharing } from "./new/sharing/entry";
import React, {
    type FormEvent,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useReducer,
    useState,
    useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

import matronLogo from "../../res/matron-logo-simple.svg";
import { rootWidth, subscribeRootWidth } from "./root-width";
import { dismissBootSplash } from "./boot-splash";
import { namedPastedFiles } from "./pasted-files";
import { leaveResetPage, takeResetLink, useForgotPasswordEnabled } from "./reset-link";
// Loaded for its side effect: applies the saved theme and follows the system setting from first paint on.
import "./theme";
import {
    AgentSpawnCard,
    agentConsentButtons,
    isAnswerableAgentSpawn,
    PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS,
    PromptTerminalGlyph,
    promptCardHeader,
    promptStatus,
} from "./agent-spawn-card";
import { INITIAL_SGR_STATE, parseAnsi, stripLeadingSgrFragment } from "./ansi";
import {
    agentChatAnswersScope,
    settledChatAsk,
    agentChatCardKey,
    agentChatFromLabel,
    agentChatHeadline,
    agentChatToLabel,
    type AgentChatDecision,
    type AgentChatRequest,
    type AgentChatResolution,
    isAgentChatPayload,
    parseAgentChatRequest,
    readAgentChatResolutions,
    rememberAgentChatAnswer,
    rememberedAgentChatAnswer,
    type RememberedAgentChatAnswer,
    unanswerableAgentRequestNotice,
} from "./agent-chat";
import { PromptPeopleGlyph } from "./icons";
const SharingCard = deferred(
    () => import("./new/sharing/SharingCard").then((m) => m.SharingCard),
    () => <p role="status">Loading request…</p>,
    false,
);
import { isMediaExpiredError, JournalApiError } from "./api";
import {
    errorMessage,
    type MatronJournalClient,
    PREFERENCES_UNAVAILABLE_ERROR,
    type TwoFactorChallenge,
    workerKind,
    observeSeenRows,
    isAgentRoomTitle,
    forYouCount,
    needsYouByConversation,
    projectsNeedsYou,
    effectiveUnread,
} from "./client";
import { type DraftStore, makeDraftStore } from "./composer-drafts";
import { ComposerAttach, useFileDrop } from "./composer-attachments";
import { isImeComposing, isSendKey, useAutoGrow, useComposerEnterKeyHint } from "./composer-input";
import { SentMessageHistory } from "./sent-history";
import { chipHeadline, chipLabel, isEarlierLink, linkLine, missionSections } from "./conversation-missions";
import { type RowContextMenu, useRowContextMenu } from "./context-menu";
import {
    coordinatorBadgeText,
    type CoordinatorDecision,
    readCoordinatorDecisions,
    stopSpawnedSession,
} from "./coordinator-consent";
import { CompactNudge } from "./compact-nudge";
import { CoordinatorEventNotice, isUnrenderableNoticeEvent } from "./coordinator-notices";
import { CoordinatorAvatar } from "./CoordinatorAvatar";
import {
    hasFailedNotice,
    isSystemNoticeEvent,
    sameTimelineSection as sameSection,
    isUnseenNudge,
    systemNotice,
    type SystemNotice,
} from "./system-notice";
import { dateTimeFormat, deviceZoneKey, formatClockTime } from "./date-format";
import {
    AcceptInviteSheet,
    ChatTasksPane,
    CoordinatorChooserSheet,
    MediaBrowserSheet,
    MessageSearchResults,
    MintedInviteSheet,
    NumberSearchResult,
    BoxesPage,
    PasskeyPrompt,
    RoutinesSheet,
    SettingsSheet,
    SignOutUnsavedSheet,
    TrackerPane,
    TwoFactorSignIn,
    ForgotPasswordForm,
    ResetPasswordPage,
    ShortcutSheet,
    ShellTabBar,
    RailPins,
    NewNavRail,
    NewSessionSheet,
    NewSessionSheetNew,
    NewSignInScreen,
    NewWelcomeScreen,
    PinDialog,
    GoToNumberDialog,
    MarkdownPreviewPanel,
    preloadSignedInSkins,
} from "./deferred-ui";
import type { SignInView } from "./new/signin/types";
import { ChatJumpToLatest, JumpToBottom } from "./jump-to-bottom";
import { failedSends, newlyFailed, repliesSince, sentAnnouncement, type SendPoint } from "./stay-reading";
import { FOCUS_HIGHLIGHT_MS, focusScrollTop, jumpToLastOwnShortcutLabel, landingSeq } from "./jump-to-message";
import { foldVoiceNotes, isVoiceNote, voiceNotePayloadTranscript, type VoiceNoteFold } from "./voice-note-fold";
import type { VoiceNoteLookups } from "./voice-note-lookups";
import { useGoToNumberShortcut } from "./goto-number";
import { type PinDialogTarget } from "./PinDialogs";
import { CommandPalette } from "./CommandPalette";
import { SlashPaletteRow } from "./SlashPaletteRow";
import {
    dispatchShortcutCommand,
    shortcutLabel,
    showSection,
    useAppShortcuts,
    useFindInChatShortcut,
    useShortcutCommand,
} from "./shortcuts";
import { useShellShortcuts, type ShellDestination } from "./new/shell/shell-shortcuts";
import { usePinSuccessorHint } from "./pin-successor-hint";
import { pinGlyph, successorHintText } from "./pins";
import {
    AnthropicMark,
    ArchiveIcon,
    ComposeIcon,
    ArrowUpToLineIcon,
    CheckIcon,
    ChevronDownIcon,
    ChevronLeftIcon,
    ChevronUpIcon,
    ChecklistIcon,
    CloseIcon,
    SwapIcon,
    FolderIcon,
    CompactIcon,
    AudioFileIcon,
    FileEditIcon,
    FailedIcon,
    InactiveIcon,
    InterruptedIcon,
    KebabIcon,
    MediaBrowserIcon,
    MarkAllReadIcon,
    MarkReadIcon,
    MarkUnreadIcon,
    OpenAIMark,
    PinIcon,
    StarFilledIcon,
    StarIcon,
    StopIcon,
    UnarchiveIcon,
    CheckCircleIcon,
    Icon,
    XOctagonIcon,
    RefreshIcon,
    ArrowUpCircleIcon,
    ProjectsIcon,
    PromptGlyph,
    PersonCheckIcon,
} from "./icons";
import { ExpiredFile, ExpiredImage, FILE_KIND_ICON } from "./expired-media";
import { SearchField } from "./search-field";
import { NAV_RAIL_WIDTH, NavRail, type NavKey } from "./NavRail";
import {
    formatFullTime,
    formatMessageTime,
    isPersonSender,
    journalHost,
    messageTimeHasDate,
    roomSenderLabel,
} from "./room-sender";
import { convoNotifyState, notificationsFor } from "./notifications";
import { ConvoNotifyBell, OverflowRoomsAndNotify, RoomsControl, useConversationRooms } from "./ChatHeaderRooms";
import { openingTap, type OpeningTap, trackOpeningPointer, useDismissablePopover } from "./use-dismissable-popover";
import { DeviceZone, useDeviceZone, useMinuteClock } from "./use-minute-clock";
import { useSessionStatusSheet } from "./new/chats/use-session-status-sheet";
import { displayTitle, TaggedTitle } from "./SessionTag";
import { splitTitle } from "./boxes";
import { groupByDay } from "./sidebar-groups";
import { deferred, preloadDeferredUi, useDeferredStatus } from "./lazy";
const FindInChatBar = deferred(
    () => import("./find-in-chat").then((m) => m.FindInChatBar),
    () => null,
    false,
);
const EventRowMenu = deferred(
    () => import(/* webpackChunkName: "event-row-menu" */ "./EventRowMenu").then((m) => m.EventRowMenu),
    () => null,
    false,
);
// Reply with a quote: the timeline's Reply buttons and the composer's quote chips.
const loadQuoteReply = () => import("./QuoteReply");
const QuoteReplyLayer = deferred(
    () => loadQuoteReply().then((m) => m.QuoteReplyLayer),
    () => null,
);
const QuoteTray = deferred(
    () => loadQuoteReply().then((m) => m.QuoteTray),
    () => null,
);
const EventSourceSheet = deferred(
    () => import(/* webpackChunkName: "event-source" */ "./EventSourceSheet").then((m) => m.EventSourceSheet),
    ({ onClose }, failed) => (
        <div
            className="mj_EventSource_scrim"
            role="dialog"
            aria-modal="true"
            aria-label="Event source"
            onKeyDown={(event) => {
                if (event.key === "Escape") onClose();
            }}
        >
            <div className="mj_EventSource">
                <p role="status">{failed ? "Could not load Event source." : "Loading Event source…"}</p>
                <button type="button" autoFocus onClick={onClose}>
                    Close
                </button>
            </div>
        </div>
    ),
    false,
);

import { createLongPressController, type LongPressController } from "./longPress";

import { MarkdownBody, RichTextContext } from "./markdown";
import { quoteDraftKey, quotedSend, removeLastQuote, replyFromMenu, syncQuoteAccount } from "./quote-reply";
import { snippetText } from "./plain-text";
import { ConnectionBanner, mainSurfaceOpen } from "./mobile-shell";
import { UpdatePrompt } from "./update-check";
import { useLook } from "./look";
import { useTasksLook } from "./tasks-look";
import {
    SHELL_PHONE_MAX,
    SHELL_RAIL_WIDTH,
    SHELL_STACKED_MAX,
    isPhoneHomeScreen,
    shellChatListShown,
    shellTab,
    shellTabBarVisible,
    useFocusPageWhenChatListHides,
    useShellSteps,
    useWindowAtMost,
    windowAtMost,
} from "./new/shell/shell-layout";
import { splitListWidth } from "./new/shell/split";
import { BackHistoryContext, DetailBack, recordVisit, useVisitChooser, type Visit } from "./new/shell/BackHistory";
import { AddressNotFound, historySlot, ShellHistoryArrows, ShellHistoryContext } from "./new/shell/HistoryArrows";
import { routeFromState, MoreNavigationContext, useInstalledWindow, useShellHistory } from "./new/shell/routes";
import {
    EMPTY_ITEM_CARD_FOLD,
    foldItemCards,
    isRenderableItemMarker,
    type ItemCardFold,
    MemoryNotice,
    MilestoneCard,
    MissionNotice,
    renderItemMarker,
} from "./tracker/cards";
import { needsUser } from "./tracker/format";
import { CardDetailsContext, useCardDetails } from "./tracker/card-detail";
import { NeedsYouBadge } from "./tracker/glyphs";
import { ActivityDots } from "./tracker/working";
import {
    isPreviewableMarkdown,
    MarkdownPreviewContext,
    useMarkdownPreview,
    useMarkdownPreviewPanel,
} from "./markdown-preview";
import { FileViewerPanel, useFileViewerPanel } from "./file-viewer";
import { FilePreviewHost } from "./new/file-preview/host";
import { useChatSidePanelMemory } from "./new/side-panel/use-chat-side-panel";
import { ESCAPE_OWNERS } from "./new/side-panel/escape-owners";
import { ChatDocsContext, DocsSourceContext, type ChatDocs } from "./new/docs/context";
import { DocsController, DocSharePicker } from "./deferred-ui";
import { fileChipAttrs, filePreviewViewKey, type FileLinkIntercept } from "./new/file-preview/open";
import { TrackerLinkInfoContext, type TrackerLinkInfo } from "./tracker-link-title";

import { paneCoversChat, useChatArea } from "./subchat-area";
import type { SubChatRow } from "./subchat-pane";
const SubChatPane = deferred(
    () => import("./subchat-pane").then((m) => m.SubChatPane),
    ({ client }, failed) => (
        <aside className="mj_SubChatPane" role="status">
            <button onClick={() => client.closeSubChat()}>Close subagent</button>
            {failed ? "Could not load subagent" : "Loading…"}
        </aside>
    ),
    false,
);
import { chatSidePane, resolveSubtaskTarget, subtaskDescription } from "./subtask";
import { SubtaskLine } from "./subtask-link";
import {
    buildMediaCorpus,
    formatMediaSize,
    isRenderableInViewer,
    type MediaItem,
    mediaRenderKind,
    useMediaViewerState,
    useNearMedia,
    MediaViewerContext,
    type MediaUrlSource,
    MediaViewer,
    useMediaViewer,
    useRenderableObjectUrl,
} from "./media-viewer";
import {
    applyArgument,
    applyCommand,
    applyFolder,
    type ArgSuggestion,
    argSuggestions,
    type BotCommand,
    CLAUDE_BRIDGE_COMMANDS,
    filterCommands,
    folderSuggestions,
    isCommandMode,
    makeRecentFoldersStore,
    recentFolderArgument,
} from "./slash-palette";
import { conversationSummary } from "./summary";
import { HEADER_MODEL_IN_DEVELOPER, QuietFolds, showsTheWork, useDisplayMode } from "./display-mode";
import { assembleTurns, isOperatorEvent, liveTurnOf, type Turn, threadRows, type ThreadRow } from "./turn-assembly";
import { noticeText, TurnCard, type TurnCardMode, TurnErrorRow } from "./turn-card";
import { V6Icon } from "./v6-icons";
import { applyPaneBand } from "./pane-width";
import { liveLine, type Step, stepSentence, stepsOf } from "./turn-grouping";
import { helperForStep, helpersByTurn, SubagentCard, subagentStatus } from "./subagent-card";
import { HeadlineList } from "./headline-list";
import { previewLine } from "./activity-text";
import {
    compactTokens,
    formatSampleAge,
    isSampleStale,
    modelLine,
    sessionEffortLabel,
    sessionFooter,
    normalizePercent,
    resetDisplay,
    sampleAgeMs,
    usageAccessibleLabel,
    usageShortLabel,
    usageOrderRank,
    usageLevel,
    worstLimit,
} from "./status";
import {
    asNumber,
    asString,
    buildSidebarIndex,
    childrenByParent,
    childrenOf,
    childSidebarPlacement,
    type ClientState,
    type ComposerAttachment,
    type Conversation,
    type DisplayMode,
    type ConversationMissionLink,
    type ConvoPin,
    conversationTitle,
    displaySender,
    eventSnippet,
    type EventPayload,
    hasSubagentChildRows,
    fileKindFromMime,
    IMAGE_FRAME_MAX_HEIGHT_PX,
    imageFrameStyle,
    isNearBottom,
    type MediaDims,
    mediaFileName,
    parseMediaDims,
    type JournalEvent,
    type PendingMessage,
    rendersAsTopLevelRow,
    isSubChat,
    type SessionStatus,
    spawnOutcomeKind,
    spawnOutcomeSnippet,
    type ToolStreamState,
    normalizeServerUrl,
} from "./types";
import {
    useVoiceNoteBarVisible,
    useVoiceRecorder,
    VoiceErrorBanner,
    VoiceMicButton,
    VoiceNoteBar,
    type VoiceRecordingContext,
    VoiceRecordingBar,
} from "./voice-recorder";
import { voiceNoteSessionFor } from "./voice-note-session";
import { ErrorView } from "./error-view";
import { type Feedback, FeedbackContext, useFeedback } from "./feedback";
import {
    CHAT_PANE_NARROW_PX,
    CHATS_FIELD_MAX_PX,
    ChatsLookContext,
    LatestAgentReply,
    StructuredChatEvents,
    useChatsLook,
    type ChatsSkin,
} from "./chats-look";
import {
    boxInitial,
    boxSlot,
    isRoomConversation,
    type ChatTab,
    nextBackgroundExpiry,
    relativeAge,
    workingInBackground,
} from "./new/chats/model";
import { lookAttribute } from "./look";
import { type ListPlace, useWindowedList } from "./windowing";

import { readSplit, usePersistedSplit } from "./use-persisted-split";

const NAV_VIEW = {
    search: "search",
    projects: "missions",
    decisions: "inbox",
    memories: "memories",
    settings: "settings",
} as const;
const NAV_KEY_FOR_VIEW: Record<"missions" | "inbox" | "memories" | "search" | "settings", NavKey | "settings"> = {
    missions: "projects",
    inbox: "decisions",
    memories: "memories",
    settings: "settings",
    search: "search",
};
const LEFT_PANEL_SIZE_KEY = "matron_sidebar_width";
const LEFT_PANEL_DEFAULT_WIDTH = 350;
/** The new Chats look's list column starts wider, as its design draws it. A width the user set
 *  by dragging is kept either way. */
const CHATS_LIST_DEFAULT_WIDTH = 427;
const LEFT_PANEL_MIN_WIDTH = 224;
/** The new frame's list column with nothing stored: the design prototype's 435. */
const SHELL_LEFT_PANEL_DEFAULT_WIDTH = 435;

/**
 * The list's width beside a detail `containerWidth` wide (the rail already taken off). The new
 * frame keeps the split rule (SH-10): the detail never under 416, the list never under 280; the
 * current frame caps the list at half the room.
 */
export function clampLeftPanelWidth(width: number, containerWidth: number, newShell = false): number {
    if (newShell) return splitListWidth(containerWidth, width);
    return Math.max(LEFT_PANEL_MIN_WIDTH, Math.min(width, containerWidth / 2));
}

/** The rail beside the list: the new frame's, or the current frame's. */
const railWidth = (newShell: boolean): number => (newShell ? SHELL_RAIL_WIDTH : NAV_RAIL_WIDTH);

/** The list's width on load: the stored one, else the frame's default (`defaultWidth` in the current frame). */
export function initialLeftPanelWidth(newShell = false, defaultWidth = LEFT_PANEL_DEFAULT_WIDTH): number {
    return clampLeftPanelWidth(
        readSplit(LEFT_PANEL_SIZE_KEY)[1] ?? (newShell ? SHELL_LEFT_PANEL_DEFAULT_WIDTH : defaultWidth),
        document.documentElement.clientWidth - railWidth(newShell),
        newShell,
    );
}
function useLeftPanelResize(newShell: boolean, defaultWidth: number) {
    const room = useSyncExternalStore(subscribeRootWidth, rootWidth);
    return usePersistedSplit(LEFT_PANEL_SIZE_KEY, newShell ? SHELL_LEFT_PANEL_DEFAULT_WIDTH : defaultWidth, (width) =>
        clampLeftPanelWidth(width, room - railWidth(newShell), newShell),
    );
}

/** A group break inside a menu (before Archive, Sign out, View source): one full-bleed hairline. */
export function MenuSeparator(): React.ReactElement {
    return <div className="mj_MenuSeparator" role="separator" />;
}

// EXPORTED: the render callsite uses it, and unit tests import it directly to inject `now`.
// The clock time comes from date-format; only this helper needs the test seam.
export function formatRelativeDay(timestamp: number, now: number = Date.now()): string {
    if (!Number.isFinite(timestamp)) return ""; // Non-finite → no throw, empty string.
    const then = new Date(timestamp);
    if (Number.isNaN(then.getTime())) return ""; // Invalid Date → Intl.format would throw; bail.
    const today = new Date(now);
    const startOf = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayMs = 86_400_000;
    const daysAgo = Math.round((startOf(today) - startOf(then)) / dayMs);
    if (daysAgo === 0) return formatClockTime(timestamp); // Today (including same-day minor-future skew) → clock.
    if (daysAgo >= 1 && daysAgo <= 6) {
        return dateTimeFormat(undefined, { weekday: "short" }).format(then);
    }
    // Older than six days or a genuinely future calendar day falls through to a dated label.
    const sameYear = then.getFullYear() === today.getFullYear();
    return dateTimeFormat(
        undefined,
        sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" },
    ).format(then);
}

// formatRelativeDay for the sidebar, which labels every row on each render: a label depends only
// on the timestamp, today's date and the local zone (including its rules for older dates).
const relativeDayLabels = { day: "", labels: new Map<number, string>() };
export function relativeDayLabel(timestamp: number, now: number): string {
    const day = new Date(now).toDateString() + deviceZoneKey();
    if (day !== relativeDayLabels.day) {
        relativeDayLabels.day = day;
        relativeDayLabels.labels.clear();
    }
    let label = relativeDayLabels.labels.get(timestamp);
    if (label === undefined) {
        label = formatRelativeDay(timestamp, now);
        relativeDayLabels.labels.set(timestamp, label);
    }
    return label;
}

// True when two epoch-ms timestamps fall on the same local calendar day.
export function sameCalendarDay(a: number, b: number): boolean {
    const left = new Date(a);
    const right = new Date(b);
    return (
        left.getFullYear() === right.getFullYear() &&
        left.getMonth() === right.getMonth() &&
        left.getDate() === right.getDate()
    );
}

// Timeline day-divider label: a relative word (Today / Yesterday / weekday within the week)
// joined to an absolute date ("Today · 24 July"), so a scrolled-back reader always has both
// the human anchor and the exact date. EXPORTED for unit tests (inject `now`).
export function formatDayDivider(timestamp: number, now: number = Date.now()): string {
    if (!Number.isFinite(timestamp)) return "";
    const then = new Date(timestamp);
    if (Number.isNaN(then.getTime())) return "";
    const today = new Date(now);
    const startOf = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const daysAgo = Math.round((startOf(today) - startOf(then)) / 86_400_000);
    const sameYear = then.getFullYear() === today.getFullYear();
    const dateStr = dateTimeFormat(
        undefined,
        sameYear ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" },
    ).format(then);
    let word: string | undefined;
    if (daysAgo === 0) word = "Today";
    else if (daysAgo === 1) word = "Yesterday";
    else if (daysAgo >= 2 && daysAgo <= 6) word = dateTimeFormat(undefined, { weekday: "long" }).format(then);
    return word ? `${word} · ${dateStr}` : dateStr;
}

export const formatBytes = formatMediaSize;

function LoginScreen({
    client,
    state,
    initialForgot = false,
    initialServer,
}: {
    client: MatronJournalClient;
    state: ClientState;
    /** Open on the Forgot password? step (from a spent reset link). */
    initialForgot?: boolean;
    /** The server to start with (the journal a reset link came from), else the usual suggestion. */
    initialServer?: string;
}): React.ReactElement {
    // unify step 2: the Mac sign-in layout — one column, labels above fields, submit disabled
    // until the form is valid. When config.json fixes the server the field is hidden and the
    // host is named under the title instead.
    const fixedServer = state.config.journal_server_url?.trim() || undefined;
    const [server, setServer] = useState(() => initialServer ?? client.suggestedServer());
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(state.connectionError);
    // Set after a right password on a two-factor account: the code step replaces the form.
    const [challenge, setChallenge] = useState<TwoFactorChallenge>();
    const [forgot, setForgot] = useState(initialForgot);

    const effectiveServer = fixedServer ?? server;
    const forgotEnabled = useForgotPasswordEnabled(client, effectiveServer);
    useEffect(() => {
        if (forgotEnabled || initialForgot) ForgotPasswordForm.preload().catch(() => undefined);
    }, [forgotEnabled, initialForgot]);
    const canSubmit = !busy && effectiveServer.trim() !== "" && username.trim() !== "" && password !== "";
    const brand = state.config.brand || "Matron";
    const look = useLook("signin");
    useEffect(() => {
        void preloadSignedInSkins();
    }, []);

    const submit = async (event: FormEvent): Promise<void> => {
        event.preventDefault();
        if (!canSubmit) return;
        setBusy(true);
        setError(undefined);
        // Fetched alongside the request, so a two-factor account's code step is ready when it is.
        TwoFactorSignIn.preload().catch(() => undefined);
        try {
            const next = await client.login(effectiveServer, username, password);
            if (next) {
                setPassword("");
                setChallenge(next);
            }
        } catch (loginError) {
            setError(errorMessage(loginError));
        } finally {
            setBusy(false);
        }
    };

    const step =
        forgot && !challenge ? (
            <ForgotPasswordForm
                client={client}
                server={effectiveServer}
                initialIdentifier={username.trim()}
                onBack={() => setForgot(false)}
            />
        ) : challenge ? (
            <TwoFactorSignIn
                client={client}
                challenge={challenge}
                onBack={(message) => {
                    setChallenge(undefined);
                    setError(message);
                }}
            />
        ) : null;

    const view: SignInView = {
        brand,
        logo: matronLogo,
        fixedServer: Boolean(fixedServer),
        autoFocus: !fieldHasFocus(),
        serverNote: fixedServer ? `Signing in to ${hostLabel(fixedServer)}` : undefined,
        server,
        onServer: setServer,
        username,
        onUsername: setUsername,
        password,
        onPassword: setPassword,
        busy,
        canSubmit,
        error,
        forgotEnabled,
        onForgot: () => {
            setError(undefined);
            setForgot(true);
        },
        onSubmit: (event) => void submit(event),
        step,
        privacyPolicyUrl: state.config.privacy_policy_url,
    };

    // The new look's code is in its own chunk; if it cannot be fetched, the current form shows.
    if (look === "new") return <NewSignInScreen view={view} currentLook={<CurrentLoginView view={view} />} />;
    return <CurrentLoginView view={view} />;
}

/** A text field already has focus: a screen that mounts now must not take it away. */
function fieldHasFocus(): boolean {
    const active = document.activeElement;
    return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
}

/** The sign-in screen in the current look. */
function CurrentLoginView({ view }: { view: SignInView }): React.ReactElement {
    return (
        <div className="mj_Login">
            <main className="mj_Login_column">
                <img className="mj_Login_logo" src={view.logo} alt={view.brand} />
                <h1 className="mj_Login_title">Sign in to {view.brand}</h1>
                {view.serverNote && <p className="mj_LoginServerNote">{view.serverNote}</p>}
                {view.step ?? (
                    <form className="mj_LoginForm" onSubmit={view.onSubmit}>
                        {!view.fixedServer && (
                            <label className="mj_LoginField" htmlFor="mj_LoginForm_server">
                                <span className="mj_LoginField_label">Server</span>
                                <input
                                    id="mj_LoginForm_server"
                                    type="text"
                                    inputMode="url"
                                    value={view.server}
                                    onChange={(event) => view.onServer(event.target.value)}
                                    placeholder="https://your-server.example.com"
                                    autoComplete="url"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    required
                                    autoFocus={view.autoFocus}
                                />
                            </label>
                        )}
                        <label className="mj_LoginField" htmlFor="mj_LoginForm_username">
                            <span className="mj_LoginField_label">Username</span>
                            <input
                                id="mj_LoginForm_username"
                                type="text"
                                value={view.username}
                                onChange={(event) => view.onUsername(event.target.value)}
                                placeholder="alice"
                                autoComplete="username"
                                autoCorrect="off"
                                autoCapitalize="none"
                                required
                                autoFocus={view.autoFocus && view.fixedServer}
                            />
                        </label>
                        <label className="mj_LoginField" htmlFor="mj_LoginForm_password">
                            <span className="mj_LoginField_label">Password</span>
                            <input
                                id="mj_LoginForm_password"
                                type="password"
                                value={view.password}
                                onChange={(event) => view.onPassword(event.target.value)}
                                autoComplete="current-password"
                                required
                            />
                        </label>
                        {view.forgotEnabled && (
                            <button
                                type="button"
                                className="mj_LoginForgot"
                                data-action="forgot-password"
                                onClick={view.onForgot}
                            >
                                Forgot password?
                            </button>
                        )}
                        {view.error && (
                            <div className="mj_Error mj_Login_error" role="alert">
                                {view.error}
                            </div>
                        )}
                        <button className="mj_LoginSubmit" type="submit" disabled={!view.canSubmit}>
                            {view.busy ? "Signing in…" : "Sign in"}
                        </button>
                    </form>
                )}
                {view.privacyPolicyUrl && (
                    <a className="mj_PrivacyLink" href={view.privacyPolicyUrl} target="_blank" rel="noreferrer">
                        Privacy policy
                    </a>
                )}
            </main>
        </div>
    );
}

/** The signed-in first screen, before any chat is open: the logo and "Welcome to {brand}". */
function WelcomeScreen({ brand }: { brand: string }): React.ReactElement {
    const look = useLook("signin");
    const current = <CurrentWelcome brand={brand} />;
    return look === "new" ? <NewWelcomeScreen brand={brand} logo={matronLogo} currentLook={current} /> : current;
}

function CurrentWelcome({ brand }: { brand: string }): React.ReactElement {
    return (
        <main className="mj_HomePage mj_HomePage_default">
            <div className="mj_HomePage_default_wrapper">
                <img src={matronLogo} alt={brand} />
                <h1>Welcome to {brand}</h1>
            </div>
        </main>
    );
}

/** Host shown under the sign-in title when the deployment fixes the server: "chat.example.com". */
function hostLabel(url: string): string {
    // normalizeServerUrl resolves the deployment's relative "/" or "/journal" against the page
    // origin, the same way client.login does, so the note names the real host.
    try {
        return new URL(normalizeServerUrl(url)).host;
    } catch {
        return url;
    }
}

/** "New coordinator chat…" starts the session on this model. Must be one a box offers: others are dropped. */
const COORDINATOR_NEW_CHAT_MODEL = "opus";

export function markForKind(kind: string | null | undefined, className?: string): React.ReactElement | null {
    const classes = [className, kind === "codex" ? "mj_OpenAIMark" : "mj_AnthropicMark"].filter(Boolean).join(" ");
    if (kind === "codex") return <OpenAIMark className={classes} />;
    if (kind === "claude") return <AnthropicMark className={classes} />;
    return null;
}

function WorkerMark({
    conversation,
    className,
}: {
    conversation: Conversation;
    className: string;
}): React.ReactElement | null {
    return markForKind(workerKind(conversation), className);
}

type OutcomeClassification = "running" | "completed" | "interrupted" | "failed" | "inactive";

function classifyOutcome(conversation: Conversation): OutcomeClassification {
    if (conversation.session_state === "running") return "running";
    if (conversation.session_state !== "done") return "inactive";
    if (conversation.session_outcome === "interrupted") return "interrupted";
    if (conversation.session_outcome === "failed") return "failed";
    if (conversation.session_outcome === "completed" || conversation.session_outcome == null) return "completed";
    return "inactive";
}

function accessibleOutcome(classification: OutcomeClassification): string {
    return classification === "inactive" ? "status unknown" : classification;
}

function OutcomeGlyph({
    conversation,
    className,
    spinnerClassName,
}: {
    conversation: Conversation;
    className: string;
    spinnerClassName?: string;
}): React.ReactElement {
    const classification = classifyOutcome(conversation);
    if (classification === "running") {
        return <span className={`mj_Spinner${spinnerClassName ? ` ${spinnerClassName}` : ""}`} aria-hidden="true" />;
    }
    if (classification === "interrupted") {
        return <InterruptedIcon className={`${className} mj_InterruptedGlyph`} />;
    }
    if (classification === "failed") {
        return <FailedIcon className={`${className} mj_FailedGlyph`} />;
    }
    if (classification === "completed") {
        return <CheckIcon className={`${className} mj_CompletedGlyph`} aria-hidden="true" />;
    }
    return <InactiveIcon className={`${className} mj_InactiveOutcomeGlyph`} />;
}

/**
 * A subagent row's status glyph, one per state in the v6 language: the turn card's spinner while
 * running, a check once completed, a cross when it failed, an amber dot when interrupted, a
 * muted dot when the state is unknown.
 */
function SubRowStatus({ conversation }: { conversation: Conversation }): React.ReactElement {
    const classification = classifyOutcome(conversation);
    return (
        <span
            className={`mj_ConversationListSubStatus mj_ConversationListSubStatus_${classification}`}
            aria-hidden="true"
        >
            {classification === "running" ? (
                <span className="mj_TurnCard_spinner" />
            ) : classification === "completed" ? (
                <V6Icon name="check" />
            ) : classification === "failed" ? (
                <V6Icon name="x" />
            ) : (
                <span className="mj_ConversationListSubStatus_dot" />
            )}
        </span>
    );
}

// Debounce keystrokes before firing a message-content search request.
const MESSAGE_SEARCH_DEBOUNCE_MS = 200;

/** What a sidebar row does when used; one stable object for the whole list, so a row's props
 *  only change when what it shows changes. */
export interface ConversationRowActions {
    open(conversationId: string, event: React.MouseEvent): void;
    contextMenu(conversationId: string, event: React.MouseEvent<HTMLButtonElement>): void;
    pointerDown(conversationId: string, event: React.PointerEvent<HTMLButtonElement>): void;
    pointerMove(event: React.PointerEvent): void;
    pointerUp(event: React.PointerEvent): void;
    pointerCancel(event: React.PointerEvent): void;
    menuButton(conversationId: string, event: React.MouseEvent<HTMLButtonElement>): void;
    /** The new Chats look's mission line: opens the conversation's mission. */
    openMission(num: number): void;
    openSubagents(conversationId: string): void;
}

interface ConversationRowProps {
    conversation: Conversation;
    isSubagent: boolean;
    /** The last subagent row under its parent: the tree connector ends there. */
    isLastSubagent: boolean;
    /** Developer view shows the snippet's words instead of the activity. */
    developerView: boolean;
    /** A journal pin row: the pin's glyph + label lead, the conversation's title goes secondary. */
    pin?: ConvoPin;
    selected: boolean;
    unread: boolean;
    overrideUnread: boolean;
    pinned: boolean;
    favorite: boolean;
    menuOpen: boolean;
    needsYou: number;
    isNew: boolean;
    timestamp: string;
    /** The displayed age, rather than a changing clock that invalidates every memoised row. */
    age?: string;
    collapsedCount: number;
    subagentCount: number;
    runningSubagents: number;
    /** The agent still works in the background (a lease in force at the list's clock). */
    background: boolean;
    unreadCount: number;
    quiet: boolean;
    collapsedUnread: boolean;
    agents: ClientState["agents"];
    coordinator?: boolean;
    actions: ConversationRowActions;
}

/** One sidebar row. Memoised: the list re-renders on every state change it does not ignore, and
 *  with a thousand rows re-rendering each one is most of the cost of switching conversation. */
const ConversationRow = React.memo(function ConversationRow({
    conversation,
    isSubagent,
    isLastSubagent,
    developerView,
    pin,
    selected,
    unread,
    overrideUnread,
    pinned,
    favorite,
    menuOpen,
    needsYou,
    isNew,
    timestamp,
    age,
    collapsedCount,
    subagentCount,
    runningSubagents,
    background,
    unreadCount,
    quiet,
    collapsedUnread,
    agents,
    coordinator,
    actions,
}: ConversationRowProps): React.ReactElement {
    const outcomeStatus = isSubagent ? accessibleOutcome(classifyOutcome(conversation)) : undefined;
    // Preview parsing belongs inside the memoised row, not on every parent render.
    const preview = developerView
        ? snippetText(conversation.snippet)
        : previewLine({ ...conversation, worker: workerKind(conversation) });
    const chatsSkin = useContext(ChatsLookContext);
    if (chatsSkin && !isSubagent) {
        return (
            <chatsSkin.ChatRow
                conversation={conversation}
                pin={pin}
                pinned={pinned}
                selected={selected}
                unread={unread}
                overrideUnread={overrideUnread}
                menuOpen={menuOpen}
                needsYou={needsYou}
                isNew={isNew}
                timestamp={timestamp}
                lastTs={conversation.last_ts ?? conversation.created_at}
                age={age}
                subagentCount={subagentCount}
                runningSubagents={runningSubagents}
                background={background}
                unreadCount={unreadCount}
                quiet={quiet}
                preview={preview}
                agents={agents}
                coordinator={coordinator}
                actions={actions}
            />
        );
    }
    const name = pin?.label ?? conversationTitle(conversation);
    return (
        <div className="mj_ConversationListItem_wrapper" role="listitem">
            <button
                className={`mj_ConversationListItem${selected ? " mj_ConversationListItem_selected" : ""}${
                    isSubagent
                        ? ` mj_ConversationListItem_sub${isLastSubagent ? " mj_ConversationListItem_subLast" : ""}`
                        : ""
                }`}
                type="button"
                aria-current={selected ? "page" : undefined}
                aria-label={`Open ${isSubagent ? "subagent" : "room"} ${name}${outcomeStatus ? `, ${outcomeStatus}` : ""}, last activity ${timestamp}${isNew ? ", new session" : ""}${
                    needsYou > 0 ? `, ${needsYou} ${needsYou === 1 ? "item needs" : "items need"} you` : ""
                }${overrideUnread ? ", marked unread" : ""}${
                    collapsedCount > 0
                        ? `, ${collapsedCount} subagent${collapsedCount === 1 ? "" : "s"} hidden${collapsedUnread ? " (unread)" : ""}`
                        : ""
                }`}
                onClick={(event) => actions.open(conversation.id, event)}
                onContextMenu={(event) => actions.contextMenu(conversation.id, event)}
                onPointerDown={(event) => actions.pointerDown(conversation.id, event)}
                onPointerMove={actions.pointerMove}
                onPointerUp={actions.pointerUp}
                onPointerCancel={actions.pointerCancel}
            >
                {/* §118 leading-glyph precedence. Subagent rows show one status glyph (the v6
                    spinner while running, a check once done) on a tree connector from the
                    parent. Parent rows keep the shipped pin-or-status behaviour (star renders
                    separately before the meta). */}
                {isSubagent ? (
                    <SubRowStatus conversation={conversation} />
                ) : pin ? (
                    <span className="mj_ConversationListPinGlyph mj_PinGlyph" aria-hidden="true">
                        {conversation.parent_convo_id && !pin.emoji.trim() ? <V6Icon name="helper" /> : pinGlyph(pin)}
                    </span>
                ) : pinned ? (
                    <span className="mj_ConversationListPinGlyph">
                        <PinIcon aria-hidden />
                    </span>
                ) : (
                    <span
                        className={`mj_ConversationListStatus mj_ConversationListStatus_${
                            conversation.session_state === "running" ? "running" : "idle"
                        }`}
                        aria-hidden="true"
                    />
                )}
                <span className={`mj_ConversationListText${unread ? " mj_ConversationListText_unread" : ""}`}>
                    <span className="mj_ConversationListName" title={name} data-testid="conversation-name">
                        {pin ? name : <TaggedTitle conversation={conversation} agents={agents} />}
                    </span>
                    <span className="mj_ConversationListMeta" title={pin ? displayTitle(conversation) : preview}>
                        {pin ? (
                            <>
                                <span className="mj_ConversationListSnippet">
                                    <TaggedTitle conversation={conversation} agents={agents} />
                                </span>
                                <span className="mj_ConversationListDot"> · </span>
                            </>
                        ) : (
                            preview && (
                                <>
                                    <span
                                        className={`mj_ConversationListSnippet${isSubagent ? " mj_ConversationListPreview" : ""}`}
                                    >
                                        {preview}
                                    </span>
                                    <span className="mj_ConversationListDot"> · </span>
                                </>
                            )
                        )}
                        <span className="mj_ConversationListTime">{timestamp}</span>
                    </span>
                </span>
                {favorite && (
                    <span className="mj_ConversationListStarGlyph">
                        <StarFilledIcon aria-hidden />
                    </span>
                )}
                <span className="mj_ConversationListTrailing">
                    {collapsedCount > 0 && (
                        // Decorative: the hidden-child count + unread state are announced via the
                        // containing row button's aria-label (a nested label here would be silent to AT).
                        <span
                            className={`mj_ConversationListCollapsedSubs${
                                collapsedUnread ? " mj_ConversationListCollapsedSubs_unread" : ""
                            }`}
                            aria-hidden="true"
                        >
                            <ChevronLeftIcon aria-hidden />
                            {collapsedCount}
                            {collapsedUnread && <span className="mj_UnreadDot" aria-hidden />}
                        </span>
                    )}
                    {/* Mac order: New, then what needs you, then unread. Announced via the row's
                        aria-label, like the collapsed-children chip above. */}
                    {(isNew || needsYou > 0 || conversation.unread_count > 0 || overrideUnread) && (
                        <span className="mj_ConversationListBadges">
                            {isNew && (
                                <span className="mj_ConversationListNew" aria-hidden="true">
                                    New
                                </span>
                            )}
                            <NeedsYouBadge count={needsYou} />
                            {conversation.unread_count > 0 ? (
                                <span className="mj_UnreadBadge" aria-label={`${conversation.unread_count} unread`}>
                                    {conversation.unread_count}
                                </span>
                            ) : overrideUnread ? (
                                <span className="mj_UnreadDot" aria-hidden />
                            ) : null}
                        </span>
                    )}
                </span>
            </button>
            {/* The row menu opens via right-click / long-press for pointer + touch. This
                trigger is invisible to mouse users (no hover reveal) but appears on
                keyboard focus, so keyboard/AT users keep a discoverable, operable route. */}
            <button
                className="mj_ConversationMenu_trigger"
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Conversation options"
                onPointerDown={trackOpeningPointer}
                onPointerCancel={trackOpeningPointer}
                onClick={(event) => actions.menuButton(conversation.id, event)}
            >
                <KebabIcon />
            </button>
        </div>
    );
});

const PeopleSection = deferred(
    () => import(/* webpackChunkName: "people-chat" */ "./people-chat").then((ui) => ui.PeopleSection),
    () => null,
    false,
);
const PeopleNewMenu = deferred(
    () => import(/* webpackChunkName: "people-chat-start" */ "./PeopleChatStart").then((ui) => ui.PeopleNewMenu),
    (_props, failed) =>
        failed && (
            <div role="alert" className="mj_ConversationListEmpty">
                Couldn’t load New chat.{" "}
                <button type="button" onClick={() => void PeopleNewMenu.preload().catch(() => undefined)}>
                    Try again
                </button>
            </div>
        ),
    false,
);
const PeopleScreen = deferred(
    () => import(/* webpackChunkName: "people-chat" */ "./people-chat").then((ui) => ui.PeopleScreen),
    ({ client }, failed) => (
        <>
            <button type="button" className="mj_BackButton" onClick={() => client.clearSelection()}>
                Back to conversations
            </button>
            <p role="status">{failed ? "People chat could not load." : "Loading chat…"}</p>
        </>
    ),
    false,
);

function ConversationListView({
    client,
    state,
    width,
    settingsHost,
}: {
    client: MatronJournalClient;
    state: ClientState;
    width: number;
    settingsHost?: HTMLDivElement | null;
}): React.ReactElement {
    useContext(DeviceZone);
    const [offerPinSuccessor] = usePinSuccessorHint(state.session);
    const displayMode = useDisplayMode(client);
    const developerView = showsTheWork(displayMode);
    const quiet = displayMode === "quiet";
    const [query, setQuery] = useState("");
    const [currentTab, setTab] = useState<"active" | "favorites" | "archived">("active");
    // The new Chats look: its own tabs (All, Needs you, Rooms, Archived), a box filter and the
    // pins fold. The current look keeps Active / Favorites / Archived.
    const chatsSkin = useContext(ChatsLookContext);
    const chatsOn = Boolean(chatsSkin);
    const [chatTab, setChatTab] = useState<ChatTab>("all");
    const [boxFilter, setBoxFilter] = useState<number | null>(null);
    useEffect(() => {
        if (!state.roomsListRequest) return;
        setChatTab("rooms");
        setBoxFilter(null);
        setQuery("");
    }, [state.roomsListRequest]);
    const [pinsExpanded, setPinsExpanded] = useState(false);
    const tab: "active" | "favorites" | "archived" = chatsOn
        ? chatTab === "archived"
            ? "archived"
            : "active"
        : currentTab;
    const [accountOpen, setAccountOpen] = useState(false);
    // A contact invite sheet opens over Settings or over the chats, and takes that screen's look.
    const settingsLook = useLook("settings");
    const chatsLook = useLook("chats");
    const routedSettings = state.trackerView?.open && state.trackerView.view === "settings";
    const inviteSheetLook = accountOpen || routedSettings ? settingsLook : chatsLook;
    const [newSessionOpen, setNewSessionOpen] = useState(false);
    const [peopleNew, setPeopleNew] = useState(false);
    const newChatButton = useRef<HTMLButtonElement>(null);
    const shellVariant = useLook("shell");
    const shellLook = process.env.MATRON_FIXTURES === "false" ? "new" : shellVariant;
    const phoneWide = useWindowAtMost(SHELL_PHONE_MAX);
    const moreNavigation = useContext(MoreNavigationContext);
    const listPanelRef = useRef<HTMLElement>(null);
    useFocusPageWhenChatListHides(listPanelRef, shellLook !== "new" || shellChatListShown(state));
    // The Coordinator's sheets (chooser, its new chat, Routines), one at a time. Opened from
    // Settings, they take its place and give it back when they close, as the Mac's sit over it.
    // "assigning": the new chat exists and PUT /coordinator is in flight; nothing shows.
    const [coordinatorSheet, setCoordinatorSheet] = useState<{
        kind: "chooser" | "new-chat" | "assigning" | "routines";
        fromSettings: boolean;
        error?: string;
    } | null>(null);
    const coordinatorSheetRef = useRef(coordinatorSheet);
    coordinatorSheetRef.current = coordinatorSheet;
    const [pinDialog, setPinDialog] = useState<PinDialogTarget>();
    const [conversationMenu, setConversationMenu] = useState<{
        conversationId: string;
        left: number;
        top: number;
        tap?: OpeningTap | null;
    }>();
    const conversationMenuRef = useRef(conversationMenu);
    const conversationMenuElementRef = useRef<HTMLDivElement>(null);
    const conversationMenuOpenerRef = useRef<HTMLElement | null>(null);
    // Pending rAF id for the post-menu-action focus restore; cancelled before re-scheduling
    // and on unmount so a stale callback can never steal focus (see restoreFocusAfterMenuAction).
    const restoreFocusFrameRef = useRef<number | undefined>(undefined);
    const longPressTargetRef = useRef<{ conversationId: string; row: HTMLButtonElement } | undefined>(undefined);
    const longPressFiredRef = useRef(false);
    const longPressScrollCleanupRef = useRef<() => void>(() => undefined);
    const openConversationMenuRef = useRef<
        (conversationId: string, left: number, top: number, opener: HTMLElement, tap?: OpeningTap | null) => void
    >(() => undefined);
    const longPressControllerRef = useRef<LongPressController | undefined>(undefined);
    // The effect below records the first snapshot without announcing it. No need to
    // classify every subagent again on each render just to initialise an existing ref.
    const childOutcomesRef = useRef(new Map<string, OutcomeClassification>());
    const [outcomeAnnouncement, setOutcomeAnnouncement] = useState<string>();
    const [, forceDayTick] = useReducer((n) => n + 1, 0);

    useEffect(() => {
        const nextOutcomes = new Map<string, OutcomeClassification>();
        const changes: string[] = [];
        for (const conversation of state.conversations) {
            if (!isSubChat(conversation)) continue;
            const outcome = classifyOutcome(conversation);
            nextOutcomes.set(conversation.id, outcome);
            const previous = childOutcomesRef.current.get(conversation.id);
            if (previous !== undefined && previous !== outcome) {
                changes.push(
                    `${chatsSkin?.chatTopicTitle(conversation) ?? conversationTitle(conversation)}, ${accessibleOutcome(outcome)}`,
                );
            }
        }
        childOutcomesRef.current = nextOutcomes;
        if (changes.length > 0) setOutcomeAnnouncement(changes.join("; "));
    }, [state.conversations, chatsSkin]);

    useEffect(() => {
        const now = new Date();
        const renderedAt = new Date(renderNow);
        if (
            renderedAt.getFullYear() !== now.getFullYear() ||
            renderedAt.getMonth() !== now.getMonth() ||
            renderedAt.getDate() !== now.getDate()
        ) {
            forceDayTick();
        }
        const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
        const timer = setTimeout(forceDayTick, nextMidnight - now.getTime() + 1000);
        return () => clearTimeout(timer);
    });

    // A background-work lease runs out without a frame: one timer to the soonest expiry redraws the
    // list then, so its quieter ring goes away on time. Re-armed on every render, never polled.
    // A timer can fire early by the clock (the system clock moved back while it was armed), so the
    // callback re-arms for what is left rather than redrawing a ring that is still due.
    const nextLeaseExpiry = nextBackgroundExpiry(state.conversations, Date.now());
    useEffect(() => {
        if (nextLeaseExpiry === undefined) return;
        let timer: ReturnType<typeof setTimeout>;
        const arm = (): void => {
            timer = setTimeout(
                () => {
                    if (Date.now() <= nextLeaseExpiry) arm();
                    else forceDayTick();
                },
                Math.max(0, nextLeaseExpiry - Date.now()) + 50,
            );
        };
        arm();
        return () => clearTimeout(timer);
    }, [nextLeaseExpiry]);

    // Message-content search (Apple-parity "Messages" section). The box already filters chat
    // titles in-memory as you type; here we additionally hit the server's FTS endpoint, debounced
    // so keystrokes don't each fire a request. Clearing the box drops the section immediately.
    useEffect(() => {
        if (!query.trim()) {
            void client.searchMessages("");
            return;
        }
        const timer = setTimeout(() => void client.searchMessages(query), MESSAGE_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [query, client]);

    conversationMenuRef.current = conversationMenu;
    openConversationMenuRef.current = (conversationId, left, top, opener, tap): void => {
        setAccountOpen(false);
        setNewSessionOpen(false);
        conversationMenuOpenerRef.current = opener;
        setConversationMenu({ conversationId, left, top, tap });
    };
    if (!longPressControllerRef.current) {
        longPressControllerRef.current = createLongPressController({
            delayMs: 500,
            onFire: () => {
                const target = longPressTargetRef.current;
                longPressScrollCleanupRef.current();
                if (!target) return;
                const rect = target.row.getBoundingClientRect();
                longPressFiredRef.current = true;
                openConversationMenuRef.current(target.conversationId, rect.right, rect.top, target.row);
            },
        });
    }

    const closeConversationMenu = useCallback((restoreFocus = false): void => {
        if (!conversationMenuRef.current) return;
        setConversationMenu(undefined);
        if (restoreFocus) conversationMenuOpenerRef.current?.focus();
    }, []);

    const openSettings = (): void => {
        setNewSessionOpen(false);
        if (settingsLook === "new" && shellLook === "new") {
            selectNav("settings");
            moreNavigation?.leaveMore();
        } else {
            closeConversationMenu();
            setAccountOpen(true);
        }
    };

    // The new frame's ⌘, in the installed window.
    useShortcutCommand("openSettings", openSettings);
    // ⌘N and ⇧⌘F (shortcuts.ts). Like the Mac, search-all-chats acts only on Conversations,
    // where its field is.
    useShortcutCommand("newSession", () => {
        setAccountOpen(false);
        closeConversationMenu();
        setNewSessionOpen(true);
    });
    useShortcutCommand("searchAllChats", () => {
        if (state.trackerView?.open) return;
        const field = document.getElementById("conversation-search-input") as HTMLInputElement | null;
        field?.focus();
        field?.select();
    });

    // After a menu ACTION (mark-read/archive/unarchive) the focused menuitem unmounts, and
    // archive/unarchive also remove the originating row — so restoring to the opener only works
    // when it survives. Defer past the state-change re-render, then focus the opener if it's still
    // connected (mark-read), else the always-present search input, so keyboard focus never falls
    // through to document.body.
    const restoreFocusAfterMenuAction = useCallback((): void => {
        const opener = conversationMenuOpenerRef.current;
        // Cancel any still-pending restore before scheduling a new one. Without this the
        // leaked callback fires on a LATER tick (or in a later test), finds its opener
        // disconnected, and yanks focus to the search input — a real focus-steal, and the
        // source of the flaky keyboard-focus test.
        cancelAnimationFrame(restoreFocusFrameRef.current as number);
        restoreFocusFrameRef.current = requestAnimationFrame(() => {
            restoreFocusFrameRef.current = undefined;
            if (opener && opener.isConnected) opener.focus();
            else document.getElementById("conversation-search-input")?.focus();
        });
    }, []);

    const cancelLongPress = useCallback((): void => {
        longPressControllerRef.current?.onPointerCancel();
        longPressTargetRef.current = undefined;
        longPressFiredRef.current = false;
        longPressScrollCleanupRef.current();
    }, []);

    const listenForLongPressScroll = useCallback((): void => {
        longPressScrollCleanupRef.current();
        const onScroll = (): void => cancelLongPress();
        document.addEventListener("scroll", onScroll, true);
        longPressScrollCleanupRef.current = () => {
            document.removeEventListener("scroll", onScroll, true);
            longPressScrollCleanupRef.current = () => undefined;
        };
    }, [cancelLongPress]);

    useEffect(
        () => () => {
            longPressControllerRef.current?.onPointerCancel();
            longPressScrollCleanupRef.current();
            if (restoreFocusFrameRef.current != null) cancelAnimationFrame(restoreFocusFrameRef.current);
        },
        [],
    );

    useEffect(() => {
        if (!conversationMenu || chatsOn) return;
        const onPointerDown = (event: PointerEvent): void => {
            if (!conversationMenuRef.current || conversationMenuElementRef.current?.contains(event.target as Node))
                return;
            closeConversationMenu();
        };
        const onKeyDown = (event: KeyboardEvent): void => {
            if (conversationMenuRef.current && event.key === "Escape") closeConversationMenu(true);
        };
        const onScroll = (): void => {
            if (conversationMenuRef.current) closeConversationMenu();
        };
        document.addEventListener("pointerdown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("scroll", onScroll, true);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("scroll", onScroll, true);
        };
    }, [Boolean(conversationMenu), closeConversationMenu, chatsOn]);

    useLayoutEffect(() => {
        if (!conversationMenu || !conversationMenuElementRef.current) return;
        const rect = conversationMenuElementRef.current.getBoundingClientRect();
        const left = Math.max(8, Math.min(conversationMenu.left, window.innerWidth - rect.width - 8));
        const top = Math.max(8, Math.min(conversationMenu.top, window.innerHeight - rect.height - 8));
        if (left !== conversationMenu.left || top !== conversationMenu.top) {
            setConversationMenu({ ...conversationMenu, left, top });
        }
    }, [conversationMenu]);

    useLayoutEffect(() => {
        if (!conversationMenu) return;
        conversationMenuElementRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, [conversationMenu]);
    // ONE canonical index feeds BOTH sidebar paths here (top-level fallback + nested
    // splice) AND the client-side selection/unread/mark-all consumers, so "rendered" and
    // "selectable/counted" can never diverge. rendersAsTopLevelRow: a non-child always
    // renders top-level; a child renders top-level only when childSidebarPlacement says so
    // (orphan → always; parent exists → running-only, and then only when it can't nest).
    const sidebarIndex = useMemo(
        () => buildSidebarIndex(state.conversations, state.archivedIds, state.collapsedSubagentParentIds, chatsOn),
        [state.conversations, state.archivedIds, state.collapsedSubagentParentIds, chatsOn],
    );
    const childIndex = useMemo(() => childrenByParent(state.conversations), [state.conversations]);
    // Keyed on the open-items array, which the client replaces whenever an item changes, so the
    // memoised list re-renders (inboxItems is not in CONVERSATION_LIST_IGNORED_STATE) and the
    // counts are rebuilt only then, not on every row render.
    const needsYouCounts = useMemo(() => needsYouByConversation(state.inboxItems), [state.inboxItems]);
    const chatNeedsYouCounts = useMemo(
        () => chatsSkin?.sidebarNeedsYou(needsYouCounts, childIndex) ?? needsYouCounts,
        [chatsSkin, needsYouCounts, childIndex],
    );
    // Only parents with helpers need a summary. Reuse those summaries across list updates
    // (selection, connection state, etc.) that cannot change a helper's badges.
    const subagentSummaries = useMemo(
        () =>
            chatsSkin &&
            new Map(
                Array.from(childIndex, ([id, children]) => [
                    id,
                    chatsSkin.sidebarSubagentSummary(children, state.unreadOverrideIds, needsYouCounts),
                ]),
            ),
        [chatsSkin, childIndex, state.unreadOverrideIds, needsYouCounts],
    );
    const childRowsOf = (parentId: string): Conversation[] => childIndex.get(parentId) ?? [];
    const isTopLevelRow = (conversation: Conversation): boolean => rendersAsTopLevelRow(conversation, sidebarIndex);
    const coordinatorId = state.coordinatorConvoId;
    // Journal pins (when this journal has them) replace the browser-local pinned set outright.
    const journalPins = state.journalPins;
    const pinsById = useMemo(() => new Map(journalPins?.map((pin) => [pin.convo_id, pin])), [journalPins]);
    const isPinned = (id: string): boolean => (journalPins ? pinsById.has(id) : state.pinnedIds.has(id));
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const matchesSearch = useCallback(
        (conversation: Conversation) => {
            if (!normalizedQuery) return true;
            const raw = `${conversation.title} ${conversation.id} ${conversation.snippet}`.toLocaleLowerCase();
            return (
                raw.includes(normalizedQuery) ||
                !!chatsSkin?.chatTitleMatches(
                    conversation,
                    normalizedQuery,
                    pinsById.get(conversation.id),
                    conversation.id === coordinatorId,
                )
            );
        },
        [normalizedQuery, chatsSkin, pinsById, coordinatorId],
    );
    const conversations = useMemo(
        () =>
            state.conversations.filter(
                (conversation) => rendersAsTopLevelRow(conversation, sidebarIndex) && matchesSearch(conversation),
            ),
        [state.conversations, sidebarIndex, matchesSearch],
    );
    const activeAll = conversations.filter((conversation) => !state.archivedIds.has(conversation.id));
    const active = [
        ...activeAll.filter((conversation) => isPinned(conversation.id)),
        ...activeAll.filter((conversation) => !isPinned(conversation.id)),
    ];
    // the Archived tab lists EVERY archived conversation flat — including an archived
    // CHILD of an active parent, which `conversations` drops via isTopLevelRow (so it can be
    // nested under its live parent in Active). Deriving the archived set from the full list
    // (not the filtered `conversations`) keeps that child discoverable + it renders flat,
    // matching how archived parents already render. Search still applies.
    const archived = useMemo(
        () =>
            state.conversations.filter(
                (conversation) => state.archivedIds.has(conversation.id) && matchesSearch(conversation),
            ),
        [state.archivedIds, state.conversations, matchesSearch],
    );
    const chatAgents = useMemo(
        () => chatsSkin?.chatAgentRoster(state.agentDevices, state.agents) ?? state.agents,
        [chatsSkin, state.agents, state.agentDevices],
    );
    const filterBoxes = chatsSkin?.filterBoxes(state.conversations, chatAgents, coordinatorId) ?? [];
    // A box that has left the list (its chats archived or gone) no longer filters anything.
    const activeBox = boxFilter !== null && filterBoxes.some((box) => box.id === boxFilter) ? boxFilter : null;
    useEffect(() => {
        if (boxFilter !== null && activeBox === null) setBoxFilter(null);
    }, [boxFilter, activeBox]);
    const inBox = (conversation: Conversation | undefined): boolean =>
        activeBox === null || conversation?.agent_device_id === activeBox;
    const visibleRows =
        tab === "favorites"
            ? active.filter((conversation) => state.favoriteIds.has(conversation.id))
            : tab === "archived"
              ? chatsOn
                  ? archived.filter(inBox)
                  : archived
              : chatsSkin && chatTab !== "archived"
                ? chatsSkin.filterChatTab(active, chatTab, inBox, chatNeedsYouCounts)
                : active;
    const chatTabCounts = chatsSkin?.chatTabCounts(
        state.conversations,
        state.archivedIds,
        inBox,
        isTopLevelRow,
        chatNeedsYouCounts,
    );
    const hasAnyActive = state.conversations.some(
        (conversation) => !state.archivedIds.has(conversation.id) && isTopLevelRow(conversation),
    );
    const hasAnyFavorite = state.conversations.some(
        (conversation) =>
            state.favoriteIds.has(conversation.id) &&
            !state.archivedIds.has(conversation.id) &&
            isTopLevelRow(conversation),
    );
    // Count every archived conversation (parents AND archived children of active parents) so
    // the tab badge matches the flat Archived list they render into.
    const archivedTotal = state.conversations.filter((conversation) => state.archivedIds.has(conversation.id)).length;
    // Visibility is computed from the UNFILTERED conversation set (minus archived), NOT the
    // search-filtered `active` — mark-all operates on the full active partition regardless of
    // the search box, so the button must not vanish just because the search hides the unread rows.
    const hasActiveUnread = state.conversations.some(
        (conversation) =>
            effectiveUnread(conversation, state.unreadOverrideIds) &&
            !state.archivedIds.has(conversation.id) &&
            (chatsOn || isTopLevelRow(conversation)),
    );
    const menuConversation = conversationMenu ? sidebarIndex.byId.get(conversationMenu.conversationId) : undefined;

    const menuUnread =
        menuConversation &&
        (effectiveUnread(menuConversation, state.unreadOverrideIds) ||
            (chatsOn &&
                childRowsOf(menuConversation.id).some((child) => effectiveUnread(child, state.unreadOverrideIds))));
    useEffect(() => {
        if (conversationMenu && !menuConversation) closeConversationMenu();
    }, [conversationMenu, menuConversation, closeConversationMenu]);

    const openAtElement = useCallback(
        (conversationId: string, anchor: HTMLElement, opener: HTMLElement = anchor, tap?: OpeningTap | null): void => {
            const rect = anchor.getBoundingClientRect();
            openConversationMenuRef.current(conversationId, rect.right, rect.bottom, opener, tap);
        },
        [],
    );
    // Built once: every handler reads refs or stable callbacks, so the memoised rows never see a
    // new actions object.
    const rowActions = useMemo<ConversationRowActions>(
        () => ({
            open(conversationId, event) {
                if (longPressFiredRef.current) {
                    longPressFiredRef.current = false;
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                void client.selectConversation(conversationId);
            },
            contextMenu(conversationId, event) {
                event.preventDefault();
                const keyboardTriggered = event.clientX === 0 && event.clientY === 0;
                if (keyboardTriggered) {
                    // The trigger is a sibling of this row. Find it only for a keyboard menu
                    // instead of retaining a DOM ref and callback for every row in the list.
                    const trigger =
                        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                            ".mj_ConversationMenu_trigger",
                        );
                    openAtElement(conversationId, trigger ?? event.currentTarget, event.currentTarget);
                    return;
                }
                openConversationMenuRef.current(conversationId, event.clientX, event.clientY, event.currentTarget);
            },
            pointerDown(conversationId, event) {
                if (event.pointerType !== "touch") return;
                longPressTargetRef.current = { conversationId, row: event.currentTarget };
                longPressFiredRef.current = false;
                longPressControllerRef.current?.onPointerDown(event.clientX, event.clientY);
                listenForLongPressScroll();
            },
            pointerMove(event) {
                if (event.pointerType !== "touch") return;
                longPressControllerRef.current?.onPointerMove(event.clientX, event.clientY);
                if (!longPressControllerRef.current?.isPending && !longPressControllerRef.current?.didFire) {
                    longPressScrollCleanupRef.current();
                }
            },
            pointerUp(event) {
                if (event.pointerType !== "touch") return;
                longPressControllerRef.current?.onPointerUp();
                longPressTargetRef.current = undefined;
                longPressScrollCleanupRef.current();
            },
            pointerCancel(event) {
                if (event.pointerType === "touch") cancelLongPress();
            },
            menuButton(conversationId, event) {
                event.stopPropagation();
                openAtElement(conversationId, event.currentTarget, event.currentTarget, openingTap(event));
            },
            openSubagents(id) {
                const children = childrenOf(client.getSnapshot().conversations, id);
                const child = children.find((entry) => entry.session_state === "running") ?? children[0];
                if (!child) return;
                void client.selectConversation(id);
                client.openSubChat(child.id);
            },
            openMission(num) {
                client.openTrackerMission(num);
            },
        }),
        [client, openAtElement, listenForLongPressScroll, cancelLongPress],
    );

    const navActive: NavKey | "settings" = state.trackerView?.open
        ? NAV_KEY_FOR_VIEW[state.trackerView.view ?? "inbox"]
        : state.opsView?.open
          ? "ops"
          : "conversations";
    const needsYouTotal = forYouCount(state) ?? 0;
    // The Projects badge: what needs the user across the missions (the Mac's Missions total).
    const projectsNeedsYouTotal = projectsNeedsYou(state.inboxItems, state.missions);
    const closeSettings = (): void => {
        setAccountOpen(false);
        if (routedSettings) {
            if (moreNavigation?.canBack) moreNavigation.back();
            else {
                client.closeTrackerView();
                if (phoneWide) moreNavigation?.openMore();
            }
        }
    };
    const closeCoordinatorSheet = (): void => {
        if (coordinatorSheet?.fromSettings && !routedSettings) setAccountOpen(true);
        setCoordinatorSheet(null);
    };
    const coordinatorConversation = coordinatorId ? sidebarIndex.byId.get(coordinatorId) : undefined;
    const coordinatorUnread = coordinatorConversation
        ? Math.max(
              coordinatorConversation.unread_count,
              state.unreadOverrideIds.has(coordinatorConversation.id) ? 1 : 0,
          )
        : 0;
    const renderNow = Date.now();
    const pinnedRows = journalPins ? [] : visibleRows.filter((conversation) => state.pinnedIds.has(conversation.id));
    const unpinnedRows = journalPins
        ? visibleRows.filter(
              (conversation) => tab !== "active" || (chatsOn && chatTab !== "all") || !pinsById.has(conversation.id),
          )
        : visibleRows.filter((conversation) => !state.pinnedIds.has(conversation.id));
    const peopleRows = visibleRows.filter((conversation) => conversation.people_chat);
    const rowGroups = [
        ...(pinnedRows.some((row) => !row.people_chat)
            ? [{ label: "Pinned", rows: pinnedRows.filter((row) => !row.people_chat) }]
            : []),
        ...groupByDay(peopleRows.length ? unpinnedRows.filter((row) => !row.people_chat) : unpinnedRows, renderNow),
    ];
    // The journal's Pinned section (Active tab only), in the journal's position order. Each pin
    // keeps its conversation (absent when the journal flags it missing or this tab hasn't seen
    // it); the search box matches the pin label as well as the conversation's title. An archived
    // pin moves to the Archived tab with its conversation, as a browser-local pin always did —
    // unless it is missing (no row there to manage it from) or offers a successor (the prompt to
    // move the pin off the archived chat).
    const shownPins = useMemo(
        () => (journalPins ?? []).filter((pin) => pin.missing || pin.successor || !state.archivedIds.has(pin.convo_id)),
        [journalPins, state.archivedIds],
    );
    const pinSection =
        journalPins && tab === "active" && (!chatsOn || chatTab === "all")
            ? shownPins
                  .map((pin) => ({
                      pin,
                      conversation: pin.missing ? undefined : sidebarIndex.byId.get(pin.convo_id),
                  }))
                  .filter(({ conversation }) => !conversation?.people_chat)
                  // New look: pins follow the box filter too (a missing pin only shows unfiltered).
                  .filter(({ conversation }) => !chatsOn || activeBox === null || inBox(conversation))
                  .filter(({ pin, conversation }) => {
                      if (!normalizedQuery) return true;
                      if (chatsOn && conversation && matchesSearch(conversation)) return true;
                      return `${pin.label} ${conversation ? `${conversation.title} ${conversation.snippet}` : ""}`
                          .toLocaleLowerCase()
                          .includes(normalizedQuery);
                  })
            : [];
    const pinFold = chatsSkin?.foldChatPins(pinSection, pinsExpanded, state, chatNeedsYouCounts) ?? {
        shown: pinSection,
        hidden: 0,
        foldable: false,
    };
    // Move up / Move down step through the pins the Pinned section shows (hidden archived pins
    // keep their place but are hopped over, so every step moves the row on screen).
    const menuPinIndex = conversationMenu
        ? shownPins.findIndex((pin) => pin.convo_id === conversationMenu.conversationId)
        : -1;
    const shownPinIds = shownPins.map((pin) => pin.convo_id);
    const nestedChildRows = (conversation: Conversation): React.ReactElement[] =>
        tab === "archived" || chatsOn
            ? []
            : childRowsOf(conversation.id)
                  .filter(
                      (child) =>
                          !state.archivedIds.has(child.id) &&
                          // A pinned sub-chat is drawn once, in the Pinned section.
                          !pinsById.has(child.id) &&
                          childSidebarPlacement(child, sidebarIndex) === "nested",
                  )
                  .map((child, index, list) => renderConversation(child, true, index === list.length - 1));
    const renderConversation = (
        conversation: ClientState["conversations"][number],
        isSubagent = false,
        isLastSubagent = false,
        // A journal pin row: the pin's glyph + label lead, the conversation's title goes secondary.
        pin = chatsOn ? pinsById.get(conversation.id) : undefined,
    ): React.ReactElement => {
        const selected = state.selectedConversationId === conversation.id;
        const overrideUnread = state.unreadOverrideIds.has(conversation.id) && conversation.unread_count === 0;
        // Items this conversation raised that wait on the user, and the "New" marker on a session
        // that arrived unasked and has not been opened (a room's title, or a child's parent link,
        // can land after the mark).
        const needsYou = needsYouCounts.get(conversation.id) ?? 0;
        const isNew =
            !selected &&
            !isSubagent &&
            !isSubChat(conversation) &&
            state.newConversationIds.has(conversation.id) &&
            !isAgentRoomTitle(conversation.title);
        // The old-look disclosure counts only the running children it hides.
        const collapsedSubagentChildren =
            !isSubagent &&
            !chatsOn &&
            state.collapsedSubagentParentIds.has(conversation.id) &&
            hasSubagentChildRows(conversation, sidebarIndex)
                ? childRowsOf(conversation.id).filter(
                      (child) =>
                          !state.archivedIds.has(child.id) &&
                          // A pinned sub-chat stays in the Pinned section; collapse never hides it.
                          !pinsById.has(child.id) &&
                          child.session_state === "running",
                  )
                : undefined;
        const subagents = subagentSummaries?.get(conversation.id);
        const collapsedSubagentCount = collapsedSubagentChildren?.length ?? 0;
        // Collapse removes each hidden child's own inline row + unread badge. If any hidden child
        // is still unread, the chip must carry that signal — otherwise a streaming child's unread
        // surfaces nowhere (the aggregate badge already excludes nested children, and the strip
        // pills never show unread). Measured over the SAME set the count derives from.
        const collapsedSubagentUnread =
            collapsedSubagentChildren?.some((child) => effectiveUnread(child, state.unreadOverrideIds)) ?? false;
        return (
            <ConversationRow
                key={conversation.id}
                conversation={conversation}
                isSubagent={isSubagent}
                pin={pin?.missing ? undefined : pin}
                selected={selected}
                unread={effectiveUnread(conversation, state.unreadOverrideIds) || !!subagents?.unread}
                overrideUnread={overrideUnread}
                pinned={isPinned(conversation.id)}
                favorite={!chatsOn && state.favoriteIds.has(conversation.id)}
                menuOpen={conversationMenu?.conversationId === conversation.id}
                needsYou={needsYou}
                isNew={isNew}
                timestamp={relativeDayLabel(conversation.last_ts ?? conversation.created_at, renderNow)}
                age={chatsOn ? relativeAge(renderNow - (conversation.last_ts ?? conversation.created_at)) : undefined}
                subagentCount={subagents?.count ?? 0}
                runningSubagents={subagents?.running ?? 0}
                background={workingInBackground(conversation, renderNow)}
                unreadCount={conversation.unread_count + (subagents?.unread ?? 0)}
                quiet={quiet}
                collapsedCount={collapsedSubagentCount}
                collapsedUnread={collapsedSubagentUnread}
                isLastSubagent={isLastSubagent}
                developerView={developerView}
                agents={chatAgents}
                coordinator={conversation.id === coordinatorId}
                actions={rowActions}
            />
        );
    };

    // A pin whose conversation is gone (or not in this client's list): greyed, Move pin… / Unpin only.
    const renderMissingPin = (pin: ConvoPin): React.ReactElement => (
        <div className="mj_ConversationListItem_wrapper mj_PinRow_missing" role="listitem" key={pin.convo_id}>
            <div className="mj_ConversationListItem" aria-label={`Pinned ${pin.label}, conversation unavailable`}>
                <span className="mj_ConversationListPinGlyph mj_PinGlyph" aria-hidden="true">
                    {pinGlyph(pin)}
                </span>
                <span className="mj_ConversationListText">
                    <span className="mj_ConversationListName">{pin.label}</span>
                    <span className="mj_ConversationListMeta">Conversation unavailable</span>
                </span>
            </div>
            <div className="mj_PinRow_actions">
                <button type="button" onClick={() => setPinDialog({ kind: "move", convoId: pin.convo_id })}>
                    Move pin…
                </button>
                <button type="button" onClick={() => void client.removePin(pin.convo_id)}>
                    Unpin
                </button>
            </div>
        </div>
    );
    // "New session on <box> — move pin here?" under a pin the journal has a successor for.
    const renderSuccessorHint = (pin: ConvoPin): React.ReactElement | null =>
        offerPinSuccessor && pin.successor ? (
            <div className="mj_PinSuccessor" role="listitem" key={`${pin.convo_id}:successor`}>
                <span className="mj_PinSuccessor_text">
                    {successorHintText(pin, state.conversations, state.agents)}
                </span>
                <span className="mj_PinRow_actions">
                    <button type="button" onClick={() => void client.acceptPinSuccessor(pin)}>
                        Move
                    </button>
                    <button type="button" onClick={() => void client.dismissPinSuccessor(pin)}>
                        Dismiss
                    </button>
                </span>
            </div>
        ) : null;

    // `fromTabBar`: the phone tab bar, as opposed to the rail.
    const selectNav = (key: NavKey | "settings", fromTabBar = false): void => {
        setAccountOpen(false);
        closeConversationMenu();
        if (key === "conversations") {
            // The new frame: the chat list, never the Coordinator (client.showChats). Where the
            // list and the open chat stack it lands on the list alone.
            if (shellLook === "new") client.showChats(fromTabBar || windowAtMost(SHELL_STACKED_MAX, false));
            else {
                client.closeTrackerView();
                client.closeOpsView();
            }
        } else if (key === "ops") {
            if (!state.opsView?.open) client.openOpsView();
        }
        // A rail tap always lands on the section's home, not a page left open inside it.
        else
            client.openTrackerView({
                view: NAV_VIEW[key],
                projectId: null,
                missionId: null,
                itemId: null,
                memoryName: null,
            });
    };
    const openCoordinatorNav = (): void => {
        setAccountOpen(false);
        closeConversationMenu();
        void client.openCoordinator().then((opened) => {
            // A new coordinator chat being assigned is the answer on its way: its own
            // result (Settings back, or the chooser with the error) lands instead.
            if (opened || coordinatorSheetRef.current?.kind === "assigning") return;
            setCoordinatorSheet({ kind: "chooser", fromSettings: false });
        });
    };
    const navCounts = {
        projects: projectsNeedsYouTotal,
        decisions: needsYouTotal,
    };
    const Rail = shellLook === "new" ? NewNavRail : NavRail;
    const settingsPanel = (accountOpen || (routedSettings && !coordinatorSheet && !moreNavigation?.more)) && (
        <SettingsSheet
            fullscreen={Boolean(routedSettings && settingsLook === "new")}
            client={client}
            setAccountOpen={setAccountOpen}
            setCoordinatorSheet={setCoordinatorSheet}
            onClose={closeSettings}
        />
    );
    return (
        <div
            className={`mj_Sidebar_outerWrapper ${mainSurfaceOpen(state) ? "mj_Sidebar_mobileHidden" : ""}`}
            style={{ "--mj-left-panel-width": `${width}px` } as React.CSSProperties}
        >
            <Rail
                active={navActive}
                counts={navCounts}
                pins={
                    shellLook === "new" ? (
                        <RailPins
                            state={state}
                            shownPins={shownPins}
                            needsYouCounts={needsYouCounts}
                            onPinAction={(id, action) => {
                                if (action === "remove") {
                                    if (journalPins) void client.removePin(id);
                                    else client.unpinConversation(id);
                                } else setPinDialog({ kind: action, convoId: id });
                            }}
                            onOpen={(id) => {
                                setAccountOpen(false);
                                closeConversationMenu();
                                client.closeTrackerView();
                                client.closeOpsView();
                                void client.selectConversation(id);
                            }}
                        />
                    ) : undefined
                }
                onSelect={(key) => selectNav(key)}
                coordinator={{
                    client,
                    selected:
                        !state.trackerView?.open &&
                        !!state.coordinatorConvoId &&
                        state.selectedConversationId === state.coordinatorConvoId,
                    unread: coordinatorUnread,
                    needsYou:
                        shellLook === "new" && state.coordinatorConvoId
                            ? (needsYouCounts.get(state.coordinatorConvoId) ?? 0)
                            : 0,
                    onOpen: openCoordinatorNav,
                }}
                connection={state.connection}
                onSettings={() => {
                    if (accountOpen && !routedSettings) setAccountOpen(false);
                    else openSettings();
                }}
            />
            {shellLook === "new" && (
                <ShellTabBar
                    client={client}
                    tab={shellTab(state)}
                    visible={phoneWide && (moreNavigation?.more || shellTabBarVisible(state))}
                    counts={navCounts}
                    coordinatorUnread={coordinatorUnread}
                    coordinator
                    onCoordinator={openCoordinatorNav}
                    onSelect={(key) => selectNav(key, true)}
                    onMore={() => setAccountOpen(false)}
                    onSettings={openSettings}
                />
            )}
            <nav
                ref={listPanelRef}
                className="mj_ConversationListPanel"
                aria-label="Room list"
                {...(chatsOn ? lookAttribute("new") : chatsLook === "current" ? { "data-palette": "current" } : {})}
            >
                <header
                    className="mj_ConversationListHeader"
                    aria-label="Room options"
                    data-testid="conversation-list-header"
                >
                    <h2 className="mj_ConversationListTitle">{chatsOn ? "Chats" : "Conversations"}</h2>
                    <div className="mj_ConversationListHeaderActions">
                        <ShellHistoryArrows at="list" />
                        {tab !== "archived" && hasActiveUnread && (
                            <button
                                className="mj_IconButton mj_MarkAllReadButton"
                                type="button"
                                aria-label="Mark all as read"
                                onClick={() => client.markAllRead(chatsOn)}
                            >
                                <MarkAllReadIcon />
                            </button>
                        )}
                        {/* Mac: New Chat is the toolbar's square.and.pencil glyph, not a button row. */}
                        <button
                            className={`mj_IconButton mj_HeaderNavButton mj_IconButton_badged${chatsOn ? " mn_ChatList_new" : ""}`}
                            type="button"
                            aria-label={chatsOn ? "New chat" : "New session"}
                            title={
                                state.peopleChatEnabled
                                    ? "New chat"
                                    : `New session (${shortcutLabel("n")}) — runs /start`
                            }
                            ref={newChatButton}
                            aria-haspopup={state.peopleChatEnabled ? "menu" : undefined}
                            aria-expanded={state.peopleChatEnabled ? peopleNew : undefined}
                            onClick={() => {
                                setAccountOpen(false);
                                closeConversationMenu();
                                if (state.peopleChatEnabled) setPeopleNew(!peopleNew);
                                else setNewSessionOpen(true);
                            }}
                        >
                            {chatsSkin ? <chatsSkin.NewChatLabel /> : <ComposeIcon />}
                        </button>
                    </div>
                </header>
                {!chatsOn && (
                    <div className="mj_ConversationListTabs" role="group" aria-label="Filter conversations">
                        {(
                            [
                                ["active", "Active"],
                                ["favorites", "Favorites"],
                                ["archived", "Archived"],
                            ] as const
                        ).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                data-tab={key}
                                className={`mj_Seg_item mj_ConversationListTab${tab === key ? " mj_Seg_item_on mj_ConversationListTab_active" : ""}`}
                                aria-pressed={tab === key}
                                aria-label={key === "favorites" ? "Favorites" : undefined}
                                onClick={(event) => {
                                    setTab(key);
                                    event.currentTarget.focus({ preventScroll: true });
                                }}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                )}
                <div data-testid="conversation-search" className="mj_ConversationSearch" role="search">
                    <SearchField
                        id="conversation-search-input"
                        className="mj_SearchField_subtle mj_ConversationSearch_field"
                        value={query}
                        onChange={setQuery}
                        placeholder={chatsOn ? "Search chats" : "Search"}
                        label={chatsOn ? "Search chats" : "Search"}
                        // Server rejects message-search queries over 256 chars; cap the shared
                        // box so a giant paste can't produce a misleading "unavailable" state.
                        maxLength={256}
                    />
                </div>
                {chatsSkin && chatTabCounts && (
                    <chatsSkin.ChatListFilters
                        tab={chatTab}
                        counts={chatTabCounts}
                        onTab={setChatTab}
                        boxes={filterBoxes}
                        box={boxFilter}
                        onBox={setBoxFilter}
                    />
                )}
                {state.preferencesUnavailable && (
                    <div className="mj_ConnectionError" role="status">
                        {PREFERENCES_UNAVAILABLE_ERROR}
                    </div>
                )}
                {!chatsSkin && state.controlError && (
                    <div className="mj_ConnectionError" role="status">
                        {state.controlError}
                    </div>
                )}
                {outcomeAnnouncement && (
                    <span
                        className="mj_ScreenReaderOnly mj_SubagentOutcomeStatus"
                        role="status"
                        aria-live="polite"
                        aria-atomic="true"
                    >
                        {outcomeAnnouncement}
                    </span>
                )}
                <div className="mj_ConversationList" data-testid="conversation-list">
                    {query && <NumberSearchResult client={client} query={query} />}
                    {/* Active/Favorites render each parent row, then splice
                                        its NON-ARCHIVED subagent children in beneath (indented) —
                                        archiving a child removes it from these tabs. The Archived
                                        tab renders flat (archived parents + archived children as
                                        top-level rows), so an archived child stays discoverable +
                                        unarchivable regardless of its parent's state.
                                        children are TRANSIENT — a child nests here ONLY
                                        while running (subagents are one-shot; a done/idle child
                                        drops out of the sidebar but stays in state.conversations so
                                        the header pill strip still shows it when its parent is
                                        selected). The gate is childSidebarPlacement — the SAME
                                        predicate that builds the top-level list above — so the
                                        nested path and the fallback path stay in lock-step (a done
                                        child of an ARCHIVED parent can't leak in via either). The
                                        Archived tab is unaffected. */}
                    {/* Mac sidebar: rows sit under day section headers ("Today",
                                        "Yesterday", weekday, date); pinned rows keep their own
                                        section first. Each parent row is followed by its nested
                                        running children, as before. */}
                    {peopleRows.length > 0 && (
                        <PeopleSection
                            rows={peopleRows}
                            state={state}
                            open={rowActions.open}
                            quiet={quiet}
                            now={renderNow}
                        />
                    )}
                    {pinSection.length > 0 && (
                        <section className="mj_ConversationListGroup" aria-label="Pinned">
                            <div className="mj_ConversationListGroup_label" aria-hidden="true">
                                {chatsOn && <PinIcon className="mn_ChatList_pinIcon" />}
                                Pinned
                                {chatsOn && <span className="mn_ChatList_groupCount">{pinSection.length}</span>}
                            </div>
                            <div role="list" id={chatsOn ? "mn-chat-list-pins" : undefined}>
                                {pinFold.shown.flatMap(({ pin, conversation }) =>
                                    conversation
                                        ? [
                                              renderConversation(conversation, false, false, pin),
                                              renderSuccessorHint(pin),
                                              ...nestedChildRows(conversation),
                                          ].filter((row): row is React.ReactElement => row !== null)
                                        : [renderMissingPin(pin), renderSuccessorHint(pin)].filter(
                                              (row): row is React.ReactElement => row !== null,
                                          ),
                                )}
                            </div>
                            {chatsSkin && pinFold.foldable && (
                                <chatsSkin.MorePinsButton
                                    expanded={pinsExpanded}
                                    hidden={pinFold.hidden}
                                    onClick={() => setPinsExpanded((expanded) => !expanded)}
                                />
                            )}
                        </section>
                    )}
                    {rowGroups.map((group) => (
                        <section className="mj_ConversationListGroup" key={group.label} aria-label={group.label}>
                            <div className="mj_ConversationListGroup_label" aria-hidden="true">
                                {group.label}
                            </div>
                            <div role="list">
                                {group.rows.flatMap((conversation) => [
                                    renderConversation(conversation, false),
                                    ...nestedChildRows(conversation),
                                ])}
                            </div>
                        </section>
                    ))}
                    {tab === "active" &&
                        (!chatsOn || chatTab === "all") &&
                        !hasAnyActive &&
                        archivedTotal === 0 &&
                        !pinSection.length && (
                            <p className="mj_ConversationListEmpty">Your agent conversations will appear here.</p>
                        )}
                    {tab === "active" &&
                        (!chatsOn || chatTab === "all") &&
                        !hasAnyActive &&
                        archivedTotal > 0 &&
                        !pinSection.length && <p className="mj_ConversationListEmpty">No active conversations.</p>}
                    {chatsSkin && !visibleRows.length && (
                        <chatsSkin.ChatListEmpty
                            tab={chatTab}
                            query={query}
                            activeBox={activeBox}
                            hasPins={pinSection.length > 0}
                        />
                    )}
                    {tab === "active" &&
                        (!chatsOn || (chatTab === "all" && activeBox === null)) &&
                        hasAnyActive &&
                        !visibleRows.length &&
                        !pinSection.length && (
                            <p className="mj_ConversationListEmpty">No conversations match your search.</p>
                        )}
                    {tab === "favorites" && !hasAnyFavorite && (
                        <p className="mj_ConversationListEmpty">No favorite conversations yet.</p>
                    )}
                    {tab === "favorites" && hasAnyFavorite && !visibleRows.length && (
                        <p className="mj_ConversationListEmpty">No favorites match your search.</p>
                    )}
                    {tab === "archived" && archivedTotal === 0 && (
                        <p className="mj_ConversationListEmpty">No archived conversations.</p>
                    )}
                    {tab === "archived" && archivedTotal > 0 && !visibleRows.length && (
                        <p className="mj_ConversationListEmpty">No archived conversations match your search.</p>
                    )}
                    {/* Inside the conversation list scroll container so the Messages section
                                        scrolls with the chat list — a long hit list stays reachable. */}
                    {state.messageSearch && (
                        <MessageSearchResults
                            query={query}
                            search={state.messageSearch}
                            now={renderNow}
                            onSelect={(hit) => client.openSearchHit(hit)}
                        />
                    )}
                </div>
            </nav>
            {routedSettings ? settingsHost && createPortal(settingsPanel, settingsHost) : settingsPanel}
            {state.signOutUnsaved && <SignOutUnsavedSheet client={client} switches={state.signOutUnsaved} />}
            {state.peopleChatEnabled && peopleNew && (
                <PeopleNewMenu
                    anchor={newChatButton}
                    client={client}
                    close={() => {
                        setPeopleNew(false);
                        newChatButton.current?.focus();
                    }}
                    agent={() => {
                        setPeopleNew(false);
                        setNewSessionOpen(true);
                    }}
                />
            )}
            {newSessionOpen && <NewSessionSheetNew client={client} onClose={() => setNewSessionOpen(false)} />}
            {coordinatorSheet?.kind === "chooser" && (
                <CoordinatorChooserSheet
                    client={client}
                    state={state}
                    initialError={coordinatorSheet.error}
                    onClose={closeCoordinatorSheet}
                    onNewChat={() => setCoordinatorSheet({ ...coordinatorSheet, kind: "new-chat", error: undefined })}
                />
            )}
            {coordinatorSheet?.kind === "new-chat" && (
                <NewSessionSheet
                    client={client}
                    title="New coordinator chat"
                    initialModel={COORDINATOR_NEW_CHAT_MODEL}
                    // Closing the new chat goes back to the chooser. A created chat closes it too,
                    // and onCreated runs in the same batch: it replaces the chooser with
                    // "assigning", so the chooser never shows while the new chat becomes the
                    // Coordinator. The answer lands only if nothing else opened meanwhile.
                    onClose={() => setCoordinatorSheet({ ...coordinatorSheet, kind: "chooser", error: undefined })}
                    onCreated={(convoId) => {
                        const fromSettings = coordinatorSheet.fromSettings;
                        const assigning = { kind: "assigning" as const, fromSettings };
                        setCoordinatorSheet(assigning);
                        void client.setCoordinator(convoId).then((error) => {
                            if (coordinatorSheetRef.current !== assigning) return;
                            if (error) {
                                // The chat started but did not become the Coordinator: say so in the chooser.
                                setCoordinatorSheet({ kind: "chooser", fromSettings, error });
                                return;
                            }
                            setCoordinatorSheet(null);
                            if (fromSettings && !routedSettings) setAccountOpen(true);
                        });
                    }}
                />
            )}
            {coordinatorSheet?.kind === "routines" && <RoutinesSheet client={client} onClose={closeCoordinatorSheet} />}
            {state.contactInviteLink !== undefined && (
                <AcceptInviteSheet
                    key={state.contactInviteLink}
                    client={client}
                    link={state.contactInviteLink}
                    look={inviteSheetLook}
                    onClose={() => client.closeContactInvite()}
                />
            )}
            {state.mintedInviteLink !== undefined && (
                <MintedInviteSheet
                    link={state.mintedInviteLink}
                    look={inviteSheetLook}
                    onClose={() => client.dismissMintedInvite()}
                />
            )}
            {pinDialog && (
                <PinDialog client={client} state={state} target={pinDialog} onClose={() => setPinDialog(undefined)} />
            )}
            {chatsOn && conversationMenu && menuConversation && (
                <HeaderOverflowMenu
                    key={menuConversation.id + ":" + conversationMenu.left + ":" + conversationMenu.top}
                    client={client}
                    conversation={menuConversation}
                    state={state}
                    row={{
                        ...conversationMenu,
                        opener: conversationMenuOpenerRef.current,
                        onDone: closeConversationMenu,
                        restoreFocus: restoreFocusAfterMenuAction,
                        headerWidth:
                            window.innerWidth <= SHELL_STACKED_MAX
                                ? window.innerWidth
                                : Math.max(0, window.innerWidth - width),
                    }}
                />
            )}
            {!chatsOn && conversationMenu && menuConversation && (
                <div
                    className="mj_HeaderMenu mj_ConversationMenu"
                    data-look={chatsOn ? "new" : undefined}
                    role="menu"
                    ref={conversationMenuElementRef}
                    style={{ position: "fixed", left: conversationMenu.left, top: conversationMenu.top }}
                    onKeyDown={(event) => {
                        const items = Array.from(
                            event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
                        );
                        const currentIndex = items.findIndex((item) => item === document.activeElement);
                        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            const direction = event.key === "ArrowDown" ? 1 : -1;
                            const nextIndex =
                                currentIndex === -1
                                    ? event.key === "ArrowDown"
                                        ? 0
                                        : items.length - 1
                                    : (currentIndex + direction + items.length) % items.length;
                            items[nextIndex]?.focus();
                        } else if (event.key === "Enter" || event.key === " ") {
                            const currentItem = items[currentIndex];
                            if (!currentItem) return;
                            event.preventDefault();
                            currentItem.click();
                        } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            closeConversationMenu(true);
                        }
                    }}
                >
                    {journalPins ? (
                        !(conversationMenu && pinsById.has(conversationMenu.conversationId)) ? (
                            <button
                                className="mj_ConversationMenu_item"
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    if (shellLook === "new") conversationMenuOpenerRef.current?.focus();
                                    closeConversationMenu();
                                    setPinDialog({ kind: "edit", convoId: menuConversation.id });
                                }}
                            >
                                <PinIcon aria-hidden />
                                Pin to sidebar…
                            </button>
                        ) : (
                            <>
                                <button
                                    className="mj_ConversationMenu_item"
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        if (shellLook === "new") conversationMenuOpenerRef.current?.focus();
                                        closeConversationMenu();
                                        setPinDialog({ kind: "edit", convoId: menuConversation.id });
                                    }}
                                >
                                    <FileEditIcon aria-hidden />
                                    Edit pin…
                                </button>
                                {menuPinIndex > 0 && (
                                    <button
                                        className="mj_ConversationMenu_item"
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            closeConversationMenu();
                                            void client.shiftPin(menuConversation.id, "up", shownPinIds);
                                            restoreFocusAfterMenuAction();
                                        }}
                                    >
                                        <ChevronUpIcon aria-hidden />
                                        Move up
                                    </button>
                                )}
                                {menuPinIndex >= 0 && menuPinIndex < shownPins.length - 1 && (
                                    <button
                                        className="mj_ConversationMenu_item"
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            closeConversationMenu();
                                            void client.shiftPin(menuConversation.id, "down", shownPinIds);
                                            restoreFocusAfterMenuAction();
                                        }}
                                    >
                                        <ChevronDownIcon aria-hidden />
                                        Move down
                                    </button>
                                )}
                                <button
                                    className="mj_ConversationMenu_item"
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        if (shellLook === "new") conversationMenuOpenerRef.current?.focus();
                                        closeConversationMenu();
                                        setPinDialog({ kind: "move", convoId: menuConversation.id });
                                    }}
                                >
                                    <PinIcon aria-hidden />
                                    Move pin…
                                </button>
                                <button
                                    className={`mj_ConversationMenu_item${chatsOn ? " mn_Menu_item_destructive" : ""}`}
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        closeConversationMenu();
                                        void client.removePin(menuConversation.id);
                                        restoreFocusAfterMenuAction();
                                    }}
                                >
                                    <PinIcon aria-hidden />
                                    Unpin
                                </button>
                            </>
                        )
                    ) : state.pinnedIds.has(menuConversation.id) ? (
                        <button
                            className={`mj_ConversationMenu_item${chatsOn ? " mn_Menu_item_destructive" : ""}`}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.unpinConversation(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <PinIcon aria-hidden />
                            Unpin
                        </button>
                    ) : (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.pinConversation(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <PinIcon aria-hidden />
                            Pin
                        </button>
                    )}
                    {/* The new look has no Favorites. */}
                    {chatsOn ? null : state.favoriteIds.has(menuConversation.id) ? (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.unfavoriteConversation(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <StarFilledIcon aria-hidden />
                            Remove from Favorites
                        </button>
                    ) : (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.favoriteConversation(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <StarIcon aria-hidden />
                            Add to Favorites
                        </button>
                    )}
                    {!state.archivedIds.has(menuConversation.id) && !menuUnread && (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.markConversationUnread(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <MarkUnreadIcon aria-hidden />
                            Mark as unread
                        </button>
                    )}
                    {!state.archivedIds.has(menuConversation.id) && menuUnread && (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.markConversationRead(menuConversation.id);
                                if (chatsOn)
                                    for (const child of childRowsOf(menuConversation.id))
                                        client.markConversationRead(child.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <MarkReadIcon aria-hidden />
                            Mark as read
                        </button>
                    )}
                    {/* Manual collapse/expand of this conversation's subagent child rows —
                            shown ONLY when it currently hosts child rows (hasSubagentChildRows
                            stays true while collapsed, so "Show subagents" remains reachable). */}
                    {!chatsOn && hasSubagentChildRows(menuConversation, sidebarIndex) && (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.toggleSubagentCollapse(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <ChevronDownIcon aria-hidden />
                            {state.collapsedSubagentParentIds.has(menuConversation.id)
                                ? "Show subagents"
                                : "Collapse subagents"}
                        </button>
                    )}
                    {chatsOn && <MenuSeparator />}
                    {state.archivedIds.has(menuConversation.id) ? (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.unarchiveConversation(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <UnarchiveIcon aria-hidden />
                            Unarchive
                        </button>
                    ) : (
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeConversationMenu();
                                client.archiveConversation(menuConversation.id);
                                restoreFocusAfterMenuAction();
                            }}
                        >
                            <ArchiveIcon aria-hidden />
                            Archive
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

/**
 * Click-to-toggle for a popover trigger that also works for touch. On iOS a tap on the trigger of
 * an open popover first moves focus out of the panel (the blur handler closes it) and only then
 * clicks, so a plain `setOpen(!open)` read "closed" and reopened it. The open state is captured at
 * press time instead and the click toggles from that. Keyboard activation has no press, so it
 * toggles from the current state.
 */
export function usePressToggle(
    open: boolean,
    setOpen: (next: boolean, event: React.MouseEvent) => void,
): {
    onPointerDown: () => void;
    onKeyDown: () => void;
    onClick: (event: React.MouseEvent) => void;
} {
    const openAtPress = useRef<boolean | null>(null);
    return {
        onPointerDown: () => {
            openAtPress.current = open;
        },
        onKeyDown: () => {
            openAtPress.current = null;
        },
        onClick: (event) => {
            const wasOpen = openAtPress.current ?? open;
            openAtPress.current = null;
            setOpen(!wasOpen, event);
        },
    };
}

// State the conversation list never reads. The open conversation's streams, activity, header
// and events change many times a second while an agent works; re-rendering every sidebar row for
// each of those frames kept the main thread busy with nothing on the list changing.
const CONVERSATION_LIST_IGNORED_STATE = new Set<keyof ClientState>([
    "textStreams",
    "toolStreams",
    "activity",
    "sessionStatus",
    "events",
    "pendingMessages",
    "loadingHistory",
    "hasOlderHistory",
    "sendTick",
    "sendAfterSeq",
    "dragActive",
    "subChatPane",
    // The Routines sheet reads its own state from the client; the list never does.
    "routines",
    "composerAttachments",
    "chatTasks",
    "focusTarget",
    "chatSearch",
    // Header chips and tracker details update independently of the list. Keep the view,
    // missions and inboxItems observable: those drive navigation and its badges.
    "conversationMissions",
    "trackerLoading",
    "trackerItem",
    "trackerItemRevision",
    "trackerMission",
    "trackerProject",
    "trackerProjectFeedLoading",
    "trackerError",
    "itemLoadError",
    "missionLoadError",
    "projectLoadError",
    // Settings subscribes to its own data only while open.
    "userSettings",
    "userSettingsUnsupported",
    "userSettingsError",
    "autoArchiveError",
]);

export function sameStateExcept(
    previous: ClientState,
    next: ClientState,
    ignored: ReadonlySet<keyof ClientState>,
): boolean {
    if (previous === next) return true;
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)] as (keyof ClientState)[]);
    for (const key of keys) {
        if (!ignored.has(key) && previous[key] !== next[key]) return false;
    }
    return true;
}

const ConversationList = React.memo(
    ConversationListView,
    (previous, next) =>
        previous.client === next.client &&
        previous.width === next.width &&
        previous.settingsHost === next.settingsHost &&
        sameStateExcept(previous.state, next.state, CONVERSATION_LIST_IGNORED_STATE),
);

// Redesign-v4 pane-width bands (ResizeObserver on the chat pane, not viewport):
// >=720 full 2×2 usage grid (keep all four bars as long as they genuinely fit — the
// 2×2 is ~430px with reset times and clears a minimal title down to ~720); <720 collapse to a ctx+5h
// two-row stack + popover with all four. >=560 full subtitle + Compact; <560 subtitle →
// status dot + short model, title popover, Compact hidden.
// Both widths include the reset time trailing each limit's bar ("3h20", "Sun 10pm").
const USAGE_COLLAPSE_PX = 720;
// with host cpu/ram the grid grows to a 3rd column (~600px with reset times) — it needs a wider pane
// to render without crushing the title, so collapse earlier (to the ctx+5h popover, which
// still lists all six bars). Only the collapse WIDTH moves for the wide grid; the collapse
// BEHAVIOUR (ctx+5h stack + popover) is unchanged, preserving the tuned narrow experience.
const USAGE_COLLAPSE_WIDE_PX = 960;
const USAGE_WIDE_METER_COUNT = 4; // >4 meters ⇒ 3rd column ⇒ use the wide threshold
const TITLE_COLLAPSE_PX = 560;
// Reference pane bands when geometry is not yet available. The new header
// measures the natural meta line (observeHeaderFit) once it is laid out.
const NEW_HEADER_STEP_PX = [835, 757, 606, 570, 534];
const newHeaderStep = (width: number): number => NEW_HEADER_STEP_PX.filter((px) => width < px).length;
// 940px of header content (12px padding on each side) is the first width
// where the extra CPU/RAM column fits. The other bands are independent of vitals.
const NEW_HEADER_VITALS_PX = 964;
// The new look's meter columns show from these pane widths (header-fit's METER_MIN_WIDTH).
const NEW_HEADER_METER_PX = [860, 1000];

/** A desktop header item's fit attributes (see the new look's header-fit): its key and whether it has left the row. */
export type HeaderFitProps = { "data-header-item"?: string; hidden?: boolean };

export interface HeaderCollapse {
    usageCollapsed: boolean;
    titleCollapsed: boolean;
    /** Rooms · n and the bell live in the ⋯ menu and Compact keeps only its icon. */
    controlsFolded: boolean;
    /** The pane is phone-narrow (only the new Chats look acts on it). */
    narrow?: boolean;
    /** The new Chats look's header step, 0 (everything shows) to 5 (Rooms, Compact and Files gone). */
    step?: number;
    /** The new look has shed the box-vitals column. */
    vitalsHidden?: boolean;
    /** How many of the new look's meter columns the pane is wide enough for (header-fit's
     *  METER_MIN_WIDTH): the fit's starting point before the header is laid out. */
    meterColumns?: number;
}

const EXPANDED_HEADER: HeaderCollapse = {
    usageCollapsed: false,
    titleCollapsed: false,
    controlsFolded: false,
    narrow: false,
    step: 0,
    vitalsHidden: false,
    meterColumns: 2,
};

export function useAdaptiveHeader(bodyEl: HTMLElement | null, meterCount = 0): HeaderCollapse {
    const usageCollapsePx = meterCount > USAGE_WIDE_METER_COUNT ? USAGE_COLLAPSE_WIDE_PX : USAGE_COLLAPSE_PX;
    const foldPx = meterCount > USAGE_WIDE_METER_COUNT ? CONTROLS_FOLD_WIDE_PX : CONTROLS_FOLD_PX;
    const [collapse, setCollapse] = useState<HeaderCollapse>(EXPANDED_HEADER);
    const collapseRef = useRef(collapse);

    useEffect(() => {
        if (bodyEl == null || typeof ResizeObserver === "undefined") {
            const current = collapseRef.current;
            if (
                current.usageCollapsed ||
                current.titleCollapsed ||
                current.controlsFolded ||
                current.narrow ||
                current.step ||
                current.vitalsHidden
            ) {
                collapseRef.current = EXPANDED_HEADER;
                setCollapse(EXPANDED_HEADER);
            }
            return;
        }

        let latestWidth = 0;
        let frame: number | null = null;
        const observer = new ResizeObserver((entries) => {
            const entry = entries[0];
            latestWidth = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
            // v6: the same observer drives the chat-pane breakpoints (data-pane).
            applyPaneBand(bodyEl, latestWidth);
            if (frame != null) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                const usageCollapsed = latestWidth < usageCollapsePx;
                const titleCollapsed = latestWidth < TITLE_COLLAPSE_PX;
                // Folded below the width the current usage form needs: the collapsed two-bar
                // disclosure is far narrower than either grid.
                const controlsFolded = latestWidth < (usageCollapsed ? CONTROLS_FOLD_USAGE_COLLAPSED_PX : foldPx);
                // Phone-narrow: a narrow pane in a phone-size window; a narrow pane beside a list in a
                // wide window keeps the desktop header.
                const narrow = latestWidth <= CHAT_PANE_NARROW_PX && window.innerWidth <= CHAT_PANE_NARROW_PX;
                const step = newHeaderStep(latestWidth);
                const vitalsHidden = latestWidth < NEW_HEADER_VITALS_PX;
                const meterColumns = NEW_HEADER_METER_PX.filter((px) => latestWidth >= px).length;
                if (
                    collapseRef.current.step !== step ||
                    collapseRef.current.vitalsHidden !== vitalsHidden ||
                    collapseRef.current.usageCollapsed !== usageCollapsed ||
                    collapseRef.current.titleCollapsed !== titleCollapsed ||
                    collapseRef.current.controlsFolded !== controlsFolded ||
                    collapseRef.current.narrow !== narrow ||
                    collapseRef.current.meterColumns !== meterColumns
                ) {
                    const next = {
                        usageCollapsed,
                        titleCollapsed,
                        controlsFolded,
                        narrow,
                        step,
                        vitalsHidden,
                        meterColumns,
                    };
                    collapseRef.current = next;
                    setCollapse(next);
                }
            });
        });
        observer.observe(bodyEl);

        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame as number);
        };
    }, [bodyEl, usageCollapsePx, foldPx]);

    return collapse;
}

// Below these pane widths the controls beside the title fold: Rooms · n and the bell move into
// the ⋯ menu and Compact keeps only its icon, so the title keeps about 240px. Measured with every
// control showing (usage grid with reset times, Compact, Rooms · n, Tasks, Media, the bell, ⋯).
// The full four-meter grid shows from USAGE_COLLAPSE_PX and needs about 810px of controls
// inline; the six-meter grid shows from USAGE_COLLAPSE_WIDE_PX and needs about 160px more; the
// collapsed two-bar disclosure needs about 590px. So a six-meter header can be inline just below
// USAGE_COLLAPSE_WIDE_PX and fold again just above it, where the wide grid appears. The Mac
// shrinks its mission chip instead and never folds, but its title row has no usage grid.
const CONTROLS_FOLD_PX = 1060;
const CONTROLS_FOLD_WIDE_PX = 1200;
const CONTROLS_FOLD_USAGE_COLLAPSED_PX = 840;

// The usage meter leads with a synthetic "ctx" bar (context-window %), matching
// the v3/v4 mock where ctx is the first, emphasised meter; the rate limits follow.
export function buildUsageMeters(
    status: SessionStatus | undefined,
    limits: SessionStatus["limits"] | undefined,
    boxVitals?: SessionStatus["vitals"],
): NonNullable<SessionStatus["limits"]> {
    const meters: NonNullable<SessionStatus["limits"]> = [];
    // Synthetic ctx meter carries id "context" (drives short tag / rank / a11y name) plus
    // the raw used/limit pair (tokens/window) so the row can show e.g. 144k/200k.
    if (status?.context) {
        meters.push({
            id: "context",
            label: "context",
            percent: status.context.pct,
            used: status.context.tokens,
            limit: status.context.window,
        });
    }
    if (limits?.length) meters.push(...limits);
    // Host CPU/RAM ride a TOP-LEVEL `status.vitals` object on the status frame (never a
    // limits[] entry). Synthesize them into the meter row here, carrying `sampled_at_ms` so
    // the shared staleness muting expires an idle conversation's replayed reading. Absent
    // `status.vitals` → no host meters, no crash (graceful degradation). Non-finite readings
    // are skipped individually so a partial vitals object still renders what it can.
    // The box's own report (box_status) is preferred; a session's `status.vitals` is the
    // fallback for a box that reports none, and wins only when it is newer.
    const vitals =
        boxVitals && !(status?.vitals && status.vitals.sampled_at_ms > boxVitals.sampled_at_ms)
            ? boxVitals
            : status?.vitals;
    if (vitals) {
        const { cpu_pct, ram_pct, sampled_at_ms } = vitals;
        if (Number.isFinite(cpu_pct)) {
            meters.push({ id: "host_cpu", label: "host CPU", percent: cpu_pct, sampled_at_ms });
        }
        if (Number.isFinite(ram_pct)) {
            meters.push({ id: "host_ram", label: "host RAM", percent: ram_pct, sampled_at_ms });
        }
    }
    // Normalise to the design's column-first grid order (ctx/5h, fbl/model/wk, cpu/ram);
    // stable so any extra limits keep their relative order after the known ones.
    return meters
        .map((meter, index) => ({ meter, index }))
        .sort((a, b) => usageOrderRank(a.meter) - usageOrderRank(b.meter) || a.index - b.index)
        .map((entry) => entry.meter);
}

// "claude-sonnet-4-5" → "sonnet-4-5" for the <560 compact subtitle.
function shortModelName(model: string): string {
    return model.replace(/^(claude|gpt|openai|anthropic)[-/]/i, "").trim() || model;
}

export function UsageCluster({
    limits,
    now,
    labelOf,
}: {
    limits: NonNullable<SessionStatus["limits"]>;
    now?: number;
    /** The visible word for a meter, before the look's own (the new header's "5h"). */
    labelOf?: (limit: NonNullable<SessionStatus["limits"]>[number]) => string | null;
}): React.ReactElement {
    const displayNow = useMinuteClock(now);
    // The new Chats look names each meter in a word ("Context", "Week") instead of the short tag.
    const chatsSkin = useContext(ChatsLookContext);
    return (
        <div className="mj_UsageBars" role="group" aria-label="Usage limits">
            {limits
                .filter((limit) => limit.label.trim())
                .map((limit, index) => {
                    const norm = normalizePercent(limit.percent);
                    const reset = resetDisplay(limit.resets_at, limit.resets, displayNow, limit.resets_at_ms);
                    const level = norm === null ? "unknown" : usageLevel(norm);
                    // Raw used/limit pair (ctx bar → e.g. 144k/200k). Not shown as the visible
                    // figure (operator wants the PERCENT visible like every other bar); kept
                    // only for the accessible aria-valuetext + a hover title.
                    const rawPair =
                        limit.used != null && limit.limit != null
                            ? `${compactTokens(limit.used)}/${compactTokens(limit.limit)}`
                            : undefined;
                    const accessibleLabel = usageAccessibleLabel(limit);
                    // Host vitals (host_cpu/host_ram) carry `sampled_at_ms` = their last real
                    // sample time. On an idle conversation the bridge replays a stale reading
                    // that looks live; expire it past HOST_VITALS_STALE_MS. Re-evaluated on the
                    // shared minute clock (displayNow) so it decays without a fresh frame. Non-
                    // host meters have no `sampled_at_ms` → never stale (current behaviour).
                    const stale = isSampleStale(limit.sampled_at_ms, displayNow);
                    const staleSuffix = stale
                        ? `, last sampled ${formatSampleAge(sampleAgeMs(limit.sampled_at_ms, displayNow) ?? 0)}`
                        : "";
                    const valueText =
                        norm === null
                            ? "usage unknown"
                            : `${norm}% used${rawPair ? `, ${rawPair}` : ""}${reset ? `, resets ${reset}` : ""}`;
                    // Hover title carries the raw pair (a11y-adjacent affordance) alongside
                    // any reset countdown; the visible figure is the percent only. Stale host
                    // readings append their sample age so the muted state is explained on hover.
                    const titleParts = [rawPair, reset ? `resets ${reset}` : undefined].filter(Boolean);
                    const title =
                        (titleParts.length ? titleParts.join(", ") : "") +
                        (stale ? `${titleParts.length ? "" : accessibleLabel}${staleSuffix}` : "");
                    return (
                        <div
                            className={`mj_UsageRow${stale ? " mj_UsageRow_stale" : ""}${chatsSkin && limit.id === "context" ? " mn_UsageRow_context" : ""}`}
                            key={index}
                            title={title || undefined}
                        >
                            {/* Visible label is the short tag; the accessible name keeps the
                                full server-authored label so SR users know which limit it is.
                                A stale host reading folds its sample age into the accessible
                                name so SR users hear it (visible bar is just dimmed). */}
                            <span className="mj_UsageLabel" aria-hidden="true">
                                {labelOf?.(limit) ?? chatsSkin?.usageWord(limit) ?? usageShortLabel(limit)}
                            </span>
                            <span
                                className="mj_UsageTrack"
                                role="progressbar"
                                aria-label={`${accessibleLabel}${staleSuffix}`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={norm ?? undefined}
                                aria-valuetext={valueText}
                            >
                                <span
                                    className={`mj_UsageFill mj_UsageFill_${level}`}
                                    style={{ width: norm === null ? "100%" : `${norm}%` }}
                                />
                            </span>
                            <span className={`mj_UsagePercent mj_UsagePercent_${level}`}>
                                {norm === null ? "—" : `${Math.round(norm)}%`}
                            </span>
                            {/* Reset time trailing the bar, as the Mac header shows it. Visible
                                only: the progressbar's value text already announces it. */}
                            {reset && (
                                <span className="mj_UsageReset" aria-hidden="true">
                                    {reset}
                                </span>
                            )}
                        </div>
                    );
                })}
        </div>
    );
}

// A header disclosure. It opens on hover (pointer) OR click/keyboard, but only
// click/keyboard activation ("pinned") moves focus into the panel — hovering must
// never steal focus from e.g. the composer. Hover-open dismisses on mouse-leave;
// pinned-open dismisses on Escape, outside-click, or focus leaving the group.
// Wrapping `before` (e.g. the h1) + trigger + panel in one relatively-positioned
// group lets the mouse travel from the trigger into the panel without closing.
export function HeaderDisclosure({
    className,
    triggerClassName,
    panelClassName,
    label,
    before,
    trigger,
    children,
    headerRef,
}: {
    className: string;
    triggerClassName: string;
    panelClassName: string;
    label: string;
    before?: React.ReactNode;
    trigger: React.ReactNode;
    children: React.ReactNode;
    headerRef: React.RefObject<HTMLElement | null>;
}): React.ReactElement {
    const [hoverOpen, setHoverOpen] = useState(false);
    const [pinned, setPinned] = useState(false);
    const open = hoverOpen || pinned;
    const openerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const popoverId = useId();
    const close = useCallback(() => {
        setHoverOpen(false);
        setPinned(false);
    }, []);
    useDismissablePopover(open, close, { openerRef, panelRef });
    // Tapping the trigger again closes it (and focus returns to the trigger, not <body>).
    const toggle = usePressToggle(pinned, (next) => {
        if (next) {
            setPinned(true);
        } else {
            close();
            openerRef.current?.focus();
        }
    });
    // Hover-open is for a mouse only. A touch tap also fires compatibility mouse events, which
    // hover-opened the panel underneath the pinned one, so a second tap unpinned it and it stayed
    // open. The pointer type is known (pointerenter / pointerdown) before those mouse events fire.
    const lastPointerRef = useRef<string | null>(null);
    const notePointer = (event: React.PointerEvent): void => {
        lastPointerRef.current = event.pointerType;
    };
    // Move focus into the panel ONLY for click/keyboard activation — never on hover.
    useLayoutEffect(() => {
        if (pinned) panelRef.current?.focus({ preventScroll: true });
    }, [pinned]);
    // If this disclosure unmounts (its band exited) while pinned — focus is inside
    // it — restore focus to the stable header before the browser drops it to <body>.
    const pinnedRef = useRef(pinned);
    pinnedRef.current = pinned;
    useEffect(
        () => () => {
            if (pinnedRef.current) headerRef.current?.focus();
        },
        [headerRef],
    );
    return (
        <div
            className={className}
            onPointerEnter={notePointer}
            onPointerDown={notePointer}
            onMouseEnter={() => {
                if (lastPointerRef.current === null || lastPointerRef.current === "mouse") setHoverOpen(true);
            }}
            onMouseLeave={() => setHoverOpen(false)}
            onBlur={(event) => {
                // Focus left the whole disclosure (tabbed away) → unpin + close.
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
            }}
        >
            {before}
            <button
                ref={openerRef}
                type="button"
                className={triggerClassName}
                aria-label={label}
                aria-expanded={open}
                aria-controls={popoverId}
                onPointerDown={toggle.onPointerDown}
                onKeyDown={toggle.onKeyDown}
                onClick={toggle.onClick}
            >
                {trigger}
            </button>
            {open && (
                <div
                    ref={panelRef}
                    id={popoverId}
                    className={panelClassName}
                    role="group"
                    aria-label={label}
                    tabIndex={-1}
                >
                    {children}
                </div>
            )}
        </div>
    );
}

/** The title cluster alone, or in a row with the control beside it (the mission chip). */
function withAccessory(cluster: React.ReactElement, accessory: React.ReactNode): React.ReactElement {
    if (!accessory) return cluster;
    return (
        <div className="mj_HeaderTitleRow">
            {cluster}
            {accessory}
        </div>
    );
}

export function HeaderShell({
    mode,
    onBack,
    backLabel,
    title,
    titleNode,
    titleGlyph,
    titleBadge,
    titleAccessory,
    subtitle,
    subtitleCompact,
    hasSubtitle,
    limits,
    rightControls,
    persistentControls,
    usagePanel,
    usageGrid,
    usageHidden = false,
    hideControlsWhenCompact = false,
    collapse,
    avatar,
    elementRef,
}: {
    /** The new look's meter columns: the trigger of the usage details (`usagePanel`). */
    usageGrid?: React.ReactNode;
    /** Every meter column has left the row (the new look's fit). */
    usageHidden?: boolean;
    mode: "parent" | "child";
    /** Absent on a root destination (the Coordinator in the new frame), which has no Back. */
    onBack?: () => void;
    backLabel: string;
    title: string;
    /** Rendered title (session tag + stripped title); `title` stays the plain string for tooltips. */
    titleNode?: React.ReactNode;
    // Optional glyph before the title (child view: ↳) and a badge after it (SUBAGENT). §10.11
    // requires the header to name the SUBAGENT when inside one — never the parent.
    titleGlyph?: React.ReactNode;
    titleBadge?: React.ReactNode;
    /** A control beside the title, outside the heading (the mission chip). */
    titleAccessory?: React.ReactNode;
    subtitle: React.ReactNode;
    subtitleCompact?: React.ReactNode;
    hasSubtitle: boolean;
    limits?: NonNullable<SessionStatus["limits"]>;
    rightControls?: React.ReactNode;
    // Rendered even at the compact breakpoint (unlike rightControls) — for affordances
    // that must stay reachable on narrow/mobile where the sidebar menu is also hidden.
    persistentControls?: React.ReactNode;
    usagePanel?: React.ReactNode;
    hideControlsWhenCompact?: boolean;
    collapse: { usageCollapsed: boolean; titleCollapsed: boolean };
    /** The new Chats look's avatar before the title; absent in the current look. */
    avatar?: React.ReactNode;
    elementRef?: React.RefObject<HTMLElement | null>;
}): React.ReactElement {
    const { usageCollapsed, titleCollapsed } = collapse;
    const ownRef = useRef<HTMLElement>(null);
    const headerRef = elementRef ?? ownRef;
    const now = useMinuteClock(limits?.length ? undefined : 0);
    const titleHeadingId = useId();

    // Collapsed usage keeps two rows — ctx + the 5h (Session) limit — since the header
    // band has the height for two and one bar reads as too little (operator's call).
    // Pin BOTH by stable id, NOT by grid position: host cpu/ram now sort to limits[0]
    // so a positional pick would collapse to cpu/ram. Match the
    // short-tag heuristic as a fallback for older/cached frames that lack ids.
    const ctxMeter = limits?.find((meter) => meter.id === "context" || (!meter.id && usageShortLabel(meter) === "ctx"));
    const sessionMeter = limits?.find(
        (meter) => meter.id === "session" || (!meter.id && usageShortLabel(meter) === "5h"),
    );
    // ctx first, then 5h — pinned by id above. If a degenerate frame carries neither
    // (limits present but no ctx/5h), fall back to the first meter so the collapsed
    // disclosure still renders instead of vanishing.
    const collapsedMeters = [ctxMeter, sessionMeter].filter((meter): meter is NonNullable<typeof meter> =>
        Boolean(meter),
    );
    if (collapsedMeters.length === 0 && limits?.length) collapsedMeters.push(limits[0]);
    const hasCollapsedUsage = collapsedMeters.length > 0;
    const worst = limits ? worstLimit(limits) : undefined;
    const worstNormalized = worst ? (normalizePercent(worst.percent) ?? 0) : undefined;
    const worstReset = worst ? resetDisplay(worst.resets_at, worst.resets, now, worst.resets_at_ms) : "";
    const usageLabel =
        worstNormalized === undefined
            ? "Usage — all metrics"
            : `Usage — worst limit ${Math.round(worstNormalized)}%${worstReset ? `, resets ${worstReset}` : ""}`;

    const controls = titleCollapsed && hideControlsWhenCompact ? null : rightControls;

    return (
        <header ref={headerRef} className={`mj_ChatHeader${mode === "child" ? " mj_SubChatHeader" : ""}`} tabIndex={-1}>
            {mode === "parent" && <ShellHistoryArrows at="coordinator" />}
            {onBack && (
                <DetailBack className="mj_BackButton" onClick={onBack} aria-label={backLabel}>
                    <ChevronLeftIcon />
                </DetailBack>
            )}
            {avatar}
            {withAccessory(
                titleCollapsed ? (
                    <HeaderDisclosure
                        className="mj_HeaderCluster mj_HeaderTitleCluster mj_HeaderTitleCluster_compact"
                        triggerClassName="mj_HeaderTitleDisclosure"
                        panelClassName="mj_HeaderMenu mj_TitlePopover"
                        label="Conversation details"
                        headerRef={headerRef}
                        before={
                            <div
                                id={titleHeadingId}
                                dir="auto"
                                role="heading"
                                aria-level={1}
                                className="mj_ChatHeader_heading"
                                title={title}
                            >
                                {titleGlyph && (
                                    <span className="mj_HeaderTitleGlyph" aria-hidden="true">
                                        {titleGlyph}
                                    </span>
                                )}
                                <span className="mj_ChatHeader_truncated mj_lineClamp">{titleNode ?? title}</span>
                                {titleBadge}
                            </div>
                        }
                        trigger={
                            <>
                                {subtitleCompact}
                                <ChevronDownIcon aria-hidden="true" />
                            </>
                        }
                    >
                        <div className="mj_TitlePopoverTitle">{title}</div>
                        {hasSubtitle && <div className="mj_HeaderMeta">{subtitle}</div>}
                    </HeaderDisclosure>
                ) : (
                    <div className="mj_HeaderCluster mj_HeaderTitleCluster">
                        <div
                            id={titleHeadingId}
                            dir="auto"
                            role="heading"
                            aria-level={1}
                            className="mj_ChatHeader_heading"
                        >
                            {titleGlyph && (
                                <span className="mj_HeaderTitleGlyph" aria-hidden="true">
                                    {titleGlyph}
                                </span>
                            )}
                            <span className="mj_ChatHeader_truncated mj_lineClamp">{titleNode ?? title}</span>
                            {titleBadge}
                        </div>
                        {hasSubtitle && <div className="mj_HeaderMeta">{subtitle}</div>}
                    </div>
                ),
                titleAccessory,
            )}
            <div className="mj_HeaderControls">
                {usageGrid && usagePanel ? (
                    <div className="mn_UsageGridSlot" data-header-usage="" hidden={usageHidden}>
                        <HeaderDisclosure
                            className="mj_HeaderUsageDisclosure mn_UsageGridDisclosure"
                            triggerClassName="mj_HeaderCluster mj_UsageCluster mn_UsageGridTrigger"
                            panelClassName="mj_HeaderMenu mj_UsagePopover mn_UsagePopover"
                            label="Usage limits details"
                            headerRef={headerRef}
                            trigger={usageGrid}
                        >
                            {usagePanel}
                        </HeaderDisclosure>
                    </div>
                ) : usageCollapsed && hasCollapsedUsage ? (
                    <HeaderDisclosure
                        className="mj_HeaderUsageDisclosure"
                        triggerClassName="mj_HeaderCluster mj_UsageCluster mj_UsageCluster_collapsed"
                        panelClassName="mj_HeaderMenu mj_UsagePopover"
                        label={usageLabel}
                        headerRef={headerRef}
                        trigger={<UsageCluster limits={collapsedMeters} now={now} />}
                    >
                        <UsageCluster limits={limits ?? []} now={now} />
                    </HeaderDisclosure>
                ) : limits?.length && usagePanel ? (
                    <HeaderDisclosure
                        className="mj_HeaderUsageDisclosure mn_UsageGridDisclosure"
                        triggerClassName="mj_HeaderCluster mj_UsageCluster mn_UsageGridTrigger"
                        panelClassName="mj_HeaderMenu mj_UsagePopover mn_UsagePopover"
                        label="Usage limits details"
                        headerRef={headerRef}
                        trigger={<UsageCluster limits={limits} now={now} />}
                    >
                        {usagePanel}
                    </HeaderDisclosure>
                ) : limits?.length ? (
                    <div className="mj_HeaderCluster mj_UsageCluster">
                        <UsageCluster limits={limits} now={now} />
                    </div>
                ) : null}
                {(controls || persistentControls) &&
                    (Boolean(limits?.length) || Boolean(usageCollapsed && hasCollapsedUsage)) && (
                        <span className="mj_HeaderDivider" aria-hidden="true" />
                    )}
                {controls}
                {persistentControls}
                <ShellHistoryArrows at="chat" />
            </div>
        </header>
    );
}

// The items a header menu's arrow keys walk: actions, and the level choices' radio items.
const MENU_ITEM_SELECTOR = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';

// Header "⋯" overflow: the selected conversation's actions (same set as the sidebar
// row menu), opened by click only (never hover — these mutate state).
const coordinatorEventListeners = new Set<() => void>();
// The header switch is a per-session override of the mode's start view (Quiet opens the quiet
// view; Standard and Developer open Everything). It is not stored, and a change of mode drops it.
let coordinatorEventsOverride: { mode: DisplayMode; allEvents: boolean } | undefined;
function useCoordinatorEvents(client: MatronJournalClient): [boolean, (value: boolean) => void] {
    const mode = useDisplayMode(client);
    const override = useSyncExternalStore(
        (listener) => {
            coordinatorEventListeners.add(listener);
            return () => coordinatorEventListeners.delete(listener);
        },
        () => coordinatorEventsOverride,
        () => undefined,
    );
    const value = override?.mode === mode ? override.allEvents : mode !== "quiet";
    const set = useCallback((next: boolean) => writeCoordinatorEvents(mode, next), [mode]);
    return [value, set];
}

function writeCoordinatorEvents(mode: DisplayMode, allEvents: boolean): void {
    coordinatorEventsOverride = { mode, allEvents };
    coordinatorEventListeners.forEach((listener) => listener());
}

/** Test seam: forget the per-session Coordinator view override. */
export function resetCoordinatorEventsForTests(): void {
    coordinatorEventsOverride = undefined;
}

function HeaderOverflowMenu({
    client,
    conversation,
    state: suppliedState,
    extras,
    foldedItems,
    glyph,
    row,
    fitHidden,
    phoneControls,
    phoneUsage,
    foldedTasksCount = 0,
    statusEntry = false,
}: {
    /** The chat has no other way into Session status (no model entry, no usage meter). */
    statusEntry?: boolean;
    /** Items the new look has folded into this menu. */
    fitHidden?: readonly string[];
    phoneControls?: (usage: React.ReactNode) => React.ReactNode;
    phoneUsage?: HeaderFitProps;
    foldedTasksCount?: number;
    row?: {
        left: number;
        top: number;
        opener: HTMLElement | null;
        tap?: OpeningTap | null;
        onDone: () => void;
        restoreFocus: () => void;
        headerWidth: number;
    };
    client: MatronJournalClient;
    conversation: Conversation;
    state: ClientState;
    /** The new Chats look's ⋯ drawing. */
    glyph?: React.ReactNode;
    /** Classic header sections for folded Rooms and notifications. */
    extras?: (pick: (run: () => void) => void) => React.ReactNode;
    foldedItems?: ReturnType<typeof import("./new/chats/ChatScreen").narrowHeaderItems>;
}): React.ReactElement {
    // The list deliberately ignores transient status/events when memoizing rows. Read a
    // live snapshot while its menu is open so the selected/cached target never sees stale offers.
    const liveState = useSyncExternalStore(client.subscribe, client.getSnapshot);
    const state = row ? liveState : suppliedState;
    const phone = useWindowAtMost(SHELL_PHONE_MAX) && window.innerWidth <= SHELL_PHONE_MAX;
    const chatsSkin = useContext(ChatsLookContext);
    const portal = useWindowAtMost(600) && window.innerWidth <= 600 && !!chatsSkin;
    const [open, setOpen] = useState(Boolean(row));
    const [browserToolsRow, setBrowserToolsRow] = useState<typeof import("./browser-tools-menu").browserToolsMenuRow>();
    useEffect(() => {
        if (!open || browserToolsRow) return;
        let active = true;
        void import("./browser-tools-menu").then(({ browserToolsMenuRow }) => {
            if (active) setBrowserToolsRow(() => browserToolsMenuRow);
        }, reportChunkError);
        return () => {
            active = false;
        };
    }, [open, browserToolsRow]);
    const openerRef = useRef<HTMLButtonElement>((row?.opener as HTMLButtonElement | null) ?? null);
    const panelRef = useRef<HTMLDivElement>(null);
    const restoreFrameRef = useRef<number | undefined>(undefined);
    const close = useCallback(() => setOpen(false), []);
    const tapRef = useRef<OpeningTap | null>(row?.tap ?? null);
    useDismissablePopover(open, close, { openerRef, panelRef, tapRef, portal });
    const notifier = notificationsFor(client);
    const settings = useSyncExternalStore(notifier.subscribeSettings, notifier.getSettingsSnapshot);
    const silenced = settings.view && convoNotifyState(settings.view, conversation.id, settings.now).silenced;
    const [notifyOpen, setNotifyOpen] = useState(false);
    const notifyPanelRef = useRef<HTMLDivElement>(null);
    const closeNotify = useCallback(() => setNotifyOpen(false), []);
    useDismissablePopover(notifyOpen, closeNotify, { openerRef, panelRef: notifyPanelRef, tapRef, portal });
    useLayoutEffect(() => {
        if (notifyOpen)
            notifyPanelRef.current?.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus({ preventScroll: true });
    }, [notifyOpen, portal]);
    const rooms = useConversationRooms(state, conversation.id);
    const [roomsOpen, setRoomsOpen] = useState(false);
    const roomsPanelRef = useRef<HTMLDivElement>(null);
    const closeRooms = useCallback(() => setRoomsOpen(false), []);
    useDismissablePopover(roomsOpen, closeRooms, { openerRef, panelRef: roomsPanelRef, tapRef, portal });
    useLayoutEffect(() => {
        if (roomsOpen)
            roomsPanelRef.current?.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus({ preventScroll: true });
    }, [roomsOpen, portal]);
    const toggle = usePressToggle(open, (next, event) => {
        const tap = openingTap(event);
        tapRef.current = next ? tap : null;
        setOpen(next);
        if (next) {
            closeRooms();
            closeNotify();
        } else openerRef.current?.focus({ preventScroll: true });
    });
    useLayoutEffect(() => {
        if (open) panelRef.current?.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus({ preventScroll: true });
    }, [open, portal]);
    // Cancel any pending focus-restore frame on unmount so a leaked callback
    // can't fire after this menu is gone and steal focus (upstream's guard,
    // lost on a prior fork-sync — the act() rAF below had regressed to a bare,
    // uncancellable frame).
    useEffect(
        () => () => {
            cancelAnimationFrame(restoreFrameRef.current as number);
        },
        [],
    );

    const [pinDialog, setPinDialog] = useState<PinDialogTarget>();
    const [browserConfirm, setBrowserConfirm] = useState(false);
    const {
        Sheet: statusSheet,
        open: statusRequested,
        show: openStatus,
        close: closeStatus,
    } = useSessionStatusSheet(tapRef);
    const [filesOpen, setFilesOpen] = useState(false);
    const [targetEvents, setTargetEvents] = useState<ClientState["events"]>([]);
    const targetSelected = state.selectedConversationId === conversation.id;
    useEffect(() => {
        if (!row || targetSelected) return;
        let active = true;
        void client
            .conversationEvents(conversation.id)
            .then((events) => {
                if (active) setTargetEvents(events);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [client, conversation.id, Boolean(row), targetSelected]);
    const targetStatus = targetSelected ? state.sessionStatus : client.cachedSessionStatus(conversation.id);
    const targetState = targetSelected ? state : { ...state, sessionStatus: targetStatus, events: targetEvents };
    const meters = buildUsageMeters(
        targetStatus,
        targetStatus?.limits?.filter((limit) => limit.label.trim()),
        boxVitalsOf(state, conversation),
    );
    const showStatus = (event: React.MouseEvent): void => {
        openStatus(event, openerRef.current);
        close();
    };

    const id = conversation.id;
    const journalPinned = state.journalPins?.some((pin) => pin.convo_id === id) ?? false;
    const isPinned = state.pinnedIds.has(id);
    const isFavorite = state.favoriteIds.has(id);
    // The new look has no Favorites.
    const chatsOn = !!chatsSkin;
    const coordinator = chatsOn && id === state.coordinatorConvoId;
    const coordinatorDesktopActions = coordinator && !phone && !row;
    const quietFit = coordinatorDesktopActions
        ? { "data-header-item": "quiet", hidden: fitHidden?.includes("quiet") ?? false }
        : undefined;
    // Quiet folds the helper pills away from the header; this entry brings the list back.
    const helperParentId = conversation.parent_convo_id || id;
    const helperListShown = useSyncExternalStore(
        watchHelperLists,
        () => shownHelperLists.has(helperParentId),
        () => false,
    );
    const helperCount =
        useDisplayMode(client) === "quiet" && chatsOn && !row && !conversation.parent_convo_id
            ? childrenOf(state.conversations, helperParentId).length
            : 0;
    // A row has no laid-out header to measure: estimate its header's row at the pane's width.
    const rowHidden =
        !row || !chatsSkin
            ? []
            : phone
              ? ["compact", "media", ...(meters.length > 0 ? ["gauge"] : [])]
              : chatsSkin.estimateHeaderFit(row.headerWidth, {
                    present: [
                        "find",
                        "gauge",
                        "tasks",
                        "media",
                        ...(targetStatus?.context && !coordinator ? (["compact"] as const) : []),
                        ...(rooms.length && !coordinator ? (["rooms"] as const) : []),
                    ],
                    title: chatsSkin.headerChatTitle(state, conversation),
                }).hidden;
    const [routinesOpen, setRoutinesOpen] = useState(false);
    const routinesOpenerRef = useRef<HTMLButtonElement>(null);
    const [shareMode, setShareMode] = useState<"pick" | "info" | null>(null);
    // Both the header and row menus use this gate. The snapshot cannot identify guest twins;
    // the journal's target roster can. Private eligibility is still checked by the share POST.
    const shareCandidate =
        chatsOn &&
        !coordinator &&
        !conversation.parent_convo_id &&
        !conversation.kind &&
        !conversation.system &&
        conversation.agent_device_id != null;
    const [shareEligible, setShareEligible] = useState(false);
    useEffect(() => {
        setShareEligible(false);
        if (!open || !shareCandidate) return;
        let current = true;
        void client.sessionShareCandidates().then(
            (ids) => {
                if (current) setShareEligible(ids.includes(id));
            },
            () => undefined,
        );
        return () => {
            current = false;
        };
    }, [client, id, open, shareCandidate]);
    useLayoutEffect(() => {
        if (portal || !row || !open || !panelRef.current) return;
        const rect = panelRef.current.getBoundingClientRect();
        panelRef.current.style.left = Math.max(8, Math.min(row.left, window.innerWidth - rect.width - 8)) + "px";
        panelRef.current.style.top = Math.max(8, Math.min(row.top, window.innerHeight - rect.height - 8)) + "px";
    }, [portal, row, open, targetStatus, shareEligible]);

    const [allEvents, setAllEvents] = useCoordinatorEvents(client);
    const [requestsAvailable, setRequestsAvailable] = useState(false);
    const [requestsOpener, setRequestsOpener] = useState<HTMLButtonElement | null>(null);
    const canProbeRequests = coordinator && !row;
    useEffect(() => {
        if (!canProbeRequests) {
            setRequestsAvailable(false);
            setRequestsOpener(null);
            return;
        }
        const controller = new AbortController();
        const setAvailable = (available: boolean): void => {
            if (!controller.signal.aborted) setRequestsAvailable(available);
        };
        // The journal has no capability flag. A one-row read detects an older journal
        // without fetching the browser chunk or the full list.
        void client.coordinatorRequests(id, undefined, 1, controller.signal).then(
            (rows) => setAvailable(rows !== undefined),
            () => setAvailable(true),
        );
        return () => controller.abort();
    }, [client, id, canProbeRequests]);
    useEffect(() => {
        if (
            row &&
            !open &&
            !notifyOpen &&
            !roomsOpen &&
            !pinDialog &&
            !browserConfirm &&
            !statusRequested &&
            !filesOpen &&
            !routinesOpen &&
            !shareMode
        )
            row.onDone();
    }, [
        row,
        open,
        notifyOpen,
        roomsOpen,
        pinDialog,
        browserConfirm,
        statusRequested,
        filesOpen,
        routinesOpen,
        shareMode,
    ]);
    const isArchived = state.archivedIds.has(id);
    const isUnread = effectiveUnread(conversation, state.unreadOverrideIds);
    const restoreHeaderFocus = (opener: HTMLButtonElement | null): void => {
        // Wait until the menu or modal has unmounted, and skip dead openers.
        if (restoreFrameRef.current != null) cancelAnimationFrame(restoreFrameRef.current);
        restoreFrameRef.current = requestAnimationFrame(() => {
            restoreFrameRef.current = undefined;
            if (opener?.isConnected) opener.focus();
        });
    };
    const closeRequests = (
        focus = requestsOpener?.isConnected && !requestsOpener.hidden ? requestsOpener : openerRef.current,
    ): void => {
        setRequestsOpener(null);
        if (focus) restoreHeaderFocus(focus);
    };
    const act = (run: () => void): void => {
        const opener = openerRef.current;
        close();
        run();
        if (row) row.restoreFocus();
        else restoreHeaderFocus(opener);
    };

    const openDialog = (run: () => void, opener = openerRef.current): void => {
        if (restoreFrameRef.current != null) {
            cancelAnimationFrame(restoreFrameRef.current);
            restoreFrameRef.current = undefined;
        }
        opener?.focus({ preventScroll: true });
        close();
        run();
    };
    const openRoutines = (opener: HTMLButtonElement | null): void => {
        routinesOpenerRef.current = opener;
        openDialog(() => setRoutinesOpen(true), opener);
    };
    const closeRoutines = (): void => {
        setRoutinesOpen(false);
        const opener = routinesOpenerRef.current;
        restoreHeaderFocus(opener?.isConnected && !opener.hidden ? opener : openerRef.current);
    };

    const openPinDialog = (target: PinDialogTarget): void => openDialog(() => setPinDialog(target));

    const notificationRow = chatsSkin && settings.view && (
        <chatsSkin.NotificationAction
            silenced={Boolean(silenced)}
            onOpen={(event) => {
                tapRef.current = openingTap(event);
                close();
                setNotifyOpen(true);
            }}
        />
    );
    const requestsButton = coordinator && chatsSkin && requestsAvailable && !row && (
        <button
            className="mj_IconButton"
            type="button"
            aria-label="Your requests"
            aria-haspopup="dialog"
            aria-expanded={requestsOpener !== null}
            title="Your requests"
            onClick={(event) => {
                close();
                setRequestsOpener(event.currentTarget);
            }}
            data-header-item={fitHidden && "requests"}
            hidden={fitHidden?.includes("requests")}
        >
            <chatsSkin.RequestsGlyph />
        </button>
    );
    const docs = useContext(ChatDocsContext);
    const menuItems = (): React.ReactNode => {
        const requests = coordinator && chatsSkin && fitHidden?.includes("requests") && !row && requestsAvailable && (
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitem"
                aria-haspopup="dialog"
                onClick={() => {
                    close();
                    setRequestsOpener(openerRef.current);
                }}
            >
                <chatsSkin.RequestsGlyph />
                Your requests
            </button>
        );
        const helpers = helperCount > 0 && (
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitemcheckbox"
                aria-checked={helperListShown}
                onClick={() => act(() => toggleHelperList(helperParentId))}
            >
                <V6Icon name="branch" />
                Helper sessions ({helperCount})
            </button>
        );
        const sharing =
            chatsSkin &&
            shareCandidate &&
            shareEligible &&
            (["pick", "info"] as const).map((mode) => (
                <button
                    key={mode}
                    className="mj_ConversationMenu_item"
                    type="button"
                    role="menuitem"
                    title="Sharing is subject to journal eligibility"
                    onMouseEnter={preloadSharing}
                    onPointerDown={preloadSharing}
                    onClick={() => openDialog(() => setShareMode(mode))}
                >
                    {mode === "pick" ? <PersonCheckIcon /> : <chatsSkin.PeopleGlyph />}
                    {mode === "pick" ? "Share" : "Shared with"}
                </button>
            ));
        const pin =
            !coordinator &&
            (state.journalPins ? (
                journalPinned ? (
                    <>
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => openPinDialog({ kind: "edit", convoId: id })}
                        >
                            <FileEditIcon aria-hidden />
                            {chatsOn ? "Edit Pin…" : "Edit pin…"}
                        </button>
                        <button
                            className="mj_ConversationMenu_item"
                            type="button"
                            role="menuitem"
                            onClick={() => openPinDialog({ kind: "move", convoId: id })}
                        >
                            {chatsOn ? <SwapIcon /> : <PinIcon aria-hidden />}
                            {chatsOn ? "Move Pin…" : "Move pin…"}
                        </button>
                        <button
                            className={`mj_ConversationMenu_item${chatsOn ? " mn_Menu_item_destructive" : ""}`}
                            type="button"
                            role="menuitem"
                            onClick={() => act(() => void client.removePin(id))}
                        >
                            {chatsOn ? <CloseIcon /> : <PinIcon aria-hidden />}
                            Unpin
                        </button>
                    </>
                ) : (
                    <button
                        className="mj_ConversationMenu_item"
                        type="button"
                        role="menuitem"
                        onClick={() => openPinDialog({ kind: "edit", convoId: id })}
                    >
                        <PinIcon aria-hidden />
                        {chatsOn ? "Pin to Sidebar…" : "Pin to sidebar…"}
                    </button>
                )
            ) : (
                <button
                    className={`mj_ConversationMenu_item${chatsOn && isPinned ? " mn_Menu_item_destructive" : ""}`}
                    type="button"
                    role="menuitem"
                    onClick={() => act(() => (isPinned ? client.unpinConversation(id) : client.pinConversation(id)))}
                >
                    {chatsOn && isPinned ? <CloseIcon /> : <PinIcon aria-hidden />}
                    {isPinned ? "Unpin" : "Pin"}
                </button>
            ));
        const favorite = chatsOn ? null : (
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitem"
                onClick={() =>
                    act(() => (isFavorite ? client.unfavoriteConversation(id) : client.favoriteConversation(id)))
                }
            >
                {isFavorite ? <StarFilledIcon aria-hidden /> : <StarIcon aria-hidden />}
                {isFavorite ? "Remove from Favorites" : "Add to Favorites"}
            </button>
        );
        const mark = !isArchived && (
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitem"
                onClick={() =>
                    act(() => (isUnread ? client.markConversationRead(id) : client.markConversationUnread(id)))
                }
            >
                {isUnread ? <MarkReadIcon aria-hidden /> : <MarkUnreadIcon aria-hidden />}
                {isUnread ? "Mark as read" : "Mark as unread"}
            </button>
        );
        const archive = !coordinator && (
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitem"
                onClick={() =>
                    act(() => (isArchived ? client.unarchiveConversation(id) : client.archiveConversation(id)))
                }
            >
                {isArchived ? <UnarchiveIcon aria-hidden /> : chatsOn ? <FolderIcon /> : <ArchiveIcon aria-hidden />}
                {isArchived ? "Unarchive" : "Archive"}
            </button>
        );

        const browser = browserToolsRow?.({
            client,
            state: targetState,
            conversation,
            act,
            onConfirm: chatsOn ? () => openDialog(() => setBrowserConfirm(true)) : undefined,
        });
        const folded = chatsSkin
            ? (row
                  ? chatsSkin.narrowHeaderItems(
                        client,
                        id,
                        coordinator && !phone ? [...rowHidden, "compact"] : rowHidden,
                        Boolean(targetStatus?.context),
                        phone,
                        coordinator || phone ? 0 : rooms.length,
                    )
                  : foldedItems)?.(act, {
                  openDialog,
                  openMedia: () => openDialog(() => setFilesOpen(true)),
                  openRooms: (event) => {
                      tapRef.current = openingTap(event);
                      close();
                      setRoomsOpen(true);
                  },
                  openUsage: showStatus,
              })
            : undefined;
        const coordinatorWork = coordinator &&
            chatsSkin &&
            (!coordinatorDesktopActions || fitHidden?.includes("routines")) && (
                <chatsSkin.RoutinesAction onOpen={() => openRoutines(openerRef.current)} />
            );
        const view = coordinator && chatsSkin && (!quietFit || quietFit.hidden) && (
            <chatsSkin.CoordinatorViewActions
                allEvents={allEvents}
                onAllEvents={(value) => act(() => setAllEvents(value))}
            />
        );
        const model = chatsSkin &&
            (conversation.agent_kind === "claude" || !conversation.agent_kind) &&
            workerKind(conversation) !== "codex" && <chatsSkin.ModelEffortAction onOpen={showStatus} />;
        const status = chatsSkin && statusEntry && (
            <button
                className="mj_ConversationMenu_item"
                type="button"
                role="menuitem"
                aria-haspopup="dialog"
                onPointerDown={trackOpeningPointer}
                onPointerCancel={trackOpeningPointer}
                onClick={showStatus}
            >
                <chatsSkin.GaugeGlyph />
                Session status
            </button>
        );
        const groups = [
            [requests, coordinatorWork],
            [
                folded?.files,
                folded?.usage || status,
                folded?.tasks,
                folded?.mission,
                ...(!row && docs?.conversationId === id && fitHidden?.includes("docs")
                    ? docs.documents.map((doc) => (
                          <docs.ui.DocRow
                              agent={docs.agent}
                              key={doc.id}
                              doc={doc}
                              menu
                              onOpen={() => {
                                  close();
                                  docs.open(doc.id, openerRef.current);
                              }}
                          />
                      ))
                    : []),
            ],
            [folded?.rooms, helpers],
            [sharing],
            [view, notificationRow, model, folded?.compact, browser],
            [pin, mark],
            [archive],
        ];
        return chatsOn ? (
            groups
                .map((items, index) => ({ index, items: React.Children.toArray(items) }))
                .filter(({ items }) => items.length > 0)
                .map(({ index, items }, position) => (
                    <React.Fragment key={index}>
                        {position > 0 && <MenuSeparator />}
                        {items}
                    </React.Fragment>
                ))
        ) : (
            <>
                {extras?.(act)}
                {browser}
                {pin}
                {favorite}
                {mark}
                {archive}
            </>
        );
    };
    const renderMenu = (menu: React.ReactElement): React.ReactElement =>
        portal ? createPortal(menu, document.body) : menu;
    return (
        <div
            className={
                "mj_HeaderOverflow" +
                (phoneControls
                    ? " mn_PhoneHeaderActions"
                    : coordinator && !phone && !row
                      ? " mn_CoordinatorHeaderOverflow"
                      : "")
            }
            tabIndex={portal && row ? -1 : undefined}
            onKeyDown={(event) => {
                if (!portal || event.key !== "Tab") return;
                const panel = panelRef.current ?? notifyPanelRef.current ?? roomsPanelRef.current;
                if (!panel) return;
                const items = panel.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR);
                const active = document.activeElement;
                const opener = openerRef.current;
                if (row) {
                    if (active === items[event.shiftKey ? 0 : items.length - 1]) {
                        // The row menu used to live here at the end of the list panel,
                        // not next to its opener. Resume native Tab from that position.
                        event.currentTarget.focus({ preventScroll: true });
                    }
                } else if (active === opener && !event.shiftKey) {
                    event.preventDefault();
                    items[0]?.focus();
                } else if (active === items[0] && event.shiftKey) {
                    event.preventDefault();
                    opener?.focus({ preventScroll: true });
                } else if (active === items[items.length - 1] && !event.shiftKey) {
                    // Native Tab now continues from the opener's original DOM position.
                    opener?.focus({ preventScroll: true });
                    close();
                    closeRooms();
                    closeNotify();
                }
            }}
            onBlur={(event) => {
                // Tab / Shift+Tab out of the menu closes it (focus left the whole control).
                // Safari does not focus tapped buttons; a null relatedTarget can occur
                // before the menu item's click, or during the menu-to-sheet handoff.
                // Outside presses are handled by the dismiss hook, not this ambiguous blur.
                const next = event.relatedTarget as Node | null;
                if (
                    (!row || event.target === event.currentTarget) &&
                    next &&
                    ![
                        event.currentTarget,
                        openerRef.current,
                        panelRef.current,
                        roomsPanelRef.current,
                        notifyPanelRef.current,
                    ].some((el) => el?.contains(next))
                ) {
                    close();
                    closeRooms();
                    closeNotify();
                }
            }}
        >
            {coordinatorDesktopActions && chatsSkin && (
                <span className="mn_CoordinatorHeaderActions">
                    {requestsButton}
                    <chatsSkin.RoutinesAction
                        fit={{ "data-header-item": "routines", hidden: fitHidden?.includes("routines") ?? false }}
                        onOpen={(event) => openRoutines(event.currentTarget)}
                    />
                    <chatsSkin.QuietToggle
                        allEvents={allEvents}
                        onToggle={() => setAllEvents(!allEvents)}
                        fit={quietFit}
                    />
                </span>
            )}
            {phoneControls && (
                <>
                    <span className="mn_CoordinatorHeaderActions">{requestsButton}</span>
                    {phoneControls(
                        chatsSkin && phoneUsage && (
                            <button
                                className="mj_IconButton"
                                type="button"
                                aria-label="Session status"
                                aria-haspopup="dialog"
                                title="Session status"
                                onPointerDown={trackOpeningPointer}
                                onPointerCancel={trackOpeningPointer}
                                onClick={(event) => {
                                    close();
                                    openStatus(event, event.currentTarget);
                                }}
                                {...phoneUsage}
                            >
                                <chatsSkin.UsageGlyph />
                            </button>
                        ),
                    )}
                </>
            )}
            {!row && (
                <button
                    ref={openerRef}
                    type="button"
                    className="mj_IconButton mj_HeaderOverflowTrigger mj_IconButton_badged"
                    aria-label="Conversation actions"
                    aria-description={
                        foldedTasksCount > 0 ? `Tasks and decisions, ${foldedTasksCount} need you` : undefined
                    }
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onPointerDown={(event) => {
                        trackOpeningPointer(event);
                        toggle.onPointerDown();
                    }}
                    onPointerCancel={trackOpeningPointer}
                    onKeyDown={toggle.onKeyDown}
                    onClick={toggle.onClick}
                >
                    {glyph ?? <KebabIcon aria-hidden />}
                    <NeedsYouBadge count={foldedTasksCount} />
                </button>
            )}
            {coordinator && chatsSkin && requestsOpener && (
                <chatsSkin.RequestsBrowser
                    client={client}
                    id={id}
                    phone={phone}
                    anchor={requestsOpener}
                    onClose={() => closeRequests()}
                    onUnavailable={() => {
                        setRequestsAvailable(false);
                        closeRequests(openerRef.current);
                    }}
                    onShowInChat={(seq) => {
                        closeRequests(null);
                        void client.focusMessage(id, seq);
                    }}
                />
            )}
            {chatsOn && shareMode && (
                <ShareSurface
                    client={client}
                    kind="session"
                    id={id}
                    initial={shareMode}
                    onClose={() => {
                        setShareMode(null);
                        if (row) row.restoreFocus();
                        else openerRef.current?.focus();
                    }}
                />
            )}
            {chatsSkin && browserConfirm && (
                <chatsSkin.BrowserRestartSheet
                    client={client}
                    state={targetState}
                    conversation={conversation}
                    onDone={() => setBrowserConfirm(false)}
                />
            )}
            {open &&
                renderMenu(
                    <div
                        className={`mj_HeaderMenu mj_ConversationMenu${extras || foldedItems ? " mj_ConversationMenu_withSections" : ""}${portal ? " mj_HeaderMenu_portal" : ""}`}
                        data-look={chatsOn ? "new" : undefined}
                        role="menu"
                        ref={panelRef}
                        style={
                            row && !portal
                                ? { position: "fixed", left: row.left, top: row.top, right: "auto" }
                                : undefined
                        }
                        onKeyDown={(event) => {
                            const items = Array.from(
                                event.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR),
                            );
                            const currentIndex = items.findIndex((item) => item === document.activeElement);
                            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                                event.preventDefault();
                                const direction = event.key === "ArrowDown" ? 1 : -1;
                                const nextIndex =
                                    currentIndex === -1
                                        ? event.key === "ArrowDown"
                                            ? 0
                                            : items.length - 1
                                        : (currentIndex + direction + items.length) % items.length;
                                items[nextIndex]?.focus();
                            } else if (event.key === "Escape") {
                                event.preventDefault();
                                event.stopPropagation();
                                close();
                                openerRef.current?.focus({ preventScroll: true });
                            }
                        }}
                    >
                        {menuItems()}
                    </div>,
                )}
            {chatsSkin &&
                notifyOpen &&
                renderMenu(
                    <chatsSkin.NotifyOverflowMenu
                        {...{ client, id, row, portal, notifyPanelRef, closeNotify, openerRef }}
                    />,
                )}
            {chatsSkin &&
                roomsOpen &&
                rooms.length > 0 &&
                renderMenu(
                    <chatsSkin.RoomsOverflowMenu
                        {...{ client, state, rooms, row, portal, roomsPanelRef, closeRooms, openerRef }}
                    />,
                )}
            {filesOpen && (
                <MediaBrowserPortal
                    client={client}
                    convoId={id}
                    opener={openerRef.current}
                    onClose={() => setFilesOpen(false)}
                />
            )}
            {statusRequested &&
                statusSheet &&
                React.createElement(statusSheet, {
                    client,
                    conversation,
                    status: targetStatus,
                    boxStatus: state.boxStatuses[conversation.agent_device_id ?? -1],
                    boxStatuses: state.boxStatuses,
                    boxName: chatsSkin?.headerBoxName(state, conversation),
                    meters: row ? meters : (chatsSkin?.newHeaderMeters(meters) ?? meters),
                    now: Date.now(),
                    fallbackOpenerRef: openerRef,
                    onCompact: row ? undefined : chatsSkin?.headerUsageCompact(client, !!targetStatus?.context),
                    onClose: closeStatus,
                })}
            {routinesOpen && <RoutinesSheet client={client} onClose={closeRoutines} />}
            {pinDialog && (
                <PinDialog client={client} state={state} target={pinDialog} onClose={() => setPinDialog(undefined)} />
            )}
        </div>
    );
}

// Backstop for the compact in-flight pulse. Compaction emits no incremental
// progress signal, so the pulse is cleared by the post-compact status frame (context
// tokens drop below the pre-send baseline). This timeout is the fallback for when that
// never arrives — e.g. snap-compact declines because pressure is <50%, or already
// compacted this session — so the indeterminate state can never stick on forever.
const COMPACT_PULSE_TIMEOUT_MS = 180_000;

// The header Compact pill. Sends /snap-compact — the guided safe-compact flow that
// pre-checks pressure and assembles preserve instructions — rather than a raw /compact,
// and shows an INDETERMINATE "Compacting…" pulse while the compaction is in flight (NOT a
// percentage fill; /compact reports no incremental progress). The pulse clears when the
// next status frame reports fewer context tokens than the pre-send baseline, or on the
// timeout backstop above.
function CompactButton({
    client,
    contextTokens,
    iconOnly = false,
    glyph,
    fit,
}: {
    fit?: HeaderFitProps;
    client: MatronJournalClient;
    contextTokens: number;
    /** Too narrow for the label: the header folds the pill to its icon. */
    iconOnly?: boolean;
    /** The new Chats look's drawing in place of the current look's. */
    glyph?: React.ReactNode;
}): React.ReactElement {
    const [compacting, setCompacting] = useState(false);
    const baselineRef = useRef<number | null>(null);

    useEffect(() => {
        if (!compacting) return;
        // Compaction landed: the fresh status frame reports a smaller context than the
        // token count captured at send time → clear the pulse.
        if (baselineRef.current != null && contextTokens < baselineRef.current) {
            setCompacting(false);
            return;
        }
        const timeout = window.setTimeout(() => setCompacting(false), COMPACT_PULSE_TIMEOUT_MS);
        return () => window.clearTimeout(timeout);
    }, [compacting, contextTokens]);

    const onClick = useCallback(() => {
        baselineRef.current = contextTokens;
        setCompacting(true);
        void client.sendMessage("/snap-compact").catch((error) => {
            console.warn("Snap-compact command failed to send:", error);
            setCompacting(false);
        });
    }, [client, contextTokens]);

    return (
        <button
            className={`mj_CompactButton${compacting ? " mj_CompactButton_compacting" : ""}${iconOnly ? " mj_CompactButton_iconOnly" : ""}`}
            type="button"
            aria-label="Compact conversation"
            aria-busy={compacting}
            title="Compact the conversation — sends /snap-compact"
            disabled={compacting}
            onClick={onClick}
            {...fit}
        >
            {glyph ?? <CompactIcon aria-hidden />}
            {!iconOnly && <span>{compacting ? "Compacting…" : "Compact"}</span>}
        </button>
    );
}

// True when a limit carries any reset timestamp the countdown can render.
function hasResetTime(limit: NonNullable<SessionStatus["limits"]>[number]): boolean {
    return limit.resets_at_ms != null || limit.resets_at != null || Boolean(limit.resets);
}

// The usage-window limit whose reset time the header countdown tracks: the
// 5-hour session window first, falling back to the soonest listed rate limit that carries
// a reset (excluding the synthetic context bar and the host cpu/ram meters, which have no
// meaningful reset). Reuses the reset data already flowing to the pressure bars — no new
// data source or request.
function pickResetLimit(
    limits: NonNullable<SessionStatus["limits"]>,
): NonNullable<SessionStatus["limits"]>[number] | undefined {
    const session = limits.find((limit) => limit.id === "session" && hasResetTime(limit));
    if (session) return session;
    return limits.find(
        (limit) => limit.id !== "context" && limit.id !== "host_cpu" && limit.id !== "host_ram" && hasResetTime(limit),
    );
}

// The weekly usage-window limit whose reset the header shows alongside the 5-hour one:
// week_all ("weekly, all models") first, else the soonest listed week_<slug> that carries a
// reset. Same data as the pressure bars — no new source or request.
function pickWeekResetLimit(
    limits: NonNullable<SessionStatus["limits"]>,
): NonNullable<SessionStatus["limits"]>[number] | undefined {
    const all = limits.find((limit) => limit.id === "week_all" && hasResetTime(limit));
    if (all) return all;
    return limits.find((limit) => typeof limit.id === "string" && /^week_/.test(limit.id) && hasResetTime(limit));
}

// The 5-hour session limit specifically (strict — no fallback), so its countdown is never
// mislabelled as "5h" when the frame only carries other windows.
function pick5hResetLimit(
    limits: NonNullable<SessionStatus["limits"]>,
): NonNullable<SessionStatus["limits"]>[number] | undefined {
    return limits.find((limit) => limit.id === "session" && hasResetTime(limit));
}

// Header subtitle countdown that replaces the workdir path: shows BOTH usage
// windows when present — "resets 5h 3h05 / wk Wed 5pm" — the 5-hour session limit and the
// weekly (all-models) limit. Shows a single segment when only one window carries a reset,
// and falls back to the prior soonest-reset chip for frames with neither (a bare rate
// limit). Renders nothing when no usage-window reset is available. Same reset data as the
// pressure bars — no new source.
function LimitsResetIndicator({ limits }: { limits: SessionStatus["limits"] }): React.ReactElement | null {
    const now = useMinuteClock();
    const fiveHLimit = limits ? pick5hResetLimit(limits) : undefined;
    const weekLimit = limits ? pickWeekResetLimit(limits) : undefined;
    const fiveH = fiveHLimit ? resetDisplay(fiveHLimit.resets_at, fiveHLimit.resets, now, fiveHLimit.resets_at_ms) : "";
    const week = weekLimit ? resetDisplay(weekLimit.resets_at, weekLimit.resets, now, weekLimit.resets_at_ms) : "";
    if (fiveH || week) {
        // Compact: bare values, no inline "5h"/"wk" labels — the short countdown reads as the
        // 5-hour window and the weekday/absolute token as the weekly one. The tooltip carries
        // the semantics. Order is always 5h then weekly.
        const value = [fiveH, week].filter(Boolean).join(" / ");
        return (
            <span className="mj_HeaderLimitsReset" title="Usage-window limits reset — 5-hour / weekly">
                {`resets ${value}`}
            </span>
        );
    }
    // Neither the 5h nor a weekly window is in this frame — preserve the prior single chip
    // (the soonest listed reset, e.g. a bare model/fbl rate limit).
    const fallback = limits ? pickResetLimit(limits) : undefined;
    const value = fallback ? resetDisplay(fallback.resets_at, fallback.resets, now, fallback.resets_at_ms) : "";
    if (!value) return null;
    // resetDisplay yields a relative token ("3h05", "45m") or an absolute one ("Wed 5pm",
    // "now"); only the relative digit-leading form reads well with the "in" preposition.
    const label = /^\d/.test(value) ? `limits reset in ${value}` : `limits reset ${value}`;
    return (
        <span className="mj_HeaderLimitsReset" title="Usage-window limits reset">
            {label}
        </span>
    );
}

/** The least of a mission name worth drawing in the chip; with less room it reads "#12 S…", so the
 *  chip shows "#12 +2" instead (the Mac's minimumNameWidth). */
const CHIP_MIN_NAME_PX = 40;
const CHIP_MAX_PX = 240;
const CHIP_TITLE_STUB_REM = 6;

/** The width an element's children take together: unlike `scrollWidth`, not stretched by a box that fills its row. */
function contentWidth(el: HTMLElement | null | undefined): number {
    const first = el?.firstElementChild;
    const last = el?.lastElementChild;
    if (!first || !last) return el?.scrollWidth ?? 0;
    return Math.ceil(last.getBoundingClientRect().right - first.getBoundingClientRect().left);
}

/** The width an element's text takes on one line, in its own font; 0 for no element. */
function naturalTextWidth(el: HTMLElement | null | undefined): number {
    if (!el) return 0;
    const style = getComputedStyle(el);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return el.scrollWidth;
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return Math.ceil(context.measureText(el.textContent ?? "").width);
}

/**
 * How the chip fits beside the conversation title: the title comes first and the chip takes what it
 * leaves. The name shows while there is room for at least CHIP_MIN_NAME_PX of it, else the chip
 * reads "#12 +2" rather than "#12 S…"; and the chip keeps that number-only width (`minWidth`) unless
 * even that would push the title below its stub, when the chip is hidden (`minWidth` null). Measured from the
 * title row (the chip's parent), since which of the two gives way depends on both their lengths.
 */
function useChipFit(
    triggerRef: React.RefObject<HTMLButtonElement | null>,
    name: string | null,
    newLook: boolean,
    compactName: boolean,
    inMeta: boolean,
): { nameFits: boolean; minWidth: number | null } {
    const [fit, setFit] = useState<{ nameFits: boolean; minWidth: number | null }>({ nameFits: true, minWidth: null });
    useLayoutEffect(() => {
        if (inMeta) return;
        const trigger = triggerRef.current;
        const row = trigger?.parentElement?.parentElement;
        const nameEl = trigger?.querySelector<HTMLElement>(".mj_MissionChip_name");
        if (!trigger || !row || !nameEl) return;
        const measure = (): void => {
            const title = row.firstElementChild as HTMLElement | null;
            const heading = title?.querySelector<HTMLElement>(".mj_ChatHeader_heading");
            const meta = title?.querySelector<HTMLElement>(".mj_HeaderMeta, .mj_HeaderTitleDisclosure");
            // The title's one-line width comes from its text, not from its box: a title that wraps
            // to two lines once the name shows would read narrower, give the name room it does not
            // have, and flip the layout back and forth on every frame.
            const titleWant =
                newLook && window.innerWidth > CHAT_PANE_NARROW_PX
                    ? naturalTextWidth(heading)
                    : Math.max(naturalTextWidth(heading), contentWidth(meta));
            // The title's stub: `min-width: min(6rem, 100%)` on the title cluster in the CSS.
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            // With the phone status avatar present, the mission chip is on the meta line,
            // not beside the title. Reserving a title stub there would hide the chip when the
            // avatar takes its 44px track, even though the title spans both columns.
            const titleStub =
                newLook && window.innerWidth <= SHELL_PHONE_MAX ? 0 : Math.min(titleWant, CHIP_TITLE_STUB_REM * rem);
            const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
            // The chip without its name ("#12 +2"), and with all of it, capped like the CSS.
            // What the chip takes without its name: its other parts, one by one. The chip's own
            // width will not do: it may already carry the minimum width set from an earlier read,
            // and scrollWidth counts the hidden name's overflow.
            const triggerStyle = getComputedStyle(trigger);
            let numberOnly =
                parseFloat(triggerStyle.paddingLeft) +
                parseFloat(triggerStyle.paddingRight) +
                parseFloat(triggerStyle.borderLeftWidth) +
                parseFloat(triggerStyle.borderRightWidth);
            for (const part of Array.from(trigger.children)) {
                if (part === nameEl) continue;
                const style = getComputedStyle(part);
                if (style.display === "none") continue;
                // A text part by its text: a part stretched to fill a minimum width would read wider.
                const range = document.createRange();
                range.selectNodeContents(part);
                const own =
                    part instanceof SVGElement || typeof range.getBoundingClientRect !== "function"
                        ? part.getBoundingClientRect().width
                        : range.getBoundingClientRect().width;
                numberOnly +=
                    own +
                    (part instanceof SVGElement ? 0 : parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) +
                    parseFloat(style.marginLeft) +
                    parseFloat(style.marginRight);
            }
            numberOnly = Math.ceil(numberOnly);
            const full = Math.min(CHIP_MAX_PX, numberOnly + (name ? naturalTextWidth(nameEl) + 4 : 0));
            const room = row.clientWidth - titleWant - gap;
            const nameFits = !compactName && !!name && (room >= full || room >= numberOnly + CHIP_MIN_NAME_PX);
            const minWidth = row.clientWidth - titleStub - gap >= numberOnly ? numberOnly : null;
            setFit((prev) =>
                prev.nameFits === nameFits && prev.minWidth === minWidth ? prev : { nameFits, minWidth },
            );
        };
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(row);
        // The chip's own parts too: their styles (the look's, loaded on its own) can change its
        // number-only width, which a minimum width already set on the chip would hide.
        for (const part of Array.from(trigger.children)) observer.observe(part);
        const heading = row.firstElementChild?.querySelector(".mj_ChatHeader_heading");
        if (heading) observer.observe(heading);
        return () => observer.disconnect();
    }, [triggerRef, name, newLook, compactName, inMeta]);
    return fit;
}

// The chat header's mission chip, after the Mac's: "⚑ #12 Ship the docs +2 ▾" names the
// conversation's current mission (else its newest), and opens every mission the conversation
// touched as Current / Also on / Earlier. Picking one opens its mission page. Hidden while the
// conversation has never been on a mission, and until its missions are fetched.
export function MissionChip({
    client,
    conversation,
    links,
    glyph,
    displayedTitle = conversation.title,
    compactName = false,
    inMeta = false,
    fit,
}: {
    fit?: HeaderFitProps;
    client: MatronJournalClient;
    conversation: Conversation;
    links: readonly ConversationMissionLink[];
    displayedTitle?: string;
    /** The header has shed its inline usage bars, as in the prototype. */
    compactName?: boolean;
    /** The phone's regular chat lets the subtitle flex row size the chip. */
    inMeta?: boolean;
    /** The new Chats look's drawing in place of the current look's flag. */
    glyph?: React.ReactNode;
}): React.ReactElement | null {
    const newLook = Boolean(glyph);
    const [open, setOpen] = useState(false);
    const openerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const close = useCallback(() => setOpen(false), []);
    useDismissablePopover(open, close, { openerRef, panelRef });
    useLayoutEffect(() => {
        const panel = panelRef.current;
        if (!open || !panel) return;
        if (newLook) {
            const { left, right } = panel.getBoundingClientRect();
            const margin = Number.parseFloat(getComputedStyle(panel).getPropertyValue("--matron-space-4")) || 0;
            const shift = Math.max(margin - left, 0) - Math.max(right - window.innerWidth + margin, 0);
            if (shift) panel.style.left = `${panel.offsetLeft + shift}px`;
        }
        panel.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, [open, newLook]);

    const label = chipLabel(links, displayedTitle);
    const chipFit = useChipFit(openerRef, label?.name ?? null, newLook, compactName, inMeta);
    if (!label) return null;
    const sections = missionSections(links);
    const headline = chipHeadline(sections)!;
    const groups: Array<[string, ConversationMissionLink[]]> = [
        ["Current", sections.current ? [sections.current] : []],
        ["Also on", sections.alsoOn],
        ["Earlier", sections.earlier],
    ];
    const openMission = (num: number): void => {
        close();
        client.openTrackerMission(num);
    };
    const accessible =
        `Mission ${headline.num}, ${headline.title}` +
        (label.others > 0 ? `, and ${label.others} more` : "") +
        ". Every mission this conversation worked on";

    return (
        <div
            className={`mj_MissionChip${!inMeta && chipFit.minWidth == null ? " mj_MissionChip_hidden" : ""}`}
            style={!inMeta && chipFit.minWidth != null ? { minWidth: chipFit.minWidth } : undefined}
            {...fit}
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
            }}
        >
            <button
                ref={openerRef}
                type="button"
                className={`mj_MissionChip_trigger${headline.current ? " mj_MissionChip_trigger_current" : ""}`}
                aria-label={accessible}
                title="Every mission this conversation worked on"
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((current) => !current)}
            >
                {glyph ?? <ProjectsIcon className="mj_MissionChip_flag" aria-hidden="true" />}
                <span className="mj_MissionChip_num">{label.number}</span>
                {/* Always rendered, empty when unused: the chip's grid has a fixed column for each. */}
                <span
                    className={`mj_MissionChip_name${inMeta || chipFit.nameFits ? "" : " mj_MissionChip_name_hidden"}`}
                >
                    {label.name ?? ""}
                </span>
                <span className="mj_MissionChip_more">{label.others > 0 ? `+${label.others}` : ""}</span>
                <ChevronDownIcon className="mj_MissionChip_chevron" aria-hidden="true" />
            </button>
            {open && (
                <div
                    className="mj_HeaderMenu mj_MissionMenu mn_Menu_opaque"
                    data-look={newLook ? "new" : undefined}
                    role="menu"
                    aria-label="Missions"
                    ref={panelRef}
                    onKeyDown={(event) => {
                        const items = Array.from(
                            event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
                        );
                        const index = items.findIndex((item) => item === document.activeElement);
                        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            const step = event.key === "ArrowDown" ? 1 : -1;
                            const next =
                                index === -1
                                    ? step === 1
                                        ? 0
                                        : items.length - 1
                                    : (index + step + items.length) % items.length;
                            items[next]?.focus();
                        } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            close();
                            openerRef.current?.focus();
                        }
                    }}
                >
                    {groups.map(([groupLabel, rows]) =>
                        rows.length === 0 ? null : (
                            <div key={groupLabel} className="mj_MissionMenu_group" role="group" aria-label={groupLabel}>
                                <div className="mj_MissionMenu_label" aria-hidden="true">
                                    {groupLabel}
                                </div>
                                {rows.map((link) => (
                                    <button
                                        key={link.id}
                                        type="button"
                                        role="menuitem"
                                        className={`mj_MissionMenu_item${isEarlierLink(link) ? " mj_MissionMenu_item_earlier" : ""}`}
                                        onClick={() => openMission(link.num)}
                                    >
                                        <span className="mj_MissionMenu_title">
                                            <span className="mj_MissionMenu_num">#{link.num}</span> {link.title}
                                        </span>
                                        <span className="mj_MissionMenu_line">{linkLine(link)}</span>
                                    </button>
                                ))}
                            </div>
                        ),
                    )}
                </div>
            )}
        </div>
    );
}

// The host vitals last reported by the box that runs this conversation.
function boxVitalsOf(state: ClientState, conversation: { agent_device_id?: number | null } | undefined) {
    const id = conversation?.agent_device_id;
    return id == null ? undefined : state.boxStatuses[id]?.vitals;
}

function ChatHeader({
    peopleHeader,
    ...props
}: Parameters<typeof SessionChatHeader>[0] & {
    peopleHeader?: React.ReactNode;
}): React.ReactElement {
    return peopleHeader ? <>{peopleHeader}</> : <SessionChatHeader {...props} />;
}

function SessionChatHeader({
    client,
    state,
    onDocumentBack,
    collapse = { usageCollapsed: false, titleCollapsed: false },
}: {
    client: MatronJournalClient;
    state: ClientState;
    onDocumentBack?: () => void;
    /** `controlsFolded`: too narrow for every control beside the title (useAdaptiveHeader). */
    collapse?: Partial<HeaderCollapse> & { usageCollapsed: boolean; titleCollapsed: boolean };
}): React.ReactElement {
    const conversation = client.selectedConversation();
    // The Coordinator needs Back on a phone, where the tabs are hidden.
    const phoneWide = useWindowAtMost(SHELL_PHONE_MAX);
    const phone = phoneWide && window.innerWidth <= SHELL_PHONE_MAX;
    const rootPage = useLook("shell") === "new" && shellTab(state) === "coordinator" && !phoneWide;
    const controlsFolded = collapse.controlsFolded === true;
    const status = state.sessionStatus;
    const context = status?.context;
    const runState = conversation?.session_state;
    const limits = status?.limits?.filter((limit) => limit.label.trim());
    // The new Chats look reads Week over Fable; the current look's grid reads Fable over Week.
    const skin = useContext(ChatsLookContext);
    const title = conversation
        ? (skin?.headerChatTitle(state, conversation) ?? displayTitle(conversation))
        : "Conversation";
    const builtMeters = buildUsageMeters(status, limits, boxVitalsOf(state, conversation));
    const meters = skin ? skin.newHeaderMeters(builtMeters) : builtMeters;
    const effortLabel = sessionEffortLabel(status);
    const shortModel = status?.model ? modelLine(shortModelName(status.model), effortLabel) : undefined;
    const browserTools = status?.extras?.includes("browser");
    const browserToolsIndicator = (label?: string): React.ReactNode =>
        browserTools && (
            <span className="mj_HeaderMetaCompact" aria-label="Browser tools on" title="Browser tools on">
                <Icon>
                    <circle cx="12" cy="12" r="9" />
                    <ellipse cx="12" cy="12" rx="4" ry="9" />
                    <path d="M3 12h18" />
                </Icon>
                {label}
            </span>
        );
    // The mission chip's data: fetched whenever another conversation comes on screen (mission
    // markers keep it fresh after that), and only ever shown for the conversation it was fetched for.
    const convoId = conversation?.id;
    useEffect(() => {
        if (convoId) void client.loadConversationMissions(convoId);
    }, [client, convoId]);
    const missionLinks =
        convoId && state.conversationMissions?.convoId === convoId ? state.conversationMissions.links : [];
    // The new Chats look: an avatar, a box · model · folder line and its own control order.
    const boxName = skin?.headerBoxName(state, conversation);
    const displayMode = useDisplayMode(client);
    const headerDetails = HEADER_MODEL_IN_DEVELOPER && displayMode === "developer";
    // Quiet keeps Compact in the overflow menu.
    const compactInMenu = !!skin && displayMode === "quiet";
    const room = !!(skin && conversation && skin.isRoomConversation(conversation));
    const compactButton = !skin && context && (
        <CompactButton client={client} contextTokens={context.tokens} iconOnly={controlsFolded} />
    );
    const usageNow = useMinuteClock();
    const usageCompact = skin?.headerUsageCompact(client, !!context);
    const narrow = !!skin && phone;
    // The new look's desktop row fits by priority (header-fit); the phone keeps its fold steps.
    const desktop = !!skin && !narrow;
    const roomCount = useConversationRooms(state, convoId ?? "").length;
    const headerRef = useRef<HTMLElement>(null);
    const [fit, setFit] = useState<import("./new/chats/header-fit").HeaderFit>();
    const kind = conversation ? workerKind(conversation) : null;
    const codex = kind === "codex";
    const coordinatorChat = !!convoId && convoId === state.coordinatorConvoId;
    const regularPhone = narrow && !coordinatorChat;
    const regularChat = !coordinatorChat && !room;
    const modelLabel = desktop && regularChat ? skin.chatHeaderModel(status, codex) : undefined;
    const detailedModel = headerDetails && !regularChat ? status?.model : undefined;
    const boxStatus = conversation && state.boxStatuses[conversation.agent_device_id ?? -1];
    const weekly = skin?.weeklyForBox(conversation?.agent_device_id ?? -1, state.boxStatuses, usageNow) ?? [];
    const hasMeters = meters.length > 0 || Boolean(boxStatus?.limits?.lines.length) || weekly.length > 0;
    const phoneUsageMeters =
        narrow &&
        skin.usagePanelMeters({
            boxStatus,
            boxStatuses: state.boxStatuses,
            boxId: conversation?.agent_device_id ?? -1,
            agentKind: conversation?.agent_kind,
            meters,
            now: usageNow,
        });
    const hasPhoneUsage =
        !!phoneUsageMeters && (phoneUsageMeters.limits.length > 0 || phoneUsageMeters.vitals.length > 0);
    const hasCompact = !!context;
    // The row's meters: Context over the 5-hour window | the weeks. The box report supplies the
    // lines the session does not carry (every Codex line); a window already reset is left out.
    const boxLines = [
        ...weekly.map(({ line }) => line),
        ...(boxStatus?.limits?.lines ?? []).filter(
            (line) => !line.resets_at || !(Date.parse(line.resets_at) <= usageNow),
        ),
    ];
    const meterColumns =
        desktop && !coordinatorChat ? skin.headerMeterColumns(meters, boxLines, codex, status?.model) : [[], []];
    const agentName =
        desktop && headerDetails && coordinatorChat
            ? codex
                ? "Codex"
                : kind === "claude" || status?.model
                  ? "Claude"
                  : undefined
            : undefined;
    const workdir = headerDetails ? status?.workdir : undefined;
    // Before the header is laid out (and where it never is, as in tests) only the pane-width
    // gates of the meter columns apply; the measured fit (observeHeaderFit) replaces this.
    const columnsAllowed = collapse.meterColumns ?? 2;
    const estimate: import("./new/chats/header-fit").HeaderFit | undefined =
        desktop && !fit
            ? {
                  step: 0,
                  hidden: [
                      ...(columnsAllowed < 1 && meterColumns[0].length ? ["col1" as const] : []),
                      ...(columnsAllowed < 2 && meterColumns[1].length ? ["col2" as const] : []),
                  ],
                  tail: workdir
                      ? "folder"
                      : modelLabel || detailedModel || room
                        ? "model"
                        : agentName
                          ? "agent"
                          : boxName
                            ? "box"
                            : undefined,
              }
            : undefined;
    const desktopFit = desktop ? (fit && fit.step === 0 ? fit : estimate) : undefined;
    const phoneFit = narrow && coordinatorChat && fit && fit.step > 0 ? fit : undefined;
    const hiddenItems = new Set<string>(desktopFit?.hidden ?? []);
    const headerDocs = useContext(ChatDocsContext);
    const docsFolded = useWindowAtMost(350) && windowAtMost(350, false);
    const docsFit = skin
        ? {
              "data-header-item": docsFolded ? undefined : "docs",
              hidden: docsFolded || (narrow ? phoneFit?.hidden.includes("docs") : hiddenItems.has("docs")),
          }
        : undefined;
    const phoneHidden: readonly string[] = phoneFit?.hidden ?? ["media", "gauge", "tasks", "compact"];
    const fitProps = (key: string): HeaderFitProps | undefined =>
        skin
            ? { "data-header-item": key, hidden: narrow ? phoneHidden.includes(key) : hiddenItems.has(key) }
            : undefined;
    useLayoutEffect(() => {
        if (!skin || regularPhone || !headerRef.current) return;
        return skin.observeHeaderFit(headerRef.current, setFit);
    }, [skin, narrow, regularPhone]);
    const tasksOpen = chatSidePane(state)?.kind === "tasks";
    const tasksCount = useMemo(
        () => (state.inboxItems ?? []).filter((item) => item.origin_convo_id === convoId && needsUser(item)).length,
        [state.inboxItems, convoId],
    );
    const headline = missionLinks.length ? chipHeadline(missionSections(missionLinks)) : null;
    const narrowItems = skin?.narrowHeaderItems(
        client,
        convoId,
        // Joined rooms are always accessible in the new look’s overflow menu.
        [
            ...(desktop
                ? [...hiddenItems, ...(coordinatorChat ? ["compact"] : [])]
                : phoneHidden.filter((key) => key !== "gauge" || hasPhoneUsage)),
            "rooms",
            ...(compactInMenu ? ["compact"] : []),
        ],
        hasCompact,
        phone,
        roomCount,
        {
            onTasks: () => client.toggleChatTasks(!tasksOpen),
            tasksCount,
            mission: headline
                ? {
                      label: `Mission #${headline.num} · ${headline.title}`,
                      open: () => client.openTrackerMission(headline.num),
                  }
                : undefined,
        },
    );
    const avatar = skin && (
        <skin.ChatAvatar
            client={client}
            boxAvatar={
                conversation?.agent_device_id == null ? undefined : state.boxAvatars?.[conversation.agent_device_id]
            }
            room={room}
            peopleRoom={room && state.events.some((event) => isPersonSender(event.sender))}
            coordinator={coordinatorChat}
            running={runState === "running"}
        />
    );
    const usagePanel = skin && conversation && (
        <skin.UsagePanel
            boxStatus={boxStatus}
            boxStatuses={state.boxStatuses}
            boxId={conversation.agent_device_id ?? -1}
            agentKind={conversation.agent_kind}
            meters={meters}
            boxName={boxName}
            now={usageNow}
            onCompact={usageCompact}
            footer={sessionFooter(status, kind, desktop)}
        />
    );
    const usageGrid =
        desktop && (meterColumns[0].length > 0 || meterColumns[1].length > 0) ? (
            <>
                {meterColumns.map(
                    (column, index) =>
                        column.length > 0 && (
                            <span key={index} className="mn_UsageColumn" {...fitProps(`col${index + 1}`)}>
                                <UsageCluster limits={column} now={usageNow} labelOf={skin.headerMeterWord} />
                            </span>
                        ),
                )}
            </>
        ) : undefined;
    const mediaButton = conversation && (
        <MediaBrowserButton
            key={`media:${conversation.id}`}
            client={client}
            convoId={conversation.id}
            glyph={skin && <skin.FilesGlyph />}
            fit={fitProps("media")}
        />
    );
    const tasksButton = conversation && (
        <ChatTasksButton
            client={client}
            open={tasksOpen}
            needsYou={tasksCount}
            glyph={skin && <skin.TasksGlyph />}
            fit={fitProps("tasks")}
        />
    );
    const fittedCompact = skin && context && !compactInMenu && (narrow || !coordinatorChat) && (
        <CompactButton
            client={client}
            contextTokens={context.tokens}
            iconOnly
            glyph={<skin.CompactGlyph />}
            fit={fitProps("compact")}
        />
    );
    const shellNavigation = useContext(MoreNavigationContext);
    const backToProject = shellNavigation?.projectChatBack && shellNavigation.canBack;
    const missionChip = conversation && missionLinks.length > 0 && (
        <MissionChip
            client={client}
            conversation={conversation}
            links={missionLinks}
            glyph={skin && <skin.MissionGlyph />}
            displayedTitle={skin ? title : undefined}
            compactName={narrow && hasMeters}
            inMeta={regularPhone}
            fit={desktop ? fitProps("mission") : undefined}
        />
    );
    return (
        <HeaderShell
            mode="parent"
            elementRef={headerRef}
            onBack={
                onDocumentBack ??
                (rootPage ? undefined : backToProject ? shellNavigation.back : () => client.clearSelection())
            }
            backLabel={onDocumentBack ? "Back to chat" : backToProject ? "Back to project" : "Back to conversations"}
            title={title}
            titleNode={
                conversation && !skin ? <TaggedTitle conversation={conversation} agents={state.agents} /> : undefined
            }
            // A phone's chat header goes without the avatar: Usage opens the status sheet, and the busy dot
            // sits before the box name. The Coordinator keeps its avatar and its tap.
            avatar={
                skin && phone && conversation && !coordinatorChat ? undefined : skin && phone && conversation ? (
                    <skin.PhoneStatusAvatar
                        key={conversation.id}
                        avatar={avatar}
                        client={client}
                        conversation={conversation}
                        status={status}
                        boxStatus={boxStatus}
                        boxStatuses={state.boxStatuses}
                        boxName={boxName}
                        meters={meters}
                        now={usageNow}
                        onCompact={usageCompact}
                    />
                ) : (
                    avatar
                )
            }
            subtitle={
                skin ? (
                    <skin.ChatHeaderMeta
                        boxName={boxName}
                        missionChip={regularPhone ? missionChip : undefined}
                        agent={agentName}
                        model={detailedModel}
                        modelLabel={modelLabel}
                        effort={desktop ? status?.effort : effortLabel}
                        workdir={workdir}
                        room={room}
                        busy={phone && runState === "running"}
                        hidden={desktop ? hiddenItems : undefined}
                        tail={desktopFit?.tail}
                    />
                ) : (
                    <>
                        {headerDetails && status?.model && (
                            <span className="mj_HeaderModel">{modelLine(status.model, status.effort)}</span>
                        )}
                        {headerDetails && <LimitsResetIndicator limits={limits} />}
                        {/* The account the session runs under, after its workdir, as on the Mac. */}
                        {status?.email && <span className="mj_HeaderEmail">{status.email}</span>}
                        {runState && <span className={`mj_HeaderState mj_HeaderState_${runState}`}>{runState}</span>}
                        {browserToolsIndicator("Browser tools")}
                    </>
                )
            }
            subtitleCompact={
                ((headerDetails && shortModel) || runState || browserTools) && (
                    <span className="mj_HeaderMetaCompact">
                        {runState && (
                            <span className={`mj_HeaderStatusDot mj_HeaderStatusDot_${runState}`} aria-hidden="true" />
                        )}
                        {runState && <span className="mj_SrOnly">{runState}</span>}
                        {headerDetails && shortModel && <span className="mj_HeaderModelShort">{shortModel}</span>}
                        {browserToolsIndicator()}
                    </span>
                )
            }
            hasSubtitle={Boolean(
                status?.model ||
                status?.workdir ||
                status?.email ||
                runState ||
                browserTools ||
                room ||
                boxName ||
                (regularPhone && missionChip),
            )}
            titleAccessory={regularPhone ? undefined : missionChip}
            rightControls={skin ? undefined : compactButton}
            persistentControls={
                // Keyed by conversation id so a selection change while the menu is open
                // remounts (and closes) it, instead of silently retargeting the actions.
                conversation &&
                headerControlsInOrder(
                    skin && <skin.HeaderSearchButton onClick={() => client.openChatSearch()} />,

                    desktop && hasMeters && (
                        <skin.UsageGaugeButton
                            Disclosure={HeaderDisclosure}
                            panel={usagePanel}
                            hidden={hiddenItems.has("gauge")}
                        />
                    ),
                    desktop && fittedCompact,
                    !skin && !controlsFolded && (
                        <RoomsControl
                            key={`rooms-${conversation.id}`}
                            client={client}
                            state={state}
                            conversation={conversation}
                        />
                    ),
                    !narrow && mediaButton,
                    !narrow && tasksButton,
                    !skin && (
                        <ConvoNotifyBell
                            key={`notify-${conversation.id}`}
                            client={client}
                            convoId={conversation.id}
                            onlyWhenSilenced={controlsFolded}
                        />
                    ),
                    <HeaderOverflowMenu
                        key={conversation.id}
                        client={client}
                        conversation={conversation}
                        state={state}
                        fitHidden={docsFolded ? [...phoneHidden, "docs"] : narrow ? phoneHidden : desktopFit?.hidden}
                        phoneUsage={hasPhoneUsage ? fitProps("gauge") : undefined}
                        foldedTasksCount={narrow && phoneHidden.includes("tasks") ? tasksCount : 0}
                        phoneControls={
                            narrow && coordinatorChat
                                ? (usage) => (
                                      <>
                                          {mediaButton}
                                          {usage}
                                          {tasksButton}
                                          {fittedCompact}
                                      </>
                                  )
                                : undefined
                        }
                        statusEntry={
                            !!skin &&
                            !(narrow ? hasPhoneUsage : hasMeters) &&
                            !((conversation.agent_kind === "claude" || !conversation.agent_kind) && kind !== "codex")
                        }
                        foldedItems={narrowItems}
                        extras={
                            !skin && controlsFolded
                                ? (pick) => (
                                      <OverflowRoomsAndNotify
                                          client={client}
                                          state={state}
                                          conversation={conversation}
                                          onPick={pick}
                                      />
                                  )
                                : undefined
                        }
                        glyph={skin && <skin.MoreGlyph />}
                    />,
                    skin && headerDocs && <headerDocs.ui.DocsHeader key={`docs:${conversation.id}`} fit={docsFit} />,
                )
            }
            hideControlsWhenCompact
            usagePanel={usageGrid ? usagePanel : undefined}
            usageGrid={usageGrid}
            usageHidden={meterColumns.every((column, index) => !column.length || hiddenItems.has(`col${index + 1}`))}
            limits={skin ? undefined : meters}
            collapse={skin ? { usageCollapsed: false, titleCollapsed: false } : collapse}
        />
    );
}

/**
 * The chat header's controls in the look's order. Current: rooms, media, tasks, bell, more (the
 * compact button sits before them, with the usage). New: search, usage, tasks, files, compact,
 * rooms, more.
 */
function headerControlsInOrder(
    search: React.ReactNode,
    usage: React.ReactNode,
    compact: React.ReactNode,
    rooms: React.ReactNode,
    media: React.ReactNode,
    tasks: React.ReactNode,
    bell: React.ReactNode,
    more: React.ReactNode,
    docs?: React.ReactNode,
): React.ReactElement {
    return search ? (
        <>
            {search}
            {usage}
            {tasks}
            {media}
            {compact}
            {rooms}
            {docs}
            {more}
        </>
    ) : (
        <>
            {rooms}
            {media}
            {tasks}
            {bell}
            {more}
        </>
    );
}

// Opens the conversation's Media / Files / Links browser. Keyed by conversation, so moving to
// another chat closes it.
function MediaBrowserButton({
    client,
    convoId,
    glyph,
    fit,
}: {
    client: MatronJournalClient;
    convoId: string;
    glyph?: React.ReactNode;
    fit?: HeaderFitProps;
}): React.ReactElement {
    const [open, setOpen] = useState(false);
    const close = useCallback(() => setOpen(false), []);
    return (
        <>
            <button
                type="button"
                className="mj_IconButton mj_MediaBrowserToggle"
                aria-label="Media, files and links"
                aria-haspopup="dialog"
                title="Media, files & links"
                onClick={() => setOpen(true)}
                {...fit}
            >
                {glyph ?? <MediaBrowserIcon aria-hidden />}
            </button>
            {open && <MediaBrowserPortal client={client} convoId={convoId} onClose={close} />}
        </>
    );
}

// The Media / Files / Links sheet, on the document body: opened by the header's Files button or,
// when the new look's header has no room for it, by the ⋯ menu.
function MediaBrowserPortal({
    client,
    convoId,
    opener,
    onClose,
}: {
    client: MatronJournalClient;
    convoId: string;
    opener?: HTMLElement | null;
    onClose: () => void;
}): React.ReactElement {
    // A Files row: the chat's own file chip, so a file opens the same way it does in the chat.
    const renderFile = useCallback(
        (item: MediaItem): React.ReactNode =>
            item.expired ? (
                <ExpiredFile filename={item.filename} contentType={item.contentType} />
            ) : (
                <AuthenticatedMedia
                    client={client}
                    mediaId={item.mediaId}
                    image={false}
                    filename={item.filename || "attachment"}
                    contentType={item.contentType}
                    size={item.size}
                />
            ),
        [client],
    );
    return createPortal(
        <MediaBrowserSheet
            client={client}
            convoId={convoId}
            opener={opener}
            renderFile={renderFile}
            onClose={onClose}
        />,
        document.body,
    );
}

// Opens the Tasks & decisions pane beside the chat. Its badge counts this chat's open items that
// wait on the user, from the app-wide open items that already feed the For you badge.
function ChatTasksButton({
    client,
    open,
    needsYou,
    glyph,
    fit,
}: {
    client: MatronJournalClient;
    /** Pressed only while the slot beside the chat shows Tasks. */
    open: boolean;
    needsYou: number;
    glyph?: React.ReactNode;
    fit?: HeaderFitProps;
}): React.ReactElement {
    return (
        <button
            type="button"
            className={`mj_IconButton mj_ChatTasksToggle${open ? " mj_ChatTasksToggle_open" : ""}`}
            aria-label={`Tasks and decisions${needsYou > 0 ? `, ${needsYou} need you` : ""}`}
            aria-pressed={open}
            title="Tasks & decisions"
            onClick={() => client.toggleChatTasks(!open)}
            {...fit}
        >
            {glyph ?? <ChecklistIcon aria-hidden />}
            <NeedsYouBadge count={needsYou} />
        </button>
    );
}

function SubChatHeader({
    client,
    state,
    collapse = { usageCollapsed: false, titleCollapsed: false },
}: {
    client: MatronJournalClient;
    state: ClientState;
    collapse?: { usageCollapsed: boolean; titleCollapsed: boolean };
}): React.ReactElement {
    const selected = client.selectedConversation();
    const skin = useContext(ChatsLookContext);
    const title = selected ? (skin?.headerChatTitle(state, selected) ?? displayTitle(selected)) : "Subagent";
    const status = state.sessionStatus;
    const limits = status?.limits?.filter((limit) => limit.label.trim());
    const meters = buildUsageMeters(status, limits, boxVitalsOf(state, selected));
    const runState = selected?.session_state;
    const running = runState === "running";
    const shortModel = status?.model ? shortModelName(status.model) : undefined;
    // §10.11: the header names the CHILD (title), the parent is named in the subtitle
    // (hierarchy, read-only) and again on the back chip (actionable escape) — never in the
    // title while the chip offers to return there.
    const parent =
        selected?.parent_convo_id != null
            ? state.conversations.find((conversation) => conversation.id === selected.parent_convo_id)
            : undefined;
    const runLabel = running ? "working" : runState || "idle";
    const goBack = (): void => {
        if (!selected) {
            client.clearSelection();
            return;
        }
        const parentId = selected.parent_convo_id;
        if (
            parentId &&
            parentId !== selected.id &&
            state.conversations.some((conversation) => conversation.id === parentId)
        ) {
            void client.selectConversation(parentId);
        } else {
            client.clearSelection();
        }
    };

    return (
        <HeaderShell
            mode="child"
            onBack={goBack}
            backLabel="Back to parent"
            title={title}
            titleNode={selected && !skin ? <TaggedTitle conversation={selected} agents={state.agents} /> : undefined}
            titleGlyph={<V6Icon name={skin ? "branch" : "helper"} />}
            titleBadge={<span className="mj_HeaderSubagentBadge">subagent</span>}
            subtitle={
                <>
                    {parent && (
                        <span className="mj_HeaderParentRef">
                            of{" "}
                            <span className="mj_HeaderParentName">
                                {skin ? skin.headerChatTitle(state, parent) : displayTitle(parent)}
                            </span>
                        </span>
                    )}
                    {runState && <span className={`mj_HeaderState mj_HeaderState_${runState}`}>{runLabel}</span>}
                </>
            }
            subtitleCompact={
                <span className="mj_HeaderMetaCompact">
                    <span
                        className={`mj_HeaderStatusDot mj_HeaderStatusDot_${running ? "running" : "idle"}`}
                        aria-hidden="true"
                    />
                    <span className="mj_SrOnly">{running ? "Running" : "Finished"}</span>
                    {shortModel && <span className="mj_HeaderModelShort">{shortModel}</span>}
                </span>
            }
            hasSubtitle
            limits={meters}
            collapse={collapse}
        />
    );
}

function ReadOnlyHint(): React.ReactElement {
    return <div className="mj_ReadOnlyHint">Read-only — subagent transcript</div>;
}

const DeferredQueuedReleaseCard = deferred(
    () => import("./QueuedReleaseCard").then((module) => module.QueuedReleaseCard),
    (_props, failed) => (
        <div className="mj_PromptCard" role="status">
            {failed ? "Queued message controls could not load." : "Queued message"}
        </div>
    ),
    false,
);

export function QueuedReleaseCard(props: import("./QueuedReleaseCard").QueuedReleaseCardProps): React.ReactElement {
    return <DeferredQueuedReleaseCard {...props} mailGlyph={<PromptMailGlyph />} checkGlyph={<PromptCheckGlyph />} />;
}

function PromptCard({
    client,
    event,
    answered,
    answeredChoice,
    permission = false,
    isReadOnly = false,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    answered: boolean;
    answeredChoice?: string;
    permission?: boolean;
    isReadOnly?: boolean;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    const quiet = useContext(StructuredChatEvents);
    const reminderFailure = asString(event.payload.quietReminderFailure);
    isReadOnly ||= !!reminderFailure;
    const [freeText, setFreeText] = useState("");
    // Indexes of the options ticked on a pick_many question; nothing is sent until Send.
    const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set());
    const questionId = useId();
    const [locallyAnswered, setLocallyAnswered] = useState(false);
    const [confirmationTimedOut, setConfirmationTimedOut] = useState(false);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const question = permission
        ? asString(event.payload.description, "Permission request")
        : asString(event.payload.question, "The agent needs your input");
    const rawOptions = Array.isArray(event.payload.options)
        ? event.payload.options
        : permission
          ? ["Allow", "Deny"]
          : [];
    const options = rawOptions.map((option) => {
        if (typeof option === "string") return { label: option, value: option };
        if (typeof option === "object" && option) {
            const record = option as EventPayload;
            const label = asString(record.label, asString(record.value, asString(record.id, "Option")));
            return { label, value: asString(record.value, asString(record.id, label)) };
        }
        return { label: String(option), value: String(option) };
    });
    // A multi-select question (`mode: "pick_many"`): options toggle, and one Send answers with
    // every ticked option's value, in option order, joined by ", " — the reply the other apps send.
    const pickMany = !permission && event.payload.mode === "pick_many" && options.length > 0;
    const resolved = answered || (!permission && locallyAnswered);
    const permissionDetails = !resolved && quiet ? skin?.permissionCardDetails(event) : undefined;
    const expiresAt =
        typeof event.payload.expires_at === "number" && Number.isFinite(event.payload.expires_at)
            ? event.payload.expires_at
            : undefined;
    // Client expiry is advisory because browser and bridge clocks can differ; the bridge's
    // own timer and durable prompt_reply remain the canonical authorization decision.
    const advisoryExpired = permission && !resolved && expiresAt !== undefined && nowMs >= expiresAt;
    const pending = permission && locallyAnswered && !resolved && !confirmationTimedOut;
    const retryable = permission && locallyAnswered && !resolved && confirmationTimedOut;
    const disabled = resolved || pending;
    const answer = (choice?: string, text?: string): void => {
        if (disabled) return;
        if (client.sendPromptReply(event.seq, choice, text)) {
            setLocallyAnswered(true);
            setConfirmationTimedOut(false);
        }
    };
    const normalizedAnsweredChoice = answeredChoice?.trim().toLocaleLowerCase();
    const durablyDenied = permission && resolved && normalizedAnsweredChoice === "deny";
    const durablyAllowed = permission && resolved && !durablyDenied;
    const resolutionStyle = durablyDenied
        ? { color: "var(--mj-color-text-critical-primary)" }
        : durablyAllowed
          ? { color: "var(--mj-result-ink)" }
          : undefined;

    useEffect(() => {
        if (!permission || resolved || expiresAt === undefined || advisoryExpired) return;

        const updateNow = (): void => setNowMs(Date.now());
        const msLeft = expiresAt - Date.now();
        if (msLeft <= 0) {
            updateNow();
            return;
        }

        const timer = setTimeout(updateNow, Math.min(msLeft, MAX_TIMEOUT_MS));
        return (): void => clearTimeout(timer);
    }, [permission, resolved, expiresAt, advisoryExpired, nowMs]);

    useEffect(() => {
        if (!pending) return;

        const timer = setTimeout(() => setConfirmationTimedOut(true), PROMPT_REPLY_CONFIRMATION_TIMEOUT_MS);
        return (): void => clearTimeout(timer);
    }, [pending]);

    // §10.5 one primary per surface: exactly one filled affirmative. For permission it's
    // "Allow"; for a generic question the first option whose label reads affirmative
    // (send/yes/continue/confirm/ok/approve). Chosen by SEMANTICS, not position, so a
    // reordered payload never fills "Always allow" / "Deny" / "Cancel".
    // A multi-select question's one primary is its Send button, never an option.
    const affirmativeIndex = pickMany
        ? -1
        : options.findIndex((option) =>
              permission
                  ? option.label.trim().toLocaleLowerCase() === "allow"
                  : PROMPT_AFFIRMATIVE.test(option.label.trim()),
          );
    const togglePicked = (index: number): void =>
        setPicked((current) => {
            const next = new Set(current);
            if (!next.delete(index)) next.add(index);
            return next;
        });
    const sendPicked = (): void => {
        const values = options.filter((_option, index) => picked.has(index)).map((option) => option.value);
        if (values.length > 0) answer(values.join(", "));
    };

    return (
        <div
            className={`mj_PromptCard${permission ? " mj_PromptCard_permission" : ""}${skin?.askCardClass(resolved) ?? ""}`}
        >
            {promptCardHeader(event.ts, permission ? "Permission request" : "Question")}
            <div className="mj_PromptBody">
                <span className="mj_PromptGlyph" aria-hidden="true">
                    {permission ? <PromptTerminalGlyph /> : <PromptMailGlyph />}
                </span>
                {permissionDetails ? (
                    <div>
                        <span className="mj_PromptQuestion" id={questionId}>
                            {permissionDetails.title}
                        </span>
                        {permissionDetails.command && <pre style={wrapText}>{permissionDetails.command}</pre>}
                        {permissionDetails.target && (
                            <div>
                                <code style={wrapText}>{permissionDetails.target}</code>
                            </div>
                        )}
                        {permissionDetails.showRaw ? (
                            <pre style={wrapText}>{permissionDetails.details}</pre>
                        ) : (
                            permissionDetails.details && (
                                <details>
                                    <summary>Details</summary>
                                    <pre style={wrapText}>{permissionDetails.details}</pre>
                                </details>
                            )
                        )}
                    </div>
                ) : (
                    <span className="mj_PromptQuestion" id={questionId}>
                        {question}
                    </span>
                )}
            </div>
            {reminderFailure && <div role="alert">{reminderFailure}</div>}
            {!isReadOnly && !resolved && pickMany && (
                <>
                    <div
                        className="mj_PromptOptions mj_PromptOptions_pickMany"
                        role="group"
                        aria-labelledby={questionId}
                    >
                        {options.map((option, index) => (
                            <button
                                key={`${option.label}:${option.value}`}
                                type="button"
                                className="mj_PromptOption_toggle"
                                aria-pressed={picked.has(index)}
                                disabled={pending}
                                onClick={() => togglePicked(index)}
                            >
                                <span className="mj_PromptOption_check" aria-hidden="true">
                                    {picked.has(index) && <PromptCheckGlyph />}
                                </span>
                                {option.label}
                            </button>
                        ))}
                    </div>
                    <div className="mj_PromptOptions mj_PromptOptions_send">
                        <button
                            type="button"
                            className="mj_PromptOption_affirmative"
                            disabled={pending || picked.size === 0}
                            onClick={sendPicked}
                        >
                            Send
                        </button>
                    </div>
                </>
            )}
            {!isReadOnly && !resolved && !pickMany && options.length > 0 && (
                <div className="mj_PromptOptions">
                    {options.map((option, index) => (
                        <button
                            key={`${option.label}:${option.value}`}
                            className={index === affirmativeIndex ? "mj_PromptOption_affirmative" : undefined}
                            disabled={pending}
                            onClick={() => answer(option.value)}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
            )}
            {!isReadOnly && !disabled && (event.payload.allows_free_text === true || options.length === 0) && (
                <form
                    className="mj_PromptText"
                    onSubmit={(submitEvent) => {
                        submitEvent.preventDefault();
                        if (freeText.trim()) answer(undefined, freeText.trim());
                    }}
                >
                    <input
                        value={freeText}
                        onChange={(changeEvent) => setFreeText(changeEvent.target.value)}
                        placeholder="Type an answer"
                    />
                    <button type="submit" className="mj_PromptOption_affirmative" disabled={!freeText.trim()}>
                        Send
                    </button>
                </form>
            )}
            {pending && promptStatus("pending", "Sending…")}
            {retryable && promptStatus("retryable", "Your answer may not have gone through. Tap to try again.")}
            {resolved && (
                <div
                    className={`mj_PromptResolved${durablyAllowed ? " mj_PromptResolved_allowed" : ""}${durablyDenied ? " mj_PromptResolved_denied" : ""}`}
                >
                    <span className="mj_PromptGlyph mj_PromptGlyph_ok" aria-hidden="true" style={resolutionStyle}>
                        {durablyDenied ? <PromptDeniedGlyph /> : <PromptCheckGlyph />}
                    </span>
                    <span className="mj_Answered" style={resolutionStyle}>
                        {durablyDenied ? "Denied" : durablyAllowed ? "Allowed" : "Answered"}
                    </span>
                </div>
            )}
            {advisoryExpired && promptStatus("expired", "May have expired", "mj_Expired")}
        </div>
    );
}

// §10.2 alignment grid: SVG glyphs in the 24px prompt-card gutter (never inline emoji,
// which make the text's left edge a function of glyph width). Stroke inherits currentColor.
const PROMPT_AFFIRMATIVE = /^(send|yes|continue|confirm|ok|okay|approve|proceed|accept)\b/i;

function PromptMailGlyph(): React.ReactElement {
    return (
        <PromptGlyph>
            <path d="M4 6h16v12H4z" />
            <path d="m4 7 8 6 8-6" />
        </PromptGlyph>
    );
}

function PromptCheckGlyph(): React.ReactElement {
    return (
        <PromptGlyph strokeWidth="2.4">
            <path d="m5 12 4 4 10-10" />
        </PromptGlyph>
    );
}

function PromptDeniedGlyph(): React.ReactElement {
    return (
        <PromptGlyph strokeWidth="2.4">
            <path d="m6 6 12 12M18 6 6 18" />
        </PromptGlyph>
    );
}

type AgentChatLocalPhase = { kind: "idle" } | { kind: "sending" } | { kind: "failed"; message: string };

type AgentChatAnswerOutcome =
    { kind: "settled"; answer: RememberedAgentChatAnswer } | { kind: "failed"; message: string };

// Answers still in flight, keyed by answers scope + card. Module-level so they outlive the card:
// the request is never aborted on unmount, and a remounted card follows it instead of drawing
// its buttons again (a second tap would race the first, and its 409 read as "expired").
const agentChatAnswersInFlight = new Map<string, Promise<AgentChatAnswerOutcome>>();

const noopAgentChatAnswer = (_decision: AgentChatDecision): Promise<unknown> => Promise.resolve();

// A transport failure surfaces as a JournalApiError with status 0.
function agentChatErrorMessage(error: unknown): string {
    if (error instanceof JournalApiError && error.status === 404) return "That request is gone.";
    if (error instanceof JournalApiError && error.status !== 0) return "The server refused that answer.";
    return "Couldn't reach the server — check your connection and try again.";
}

function rememberedResolution(answer: RememberedAgentChatAnswer | undefined): AgentChatResolution | undefined {
    if (answer === undefined) return undefined;
    return answer === "expired" ? { kind: "expired" } : { kind: "answered", approved: answer === "approve" };
}

// The agent-chat consent card: who is asking to talk to whom, about what and why, and the two
// buttons that answer it. Same .mj_PromptCard chrome as the spawn card. Unlike the spawn card
// there is no durable outcome event to wait for: a 200 from the answer call IS the decision, so
// it is remembered locally. Precedence: what the timeline says (the consent item's closing
// marker — a decision made on another device, or the ask lapsing) > the answer remembered here
// > the in-flight/failed tap > answerable. A 409 means the ask stopped waiting between drawing
// and the tap; that is nothing the user can act on, so it settles the card rather than erroring.
// An answer in flight is never aborted when the card unmounts (leaving the conversation): the
// decision may already be on the server, and it is still remembered when the call settles.
function AgentChatRequestCard({
    event,
    request,
    resolution,
    coordinatorDecision,
    answersScope,
    isReadOnly = false,
    onAnswer = noopAgentChatAnswer,
}: {
    event: JournalEvent;
    request: AgentChatRequest;
    resolution?: AgentChatResolution;
    /** The Coordinator's answer to this card, when it gave one: it settles the card, and its
        reason goes on the outcome line. */
    coordinatorDecision?: CoordinatorDecision;
    /** Where this session's answers are remembered (agentChatAnswersScope). */
    answersScope?: string;
    isReadOnly?: boolean;
    onAnswer?: (decision: AgentChatDecision) => Promise<unknown>;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    const cardKey = agentChatCardKey(event);
    const flightKey = `${answersScope ?? ""}|${cardKey}`;
    const [remembered, setRemembered] = useState(() => rememberedAgentChatAnswer(answersScope, cardKey));
    // A card remounted while its answer is still in flight (the user left the conversation and
    // came back) picks the request up again rather than offering the buttons a second time.
    const [phase, setPhase] = useState<AgentChatLocalPhase>(() =>
        agentChatAnswersInFlight.has(flightKey) ? { kind: "sending" } : { kind: "idle" },
    );
    const mountedRef = useRef(false);

    const follow = useCallback((flight: Promise<AgentChatAnswerOutcome>): void => {
        void flight.then((outcome) => {
            if (!mountedRef.current) return;
            if (outcome.kind === "failed") {
                setPhase({ kind: "failed", message: outcome.message });
            } else {
                setRemembered(outcome.answer);
                setPhase({ kind: "idle" });
            }
        });
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        const flight = agentChatAnswersInFlight.get(flightKey);
        if (flight) follow(flight);
        return (): void => {
            mountedRef.current = false;
        };
    }, [flightKey, follow]);

    // A Coordinator decision outranks everything: a later close of its consent item cannot undo it.
    const settled: AgentChatResolution | undefined =
        settledChatAsk(coordinatorDecision, resolution) ?? rememberedResolution(remembered);

    const handleAnswer = (decision: AgentChatDecision): void => {
        if (settled || agentChatAnswersInFlight.has(flightKey)) return;
        setPhase({ kind: "sending" });
        const flight = onAnswer(decision)
            .then(
                (): AgentChatAnswerOutcome => ({ kind: "settled", answer: decision }),
                (error: unknown): AgentChatAnswerOutcome =>
                    error instanceof JournalApiError && error.status === 409
                        ? { kind: "settled", answer: "expired" }
                        : { kind: "failed", message: agentChatErrorMessage(error) },
            )
            .then((outcome): AgentChatAnswerOutcome => {
                agentChatAnswersInFlight.delete(flightKey);
                if (outcome.kind === "settled") {
                    rememberAgentChatAnswer(answersScope, cardKey, outcome.answer);
                    // A 409 never overwrites a decision already remembered for this card.
                    const stored = rememberedAgentChatAnswer(answersScope, cardKey);
                    return stored ? { kind: "settled", answer: stored } : outcome;
                }
                return outcome;
            });
        agentChatAnswersInFlight.set(flightKey, flight);
        follow(flight);
    };

    const sending = !settled && phase.kind === "sending";
    const fields: Array<[string, string, string]> = [
        ["from", "From", agentChatFromLabel(request)],
        ["to", "To", agentChatToLabel(request)],
    ];
    if (request.topic) fields.push(["about", "About", request.topic]);
    if (request.justification) fields.push(["why", "Why", request.justification]);

    if (skin)
        return (
            <skin.SystemCard
                icon={<skin.RoomsGlyph />}
                title={`${request.fromName || "Assistant"} · ${request.ask === "join" ? "Join chat" : "Chat request"}${request.topic ? " · " + request.topic : ""}`}
                where={request.toName}
                status={
                    settled
                        ? settled.kind === "expired"
                            ? "Expired"
                            : settled.approved
                              ? "Approved"
                              : "Declined"
                        : "Asked"
                }
                task={
                    <>
                        {fields.map(([key, label, value]) => (
                            <div key={key}>
                                <b>{label}: </b>
                                {value}
                            </div>
                        ))}
                    </>
                }
                actions={
                    !isReadOnly && !settled ? agentConsentButtons(skin, sending, handleAnswer, "Decline") : undefined
                }
            >
                {sending && promptStatus("pending", "Sending…")}
                {!settled && phase.kind === "failed" && <div role="alert">{phase.message}</div>}
                {settled?.kind === "answered" && coordinatorDecision && (
                    <span title={agentChatOutcomeText(settled, coordinatorDecision)}>
                        {agentChatOutcomeText(settled, coordinatorDecision)}
                    </span>
                )}
            </skin.SystemCard>
        );

    return (
        <div className={`mj_PromptCard mj_PromptCard_chat`}>
            {promptCardHeader(event.ts, "Chat request")}
            <div className="mj_PromptBody">
                <span className="mj_PromptGlyph" aria-hidden="true">
                    <PromptPeopleGlyph />
                </span>
                <span className="mj_PromptQuestion">{agentChatHeadline(request)}</span>
            </div>
            <div className="mj_SpawnDetails">
                {fields.map(([key, label, value]) => (
                    <div key={key} className={`mj_SpawnDetail mj_ChatDetail_${key}`}>
                        <span className="mj_SpawnDetail_label">{label}</span>
                        <span className="mj_SpawnDetail_value">{value}</span>
                    </div>
                ))}
            </div>
            {!isReadOnly && !settled && agentConsentButtons(skin, sending, handleAnswer, "Decline")}
            {sending && promptStatus("pending", "Sending…")}
            {!settled && phase.kind === "failed" && (
                <div className="mj_PromptResolved mj_PromptResolved_failed" role="alert">
                    <span className="mj_PromptGlyph" aria-hidden="true" />
                    <span className="mj_Answered" style={{ color: "var(--mj-color-text-critical-primary)" }}>
                        {phase.message}
                    </span>
                </div>
            )}
            {settled?.kind === "answered" && (
                <div
                    className={`mj_PromptResolved ${settled.approved ? "mj_PromptResolved_allowed" : "mj_PromptResolved_denied"}`}
                >
                    <span
                        className="mj_PromptGlyph mj_PromptGlyph_ok"
                        aria-hidden="true"
                        style={{
                            color: settled.approved ? "var(--mj-result-ink)" : "var(--mj-color-text-secondary)",
                        }}
                    >
                        {settled.approved ? <PromptCheckGlyph /> : <PromptDeniedGlyph />}
                    </span>
                    <span className="mj_Answered">{agentChatOutcomeText(settled, coordinatorDecision)}</span>
                </div>
            )}
            {settled?.kind === "expired" && promptStatus("expired", "This request is no longer waiting for an answer.")}
        </div>
    );
}

function agentChatOutcomeText(
    settled: Extract<AgentChatResolution, { kind: "answered" }>,
    coordinatorDecision: CoordinatorDecision | undefined,
): string {
    if (coordinatorDecision) return coordinatorBadgeText(coordinatorDecision);
    if (settled.byCoordinator) return settled.approved ? "Approved automatically" : "Declined automatically";
    return settled.approved ? "Approved" : "Declined";
}

// Minimal standalone row for the durable spawn_outcome event itself (§ design "Timeline
// rendering of spawn_outcome itself") — keeps the record legible once the card has scrolled
// away, and stops the default case's raw JSON <details> dump.
function SpawnOutcomeRow({ client, event }: { client: MatronJournalClient; event: JournalEvent }): React.ReactElement {
    const kind = spawnOutcomeKind(event.payload);
    const roomId = asString(event.payload.room_id);
    // Surface C (design 2026-08): read as a STRUCTURAL event, not a normal message — a coloured
    // kind-rail + an uppercase "Subagent" eyebrow + the child's worker mark when known. The
    // emoji-prefixed snippet stays as the accessible row text (byte-exact with the server).
    // Worker kind is derived from the CHILD conversation (where agent_kind actually lands via
    // convo_meta), not from the spawn_outcome payload — that contract carries no agent_kind, so
    // reading it there would render no mark for every real event.
    const childId = asString(event.payload.child_convo_id) || roomId;
    const childConversation = childId
        ? client.getSnapshot().conversations.find((conversation) => conversation.id === childId)
        : undefined;
    const childKind = childConversation ? workerKind(childConversation) : null;
    const workerMark = markForKind(childKind, "mj_SpawnOutcomeRow_kindMark");
    const eyebrow = childKind === "claude" || childKind === "codex" ? `Subagent · ${childKind}` : "Subagent";
    return (
        <div className={`mj_SpawnOutcomeRow mj_SpawnOutcomeRow_${kind}`}>
            <span className="mj_SpawnOutcomeRow_rail" aria-hidden />
            {workerMark}
            <div className="mj_SpawnOutcomeRow_text">
                <span className="mj_SpawnOutcomeRow_eyebrow">{eyebrow}</span>
                <span className="mj_SpawnOutcomeStatus">{spawnOutcomeSnippet(event.payload)}</span>
            </div>
            {kind === "started" && roomId && (
                <button
                    type="button"
                    className="mj_Btn mj_Btn_primary mj_SpawnOpenButton"
                    onClick={() => void client.selectConversation(roomId, { suppressNotFound: true })}
                >
                    Open
                </button>
            )}
        </div>
    );
}

const QuietTimeline = React.createContext(false);
const wrapText = { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

/** A tagged bridge notice: icon, summary and time on one line; the full text when opened. */
function SystemNoticeRow({
    client,
    event,
    notice,
    body,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    notice: SystemNotice;
    body: string;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    const quietMode = useContext(QuietTimeline);
    const presentation =
        quietMode || !hasFailedNotice(event) ? skin?.quietNoticePresentation(event, notice) : undefined;
    const summary = presentation?.summary ?? notice.summary;
    return (
        <details className={presentation?.className ?? "mj_SystemNotice"} data-notice-kind={notice.kind}>
            <summary title={summary}>
                <ChevronDownIcon className="mj_SystemNotice_chevron" aria-hidden="true" />
                <span className="mj_SystemNotice_icon" aria-hidden="true">
                    {presentation?.icon ?? notice.icon}
                </span>
                <span className="mj_SystemNotice_summary">{presentation?.content ?? summary}</span>
                <time className="mj_SystemNotice_time" dateTime={new Date(event.ts).toISOString()}>
                    {presentation?.time ?? formatClockTime(event.ts)}
                </time>
            </summary>
            <div className="mj_SystemNotice_body mj_Markdown">
                <MarkdownBody
                    text={body}
                    label={String(event.seq)}
                    chatMessage
                    onTrackerLink={(kind, num) => client.openTrackerLink(kind, num)}
                />
            </div>
        </details>
    );
}

function ToolOutput({
    client,
    event,
    defaultOpen = false,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    /** Deep detail inside the turn card opens the card expanded. */
    defaultOpen?: boolean;
}): React.ReactElement {
    const payload = event.payload;
    const command = asString(payload.command).trim() || asString(payload.tool_name).trim() || "Tool output";
    const exitCode = typeof payload.exit_code === "number" ? payload.exit_code : undefined;
    const failed = payload.denied === true || (exitCode !== undefined && exitCode !== 0);
    const expired = payload.expired === true;
    // The Mac ToolCallCard form: the command's first token bold, its arguments smaller and grey.
    const [commandName, ...commandRest] = command === "Tool output" ? [command] : command.split(/\s+/);
    const commandArgs = commandRest.join(" ");
    const outcome =
        payload.denied === true ? "denied" : exitCode !== undefined ? `exit ${exitCode}` : failed ? "failed" : "done";
    const blobRef = typeof payload.blob_ref === "string" ? payload.blob_ref : undefined;
    const [fullOutput, setFullOutput] = useState<string>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();

    const load = async (): Promise<void> => {
        if (!blobRef || loading) return;
        setLoading(true);
        setError(undefined);
        try {
            const url = await client.mediaUrl(blobRef);
            const response = await fetch(url);
            setFullOutput(await response.text());
        } catch (loadError) {
            setError(errorMessage(loadError));
        } finally {
            setLoading(false);
        }
    };

    return (
        <details className={`mj_ToolCard ${failed ? "mj_ToolCard_failed" : ""}`} open={defaultOpen || undefined}>
            <summary title={command} aria-label={`${command}, ${failed ? `failed, ${outcome}` : outcome}`}>
                <ChevronDownIcon className="mj_ToolCard_chevron" aria-hidden="true" />
                {/* Mac: a green check or a red octagon says how it went; no exit badge, no time here. */}
                <span
                    className={`mj_ToolCard_status mj_ToolCard_status_${failed ? "failed" : "ok"}`}
                    aria-hidden="true"
                >
                    {failed ? <XOctagonIcon /> : <CheckCircleIcon />}
                </span>
                <code className="mj_ToolCard_command">
                    <b className="mj_ToolCard_cmd">{commandName}</b>
                    {commandArgs && <span className="mj_ToolCard_args"> {commandArgs}</span>}
                </code>
            </summary>
            <div className="mj_ToolCard_meta">
                {outcome} · <time dateTime={new Date(event.ts).toISOString()}>{formatClockTime(event.ts)}</time>
            </div>
            <div className="mj_ToolCommand">
                <code>{command}</code>
            </div>
            {expired ? (
                <div className="mj_Expired">Output expired after 24 hours.</div>
            ) : (
                <>
                    {(fullOutput ?? asString(payload.snippet)) && <pre>{fullOutput ?? asString(payload.snippet)}</pre>}
                    {blobRef && fullOutput === undefined && (
                        <button className="mj_TextButton" onClick={() => void load()} disabled={loading}>
                            {loading ? "Loading…" : "Load full output"}
                        </button>
                    )}
                    {payload.truncated === true && <div className="mj_Muted">Preview truncated</div>}
                    {error && <div className="mj_Error">{error}</div>}
                </>
            )}
        </details>
    );
}

// §6: pick a file-tile glyph from the coarse MIME bucket. Generic sheet is the fallback.
// Voice notes and other short clips load into the player once their row scrolls into view, like
// the viewer's thumbnails; past this size the player waits for a click so a long recording is not
// downloaded just by scrolling past. Opening a conversation full of voice notes therefore fetches
// only the ones on screen, not every clip in the history.
const AUDIO_AUTOLOAD_MAX_BYTES = 20 * 1024 * 1024;

function InlineAudio({
    client,
    mediaId,
    filename,
    title,
    contentType,
    size,
}: {
    client: MatronJournalClient;
    mediaId: string;
    filename?: string;
    /** What the chip and player say instead of the file name ("Voice note"). */
    title?: string;
    contentType?: string;
    size?: number;
}): React.ReactElement {
    const look = useLook("chats");
    const chatsSkin = useContext(ChatsLookContext);
    // The current-look placeholder must not download files while the new skin is loading.
    const autoload = size !== undefined && size <= AUDIO_AUTOLOAD_MAX_BYTES && (look !== "new" || !!chatsSkin);
    // `clicked` asks for playback once the blob is in; `inView` only loads it.
    const [clicked, setClicked] = useState(false);
    const { ref: holderRef, near: inView } = useNearMedia<HTMLButtonElement>(!autoload);
    const name = title || filename || "audio";
    const sizeLabel = formatBytes(size);
    if (!clicked && !(autoload && inView)) {
        return (
            <button ref={holderRef} className="mj_File" onClick={() => setClicked(true)} aria-label={`Play ${name}`}>
                {chatsSkin ? <chatsSkin.PlayGlyph /> : <AudioFileIcon className="mj_FileIcon" />}
                <span className="mj_FileName">{name}</span>
                {sizeLabel && <span className="mj_FileSize">{sizeLabel}</span>}
            </button>
        );
    }
    return (
        <InlineAudioPlayer
            client={client}
            mediaId={mediaId}
            filename={filename}
            title={title}
            contentType={contentType}
            sizeLabel={sizeLabel}
            autoPlay={clicked}
        />
    );
}

function InlineAudioPlayer({
    client,
    mediaId,
    filename,
    title,
    contentType,
    sizeLabel,
    autoPlay,
}: {
    client: MatronJournalClient;
    mediaId: string;
    filename?: string;
    title?: string;
    contentType?: string;
    sizeLabel?: string;
    autoPlay: boolean;
}): React.ReactElement {
    // Same authenticated blob as every other attachment, re-typed so an octet-stream blob still
    // plays.
    const { url, error, expired, retry } = useRenderableObjectUrl(client, {
        mediaId,
        kind: "audio",
        filename,
        contentType,
    });
    const skin = useContext(ChatsLookContext);
    const audioRef = useRef<HTMLAudioElement>(null);
    // A click on Play starts playback once the blob arrives. The fetch outlives the click's
    // user-activation window, so a browser with a strict autoplay policy may refuse: the player
    // is on screen with its own controls by then, so a refusal just leaves it paused.
    useEffect(() => {
        if (!autoPlay || !url) return;
        const played = audioRef.current?.play();
        played?.catch(() => undefined);
    }, [autoPlay, url]);
    if (expired) return <ExpiredFile filename={title || filename} contentType={contentType} />;
    const name = title || filename || "audio";
    if (skin && url && !error) return <skin.VoicePlayer url={url} name={name} audioRef={audioRef} />;
    return (
        <div className="mj_Audio">
            <div className="mj_Audio_head">
                <AudioFileIcon className="mj_FileIcon" aria-hidden />
                <span className="mj_FileName">{name}</span>
                {!error && sizeLabel && <span className="mj_FileSize">{sizeLabel}</span>}
            </div>
            {error ? (
                <div className="mj_Error">
                    {error}{" "}
                    <button
                        type="button"
                        className="mj_Audio_retry"
                        onClick={retry}
                        aria-label={`Retry loading ${name}`}
                    >
                        Retry
                    </button>
                </div>
            ) : url ? (
                // eslint-disable-next-line jsx-a11y/media-has-caption
                <audio
                    ref={audioRef}
                    className="mj_Audio_player"
                    src={url}
                    controls
                    preload="metadata"
                    aria-label={`Play ${name}`}
                />
            ) : (
                <div className="mj_MediaLoading">Loading audio…</div>
            )}
        </div>
    );
}

function AuthenticatedMedia({
    client,
    mediaId,
    image,
    filename,
    caption,
    dims,
    contentType,
    size,
    title,
}: {
    client: MatronJournalClient;
    mediaId: string;
    image: boolean;
    /** What an audio chip says instead of the file name. */
    title?: string;
    filename?: string;
    caption?: string;
    dims?: MediaDims;
    contentType?: string;
    size?: number;
}): React.ReactElement {
    const [url, setUrl] = useState<string>();
    const [error, setError] = useState<string>();
    const [loading, setLoading] = useState(false);
    // A 404 means the blob was reaped server-side — permanent, so it renders as expired rather
    // than as an error. Seeded from the client so a remounted row does not ask again.
    const [expired, setExpired] = useState(() => client.isMediaExpired(mediaId));
    const viewer = useMediaViewer();
    // While the new Chats skin is loading, do not let its provisional old row
    // download an original image. The skin will request a viewport-gated preview.
    const currentLook = useLook("chats") === "current";
    const markdownPreview = useMarkdownPreview();
    // Marks the file chip for the file preview.
    const fileAttrs = fileChipAttrs(mediaId, filename, contentType, size);
    const downloadAttrs = fileChipAttrs(mediaId, filename, contentType, size, true);

    const load = useCallback(async (): Promise<void> => {
        setLoading(true);
        try {
            setUrl(await client.mediaUrl(mediaId));
        } catch (loadError) {
            if (isMediaExpiredError(loadError)) setExpired(true);
            else setError(errorMessage(loadError));
        } finally {
            setLoading(false);
        }
    }, [client, mediaId]);

    useEffect(() => {
        if (image && !expired && currentLook) void load();
    }, [image, expired, load, currentLook]);

    if (expired) {
        return image ? (
            <ExpiredImage caption={caption} />
        ) : (
            <ExpiredFile filename={title || filename} contentType={contentType} />
        );
    }
    if (error) return <div className="mj_Error">{error}</div>;
    if (image) {
        // Reserve an aspect-ratio box BEFORE the blob decodes so the thread does not reflow when
        // the image finishes loading. imageFrameStyle pre-shrinks the width so the CSS max-height
        // cap preserves the aspect ratio (a non-replaced <div> won't back-shrink on its own).
        // Absent dims means no reserved box, current fluid behaviour (fallback for un-measured).
        const frameStyle: React.CSSProperties | undefined = dims ? imageFrameStyle(dims) : undefined;
        // Emit the JS-authoritative height cap as a CSS custom property so the pcss frame rules
        // (`.mj_ImageFrame_sized`, `.mj_Image img`) consume it via var() and cannot drift from the
        // JS constant. Set on the always-present figure so it cascades to both sized and fluid cases.
        const figureStyle = {
            "--mj-image-frame-max-height": `${IMAGE_FRAME_MAX_HEIGHT_PX}px`,
            "--mj-chat-image-width": dims
                ? `min(${dims.width}px, calc(var(--mj-chat-image-cap) * ${dims.width / dims.height}))`
                : undefined,
        } as React.CSSProperties;
        return (
            <figure className="mj_Image" style={figureStyle}>
                <div
                    className={`mj_ImageFrame${dims ? " mj_ImageFrame_sized" : ""}${viewer && url ? " mj_Image_zoomable" : ""}`}
                    style={frameStyle}
                    role={viewer && url ? "button" : undefined}
                    tabIndex={viewer && url ? 0 : undefined}
                    aria-label={viewer && url ? `Open image${caption ? `, ${caption}` : ""}` : undefined}
                    onClick={viewer && url ? (event) => viewer.openViewer(mediaId, event.currentTarget) : undefined}
                    onKeyDown={
                        viewer && url
                            ? (event) => {
                                  if (event.key === "Enter" || event.key === " ") {
                                      event.preventDefault();
                                      viewer.openViewer(mediaId, event.currentTarget);
                                  }
                              }
                            : undefined
                    }
                >
                    {url ? (
                        <img
                            src={url}
                            alt={caption || "Shared image"}
                            onError={() => setError("Image failed to load")}
                        />
                    ) : (
                        <div className="mj_MediaLoading">{loading ? "Loading image…" : "Image"}</div>
                    )}
                </div>
                {caption && <figcaption>{caption}</figcaption>}
            </figure>
        );
    }
    if (mediaRenderKind(false, contentType, filename) === "audio") {
        return (
            <InlineAudio
                client={client}
                mediaId={mediaId}
                filename={filename}
                title={title}
                contentType={contentType}
                size={size}
            />
        );
    }
    const sizeLabel = formatBytes(size);
    const sizeTag = sizeLabel && <span className="mj_FileSize">{sizeLabel}</span>;
    const KindIcon = FILE_KIND_ICON[fileKindFromMime(contentType)];
    const fileLabel = filename || "Download attachment";
    // Renderable files open the viewer; Markdown up to 2 MB uses the side preview.
    const previewableMarkdown = markdownPreview && isPreviewableMarkdown({ mime: contentType, name: filename, size });
    if (previewableMarkdown || (viewer && isRenderableInViewer(contentType, filename))) {
        return (
            <>
                <button
                    className="mj_File mj_File_preview"
                    {...fileAttrs}
                    onClick={(event) => {
                        if (previewableMarkdown)
                            markdownPreview.openMarkdownPreview({
                                blobRef: mediaId,
                                name: filename || "attachment.md",
                                size,
                            });
                        else viewer?.openViewer(mediaId, event.currentTarget);
                    }}
                    aria-label={`Preview ${fileLabel}`}
                >
                    <KindIcon className="mj_FileIcon" />
                    <span className="mj_FileName">{fileLabel}</span>
                </button>
                {sizeTag}
            </>
        );
    }
    return (
        <>
            {url ? (
                <a className="mj_File" href={url} download={filename || "attachment"} {...downloadAttrs}>
                    <KindIcon className="mj_FileIcon" />
                    <span className="mj_FileName">{fileLabel}</span>
                </a>
            ) : (
                <button className="mj_File" onClick={() => void load()} disabled={loading} {...downloadAttrs}>
                    <KindIcon className="mj_FileIcon" />
                    <span className="mj_FileName">{loading ? "Preparing download…" : fileLabel}</span>
                </button>
            )}
            {sizeTag}
        </>
    );
}

export interface DiffCardData {
    diff: string;
    displayPath?: string;
    filePath?: string;
    viewerUrl?: string;
    viewerUrlExp?: number; // unix seconds from token payload; undefined if unreadable
    tool?: string;
    label?: string;
    added?: number;
    removed?: number;
    truncated: boolean;
    newFile: boolean;
}

// Module-level, once per page load: distinguishes "bridge withheld a link"
// (no token param at all → expected, silent) from "a token was present but
// undecodable" (schema drift → a signal worth one console warning). Throttled
// to one warn per session so a fleet-wide token-format change is visible in a
// console without spamming N cards. See M3 / P3 (fail-visible).
let _viewerExpDecodeWarned = false;

// A legitimate bridge token is base64url(JSON{path,exp,workdir}) + '.' + sig. Its
// worst case is NOT tiny: generateFileLink embeds two full absolute paths, so with
// both near PATH_MAX the encoded token approaches ~11KB. 16384 covers that with
// margin while still bounding pathological (multi-MB) input far below any DoS size.
// The bound is applied to the RAW viewerUrl string FIRST — before new URL() — so an
// oversized durable event is rejected pre-parse (P8 Guard Boundary Inputs). Note the
// residual: parseDiffPayload's own new URL(payload.viewer_url) at components.tsx:1305
// already parses the full string before this
// runs, so this bound protects only the work THIS function adds, not that prior parse.
const MAX_VIEWER_TOKEN_LEN = 16384;

function decodeViewerExp(viewerUrl: string): number | undefined {
    if (viewerUrl.length > MAX_VIEWER_TOKEN_LEN) return undefined; // bound raw input BEFORE any parse (silent; not a schema-drift signal)
    let token: string | null = null;
    try {
        // Defensive re-parse: in the real integration path parseDiffPayload already
        // validated this exact string with new URL() (components.tsx:1301-1309), so
        // this catch is unreachable via that caller — it future-proofs a direct call.
        token = new URL(viewerUrl).searchParams.get("token");
    } catch {
        return undefined; // malformed URL — not a token-schema signal, stay silent
    }
    if (!token) return undefined; // no token param → nothing to decode (silent)
    try {
        const payload = token.split(".")[0];
        if (!payload) throw new Error("empty token payload");
        const b64 = payload.replace(/-/g, "+").replace(/_/g, "/");
        const json = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
        // Range-sanity: require a POSITIVE, *1000-SAFE INTEGER exp. Integer is
        // load-bearing (not cosmetic): the render compares floor(Date.now()/1000)
        // to exp+grace, so a fractional exp (K+0.2) could leave the floored clock
        // forever below the threshold while the timer's msLeft<=0 branch writes the
        // same floored value — no state change, no re-arm, link wedged live. The
        // exp*1000 ceiling matters too: a huge-but-"integer" value (1e308 passes
        // Number.isInteger; 9e15 is a non-safe integer) makes exp*1000 lose
        // precision or become Infinity, so the clamp re-arms forever and the link
        // stays live — the exact failure this feature removes. The bridge always
        // mints a small floored-seconds exp (Math.floor(...) at index.js:343), so
        // these bounds match the producer and are defense-in-depth against a forged
        // durable event. MAX_EXP = floor(MAX_SAFE_INTEGER / 1000) keeps exp*1000 exact.
        const MAX_EXP = Math.floor(Number.MAX_SAFE_INTEGER / 1000);
        if (!Number.isSafeInteger(json.exp) || json.exp <= 0 || json.exp > MAX_EXP) {
            throw new Error("no valid in-range integer exp");
        }
        return json.exp;
    } catch (err) {
        // A token WAS present but did not decode to a valid exp → schema-drift
        // signal. Warn once; still return undefined (degrade to live-link).
        if (!_viewerExpDecodeWarned) {
            _viewerExpDecodeWarned = true;
            console.warn(
                "DiffCard: viewer_url token present but exp undecodable — expiry detection disabled for this token shape",
                err,
            );
        }
        return undefined;
    }
}

export function parseDiffPayload(payload: EventPayload): DiffCardData {
    let viewerUrl: string | undefined;
    if (typeof payload.viewer_url === "string" && payload.viewer_url) {
        try {
            const url = new URL(payload.viewer_url);
            viewerUrl = url.protocol === "https:" ? payload.viewer_url : undefined;
        } catch {
            viewerUrl = undefined;
        }
    }
    // NOTE: the oversized-token bound lives ONLY inside decodeViewerExp (below),
    // not on this link-render guard. An oversized-but-valid viewer_url must still
    // render as a live link (viewer stays authoritative) — it just skips expiry
    // detection. Gating the link itself on length regressed valid long links to
    // no-link (Codex phase-1 review). The viewer_url string is already received +
    // JSON-parsed by the journal client before this runs, so the pre-existing
    // new URL() above is not a fresh unbounded-allocation DoS surface.

    return {
        diff: asString(payload.diff, asString(payload.patch, JSON.stringify(payload, null, 2))),
        displayPath:
            typeof payload.display_path === "string" && payload.display_path ? payload.display_path : undefined,
        filePath: typeof payload.file_path === "string" && payload.file_path ? payload.file_path : undefined,
        viewerUrl,
        viewerUrlExp: viewerUrl ? decodeViewerExp(viewerUrl) : undefined,
        tool: typeof payload.tool === "string" && payload.tool ? payload.tool : undefined,
        label: typeof payload.label === "string" && payload.label ? payload.label : undefined,
        added: typeof payload.added === "number" ? payload.added : undefined,
        removed: typeof payload.removed === "number" ? payload.removed : undefined,
        truncated: payload.truncated === true,
        newFile: payload.new_file === true,
    };
}

const MAX_DIFF_LINES = 5000;
const CLOCK_SKEW_GRACE_SEC = 30;
const MAX_TIMEOUT_MS = 2_147_483_647;

export function DiffCard({ data }: { data: DiffCardData }): React.ReactElement {
    const [expanded, setExpanded] = useState(false);
    const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
    const expiresAt = data.viewerUrlExp;
    const expired = expiresAt !== undefined && nowSec >= expiresAt + CLOCK_SKEW_GRACE_SEC;
    const allLines = data.diff.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
    const overflowed = allLines.length > MAX_DIFF_LINES;
    const lines = overflowed ? allLines.slice(0, MAX_DIFF_LINES) : allLines;
    const lineCount = lines.length;
    const expandable = lineCount > 12;
    const path = data.displayPath ?? data.filePath ?? "file";
    const filename = path.split(/[\\/]/).at(-1) || "file";
    const visibleLines = expanded ? lines : lines.slice(0, 12);

    useEffect(() => {
        if (expiresAt === undefined || expired) return;

        const bump = (): void => setNowSec(Math.floor(Date.now() / 1000));
        const msLeft = (expiresAt + CLOCK_SKEW_GRACE_SEC) * 1000 - Date.now();
        if (msLeft <= 0) {
            bump();
            return;
        }

        const timer = setTimeout(bump, Math.min(msLeft + 500, MAX_TIMEOUT_MS));
        return (): void => clearTimeout(timer);
    }, [expiresAt, expired, nowSec]);

    const toggleExpanded = (): void => setExpanded((current) => !current);
    const lineClass = (line: string): string => {
        if (line.startsWith("+")) return "mj_DiffLine_add";
        if (line.startsWith("-")) return "mj_DiffLine_del";
        if (line.startsWith("@")) return "mj_DiffLine_hunk";
        return "mj_DiffLine_ctx";
    };

    return (
        <div className="mj_DiffCard">
            <div className="mj_DiffCard_header">
                {expandable && (
                    <button
                        type="button"
                        className="mj_DiffCard_chevron"
                        aria-expanded={expanded}
                        aria-label={expanded ? "Collapse diff" : "Expand diff"}
                        onClick={toggleExpanded}
                    >
                        <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
                            <path
                                d={expanded ? "m4 6 4 4 4-4" : "m6 4 4 4-4 4"}
                                fill="none"
                                stroke="currentColor"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        </svg>
                    </button>
                )}
                <FileEditIcon aria-hidden="true" />
                {data.viewerUrl && !expired ? (
                    <a
                        className="mj_DiffCard_filename mj_DiffCard_link"
                        href={data.viewerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {filename}
                    </a>
                ) : data.viewerUrl && expired ? (
                    <>
                        <span
                            className="mj_DiffCard_filename mj_DiffCard_expired"
                            title="Viewer link expired — re-open the file from a fresh edit"
                        >
                            {filename}
                        </span>
                        <span className="mj_DiffCard_expiredNote">link expired</span>
                    </>
                ) : (
                    <span className="mj_DiffCard_filename">{filename}</span>
                )}
                {data.label && <span className="mj_DiffCard_label">{data.label}</span>}
                {data.newFile && <span className="mj_DiffCard_badge">new file</span>}
                {typeof data.added === "number" && <span className="mj_DiffCard_added">+{data.added}</span>}
                {typeof data.removed === "number" && <span className="mj_DiffCard_removed">−{data.removed}</span>}
                {data.truncated && <span title="diff truncated">…</span>}
            </div>
            <div className="mj_DiffCard_body">
                <div className="mj_DiffCard_track">
                    {visibleLines.map((line, index) => (
                        <div className={lineClass(line)} key={`${index}:${line}`}>
                            {line}
                        </div>
                    ))}
                </div>
                {expandable && !expanded && (
                    <button type="button" className="mj_DiffCard_more" onClick={toggleExpanded}>
                        +{lineCount - 12} more lines
                    </button>
                )}
                {overflowed && expanded && (
                    <div className="mj_DiffCard_truncated">… diff too large; showing first {MAX_DIFF_LINES} lines</div>
                )}
                {data.truncated && <div className="mj_DiffCard_truncated">… diff truncated</div>}
            </div>
        </div>
    );
}

function isLegacyQueuePrompt(event: JournalEvent): boolean {
    if (event.type !== "prompt" || asString(event.payload.kind) === "queued_release") return false;
    if (!Array.isArray(event.payload.options)) return false;
    return event.payload.options.some((option) => {
        if (typeof option !== "object" || option === null || Array.isArray(option)) return false;
        const payload = option as EventPayload;
        const id = asString(payload.id);
        const value = asString(payload.value);
        return (id === "cancel" && /^cancel:\d+$/.test(value)) || (id === "interrupt" && value === "interrupt");
    });
}

// New queue-card tap echoes are identified by the queued prompt they target.
// Legacy tiles also need a legacy control choice: an ordinary prompt may
// coincidentally contain one legacy-shaped option while receiving a real
// answer through another option. Bridge-authored release events are control
// records too, so none of these control shapes renders as a chat bubble.
export function isQueuedReleaseReply(
    event: JournalEvent,
    queuedReleasePromptSeqs: ReadonlySet<number>,
    legacyQueuePromptSeqs: ReadonlySet<number>,
): boolean {
    if (event.type !== "prompt_reply") return false;
    if (asString(event.payload.kind) === "queued_release") return true;
    const targetSeq = asNumber(event.payload.target_seq, Number.NaN);
    if (queuedReleasePromptSeqs.has(targetSeq)) return true;
    const choice = asString(event.payload.choice);
    return legacyQueuePromptSeqs.has(targetSeq) && (choice === "interrupt" || /^cancel:\d+$/.test(choice));
}

/**
 * Tracker events that EventContent renders as null and so must not occupy a timeline row at all —
 * otherwise EventRow still wraps the null content in an avatar + sender bubble (a ghost message).
 * Two families: the plain-text `fallback_for` mirror the bridge emits for old clients (this client
 * renders the real `item` marker instead), and every `item` marker that renders no card — the quiet
 * invalidation-only reordered/updated AND any unknown action under version skew. The item test
 * delegates to the SAME classifier renderItemMarker uses (isRenderableItemMarker), so rendering and
 * suppression can never diverge and an unsupported action can never leave a ghost row (F5).
 */
function isSuppressedTrackerEvent(event: JournalEvent): boolean {
    if (event.type === "text") return asString(event.payload.fallback_for).length > 0;
    if (event.type === "item") return !isRenderableItemMarker(event);
    return false;
}

const EMPTY_SPAWN_OUTCOMES: ReadonlyMap<string, EventPayload> = new Map();
const EMPTY_AGENT_CHAT_RESOLUTIONS: ReadonlyMap<string, AgentChatResolution> = new Map();
const EMPTY_COORDINATOR_DECISIONS: ReadonlyMap<string, CoordinatorDecision> = new Map();

// A permission-decision reply is a prompt_reply targeting a permission_request
// card. The card already renders the decision inline (answered/allowed/denied
// via answeredPromptReplies), so its reply must NOT also render as a standalone
// chat bubble — that duplicate reads as if the operator typed "Allow"/"Deny"
// into the thread. Identified by target-seq provenance, mirroring
// isQueuedReleaseReply: prompt_reply carries no self-identifying kind, so a
// permission reply is only distinguishable by the permission_request it targets.
const TRANSCRIPT_HIDDEN_TYPES = new Set(["read_marker", "edit", "session_status", "convo_meta", "summary"]);

/** Whether the transcript leaves `event` out: bookkeeping frames, and rows folded into another
 *  (answered queue releases, decided permissions, restated item cards). One rule for the chat and
 *  the subagent pane beside it. */
function isFoldedTranscriptEvent(
    event: JournalEvent,
    folds: {
        queuedReleasePromptSeqs: ReadonlySet<number>;
        legacyQueuePromptSeqs: ReadonlySet<number>;
        permissionRequestSeqs: ReadonlySet<number>;
        itemCards: { hidden: ReadonlySet<number> };
        /** The bridge's copies of voice notes' words, shown in the notes' own bubbles. */
        voiceNotes: VoiceNoteFold;
    },
): boolean {
    return (
        TRANSCRIPT_HIDDEN_TYPES.has(event.type) ||
        folds.voiceNotes.hiddenCopies.has(event.seq) ||
        isUnrenderableNoticeEvent(event) ||
        isQueuedReleaseReply(event, folds.queuedReleasePromptSeqs, folds.legacyQueuePromptSeqs) ||
        isSuppressedTrackerEvent(event) ||
        (event.type === "item" && folds.itemCards.hidden.has(event.seq)) ||
        isPermissionDecisionReply(event, folds.permissionRequestSeqs)
    );
}

export function isPermissionDecisionReply(event: JournalEvent, permissionRequestSeqs: ReadonlySet<number>): boolean {
    if (event.type !== "prompt_reply") return false;
    const targetSeq = asNumber(event.payload.target_seq, Number.NaN);
    return permissionRequestSeqs.has(targetSeq);
}

// How long after sending a note it reads "Transcribing…" while the app is still asking the journal
// for its words. An older note waits for the answer silently: its words are almost always there.
const FRESH_VOICE_NOTE_MS = 10 * 60 * 1000;

/**
 * A voice note's words, under its player: the bridge's copy when it is in the timeline, else the
 * words the note carries (the journal keeps them once the audio is deleted), else what the journal
 * says when asked. Marked off by a bar on its leading edge so it reads apart from a typed caption.
 */
function VoiceNoteWords({
    client,
    event,
    copied,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    copied?: string;
}): React.ReactElement | null {
    const lookups = client.voiceNoteLookups;
    const blobRef = asString(event.payload.blob_ref);
    const known = copied ?? voiceNotePayloadTranscript(event);
    const fresh = Date.now() - event.ts < FRESH_VOICE_NOTE_MS;
    // A note with no words yet asks the journal. So does a fresh note already paired with a copy:
    // the journal's words let the pairing match by text (foldVoiceNotes), which corrects a copy
    // that order alone gave to the wrong note.
    const ask = (!known || (fresh && copied !== undefined)) && blobRef !== "" && event.payload.expired !== true;
    const lookup = useSyncExternalStore(lookups.subscribe, () => (ask ? lookups.get(blobRef) : undefined));
    // Every render: a lookup that got no answer is forgotten after a while, and asked again then.
    useEffect(() => {
        if (ask) lookups.request(blobRef);
    });
    const words = known ?? (lookup?.state === "words" ? lookup.words : undefined);
    if (words) {
        return (
            <div className="mj_VoiceNoteTranscript" data-testid="voice-note-transcript">
                {words}
            </div>
        );
    }
    const transcribing = lookup?.state === "transcribing" || (lookup?.state === "asking" && fresh);
    return transcribing ? <div className="mj_VoiceNoteTranscribing">Transcribing…</div> : null;
}

/** The journal's words for a voice note where the client knows them: the words an expired note
 *  carries, else a finished transcript lookup. Feeds foldVoiceNotes' match by text. */
function voiceNoteJournalWords(lookups: VoiceNoteLookups): (note: JournalEvent) => string | undefined {
    return (note) => {
        const kept = voiceNotePayloadTranscript(note);
        if (kept) return kept;
        const lookup = lookups.get(asString(note.payload.blob_ref));
        return lookup?.state === "words" ? lookup.words : undefined;
    };
}

function agentSender(event: JournalEvent): boolean {
    return (
        event.sender === "agent" ||
        event.sender.startsWith("agent:") ||
        (isPersonSender(event.sender) && event.payload.via === "agent")
    );
}

function messageActionBody(skin: ChatsSkin, event: JournalEvent, structuredOnly: boolean): string | undefined {
    if (event.type !== "text" || asString(event.payload.fallback_for) || hasFailedNotice(event)) return;
    if (systemNotice(event) || skin.quietSystemEvent(event, structuredOnly)) return;
    const body = asString(event.payload.body);
    if (body.trim() && (event.sender.startsWith("user:") || !subtaskDescription(body))) return body;
}

function messageActions(
    skin: ChatsSkin | undefined,
    event: JournalEvent,
    isReadOnly: boolean,
    structuredOnly: boolean,
): React.ReactElement | undefined {
    if (!skin) return;
    const copy = agentSender(event);
    if (isReadOnly && !copy) return;
    const body = messageActionBody(skin, event, structuredOnly);
    if (!body) return;
    return <skin.MessageCornerActions key={event.convo_id} event={event} reply={!isReadOnly} copy={copy} body={body} />;
}

export function EventContent({
    client,
    event,
    answeredPromptReplies,
    spawnOutcomes = EMPTY_SPAWN_OUTCOMES,
    agentChatResolutions = EMPTY_AGENT_CHAT_RESOLUTIONS,
    coordinatorDecisions = EMPTY_COORDINATOR_DECISIONS,
    itemCards = EMPTY_ITEM_CARD_FOLD,
    isReadOnly = false,
    cornerActions,
    queueEvents,
    voiceNoteWords,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    answeredPromptReplies: ReadonlyMap<string, { choice?: string }>;
    spawnOutcomes?: ReadonlyMap<string, EventPayload>;
    agentChatResolutions?: ReadonlyMap<string, AgentChatResolution>;
    /** The Coordinator's answers, keyed by card (readCoordinatorDecisions). */
    coordinatorDecisions?: ReadonlyMap<string, CoordinatorDecision>;
    itemCards?: ItemCardFold;
    isReadOnly?: boolean;
    cornerActions?: React.ReactNode;
    queueEvents?: readonly JournalEvent[];
    /** A voice note's words from the bridge's copy of them (foldVoiceNotes). */
    voiceNoteWords?: string;
}): React.ReactElement | null {
    const skin = useContext(ChatsLookContext);
    const answer = answeredPromptReplies.get(`${event.convo_id}:${event.seq}`);
    const quietFolds = useContext(QuietFolds);
    // A folded spawn follows its child session, as the full card does: a failed child unfolds it.
    const spawnOutcome = spawnOutcomes.get(asString(event.payload.request_id));
    const spawnChild = asString(spawnOutcome?.child_convo_id) || asString(spawnOutcome?.room_id);
    const childStatus = useSyncExternalStore(client.subscribe ?? (() => () => undefined), () => {
        const child =
            quietFolds && spawnChild ? client.getSnapshot().conversations.find((c) => c.id === spawnChild) : undefined;
        return child ? subagentStatus(child) : undefined;
    });
    const structuredOnly = useContext(StructuredChatEvents);
    const failedNotice = hasFailedNotice(event);
    const quietMode = useContext(QuietTimeline);
    const quiet = skin?.quietLine(event, client, structuredOnly, quietMode);
    if (quiet) return quiet;
    const folded = quietFolds
        ? skin?.quietFold(event, client, {
              spawnOutcomes,
              agentChatResolutions,
              coordinatorDecisions,
              childStatus,
              canStop: !isReadOnly,
          })
        : undefined;
    if (folded) return folded;
    if (skin?.groupableMedia(event, (id) => client.isMediaExpired(id)))
        return <skin.ChatMedia client={client} events={[event]} />;
    switch (event.type) {
        case "text": {
            // A tracker fallback text (payload.fallback_for set) is the plain-text mirror the
            // bridge emits for old clients that can't render the real `item` marker. This client
            // renders that marker, so suppress the duplicate fallback text.
            if (asString(event.payload.fallback_for)) return null;
            const body = asString(event.payload.body);
            // A bridge notice about a turn it injected (payload.notice): one short row, the full
            // text one click away. In Quiet, standalone failures use a warning row.
            const notice = systemNotice(event);
            if (notice && (!quietMode || !failedNotice))
                return <SystemNoticeRow client={client} event={event} notice={notice} body={body} />;
            // A bridge "🔀 Subtask: …" line opens the subagent it started, once that is known.
            const subtask = failedNotice || event.sender.startsWith("user:") ? undefined : subtaskDescription(body);
            if (subtask) {
                return (
                    <SubtaskLine client={client} convoId={event.convo_id} description={subtask}>
                        <div className="mj_Markdown">
                            <MarkdownBody text={body} label={String(event.seq)} />
                        </div>
                    </SubtaskLine>
                );
            }
            const content = (
                <div className="mj_Markdown">
                    {cornerActions}
                    {/* A Coordinator briefing (payload.briefing_id) is an ordinary text event in the
                        Coordinator conversation; a small badge says what it is. */}
                    {asString(event.payload.briefing_id) ? <span className="mj_BriefingBadge">Briefing</span> : null}
                    <MarkdownBody
                        text={body || (failedNotice ? (notice?.summary ?? "") : "")}
                        label={String(event.seq)}
                        chatMessage
                        onTrackerLink={(kind, num) => client.openTrackerLink(kind, num)}
                    />
                </div>
            );
            return failedNotice ? (
                <div className="mj_QuietLine mj_QuietLine_failed" role="alert">
                    <b className="mj_QuietLine_warningIcon" aria-hidden="true">
                        !
                    </b>
                    {content}
                </div>
            ) : (
                content
            );
        }
        case "item": {
            // Quiet invalidation-only markers (reordered/updated) and unknown actions render null. An
            // item card shows its item's latest state (foldItemCards), not this marker's frozen one.
            const restated = itemCards.restated.get(event.seq);
            return renderItemMarker(restated ? { ...event, payload: restated } : event, client);
        }
        case "milestone":
            return <MilestoneCard client={client} event={event} />;
        case "mission":
            return <MissionNotice client={client} event={event} />;
        case "memory":
            return <MemoryNotice client={client} event={event} />;
        case "coordinator":
        case "routine":
        case "consent_decision":
            return <CoordinatorEventNotice event={event} />;
        case "prompt":
            if (asString(event.payload.kind) === "queued_release") {
                return (
                    <QueuedReleaseCard
                        client={client}
                        event={event}
                        isReadOnly={isReadOnly}
                        queueEvents={queueEvents}
                    />
                );
            }
            return (
                <PromptCard
                    key={`${event.convo_id}:${event.seq}`}
                    client={client}
                    event={event}
                    answered={answer !== undefined}
                    answeredChoice={answer?.choice}
                    isReadOnly={isReadOnly}
                />
            );
        case "permission_request": {
            if (isAgentChatPayload(event.payload)) {
                const request = parseAgentChatRequest(event.payload);
                // A malformed agent-chat payload can't be answered: the generic PromptCard's
                // Allow/Deny would post a prompt_reply nothing reads. Draw an inert notice instead.
                if (!request) {
                    return <div className="mj_AgentRequestNotice">{unanswerableAgentRequestNotice(event.payload)}</div>;
                }
                return (
                    <AgentChatRequestCard
                        key={`${event.convo_id}:${event.seq}`}
                        event={event}
                        request={request}
                        resolution={agentChatResolutions.get(agentChatCardKey(event))}
                        coordinatorDecision={coordinatorDecisions.get(agentChatCardKey(event))}
                        answersScope={agentChatAnswersScope(client.getSnapshot().session)}
                        isReadOnly={isReadOnly}
                        onAnswer={(decision) =>
                            client.answerAgentChat(request.roomId, request.targetDeviceId, decision)
                        }
                    />
                );
            }
            if (asString(event.payload.kind) === "agent_spawn") {
                const requestId = asString(event.payload.request_id);
                // A malformed agent_spawn payload (no request_id/task) can never be resolved:
                // The bridge handles spawn replies separately from generic PromptCard replies.
                // Render the spawn card read-only so the request is visible.
                const answerable = isAnswerableAgentSpawn(event.payload);
                return (
                    <AgentSpawnCard
                        timeline
                        statusSource={skin ? client : undefined}
                        key={`${event.convo_id}:${event.seq}`}
                        event={event}
                        outcome={(requestId ? spawnOutcomes.get(requestId) : undefined) ?? null}
                        coordinatorDecision={coordinatorDecisions.get(agentChatCardKey(event))}
                        isReadOnly={isReadOnly || !answerable}
                        onAnswer={
                            answerable
                                ? (decision, signal) => client.answerAgentSpawn(requestId, decision, signal)
                                : undefined
                        }
                        onOpen={(roomId) => void client.selectConversation(roomId, { suppressNotFound: true })}
                        onStopSession={(convoId) =>
                            void stopSpawnedSession(convoId, (target) => client.sendMessage("/stop", target))
                        }
                    />
                );
            }
            // A person-to-person ask (contact, mission share, hand-over, session share, room or
            // talk) is answered on its mirror tracker item: nothing reads a prompt_reply to it, so
            // the card opens that item. A hand-over also answers its grant from the card.
            if (
                [
                    "contact_request",
                    "contact_invite",
                    "mission_share",
                    "mission_handover",
                    "session_share",
                    "person_room",
                ].includes(asString(event.payload.kind))
            ) {
                return (
                    <SharingCard
                        key={`${event.convo_id}:${event.seq}`}
                        client={client}
                        event={event}
                        readOnly={isReadOnly}
                    />
                );
            }
            return (
                <PromptCard
                    key={`${event.convo_id}:${event.seq}`}
                    client={client}
                    event={event}
                    answered={answer !== undefined}
                    answeredChoice={answer?.choice}
                    permission
                    isReadOnly={isReadOnly}
                />
            );
        }
        case "prompt_reply":
            return (
                <div className="mj_MessageText">
                    {asString(event.payload.choice, asString(event.payload.text, "Answered"))}
                </div>
            );
        case "spawn_outcome":
            return <SpawnOutcomeRow client={client} event={event} />;
        case "tool_output":
            return <ToolOutput client={client} event={event} />;
        case "diff":
            return <DiffCard data={parseDiffPayload(event.payload)} />;
        case "image": {
            const mediaId = asString(event.payload.blob_ref);
            if (event.payload.expired === true) return <ExpiredImage caption={asString(event.payload.caption)} />;
            return mediaId ? (
                <AuthenticatedMedia
                    client={client}
                    mediaId={mediaId}
                    image
                    caption={asString(event.payload.caption)}
                    dims={parseMediaDims(event.payload.dims)}
                    contentType={asString(event.payload.content_type) || undefined}
                />
            ) : (
                <div className="mj_Muted">Image unavailable</div>
            );
        }
        case "file": {
            const mediaId = asString(event.payload.blob_ref);
            const expired = event.payload.expired === true;
            const voiceNote = isVoiceNote(event);
            return (
                <div>
                    {expired ? (
                        <ExpiredFile
                            filename={voiceNote ? "Voice note" : mediaFileName(event.payload) || undefined}
                            contentType={asString(event.payload.content_type) || undefined}
                        />
                    ) : mediaId && skin?.fileCardEvent(event) ? (
                        <skin.FileCardEvent client={client} event={event} />
                    ) : mediaId ? (
                        <AuthenticatedMedia
                            client={client}
                            mediaId={mediaId}
                            image={false}
                            title={voiceNote ? "Voice note" : undefined}
                            filename={mediaFileName(event.payload) || "attachment"}
                            contentType={asString(event.payload.content_type) || undefined}
                            size={
                                typeof event.payload.size === "number" && Number.isFinite(event.payload.size)
                                    ? event.payload.size
                                    : undefined
                            }
                        />
                    ) : (
                        <>
                            <span className="mj_Muted">File unavailable</span>
                            {formatBytes(event.payload.size) && (
                                <span className="mj_FileSize">{formatBytes(event.payload.size)}</span>
                            )}
                        </>
                    )}
                    {/* A voice note's words sit under its player, above anything typed with it. */}
                    {voiceNote && <VoiceNoteWords client={client} event={event} copied={voiceNoteWords} />}
                    {asString(event.payload.caption) && !(mediaId && !expired && skin?.fileCardEvent(event)) && (
                        <div className={expired ? "mj_FileCaption mn_ExpiredCaption" : "mj_FileCaption"}>
                            {asString(event.payload.caption)}
                        </div>
                    )}
                </div>
            );
        }
        default:
            return (
                <details className="mj_Unknown">
                    <summary>{event.type}</summary>
                    <pre>{JSON.stringify(event.payload, null, 2)}</pre>
                </details>
            );
    }
}

type FindMatch = "current" | "other";

function EventRow({
    client,
    event,
    answeredPromptReplies,
    spawnOutcomes,
    agentChatResolutions,
    coordinatorDecisions,
    itemCards,
    isReadOnly = false,
    queueEvents,
    continuation = false,
    lastInSection = true,
    searchHighlighted = false,
    findMatch,
    inRoom = false,
    rowHandlers,
    mediaEvents,
    findMatches,
    voiceNoteWords,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    answeredPromptReplies: ReadonlyMap<string, { choice?: string }>;
    spawnOutcomes?: ReadonlyMap<string, EventPayload>;
    agentChatResolutions?: ReadonlyMap<string, AgentChatResolution>;
    coordinatorDecisions?: ReadonlyMap<string, CoordinatorDecision>;
    itemCards?: ItemCardFold;
    isReadOnly?: boolean;
    queueEvents: readonly JournalEvent[];
    continuation?: boolean;
    lastInSection?: boolean;
    searchHighlighted?: boolean;
    findMatch?: FindMatch;
    /** The conversation has another person in it: headers say which side wrote each message. */
    inRoom?: boolean;
    mediaEvents?: JournalEvent[];
    findMatches?: ReadonlyMap<number, FindMatch>;
    rowHandlers: RowContextMenu<JournalEvent>["rowHandlers"];
    voiceNoteWords?: string;
}): React.ReactElement {
    // A bridge notice row is its own one-line row: no sender header, no grouping, never an own bubble.
    useContext(DeviceZone);
    const skin = useContext(ChatsLookContext);
    const structuredOnly = useContext(StructuredChatEvents);
    const quietMode = useContext(QuietTimeline);
    const decoration = skin?.eventRowDecoration(event, client, structuredOnly, quietMode);
    const noticeRow = decoration?.noticeRow ?? isSystemNoticeEvent(event);
    const own = !noticeRow && event.sender.startsWith("user:");
    const actions = !noticeRow && !mediaEvents ? messageActions(skin, event, isReadOnly, structuredOnly) : undefined;
    const senderHeader = !own && !continuation && !noticeRow && (
        <SenderHeader
            client={client}
            event={event}
            inRoom={inRoom}
            // Cards with their own timestamps leave the time off the profile row.
            showTime={event.type !== "tool_output" && event.type !== "prompt" && event.type !== "permission_request"}
            actions={actions}
        />
    );
    const liRef = useRef<HTMLLIElement>(null);
    const handlers = rowHandlers(event, () => liRef.current);
    return (
        <li
            ref={liRef}
            className={`mj_EventTile${continuation ? " mj_EventTile_continuation" : ""}${lastInSection ? " mj_EventTile_lastInSection" : ""}${noticeRow ? " mj_EventTile_systemNotice" : ""}${searchHighlighted ? " mj_EventRow_searchHighlighted" : ""}`}
            tabIndex={-1}
            aria-live="polite"
            aria-atomic="true"
            data-layout="bubble"
            data-self={own}
            data-event-id={event.seq}
            data-find-match={findMatch}
            {...handlers}
            onClickCapture={handlers.onClickCapture}
        >
            {!actions && senderHeader}
            <div
                className={`mj_EventTile_line${own && messageTimeHasDate(event.ts) ? " mj_EventTile_line_dated" : ""}`}
            >
                {/* Own bubbles carry an inline timestamp (design: "…text <09:58>"). Agent
                    continuation blocks do NOT — the section shows one timestamp on the profile
                    row (§10.2 one-per-section), so continuation blocks fill to the shared right
                    edge with no reserved timestamp gutter (kills the first-block spill). */}
                {own && event.type !== "tool_output" && (
                    <a href={`#event-${event.seq}`} onClick={(clickEvent) => clickEvent.preventDefault()}>
                        <time
                            className="mj_MessageTimestamp"
                            dateTime={new Date(event.ts).toISOString()}
                            title={formatFullTime(event.ts)}
                        >
                            {formatMessageTime(event.ts)}
                        </time>
                    </a>
                )}
                <div className="mj_TextBody mj_EventTile_content">
                    <div className="markdown-body">
                        {actions && senderHeader}
                        {skin && mediaEvents ? (
                            <skin.ChatMedia
                                client={client}
                                events={mediaEvents}
                                anchorSeq={event.seq}
                                rowHandlers={rowHandlers}
                                findMatches={findMatches}
                            />
                        ) : (
                            <EventContent
                                client={client}
                                event={event}
                                answeredPromptReplies={answeredPromptReplies}
                                spawnOutcomes={spawnOutcomes}
                                agentChatResolutions={agentChatResolutions}
                                coordinatorDecisions={coordinatorDecisions}
                                itemCards={itemCards}
                                isReadOnly={isReadOnly}
                                cornerActions={senderHeader ? undefined : actions}
                                queueEvents={queueEvents}
                                voiceNoteWords={voiceNoteWords}
                            />
                        )}
                        {decoration?.noticeTime}
                    </div>
                </div>
            </div>
            {decoration?.receipt}
        </li>
    );
}

/**
 * The step an activity detail names (the bridge's ephemeral "tool" activity): a Bash command
 * from Claude, or one of Codex's tool indicators. Drives the live line when no tool stream is
 * open for the running step.
 */
export function activityStep(detail: string, id = "activity"): Step | null {
    const text = detail.trim();
    if (!text) return null;
    const make = (tool: string, input: Step["input"]): Step => ({ kind: "step", id, tool, input, status: "running" });
    let match: RegExpExecArray | null;
    if ((match = /^🔧\s*`?([\s\S]*?)`?$/u.exec(text))) return make("Bash", { command: match[1] });
    if ((match = /^📖\s*(.+)$/u.exec(text))) return make("Read", { path: match[1] });
    if ((match = /^✏️?\s*(?:(?:Editing|Writing|Creating)\s+)?(.+)$/u.exec(text)))
        return make("apply_patch", { path: match[1].split(", ")[0] });
    if ((match = /^🔍\s*(.+)$/u.exec(text))) return make("Grep", { pattern: match[1] });
    if ((match = /^🌐\s*(.+)$/u.exec(text)))
        return make(/^https?:/.test(match[1]) ? "WebFetch" : "WebSearch", { url: match[1] });
    if ((match = /^🔀\s*Subtask:\s*(.+)$/u.exec(text))) return make("Task", { description: match[1] });
    if (/^\p{Extended_Pictographic}/u.test(text)) return make("tool", {});
    return make("Bash", { command: text });
}

/** First sentence of the agent's narration, trimmed to 90 characters (GENERATIVE-SYSTEM §2). */
export function narrationLiveLine(text: string): string {
    const flat = text.replace(/\s+/g, " ").trim();
    const sentence = /^(.+?[.!?…])(\s|$)/.exec(flat)?.[1] ?? flat;
    return sentence.length > 90 ? `${sentence.slice(0, 89).trimEnd()}…` : sentence;
}

/** Is this prompt / permission request still waiting on the operator? */
function isUnansweredAsk(
    event: JournalEvent,
    answeredPromptReplies: ReadonlyMap<string, { choice?: string }>,
    spawnOutcomes: ReadonlyMap<string, EventPayload>,
): boolean {
    if (event.type !== "prompt" && event.type !== "permission_request") return false;
    if (asString(event.payload.kind) === "queued_release") return false;
    if (answeredPromptReplies.has(`${event.convo_id}:${event.seq}`)) return false;
    if (asString(event.payload.kind) === "agent_spawn") {
        const requestId = asString(event.payload.request_id);
        return Boolean(requestId) && !spawnOutcomes.has(requestId);
    }
    return true;
}

/** A turn block that keeps the per-event row menu (Copy / View source) and search anchor. */
function TurnBlock({
    event,
    rowHandlers,
    highlighted,
    findMatch,
    live = true,
    children,
}: {
    event: JournalEvent;
    rowHandlers: RowContextMenu<JournalEvent>["rowHandlers"];
    highlighted: boolean;
    findMatch?: FindMatch;
    /** Announce new content politely; off where the child is already an alert. */
    live?: boolean;
    children: React.ReactNode;
}): React.ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const newLook = useContext(ChatsLookContext);
    const handlers = rowHandlers(event, () => ref.current);
    return (
        <div
            ref={ref}
            className={`mj_TurnBlock${highlighted ? " mj_EventRow_searchHighlighted" : ""}`}
            tabIndex={newLook ? -1 : undefined}
            data-event-id={event.seq}
            data-find-match={findMatch}
            aria-live={live ? "polite" : undefined}
            aria-atomic={live ? "true" : undefined}
            {...handlers}
        >
            {children}
        </div>
    );
}

export interface TurnLive {
    mode: TurnCardMode;
    running?: Step | null;
    liveText?: string;
    runningSince?: number;
}

const NO_HELPERS: readonly Conversation[] = [];

/** A helper thread's newest turns (with steps) whose headlines open expanded. */
export const EXPANDED_HELPER_TURNS = 3;

/** Developer view: a helper's card in the flat timeline, after the event it started at. */
function DevHelperRow({ client, child }: { client: MatronJournalClient; child: Conversation }): React.ReactElement {
    return (
        <li className="mj_EventTile mj_EventTile_lastInSection mj_HelperTile" data-layout="bubble" data-self="false">
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content">
                    <SubagentCard
                        child={child}
                        kind={workerKind(child)}
                        source={client}
                        onOpen={(id) => void client.selectConversation(id, { suppressNotFound: true })}
                        renderDetail={() => null}
                        renderMarkdown={(text, key) => (
                            <MarkdownBody
                                text={text}
                                label={key}
                                chatMessage
                                onTrackerLink={(kind, num) => client.openTrackerLink(kind, num)}
                            />
                        )}
                        developerView
                    />
                </div>
            </div>
        </li>
    );
}

/**
 * Deep detail of a step the bridge reported as a text line (a subagent's Read / Grep / Bash
 * indicator, a Codex generic item): its sentence, then — as for every deep detail in the v6
 * card, the one place monospace appears — the command, path or pattern it ran on.
 */
function StepSentenceDetail({ step }: { step: Step }): React.ReactElement {
    const target =
        step.input.command ||
        step.input.path ||
        step.input.pattern ||
        step.input.url ||
        // A narration line that read as machine text (headlines.ts): its text, one click deep.
        (step.id.startsWith("raw-") ? step.input.description : undefined);
    return (
        <div className="mj_TurnCard_detailText mj_StepDetail">
            <p>{stepSentence(step)}</p>
            {target && (
                <div className="mj_StepDetail_target">
                    <code>{target}</code>
                </div>
            )}
        </div>
    );
}

/** A turn with nothing to say in Quiet mode: only work steps, helpers or system lines, no answer. */
function quietTurnEmpty(turn: Turn): boolean {
    return (
        turn.segments.every((segment) => segment.kind === "steps") &&
        !turn.breaks.length &&
        !turn.answer.length &&
        !turn.errors.length &&
        !turn.replies.length &&
        !turn.notices.some((event) => event.type === "item")
    );
}

/**
 * One agent tile per operator turn (Show the work OFF): messages interleaved with
 * step groups, with break-throughs and errors before the trailing prose.
 */
function AgentTurnRow({
    client,
    turn,
    live,
    answeredPromptReplies,
    spawnOutcomes,
    agentChatResolutions,
    coordinatorDecisions,
    itemCards,
    isReadOnly,
    queueEvents,
    highlightedSeq,
    findMatches,
    rowHandlers,
    inRoom = false,
    helpers = NO_HELPERS,
    helperThread = null,
    expandHeadlines = false,
    quiet = false,
    header = turn.events[0],
}: {
    client: MatronJournalClient;
    turn: Turn;
    live: TurnLive;
    /** The conversation has another person in it (see SenderHeader). */
    inRoom?: boolean;
    /**
     * Set inside a helper's own thread (a Claude subagent or a Codex run): the steps read as a
     * list of headlines instead of one collapsed turn card. The value is the helper's worker.
     */
    helperThread?: { worker: "claude" | "codex" | null } | null;
    /** In a helper thread: open the headlines with the work in view (the newest turns). */
    expandHeadlines?: boolean;
    /** Quiet display mode: the answer only, with no turn card, helper cards or subtask lines. */
    quiet?: boolean;
    header?: JournalEvent | null;
    /** Child conversations (subagents, Codex runs) this turn started — one card each. */
    helpers?: readonly Conversation[];
    answeredPromptReplies: ReadonlyMap<string, { choice?: string }>;
    spawnOutcomes: ReadonlyMap<string, EventPayload>;
    agentChatResolutions?: ReadonlyMap<string, AgentChatResolution>;
    coordinatorDecisions?: ReadonlyMap<string, CoordinatorDecision>;
    itemCards?: ItemCardFold;
    isReadOnly: boolean;
    queueEvents: readonly JournalEvent[];
    highlightedSeq?: number;
    findMatches?: ReadonlyMap<number, FindMatch>;
    rowHandlers: RowContextMenu<JournalEvent>["rowHandlers"];
}): React.ReactElement {
    const newLook = useContext(ChatsLookContext);
    const structuredOnly = useContext(StructuredChatEvents);
    const openHelper = useCallback(
        (id: string) => void client.selectConversation(id, { suppressNotFound: true }),
        [client],
    );
    const hasCard = stepsOf(turn.items).length > 0 || Boolean(live.running);
    // A reply the prompt card already shows (a picked option) is not repeated; a free-text
    // reply the card cannot show stays visible, in order among the break-throughs.
    const shownReplies = turn.replies.filter(
        (event) => !asString(event.payload.choice) && !asString(event.payload.label) && asString(event.payload.text),
    );
    const breaks = [...turn.breaks, ...shownReplies].sort((left, right) => left.seq - right.seq);
    const renderStepDetail = useCallback(
        (step: Step): React.ReactNode => {
            const source = step.source as JournalEvent | undefined;
            // A narration line the headlines took for a command (headlines.ts): its own text.
            if (!source) return step.id.startsWith("raw-") ? <StepSentenceDetail step={step} /> : null;
            if (source.type === "tool_output") return <ToolOutput client={client} event={source} defaultOpen />;
            if (source.type === "diff") return <DiffCard data={parseDiffPayload(source.payload)} />;
            return <StepSentenceDetail step={step} />;
        },
        [client],
    );
    const renderMarkdown = useCallback(
        (text: string, key: string) => (
            <MarkdownBody
                text={text}
                label={key}
                chatMessage
                onTrackerLink={(kind, num) => client.openTrackerLink(kind, num)}
            />
        ),
        [client],
    );
    const renderDetail = useCallback(
        (step: Step): React.ReactNode => {
            // A helper step opens onto its helper: the same body as the helper's own card.
            if (step.tool === "Task" || step.tool === "Agent") {
                const helper = helperForStep(step, helpers);
                if (helper) {
                    return (
                        <SubagentCard
                            bodyOnly
                            child={helper}
                            kind={workerKind(helper)}
                            source={client}
                            onOpen={openHelper}
                            renderDetail={renderStepDetail}
                            renderMarkdown={renderMarkdown}
                            developerView={false}
                        />
                    );
                }
            }
            return renderStepDetail(step);
        },
        [client, helpers, openHelper, renderStepDetail, renderMarkdown],
    );
    const lastStepIndex = turn.segments.map((segment) => segment.kind).lastIndexOf("steps");
    // A subtask line opens its helper pane. A resolved helper already has a card in the turn.
    const subtaskBlocks =
        !helperThread && !quiet
            ? turn.events.map((event) => {
                  if (event.type !== "text" || isOperatorEvent(event) || asString(event.payload.fallback_for))
                      return null;
                  const body = asString(event.payload.body);
                  const description = subtaskDescription(body);
                  if (!description || (newLook && resolveSubtaskTarget(description, helpers))) return null;
                  return (
                      <TurnBlock
                          key={`subtask-${event.seq}`}
                          event={event}
                          rowHandlers={rowHandlers}
                          highlighted={highlightedSeq === event.seq}
                          findMatch={findMatches?.get(event.seq)}
                      >
                          <SubtaskLine client={client} convoId={event.convo_id} description={description}>
                              <div className="mj_Markdown">
                                  <MarkdownBody text={body} label={String(event.seq)} />
                              </div>
                          </SubtaskLine>
                      </TurnBlock>
                  );
              })
            : [];
    const shownHelpers = quiet ? NO_HELPERS : helpers;
    const shownBreaks = breaks.filter((event) => !newLook || event.type !== "item");
    const firstSegmentIndex = quiet ? turn.segments.findIndex((segment) => segment.kind !== "steps") : 0;
    const firstSegment = turn.segments[firstSegmentIndex];
    // The turn's sender row can pair with its first bubble when no visible work or cards come between them.
    const firstMessage =
        firstSegment?.kind === "message" &&
        (firstSegmentIndex <= lastStepIndex ||
            (!shownHelpers.length && !shownBreaks.length && !turn.errors.length && !subtaskBlocks.some(Boolean)))
            ? firstSegment.event
            : undefined;
    const headerActions =
        newLook &&
        header &&
        firstMessage &&
        header.sender === firstMessage.sender &&
        newLook.messageAgentName(header) === newLook.messageAgentName(firstMessage)
            ? messageActions(newLook, firstMessage, isReadOnly, structuredOnly)
            : undefined;
    const senderHeader = header && (
        <SenderHeader client={client} event={header} inRoom={inRoom} actions={headerActions} />
    );
    const block = (event: JournalEvent): React.ReactElement => {
        const hasSender = headerActions && firstMessage === event;
        return (
            <TurnBlock
                key={event.seq}
                event={event}
                rowHandlers={rowHandlers}
                highlighted={highlightedSeq === event.seq}
                findMatch={findMatches?.get(event.seq)}
            >
                {hasSender && senderHeader}
                <EventContent
                    client={client}
                    event={event}
                    answeredPromptReplies={answeredPromptReplies}
                    spawnOutcomes={spawnOutcomes}
                    agentChatResolutions={agentChatResolutions}
                    coordinatorDecisions={coordinatorDecisions}
                    itemCards={itemCards}
                    isReadOnly={isReadOnly}
                    cornerActions={hasSender ? undefined : messageActions(newLook, event, isReadOnly, structuredOnly)}
                    queueEvents={queueEvents}
                />
            </TurnBlock>
        );
    };
    const trailingWork = turn.segments.at(-1)?.kind === "steps";
    const appendLive =
        !trailingWork && (Boolean(live.running) || ((hasCard || helperThread) && live.mode === "running"));
    const renderSteps = (items: Step[], active: boolean, key: string): React.ReactNode => {
        if (quiet) return null;
        const mode = active ? live.mode : "done";
        const running = active ? live.running : null;
        const last = items.at(-1);
        const inferred =
            helperThread && helperThread.worker !== "codex" && mode === "running" && !running && last
                ? { ...last, status: "running" as const }
                : null;
        return helperThread ? (
            <HeadlineList
                key={key}
                items={inferred ? items.slice(0, -1) : items}
                running={running ?? inferred}
                active={mode === "running"}
                liveText={active ? live.liveText : undefined}
                runningSince={active ? live.runningSince : undefined}
                renderDetail={renderDetail}
                expanded={expandHeadlines}
                persistKey={turn.events[0]?.convo_id}
                turnKey={key}
            />
        ) : (
            <TurnCard
                key={key}
                turnKey={key}
                items={items}
                mode={mode}
                running={running}
                liveText={active ? live.liveText : undefined}
                runningSince={active ? live.runningSince : undefined}
                durationMs={
                    items.length === turn.items.length
                        ? turn.endTs - turn.startTs
                        : items.reduce((ms, step) => ms + (step.ms ?? 0), 0)
                }
                renderDetail={renderDetail}
            />
        );
    };
    const renderSegment = (
        segment: Turn["segments"][number] & { mediaEvents?: JournalEvent[] },
        index: number,
    ): React.ReactNode =>
        segment.kind === "steps" ? (
            renderSteps(
                segment.items,
                (newLook ? segment === turn.segments[lastStepIndex] : index === lastStepIndex) && !appendLive,
                segment.items[0].id,
            )
        ) : newLook && segment.mediaEvents ? (
            <newLook.ChatMedia
                key={segment.event.seq}
                client={client}
                events={segment.mediaEvents}
                senderHeader={
                    header?.seq === segment.event.seq ? undefined : (
                        <SenderHeader client={client} event={segment.event} inRoom={inRoom} />
                    )
                }
                rowHandlers={rowHandlers}
                findMatches={findMatches}
            />
        ) : (
            block(segment.event)
        );
    const renderSegments = (segments: Turn["segments"]) =>
        (newLook?.mediaSegments(segments, client) ?? segments).map(renderSegment);
    const blockEvents = [
        ...breaks,
        ...turn.answer,
        ...turn.errors,
        ...(newLook ? turn.notices.filter((event) => event.type === "item") : []),
    ];
    const visibleMatchSeqs = findMatches ? new Set(blockEvents.map((event) => event.seq)) : undefined;
    const hiddenMatches = findMatches
        ? turn.events
              .filter(
                  (event) =>
                      !visibleMatchSeqs?.has(event.seq) &&
                      (helperThread ||
                          event.type !== "text" ||
                          isOperatorEvent(event) ||
                          asString(event.payload.fallback_for) ||
                          !subtaskDescription(asString(event.payload.body))),
              )
              .map((event) => findMatches.get(event.seq))
        : [];
    const hiddenMatch = hiddenMatches.includes("current")
        ? "current"
        : hiddenMatches.includes("other")
          ? "other"
          : undefined;
    return (
        <li
            data-find-match={hiddenMatch}
            className={`mj_EventTile mj_EventTile_lastInSection mj_AgentTurn${helperThread ? " mj_AgentTurn_helper" : ""}${
                highlightedSeq !== undefined &&
                turn.events.some((event) => event.seq === highlightedSeq) &&
                !blockEvents.some((event) => event.seq === highlightedSeq)
                    ? " mj_EventRow_searchHighlighted"
                    : ""
            }`}
            tabIndex={-1}
            data-layout="bubble"
            data-self="false"
            data-turn={turn.key}
        >
            {!headerActions && senderHeader}
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content">
                    <div className="markdown-body mj_AgentTurn_blocks">
                        {renderSegments(turn.segments.slice(0, lastStepIndex + 1))}
                        {subtaskBlocks}
                        {shownHelpers.map((helper) => (
                            <SubagentCard
                                key={helper.id}
                                child={helper}
                                kind={workerKind(helper)}
                                source={client}
                                onOpen={openHelper}
                                renderDetail={renderStepDetail}
                                renderMarkdown={renderMarkdown}
                                developerView={false}
                            />
                        ))}
                        {shownBreaks.map(block)}
                        {turn.errors.map((event) => (
                            <TurnBlock
                                key={event.seq}
                                event={event}
                                rowHandlers={rowHandlers}
                                highlighted={highlightedSeq === event.seq}
                                findMatch={findMatches?.get(event.seq)}
                                live={false}
                            >
                                <TurnErrorRow
                                    text={asString(event.payload.body)
                                        .trim()
                                        .replace(/^⚠️?\s*/u, "")
                                        .replace(/^\[(.*)\]$/, "$1")}
                                />
                            </TurnBlock>
                        ))}
                        {renderSegments(turn.segments.slice(lastStepIndex + 1))}
                        {appendLive && renderSteps([], true, `live-${turn.key}`)}
                    </div>
                </div>
            </div>
        </li>
    );
}

/** A bridge system notice (`.mj_SystemNotice`): one tertiary meta line, no avatar. */
function TurnNoticeRow({
    event,
    highlighted,
    findMatch,
}: {
    event: JournalEvent;
    highlighted: boolean;
    findMatch?: FindMatch;
}): React.ReactElement {
    const body = asString(event.payload.body);
    return (
        <li
            className={`mj_SystemNotice${highlighted ? " mj_EventRow_searchHighlighted" : ""}`}
            data-event-id={event.seq}
            data-find-match={findMatch}
            aria-live="polite"
            title={body}
        >
            {noticeText(body)}
        </li>
    );
}

// Every prop is stable while an agent streams (the event objects, the memoised reply and outcome
// maps, the menu handlers), so a streamed token re-renders only the streaming bubble instead of
// every row in a long transcript.
const MemoEventRow = React.memo(EventRow);

/**
 * The header above a message section: who wrote it and when. In a room with another person in it
 * it says which side wrote it (ours, the other person's, or the bridge itself) with names that carry the journal
 * host, and the time carries the date on any day but today.
 */
function SenderHeader({
    client,
    event,
    inRoom,
    showTime = true,
    actions,
}: {
    client: MatronJournalClient;
    event: JournalEvent;
    /** Decided once for the whole timeline, so a header does no lookup of its own. */
    inRoom: boolean;
    showTime?: boolean;
    actions?: React.ReactNode;
}): React.ReactElement {
    // Subscribed, so a memoised row picks up a session that arrives after it drew.
    const session = useSyncExternalStore(client.subscribe, () => client.getSnapshot().session);
    const roomLabel =
        inRoom || isPersonSender(event.sender)
            ? roomSenderLabel(event, { username: session?.username, host: journalHost(session?.serverUrl) })
            : null;
    // A sender with no kind (the journal's own cards) keeps the plain header, with its time.
    const label = roomLabel?.side === "other" ? null : roomLabel;
    const sideText = label?.side === "ours" ? "Our side" : label?.side === "theirs" ? "Their side" : undefined;
    // The new Chats look names the chat's own agent by the model that wrote the message ("Opus"),
    // beside an initial circle. Only the message's own model counts: the session's current model
    // would relabel older messages after a /model switch. Everyone else keeps their own name.
    const skin = useContext(ChatsLookContext);
    const coordinatorId = useSyncExternalStore(client.subscribe, () => client.getSnapshot().coordinatorConvoId);
    const coordinator =
        event.convo_id === coordinatorId && (event.sender === "agent" || event.sender.startsWith("agent:"));
    const name =
        coordinator && skin
            ? "Coordinator"
            : label
              ? label.name
              : (skin?.messageAgentName(event) ?? displaySender(event.sender));
    return (
        <span className={`mj_SenderName${label ? ` mj_SenderName_room mj_SenderName_${label.side}` : ""}`}>
            {label?.side !== "system" &&
                (skin ? (
                    <skin.SenderInitial
                        client={client}
                        name={name}
                        coordinator={coordinator}
                        event={event}
                        roomWithPerson={inRoom}
                    />
                ) : (
                    <MsgAvatar coordinatorClient={coordinator ? client : undefined} />
                ))}
            <span className="mj_SenderName_displayName">{name}</span>
            {label?.detail && <span className="mj_SenderName_detail">{label.detail}</span>}
            {sideText && <span className="mj_SenderName_side">{sideText}</span>}
            {showTime && label?.side !== "system" && (
                <a href={`#event-${event.seq}`} onClick={(clickEvent) => clickEvent.preventDefault()}>
                    <time
                        className="mj_MessageTimestamp"
                        dateTime={new Date(event.ts).toISOString()}
                        title={formatFullTime(event.ts)}
                    >
                        {formatMessageTime(event.ts)}
                    </time>
                </a>
            )}
            {actions}
        </span>
    );
}

function MsgAvatar({ coordinatorClient }: { coordinatorClient?: MatronJournalClient }): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    if (coordinatorClient)
        return (
            <span className="mj_CoordinatorSender" aria-hidden="true">
                <CoordinatorAvatar client={coordinatorClient} fallback={PersonCheckIcon} />
            </span>
        );
    if (skin) return <span className="mj_MsgAvatar mn_BrandMark" aria-hidden />;
    const mask = `url("${matronLogo}")`;

    return <span className="mj_MsgAvatar" style={{ WebkitMaskImage: mask, maskImage: mask }} aria-hidden />;
}

/** How much of the stream tail a collapsed tool-stream pane renders; it only shows a few lines. */
export const TOOL_STREAM_COLLAPSED_CAP_CHARS = 4096;

// The tail a collapsed pane renders, opened at a line boundary so the cut never starts mid-word
// or inside an escape sequence, unless the first line is long (then the tail is effectively one
// line and trimming through it would drop nearly everything). `cut` says if anything was dropped.
export function collapsedToolStreamSlice(text: string): { text: string; cut: boolean } {
    if (text.length <= TOOL_STREAM_COLLAPSED_CAP_CHARS) return { text, cut: false };
    const tail = text.slice(cleanCutStart(text, text.length - TOOL_STREAM_COLLAPSED_CAP_CHARS));
    const newline = tail.slice(0, 512).indexOf("\n");
    return { text: newline >= 0 ? tail.slice(newline + 1) : tail, cut: true };
}

// Where a cut at `start` can open cleanly: past the rest of an escape sequence it landed inside
// (any fragment, not only "[…m"), and past the low half of a surrogate pair it split. Unlike a
// head-truncated buffer, the text before the cut is at hand, so the fix is exact.
function cleanCutStart(text: string, start: number): number {
    const lookback = Math.max(0, start - 64);
    const escAt = text.slice(lookback, start).lastIndexOf("\x1b");
    if (escAt >= 0) {
        const esc = lookback + escAt;
        let end = esc + 2; // ESC + one byte, for a non-CSI escape
        if (text[esc + 1] === "[") {
            while (end < text.length) {
                const code = text.charCodeAt(end);
                end++;
                if (code >= 0x40 && code <= 0x7e) break;
            }
        }
        if (end > start) start = end;
    }
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) start++;
    return start;
}

export function ToolStream({ stream }: { stream: ToolStreamState }): React.ReactElement {
    // Mac ToolStreamCard: collapsed to the last few lines, expandable to a taller scrolling pane.
    const [expanded, setExpanded] = useState(false);
    const nodes = useMemo(() => {
        let shown = stream.headTruncated ? stripLeadingSgrFragment(stream.content) : stream.content;
        let cut = stream.headTruncated;
        if (!expanded) {
            const sliced = collapsedToolStreamSlice(shown);
            shown = sliced.text;
            cut = cut || sliced.cut;
        }
        return parseAnsi(cut ? `… earlier output omitted …\n${shown}` : shown, INITIAL_SGR_STATE, "", 0).nodes;
    }, [stream.content, stream.headTruncated, expanded]);
    // Stay pinned to the newest output unless the user has scrolled up.
    const paneRef = useRef<HTMLPreElement>(null);
    const pinned = useRef(true);
    useLayoutEffect(() => {
        const pane = paneRef.current;
        if (pane && pinned.current) pane.scrollTop = pane.scrollHeight;
    }, [nodes]);
    const onScroll = (): void => {
        const pane = paneRef.current;
        if (pane) pinned.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 8;
    };

    return (
        <li className="mj_EventTile mj_EventTile_lastInSection" tabIndex={-1} data-layout="bubble" data-self="false">
            <span className="mj_SenderName">
                <MsgAvatar />
                <span className="mj_SenderName_displayName">agent</span>
            </span>
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content">
                    <div className="markdown-body mj_LiveTool">
                        <div className="mj_LiveTool_header">
                            <span>
                                <span className="mj_LiveDot" /> Running{" "}
                                <code>{stream.command || stream.tool || "tool"}</code>
                            </span>
                            <button
                                type="button"
                                className="mj_LiveTool_toggle"
                                aria-expanded={expanded}
                                aria-label={expanded ? "Collapse output" : "Expand output"}
                                onClick={() => {
                                    // Like the Mac pane's bottom anchor: the resized pane opens on the newest output.
                                    pinned.current = true;
                                    setExpanded((current) => !current);
                                }}
                            >
                                <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true">
                                    <path
                                        d={expanded ? "m4 6 4 4 4-4" : "m6 4 4 4-4 4"}
                                        fill="none"
                                        stroke="currentColor"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                </svg>
                            </button>
                        </div>
                        <pre
                            ref={paneRef}
                            onScroll={onScroll}
                            className={expanded ? "mj_LiveTool_expanded" : "mj_LiveTool_collapsed"}
                        >
                            {nodes}
                        </pre>
                        {stream.stale && <div className="mj_LiveTool_stale">live output no longer available</div>}
                    </div>
                </div>
            </div>
        </li>
    );
}

function attachmentErrorMessage(message: PendingMessage): string {
    if (message.errorMessage) return message.errorMessage;
    switch (message.errorKind) {
        case "too_large":
            return "File too large.";
        case "browser_memory_limit":
            return "This file is too large for this browser to upload safely.";
        case "empty":
            return "That file is empty.";
        case "electron_binary_unsupported":
            return message.errorMessage || "Attachments aren't supported in the desktop build yet.";
        case "send_failed":
            return message.kind === "image" || message.kind === "file" ? "Couldn't send attachment." : "Couldn't send.";
        case "storage_failed":
            return "Couldn't save attachment.";
        case "upload_failed":
        default:
            return "Couldn't upload attachment.";
    }
}

/** What an unsent message says while there is no connection to send it on. */
export const WAITING_TO_SEND = "Waiting to send";

/** The same, in the words of the look on screen. */
function useWaitingLabel(): string {
    return useContext(ChatsLookContext)?.pendingMessageLabel("offline") ?? WAITING_TO_SEND;
}

/** Retry and Discard for a send the server refused, and Cancel for one still waiting. */
function useSendRecovery(
    client: MatronJournalClient,
    localId: string,
): {
    recoveryAction: "retry" | "dismiss" | undefined;
    recoveryError: string | undefined;
    recoveryResult: string | undefined;
    recover: (action: "retry" | "dismiss") => Promise<void>;
} {
    const [recoveryAction, setRecoveryAction] = useState<"retry" | "dismiss">();
    const [recoveryError, setRecoveryError] = useState<string>();
    const [recoveryResult, setRecoveryResult] = useState<string>();

    const recover = async (action: "retry" | "dismiss"): Promise<void> => {
        setRecoveryAction(action);
        setRecoveryError(undefined);
        setRecoveryResult(undefined);
        try {
            if (action === "retry") await client.retryAttachment(localId);
            else await client.dismissAttachment(localId);
            // Only a discard reports completion. A successful retry clears the
            // error state, which unmounts the whole error block — so a "Retry
            // completed." message is only ever visible when the retry actually
            // FAILED (the row is still in error), which made it misleading.
            if (action === "dismiss") setRecoveryResult("Discarded.");
        } catch (error) {
            setRecoveryError(`${action === "retry" ? "Retry" : "Discard"} failed: ${errorMessage(error)}`);
        } finally {
            setRecoveryAction(undefined);
        }
    };
    return { recoveryAction, recoveryError, recoveryResult, recover };
}

/**
 * A typed message that has not been confirmed by the journal yet. With a connection it is on its
 * way; without one it waits (and can be cancelled); refused by the journal it has failed, and
 * can be retried or discarded.
 */
function PendingText({
    client,
    message,
    online,
}: {
    client: MatronJournalClient;
    message: PendingMessage;
    online: boolean;
}): React.ReactElement {
    const { recoveryAction, recoveryError, recover } = useSendRecovery(client, message.localId);
    const waitingLabel = useWaitingLabel();
    const failed = message.attachState === "error";
    return (
        <li
            className={`mj_EventTile mj_EventTile_sending mj_EventTile_lastInSection${failed ? " mj_EventTile_sendFailed" : ""}`}
            data-layout="bubble"
            data-self="true"
        >
            <div className="mj_EventTile_line">
                <div className="mj_TextBody mj_EventTile_content">
                    <div className="mj_Markdown">
                        <MarkdownBody text={message.body} label={message.localId} />
                    </div>
                </div>
            </div>
            {failed ? (
                <div className="mj_AttachmentChip_error" role="alert">
                    <span>Failed. {attachmentErrorMessage(message)}</span>
                    {recoveryError && <span>{recoveryError}</span>}
                    <div className="mj_AttachmentChip_actions">
                        <button
                            type="button"
                            disabled={recoveryAction !== undefined}
                            onClick={() => void recover("retry")}
                        >
                            {recoveryAction === "retry" ? "Retrying…" : "Retry"}
                        </button>
                        <button
                            type="button"
                            disabled={recoveryAction !== undefined}
                            onClick={() => void recover("dismiss")}
                        >
                            {recoveryAction === "dismiss" ? "Discarding…" : "Discard"}
                        </button>
                    </div>
                </div>
            ) : online && !recoveryError ? (
                <span className="mj_SendingLabel">Sending…</span>
            ) : (
                <span className="mj_SendingLabel" role="status">
                    {recoveryError ?? waitingLabel}
                    <button
                        type="button"
                        className="mj_SendingLabel_cancel"
                        disabled={recoveryAction !== undefined}
                        onClick={() => void recover("dismiss")}
                    >
                        Cancel
                    </button>
                </span>
            )}
        </li>
    );
}

function PendingAttachment({
    client,
    message,
    isReadOnly = false,
    online = false,
}: {
    client: MatronJournalClient;
    message: PendingMessage;
    isReadOnly?: boolean;
    /** Whether the connection is up: without it a queued attachment is waiting, not sending. */
    online?: boolean;
}): React.ReactElement {
    const filename = message.filename || (message.kind === "image" ? "Image" : "Attachment");
    const detail = formatBytes(message.size);
    const { recoveryAction, recoveryError, recoveryResult, recover } = useSendRecovery(client, message.localId);
    const waitingLabel = useWaitingLabel();

    return (
        <li
            className={`mj_EventTile mj_EventTile_lastInSection mj_AttachmentChip mj_AttachmentChip_${message.attachState ?? "sending"}`}
            data-layout="bubble"
            data-self="true"
        >
            <div className="mj_AttachmentChip_content">
                <span className="mj_AttachmentChip_name">{filename}</span>
                {message.caption && <span className="mj_AttachmentChip_caption">{message.caption}</span>}
                {detail && <span className="mj_AttachmentChip_size">{detail}</span>}
            </div>
            {message.attachState !== "error" && (!online || recoveryError) && (
                <span className="mj_AttachmentChip_status" role="status">
                    {recoveryError ?? waitingLabel}
                    <button
                        type="button"
                        className="mj_SendingLabel_cancel"
                        disabled={recoveryAction !== undefined}
                        onClick={() => void recover("dismiss")}
                    >
                        Cancel
                    </button>
                </span>
            )}
            {message.attachState === "uploading" && online && (
                <span className="mj_AttachmentChip_status" role="status">
                    <span className="mj_AttachmentChip_spinner" aria-hidden="true" />
                    Uploading…
                </span>
            )}
            {message.attachState === "sending" && online && (
                <span className="mj_AttachmentChip_status" role="status">
                    Sending…
                </span>
            )}
            {message.attachState === "error" && (
                <div className="mj_AttachmentChip_error" role="alert">
                    <span>Failed. {attachmentErrorMessage(message)}</span>
                    {recoveryError && <span>{recoveryError}</span>}
                    {recoveryResult && <span role="status">{recoveryResult}</span>}
                    <div className="mj_AttachmentChip_actions">
                        {!isReadOnly && message.canRetry && (
                            <button
                                type="button"
                                disabled={recoveryAction !== undefined}
                                onClick={() => void recover("retry")}
                            >
                                {recoveryAction === "retry" ? "Retrying…" : "Retry"}
                            </button>
                        )}
                        <button
                            type="button"
                            disabled={recoveryAction !== undefined}
                            onClick={() => void recover("dismiss")}
                        >
                            {recoveryAction === "dismiss" ? "Discarding…" : "Discard"}
                        </button>
                    </div>
                </div>
            )}
        </li>
    );
}

/** The operator message nearest the top of the scroll pane, and its offset from the top. */
function operatorAnchor(node: HTMLElement | null): { seq: string; offset: number } | undefined {
    if (!node) return undefined;
    const paneTop = node.getBoundingClientRect().top;
    let best: { seq: string; offset: number } | undefined;
    for (const row of node.querySelectorAll<HTMLElement>('li[data-self="true"][data-event-id]')) {
        const offset = row.getBoundingClientRect().top - paneTop;
        const seq = row.dataset.eventId;
        if (!seq) continue;
        // The first row at or below the top edge wins; otherwise the last one above it.
        if (offset >= 0) return { seq, offset };
        best = { seq, offset };
    }
    return best;
}

/**
 * The floating "stop the current turn" control, top-trailing over the timeline. Shown while
 * the durable run-state says a turn is running; a tap sends the bridge's `!esc` interrupt —
 * exactly what typing `!esc` in the composer sends — without touching the draft. The send
 * lands in the timeline as an ordinary own-message, so that echo is the feedback; a second
 * tap while the first is still being queued is dropped rather than sending `!esc` twice.
 * Mounted keyed by conversation, so the linger after a turn and the in-flight latch both
 * belong to one conversation and never carry over to another.
 */
function StopTurnButton({
    client,
    conversationId,
    running,
}: {
    client: MatronJournalClient;
    conversationId: string;
    running: boolean;
}): React.ReactElement | null {
    const visible = useMinDisplayDuration(running);
    const sending = useRef(false);
    const chatsSkin = useContext(ChatsLookContext);
    if (!visible) return null;
    return (
        <button
            className="mj_StopTurn"
            type="button"
            aria-label="Stop the current turn"
            title="Stop the current turn — sends !esc"
            onClick={() => {
                if (sending.current) return;
                sending.current = true;
                void client
                    .sendMessage("!esc", conversationId)
                    .catch((error) => console.warn("Stop command failed to send:", error))
                    .finally(() => {
                        sending.current = false;
                    });
            }}
        >
            {chatsSkin ? <chatsSkin.StopGlyph /> : <StopIcon />}
        </button>
    );
}

const MIN_DISPLAY_MS = 500;

/**
 * Holds a brief `active` flag true for MIN_DISPLAY_MS after it last was, so a short turn
 * doesn't flash the control on and off.
 */
function useMinDisplayDuration(active: boolean): boolean {
    const [held, setHeld] = useState(active);
    useEffect(() => {
        if (active) {
            setHeld(true);
            return;
        }
        const timer = setTimeout(() => setHeld(false), MIN_DISPLAY_MS);
        return () => clearTimeout(timer);
    }, [active]);
    return active || held;
}

type TimelineRow =
    | { key: string; kind: "divider"; timestamp: number }
    | {
          key: string;
          kind: "event";
          event: JournalEvent;
          continuation: boolean;
          lastInSection: boolean;
          mediaEvents?: JournalEvent[];
      }
    | { key: string; kind: "pending"; message: ClientState["pendingMessages"][number] }
    // Show the work OFF: one agent tile per operator turn, and a bridge notice as a one-line row.
    | { key: string; kind: "turn"; turn: Turn; header?: JournalEvent | null }
    | { key: string; kind: "notice"; event: JournalEvent }
    | { key: string; kind: "quietFold"; events: JournalEvent[] }
    | { key: string; kind: "systemGroup"; events: JournalEvent[]; live?: JournalEvent; failed: number; ts: number }
    // Developer view: a helper's card, after the event it started at.
    | { key: string; kind: "helper"; child: Conversation };

/** Height assumed for a row that hasn't been on screen yet. */
function estimateTimelineRow(key: string): number {
    return key.includes(":d-") ? 40 : 96;
}

function isAnchorableTimelineRow(key: string): boolean {
    return !key.includes(":d-");
}

/** Scrolling up to within this many screens of the oldest loaded message loads the page before it. */
const AUTO_LOAD_HISTORY_SCREENS = 2;
/** How long after the reader's last wheel, touch, key or pointer input a scroll still counts as theirs. */
const SCROLL_INPUT_MS = 2000;

/** Where the reader left each conversation, for this signed-in client; at the bottom when absent. */
const readingPlaces = new WeakMap<MatronJournalClient, Map<string, ListPlace>>();
function placesFor(client: MatronJournalClient): Map<string, ListPlace> {
    let places = readingPlaces.get(client);
    if (!places) {
        places = new Map();
        readingPlaces.set(client, places);
    }
    return places;
}

function timelineDayDivider(conversation: string, timestamp: number): TimelineRow {
    const day = new Date(timestamp);
    return {
        key: `${conversation}:d-${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`,
        kind: "divider",
        timestamp,
    };
}

function Timeline({
    client,
    state,
    isReadOnly = false,
    people,
}: {
    client: MatronJournalClient;
    state: ClientState;
    isReadOnly?: boolean;
    people?: import("./people-chat").PeopleTimeline;
}): React.ReactElement {
    const chatsSkin = useContext(ChatsLookContext);
    // Search results are durable until the bar closes, including rows mounted later by windowing.
    // Old-look jumps retain their existing transient flash.
    const search =
        chatsSkin && state.chatSearch?.conversationId === state.selectedConversationId ? state.chatSearch : undefined;
    const findMatches = useMemo(
        () =>
            search
                ? new Map<number, FindMatch>(
                      search.matchSeqs.map((seq, index) => [seq, index === search.index ? "current" : "other"]),
                  )
                : undefined,
        [search],
    );
    // The new look names a streaming reply as its agent's last message was named, so the name
    // does not change when the reply lands; "agent" before the agent has written anything.
    const coordinatorStream = !!state.coordinatorConvoId && state.selectedConversationId === state.coordinatorConvoId;
    const streamName = useMemo(
        () => (coordinatorStream && chatsSkin ? "Coordinator" : (chatsSkin?.streamAgentName(state.events) ?? "agent")),
        [coordinatorStream, chatsSkin, state.events],
    );
    const scrollRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLOListElement>(null);
    const pendingScrollFrame = useRef<number | undefined>(undefined);
    const selectedConversationId = useRef(state.selectedConversationId);
    // Opening a conversation goes to its bottom, or back to where the reader left it (see below).
    const [isFollowingTail, setFollowingTail] = useState(
        () => !(state.selectedConversationId && placesFor(client).has(state.selectedConversationId)),
    );
    // The new look releases the tail on input, before the browser delivers its scroll event.
    // A stream commit or resize observer in that interval must see the same decision.
    const followingTail = useRef(isFollowingTail);
    const setFollow = useCallback(
        (follow: boolean): void => {
            if (chatsSkin) {
                if (followingTail.current === follow) return;
                followingTail.current = follow;
            }
            setFollowingTail(follow);
        },
        [chatsSkin],
    );
    const canFollowTail = useCallback(() => followingTail.current, []);
    const [sourceEvent, setSourceEvent] = useState<JournalEvent>();
    const displayMode = useDisplayMode(client);
    const showTheWork = showsTheWork(displayMode);
    const turnsRef = useRef<Turn[]>([]);
    // Show the work toggled: re-render instantly, keeping the operator message nearest the top
    // where it was (GENERATIVE-SYSTEM §7). Captured during render, while the DOM still shows the
    // previous rendering; restored in the layout effect below.
    const shownWorkRef = useRef(showTheWork);
    const toggleAnchorRef = useRef<{ seq: string; offset: number } | undefined>(undefined);
    if (shownWorkRef.current !== showTheWork) {
        shownWorkRef.current = showTheWork;
        toggleAnchorRef.current = operatorAnchor(scrollRef.current);
    }
    const menu = useRowContextMenu<JournalEvent>();
    const sourceOpenerRef = useRef<HTMLElement | null>(null);
    // Media viewer: the corpus is every image/file event in this conversation;
    // openViewer is threaded to AuthenticatedMedia via MediaViewerContext.
    const mediaCorpus = useMemo<MediaItem[]>(
        () => buildMediaCorpus(state.events, !!chatsSkin),
        [state.events, chatsSkin],
    );
    const { value: mediaViewerValue, viewer, close: closeViewer } = useMediaViewerState(client, mediaCorpus);
    selectedConversationId.current = state.selectedConversationId;

    useEffect(() => {
        menu.close();
        menu.clearSelection();
        setSourceEvent(undefined);
        closeViewer();
    }, [state.selectedConversationId]); // eslint-disable-line react-hooks/exhaustive-deps

    const historyScrollAnchor = useRef<
        | {
              conversationId?: string;
              scrollHeight: number;
              scrollTop: number;
              oldestSeq?: number;
          }
        | undefined
    >(undefined);
    const historyScrollRestored = useRef(false);
    // A voice note's words show in its own bubble; the bridge's copy of them is not drawn on its own.
    // Refolded when a transcript lookup answers: the journal's words fix a pairing made by order.
    const voiceLookups = client.voiceNoteLookups;
    const voiceLookupsVersion = useSyncExternalStore(voiceLookups.subscribe, voiceLookups.version);
    const {
        visibleEvents: unfoldedEvents,
        voiceNotes,
        answeredPromptReplies,
        spawnOutcomes,
        itemCards,
        agentChatResolutions,
        coordinatorDecisions,
    } = useMemo(() => foldTranscript(state.events, voiceLookups), [state.events, voiceLookups, voiceLookupsVersion]);
    const [allCoordinatorEvents, setAllCoordinatorEvents] = useCoordinatorEvents(client);
    // Side labels distinguish another person's messages from those of our own agents.
    const roomWithPerson = useMemo(() => state.events.some((event) => isPersonSender(event.sender)), [state.events]);
    const selected = client.selectedConversation();
    const room = roomWithPerson || !!(selected && (selected.participants || isRoomConversation(selected)));
    const quietCoordinator =
        !!chatsSkin &&
        !!state.coordinatorConvoId &&
        state.selectedConversationId === state.coordinatorConvoId &&
        !allCoordinatorEvents;
    // Quiet: answers only. Needs the new Chats look, which owns the system lines. The Coordinator's
    // own Everything switch shows everything, as in the other modes.
    const quietMode =
        displayMode === "quiet" &&
        !!chatsSkin &&
        !(allCoordinatorEvents && state.selectedConversationId === state.coordinatorConvoId);
    const batchQuiet = quietMode && !room && !people;
    const quietNumbers = useMemo(() => {
        const numbers = batchQuiet && chatsSkin ? chatsSkin.quietItemNumbers(unfoldedEvents, itemCards) : [];
        if (state.docsShareEnabled) {
            for (const event of unfoldedEvents) {
                if (event.type !== "item" || itemCards.hidden.has(event.seq)) continue;
                const payload = itemCards.restated.get(event.seq) ?? event.payload;
                if (payload.consent === DOC_SHARE_ASK && payload.awaiting === "user")
                    numbers.push(asNumber(payload.num));
            }
        }
        return numbers;
    }, [batchQuiet, chatsSkin, unfoldedEvents, itemCards, state.docsShareEnabled]);
    const cardDetails = useCardDetails(client, quietNumbers);
    const transcript = useMemo(() => {
        if (people) return state.events.filter(people.visible);
        const kept = unfoldedEvents.some(isUnseenNudge)
            ? unfoldedEvents.filter((event) => !isUnseenNudge(event))
            : unfoldedEvents;
        const shown = chatsSkin?.quietTranscript(kept) ?? kept;
        // Quiet: an automatically approved spawn is its card alone. Display only; decides nothing.
        const cut =
            quietMode && chatsSkin
                ? chatsSkin.quietCuts(
                      chatsSkin.quietSpawnNoise(shown, state.events, !batchQuiet),
                      itemCards,
                      state.events,
                      batchQuiet ? cardDetails.items : undefined,
                      room,
                  )
                : shown;
        if (!quietMode || !chatsSkin || (!batchQuiet && !quietCoordinator)) return cut;
        const approved = chatsSkin.collapseApproved(
            cut,
            {
                spawnOutcomes,
                agentChatResolutions,
                coordinatorDecisions,
                childStatusOf: (id) => {
                    const child = state.conversations.find((c) => c.id === id);
                    return child ? subagentStatus(child) : undefined;
                },
            },
            batchQuiet,
        );
        const permissions = batchQuiet ? chatsSkin.finishedPermissions(approved, answeredPromptReplies) : approved;
        const reminders = chatsSkin.finishedReminders(permissions, state.events, answeredPromptReplies);
        return batchQuiet
            ? chatsSkin.collapseItemReplies(reminders, state.events, itemCards, cardDetails.items)
            : reminders;
    }, [
        people,
        unfoldedEvents,
        chatsSkin,
        quietMode,
        quietCoordinator,
        batchQuiet,
        room,
        cardDetails,
        state.events,
        state.conversations,
        itemCards,
        answeredPromptReplies,
        spawnOutcomes,
        agentChatResolutions,
        coordinatorDecisions,
    ]);
    const username = state.session?.username;
    const quietPlan = useMemo(
        () =>
            quietCoordinator
                ? chatsSkin.coordinatorQuiet(
                      transcript,
                      username,
                      batchQuiet,
                      state.events,
                      answeredPromptReplies,
                      state.conversations,
                  )
                : batchQuiet
                  ? chatsSkin.chatQuiet(transcript, state.events, answeredPromptReplies, username)
                  : undefined,
        [
            quietCoordinator,
            batchQuiet,
            chatsSkin,
            transcript,
            username,
            state.events,
            answeredPromptReplies,
            state.conversations,
        ],
    );
    const visibleEvents = quietPlan?.events ?? transcript;
    const timeline = useMemo(
        () =>
            [
                ...visibleEvents.map((event) => ({
                    kind: "event" as const,
                    timestamp: event.ts,
                    event,
                })),
                ...state.pendingMessages.map((message) => ({
                    kind: "pending" as const,
                    timestamp: message.createdAt,
                    message,
                })),
            ].sort((left, right) => left.timestamp - right.timestamp),
        [visibleEvents, state.pendingMessages],
    );
    // One entry per element in the list: a day divider before the first row of each calendar day,
    // then the row. Windowing mounts a slice of these.
    const zone = useContext(DeviceZone);
    const eventRows = useMemo(() => {
        const conversation = state.selectedConversationId ?? "";
        const out: TimelineRow[] = [];
        timeline.forEach((item, index) => {
            const previous = timeline[index - 1];
            const fold = item.kind === "event" && people?.folds(item.event);
            const last = out.at(-1);
            const newDay = !previous || !sameCalendarDay(item.timestamp, previous.timestamp);
            if (fold && !newDay && last?.kind === "quietFold") {
                last.events.push(item.event);
                return;
            }
            if (newDay) {
                // Keyed by the day, not by its first row, so the key survives older rows of the same
                // day arriving with "Load earlier messages".
                out.push(timelineDayDivider(conversation, item.timestamp));
            }
            if (item.kind === "event") {
                if (fold) {
                    out.push({ key: `${conversation}:e-${item.event.seq}`, kind: "quietFold", events: [item.event] });
                    return;
                }
                const next = timeline[index + 1];
                out.push({
                    key: `${conversation}:e-${item.event.seq}`,
                    kind: "event",
                    event: item.event,
                    continuation: previous?.kind === "event" && sameSection(previous.event, item.event) && !newDay,
                    lastInSection: next?.kind !== "event" || !sameSection(item.event, next.event),
                });
            } else {
                out.push({ key: `${conversation}:m-${item.message.localId}`, kind: "pending", message: item.message });
            }
        });
        return out;
    }, [timeline, state.selectedConversationId, zone, people]);
    const queueEvents = state.events;
    const sessionRunning = !people && client.selectedConversation()?.session_state === "running";
    // Inside a helper's own thread the turn's steps read as headlines (AgentTurnRow).
    const selectedForHeadlines = client.selectedConversation();
    const helperWorker =
        selectedForHeadlines && isSubChat(selectedForHeadlines) ? workerKind(selectedForHeadlines) : undefined;
    const helperThread = useMemo(() => (helperWorker === undefined ? null : { worker: helperWorker }), [helperWorker]);
    const sessionState = client.selectedConversation()?.session_state;

    // ---- v6: "Show the work" OFF — one agent tile per operator turn with an Under-the-hood card.
    const turns = useMemo(
        () =>
            showTheWork || people
                ? []
                : assembleTurns(
                      visibleEvents,
                      chatsSkin && ((event) => chatsSkin.quietSystemEvent(event, batchQuiet)),
                      chatsSkin?.mediaMessage,
                      quietPlan && ((event) => quietPlan.folded.has(event.seq)),
                      batchQuiet,
                  ),
        [showTheWork, visibleEvents, chatsSkin, quietPlan, batchQuiet, people],
    );
    turnsRef.current = turns;
    // Helpers (subagents, Codex runs) this conversation started: one card each, anchored to the
    // turn — or, with Developer view on, the event — they were started in.
    const helperChildren = useMemo(
        () => childrenOf(state.conversations, state.selectedConversationId),
        [state.conversations, state.selectedConversationId],
    );
    const turnHelpers = useMemo(
        () =>
            showTheWork
                ? new Map<string, Conversation[]>()
                : helpersByTurn(turns, helperChildren, state.hasOlderHistory),
        [showTheWork, turns, helperChildren, state.hasOlderHistory],
    );
    const eventHelpers = useMemo(() => {
        const map = new Map<number, Conversation[]>();
        if (!showTheWork || visibleEvents.length === 0) return map;
        for (const child of helperChildren) {
            let anchor: JournalEvent | undefined;
            for (const event of visibleEvents) if (event.ts <= child.created_at) anchor = event;
            if (!anchor) {
                if (state.hasOlderHistory) continue;
                anchor = visibleEvents[0];
            }
            map.set(anchor.seq, [...(map.get(anchor.seq) ?? []), child]);
        }
        return map;
    }, [showTheWork, visibleEvents, helperChildren, state.hasOlderHistory]);
    // Quiet keeps failures and tracker replies that were left out of the background disclosure.
    const quietHidden = useCallback(
        (event: JournalEvent) =>
            !!chatsSkin &&
            (!batchQuiet ||
                (event.payload.awaiting !== "user" &&
                    event.payload.quietHousekeeping !== true &&
                    event.payload.quietStandalone !== true &&
                    !(event.type === "item" && event.payload.action === "commented"))) &&
            chatsSkin.quietSystemEvent(event, batchQuiet) &&
            !chatsSkin.quietNoticeFailure(event),
        [chatsSkin, batchQuiet],
    );
    const lastTurn = liveTurnOf(turns);
    // Inside a helper's thread the newest turns open with their work in view; older ones keep
    // the compact list, which bounds the DOM on a long thread (EXPANDED_HELPER_TURNS).
    const expandedHelperTurns = useMemo(
        () =>
            new Set(
                helperThread
                    ? turns
                          .filter((turn) => stepsOf(turn.items).length > 0)
                          .slice(-EXPANDED_HELPER_TURNS)
                          .map((turn) => turn.key)
                    : [],
            ),
        [helperThread, turns],
    );
    // First-seen time of each live step, so the elapsed counter and slow state survive re-renders.
    const liveSeenRef = useRef(new Map<string, number>());
    const liveStreams = useMemo(
        () => (sessionRunning ? Object.values(state.toolStreams) : []),
        [sessionRunning, state.toolStreams],
    );
    const activityDetail = sessionRunning && state.activity?.state === "tool" ? state.activity.detail || "" : "";
    // The running step, stable across stream chunks (keyed on the stream, not its content).
    const lastStream = liveStreams.at(-1);
    const streamKey = lastStream
        ? `${lastStream.messageRef}\u0000${lastStream.command ?? ""}\u0000${lastStream.tool ?? ""}`
        : "";
    const streamStep = useMemo((): Step | null => {
        if (!streamKey) return null;
        const [messageRef, command, tool] = streamKey.split("\u0000");
        return {
            kind: "step",
            id: `live-${messageRef}`,
            tool: tool && tool !== "Bash" && !command ? tool : "Bash",
            input: { command: command || tool },
            status: "running",
        };
    }, [streamKey]);
    const activityRunning = useMemo(
        () => (activityDetail ? activityStep(activityDetail, "live-activity") : null),
        [activityDetail],
    );
    const lastTurnLive = useMemo((): TurnLive => {
        if (!lastTurn) return { mode: "done" };
        const lastStep = stepsOf(lastTurn.items).at(-1);
        const waiting =
            (sessionState === "running" || sessionState === "waiting") &&
            lastTurn.breaks.some((event) => isUnansweredAsk(event, answeredPromptReplies, spawnOutcomes));
        if (waiting) return { mode: "waiting" };
        if (!sessionRunning) return { mode: lastStep?.status === "stopped" ? "stopped" : "done" };
        const seen = liveSeenRef.current;
        // Only the step running NOW keeps a clock: a repeat of the same command later starts fresh.
        const since = (key: string): number => {
            for (const known of [...seen.keys()]) if (known !== key) seen.delete(known);
            const known = seen.get(key);
            if (known !== undefined) return known;
            const now = Date.now();
            seen.set(key, now);
            return now;
        };
        if (streamStep) {
            return { mode: "running", running: streamStep, runningSince: since(`stream:${streamStep.id}`) };
        }
        if (activityRunning) {
            return { mode: "running", running: activityRunning, runningSince: since(`activity:${activityDetail}`) };
        }
        seen.clear();
        const thinking =
            state.activity?.state === "thinking" && state.activity.detail
                ? narrationLiveLine(state.activity.detail)
                : undefined;
        return { mode: "running", liveText: thinking ?? "Thinking…" };
    }, [
        lastTurn,
        sessionState,
        sessionRunning,
        state.activity,
        streamStep,
        activityRunning,
        activityDetail,
        answeredPromptReplies,
        spawnOutcomes,
    ]);
    const turnRows = useMemo(() => {
        const live = lastTurnLive.mode === "running" && Boolean(lastTurnLive.running);
        return chatsSkin?.systemThreadRows(turns, live) ?? threadRows(turns, { liveLastTurn: live });
    }, [turns, lastTurnLive, chatsSkin]);
    // Forget first-seen stamps once nothing is running, so a later step starts its own clock.
    useEffect(() => {
        if (!sessionRunning) liveSeenRef.current.clear();
    }, [sessionRunning]);
    // With Show the work OFF the card's live line replaces the typing indicator — except while
    // the turn has no card yet (the agent is thinking before its first step).
    const lastTurnHasCard =
        lastTurn !== undefined && (stepsOf(lastTurn.items).length > 0 || Boolean(lastTurnLive.running));
    const showActivityIndicator = showTheWork || !lastTurnHasCard;
    // With Show the work OFF the list is one row per operator turn (plus notices and
    // pending sends) in place of one row per event; the windowing below treats both the same.
    const unfoldedRows = useMemo((): TimelineRow[] => {
        const conversation = state.selectedConversationId ?? "";
        const out: TimelineRow[] = [];
        if (people) return eventRows;
        if (showTheWork) {
            if (eventHelpers.size === 0) return eventRows;
            for (const row of eventRows) {
                out.push(row);
                if (row.kind !== "event") continue;
                for (const child of eventHelpers.get(row.event.seq) ?? []) {
                    out.push({ key: `${conversation}:h-${child.id}`, kind: "helper", child });
                }
            }
            return out;
        }
        let lastTs: number | undefined;
        const divide = (timestamp: number): void => {
            if (lastTs === undefined || !sameCalendarDay(timestamp, lastTs)) {
                out.push(timelineDayDivider(conversation, timestamp));
            }
        };
        const sameSenderAs = (candidate: ThreadRow | undefined, row: ThreadRow): boolean =>
            candidate?.kind === "operator" && row.kind === "operator" && candidate.event.sender === row.event.sender;
        turnRows.forEach((row, index) => {
            // Quiet leaves a row out before its day divider, so no divider is left with nothing under it.
            if (
                quietMode &&
                (row.kind === "turn"
                    ? !helperThread && quietTurnEmpty(row.turn)
                    : !quietPlan?.folded.has(row.event.seq) && quietHidden(row.event))
            )
                return;
            const ts = row.kind === "turn" ? (row.turn.events[0]?.ts ?? row.turn.startTs) : row.event.ts;
            divide(ts);
            const previous = turnRows[index - 1];
            const next = turnRows[index + 1];
            const newDay = lastTs === undefined || !sameCalendarDay(ts, lastTs);
            if (row.kind === "turn") {
                out.push({ key: `${conversation}:t-${row.turn.key}`, kind: "turn", turn: row.turn });
                lastTs = row.turn.events.at(-1)?.ts ?? row.turn.endTs;
                return;
            }
            lastTs = row.event.ts;
            if (row.kind === "notice" && !chatsSkin) {
                out.push({ key: `${conversation}:e-${row.event.seq}`, kind: "notice", event: row.event });
                return;
            }
            out.push({
                key: `${conversation}:e-${row.event.seq}`,
                kind: "event",
                event: row.event,
                continuation: sameSenderAs(previous, row) && !newDay,
                lastInSection: !sameSenderAs(next, row),
            });
        });
        for (const row of eventRows) {
            if (row.kind !== "pending") continue;
            divide(row.message.createdAt);
            lastTs = row.message.createdAt;
            out.push(row);
        }
        return out;
    }, [
        people,
        showTheWork,
        eventRows,
        turnRows,
        eventHelpers,
        state.selectedConversationId,
        chatsSkin,
        quietMode,
        quietHidden,
        quietPlan,
        helperThread,
    ]);
    const displayRows = useMemo(() => {
        if (people) return unfoldedRows;
        const rows = quietPlan
            ? unfoldedRows.map((row): TimelineRow => {
                  const events = row.kind === "event" ? quietPlan.folded.get(row.event.seq) : undefined;
                  return events ? { key: `${row.key}:fold`, kind: "quietFold", events } : row;
              })
            : unfoldedRows;
        return (
            chatsSkin?.groupTimelineRows(rows, visibleEvents, state.events, client, sessionRunning, batchQuiet) ?? rows
        );
    }, [chatsSkin, unfoldedRows, quietPlan, visibleEvents, state.events, client, sessionRunning, batchQuiet, people]);
    const latestAgentReply = useMemo(() => {
        if (!chatsSkin) return undefined;
        const eligible = (event: JournalEvent) => agentSender(event) && messageActionBody(chatsSkin, event, batchQuiet);
        // Work from the whole displayed transcript, including rows outside the window.
        for (let index = displayRows.length - 1; index >= 0; index--) {
            const row = displayRows[index];
            if (row.kind === "event" && eligible(row.event)) return row.event.seq;
            if (row.kind === "turn") {
                for (let answer = row.turn.answer.length - 1; answer >= 0; answer--) {
                    const event = row.turn.answer[answer];
                    if (eligible(event)) return event.seq;
                }
            }
        }
        return undefined;
    }, [displayRows, chatsSkin, batchQuiet]);
    const rowKeys = useMemo(() => displayRows.map((row) => row.key), [displayRows]);
    const cancelPendingScrollFrame = useCallback((): void => {
        if (pendingScrollFrame.current === undefined) return;
        cancelAnimationFrame(pendingScrollFrame.current);
        pendingScrollFrame.current = undefined;
    }, []);
    const lastScrollTop = useRef(0);
    const lastScrollHeight = useRef(0);
    const lastClientHeight = useRef(0);
    // When the reader last did something that scrolls the transcript (a wheel, a touch, a key, the
    // scrollbar); scrolling within SCROLL_INPUT_MS of it, momentum included, is theirs.
    const lastScrollInput = useRef(-Infinity);
    const scrollingDown = useRef(false);
    const isScrollingDown = useCallback(
        () => scrollingDown.current && performance.now() - lastScrollInput.current < SCROLL_INPUT_MS,
        [],
    );
    // Opening/settling is not a reader scroll. Keep the initial tail authoritative until
    // input (or an explicit move away from a settled tail) rather than following transient
    // geometry from the browser's programmatic scroll events.
    const readerScrolled = useRef(false);
    const focusRun = useRef(0);
    const scrollToBottom = useCallback((): void => {
        // A send or explicit jump supersedes any outstanding message reveal.
        focusRun.current += 1;
        readerScrolled.current = false;
        lastScrollInput.current = -Infinity;
        scrollingDown.current = false;
        const node = scrollRef.current;
        if (!node) return;
        node.scrollTop = node.scrollHeight;
        lastScrollTop.current = node.scrollTop;
        lastScrollHeight.current = node.scrollHeight;
        lastClientHeight.current = node.clientHeight;
    }, []);
    useEffect(() => {
        const node = scrollRef.current;
        if (!node) return;
        const mark =
            chatsSkin?.readerInput(node, lastScrollInput, readerScrolled, scrollingDown, setFollow) ??
            (() => {
                lastScrollInput.current = performance.now();
            });
        const inputs = ["wheel", "touchmove", "keydown", "pointerdown"];
        if (chatsSkin) inputs.push("touchstart");
        // An explicitly opened item keeps the reading position rather than pinning to a
        // newly wrapped tail when its panel makes the chat lane narrower.
        const pauseFollow = (): void => {
            readerScrolled.current = true;
            setFollow(false);
        };
        node.addEventListener("item-preview", pauseFollow);
        for (const type of inputs) node.addEventListener(type, mark, { passive: true });
        return () => {
            for (const type of inputs) node.removeEventListener(type, mark);
            node.removeEventListener("item-preview", pauseFollow);
        };
    }, [chatsSkin, setFollow]);
    // A remembered place waiting for its conversation's rows to arrive (see the restore below).
    const pendingPlace = useRef<{ conversationId: string; place: ListPlace } | undefined>(undefined);
    const onScroll = (): void => {
        const node = scrollRef.current;
        if (!node) return;
        if (!chatsSkin) windowed.onScroll();
        const top = node.scrollTop;
        const height = node.scrollHeight;
        // Scrolling up towards the oldest loaded message fetches the page before it, so the reader
        // never has to stop at the "Load earlier messages" button. Only the reader's own scrolling
        // counts: the app moves scrollTop too (restoring a place, keeping the anchor, jumping), and
        // so does the browser when the content changes height (switching conversation, rows
        // arriving).
        const movedUp = top < lastScrollTop.current && height === lastScrollHeight.current;
        const scrolledUp = movedUp && performance.now() - lastScrollInput.current < SCROLL_INPUT_MS;
        if (chatsSkin && !pendingPlace.current) {
            if (
                chatsSkin.followReaderScroll(
                    node,
                    movedUp,
                    followingTail,
                    readerScrolled,
                    lastClientHeight,
                    lastScrollTop,
                    lastScrollHeight,
                    setFollow,
                )
            ) {
                cancelPendingScrollFrame();
                if (state.selectedConversationId) placesFor(client).delete(state.selectedConversationId);
                return;
            }
        }
        if (chatsSkin) windowed.onScroll();
        lastScrollTop.current = top;
        lastScrollHeight.current = height;
        if (
            scrolledUp &&
            state.events[0]?.convo_id === state.selectedConversationId &&
            node.scrollTop < node.clientHeight * AUTO_LOAD_HISTORY_SCREENS &&
            state.hasOlderHistory &&
            !state.loadingHistory &&
            !pendingPlace.current
        ) {
            loadEarlierMessages();
        }
        cancelPendingScrollFrame();
        const queuedConversationId = state.selectedConversationId;
        pendingScrollFrame.current = requestAnimationFrame(() => {
            pendingScrollFrame.current = undefined;
            // While a remembered place is still being restored, the scroll is ours, not the reader's.
            if (selectedConversationId.current !== queuedConversationId || pendingPlace.current) return;
            const nearBottom = chatsSkin
                ? followingTail.current
                : isNearBottom(node.scrollTop, node.scrollHeight, node.clientHeight);
            if (!chatsSkin) setFollow(nearBottom);
            // Remember where the reader is in this conversation, for when they come back to it.
            if (!queuedConversationId) return;
            const place = nearBottom ? null : windowed.place();
            if (place) placesFor(client).set(queuedConversationId, place);
            else placesFor(client).delete(queuedConversationId);
        });
    };

    // The message bar growing or shrinking (a new line in the field, a tray, a voice note) changes
    // how tall the timeline is. A reader at the bottom stays at the bottom in that same frame:
    // re-pinned before the browser paints, so the list never shows the step and then jumps back.
    if (!chatsSkin) followingTail.current = isFollowingTail;
    useLayoutEffect(() => {
        const node = scrollRef.current;
        if (!node || typeof ResizeObserver === "undefined") return;
        let height = node.clientHeight;
        const observer = new ResizeObserver(() => {
            const { clientHeight, scrollHeight, scrollTop } = node;
            if (clientHeight === height) return;
            // WebKit can resize the timeline before delivering its scroll event at the tail.
            const wasAtTail = chatsSkin && isNearBottom(scrollTop, scrollHeight, height, 1);
            height = clientHeight;
            if (
                (followingTail.current || wasAtTail) &&
                (!chatsSkin || !isNearBottom(scrollTop, scrollHeight, height, 1))
            )
                node.scrollTop = scrollHeight;
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, [chatsSkin]);

    // Opening a conversation goes to its bottom, or back to where the reader left it.
    useLayoutEffect(() => {
        const id = state.selectedConversationId;
        readerScrolled.current = false;
        if (chatsSkin) lastScrollInput.current = -Infinity;
        setFollow(!(id && placesFor(client).has(id)));
    }, [client, state.selectedConversationId]);

    useEffect(() => cancelPendingScrollFrame, [state.selectedConversationId, cancelPendingScrollFrame]);

    // A send goes to the bottom. Only a new send: on mount the timeline opens at the bottom anyway,
    // or at the remembered place.
    // A send from further up keeps the reader's place instead (see stay-reading.ts).
    const seenSendTick = useRef(state.sendTick);
    // Set by a send from a scrolled-up place. The new look also clears it after four seconds.
    const [staySent, setStaySent] = useState<SendPoint | null>(null);
    const latestState = useRef(state);
    latestState.current = state;
    // A send that fails takes the pill away: a pending message, or a file of a tray send, newly failed.
    const failed = useMemo(
        () => failedSends(state.pendingMessages, state.composerAttachments[state.selectedConversationId ?? ""]),
        [state.pendingMessages, state.composerAttachments, state.selectedConversationId],
    );
    const lastFailed = useRef(failed);
    useEffect(() => {
        if (newlyFailed(lastFailed.current, failed)) setStaySent(null);
        lastFailed.current = failed;
    }, [failed]);
    // With nothing to scroll the reader is at the bottom, whatever the last scroll said: a window
    // grown taller, or rows gone, leaves no scroll event behind. Not while a conversation is still
    // opening: its rows not here yet, or its remembered place not yet put back.
    const followIfNoOverflow = useCallback((): void => {
        const node = scrollRef.current;
        const { selectedConversationId: id, events } = latestState.current;
        if (!node || node.scrollHeight > node.clientHeight || followingTail.current) return;
        if (pendingPlace.current || restoringFor.current !== id || events[0]?.convo_id !== id) return;
        setFollow(true);
    }, []);
    useLayoutEffect(() => {
        followIfNoOverflow();
    }, [visibleEvents, state.pendingMessages.length, isFollowingTail, followIfNoOverflow]);
    useEffect(() => {
        const node = scrollRef.current;
        if (!node || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(() => followIfNoOverflow());
        observer.observe(node);
        if (listRef.current) observer.observe(listRef.current);
        return () => observer.disconnect();
    }, [followIfNoOverflow]);
    useEffect(() => {
        if (isFollowingTail) setStaySent(null);
    }, [isFollowingTail]);
    useEffect(() => setStaySent(null), [state.selectedConversationId]);
    useEffect(() => {
        if (!chatsSkin || !staySent) return;
        const timer = window.setTimeout(() => setStaySent((current) => (current === staySent ? null : current)), 4000);
        return () => window.clearTimeout(timer);
    }, [chatsSkin, staySent]);
    const followSend = useCallback(() => {
        if (seenSendTick.current === state.sendTick) return;
        seenSendTick.current = state.sendTick;
        // Read the place now: the scroll handler's follow state lags a frame behind the reader.
        const node = scrollRef.current;
        if (node && !isNearBottom(node.scrollTop, node.scrollHeight, node.clientHeight)) {
            setStaySent({ afterSeq: state.sendAfterSeq, tick: state.sendTick });
            return;
        }
        cancelPendingScrollFrame();
        historyScrollAnchor.current = undefined;
        historyScrollRestored.current = false;
        pendingPlace.current = undefined;
        setFollow(true);
        scrollToBottom();
    }, [state.sendTick, state.sendAfterSeq, cancelPendingScrollFrame, scrollToBottom, setFollow]);
    useLayoutEffect(() => {
        if (chatsSkin) followSend();
    }, [chatsSkin, followSend]);
    useEffect(() => {
        if (!chatsSkin) followSend();
    }, [chatsSkin, followSend]);

    useLayoutEffect(() => {
        const node = scrollRef.current;
        if (!node) return;

        const anchor = historyScrollAnchor.current;
        if (anchor) {
            if (anchor.conversationId !== state.selectedConversationId) {
                historyScrollAnchor.current = undefined;
                historyScrollRestored.current = false;
                node.scrollTop = node.scrollHeight;
                return;
            }
            const oldestSeq = visibleEvents[0]?.seq;
            const historyPrepended =
                oldestSeq !== undefined && (anchor.oldestSeq === undefined || oldestSeq < anchor.oldestSeq);
            if (historyPrepended || !state.loadingHistory) {
                node.scrollTop = anchor.scrollTop + node.scrollHeight - anchor.scrollHeight;
                historyScrollAnchor.current = undefined;
                historyScrollRestored.current = state.loadingHistory;
            }
            return;
        }

        if (historyScrollRestored.current) {
            if (!state.loadingHistory) historyScrollRestored.current = false;
            return;
        }

        if (!chatsSkin && isFollowingTail) node.scrollTop = node.scrollHeight;
        // Pin before the windowed list measures on open, without an extra frame or a
        // redundant scroll write. Once the reader interacts, only the windowed list
        // follows the tail (with its synchronous input guard).
        if (chatsSkin && !readerScrolled.current && followingTail.current) {
            const height = node.scrollHeight;
            if (!isNearBottom(node.scrollTop, height, node.clientHeight, 1)) node.scrollTop = height;
            lastScrollTop.current = node.scrollTop;
            lastScrollHeight.current = height;
            lastClientHeight.current = node.clientHeight;
        }
    }, [
        state.selectedConversationId,
        visibleEvents,
        state.pendingMessages.length,
        state.textStreams,
        state.toolStreams,
        state.loadingHistory,
        isFollowingTail,
        showTheWork,
        chatsSkin,
    ]);

    useLayoutEffect(() => {
        const anchor = toggleAnchorRef.current;
        toggleAnchorRef.current = undefined;
        const node = scrollRef.current;
        if (!anchor || !node || isFollowingTail) return;
        const row = node.querySelector<HTMLElement>(`[data-event-id="${anchor.seq}"]`);
        if (!row) return;
        node.scrollTop += row.getBoundingClientRect().top - node.getBoundingClientRect().top - anchor.offset;
    }, [showTheWork]); // eslint-disable-line react-hooks/exhaustive-deps

    // Declared after the scroll effects above, so it measures once they have placed the scroller.
    const windowed = useWindowedList({
        scrollRef,
        keys: rowKeys,
        estimate: estimateTimelineRow,
        followTail: isFollowingTail,
        canFollowTail: chatsSkin ? canFollowTail : undefined,
        isScrollingDown: chatsSkin ? isScrollingDown : undefined,
        anchorable: isAnchorableTimelineRow,
        resetKey: state.selectedConversationId,
    });

    // Put the reader back at the remembered place once the conversation's rows are here. If the
    // row isn't among them (its history is no longer stored), open at the bottom as usual.
    const restoringFor = useRef<string | undefined>(undefined);
    const { restorePlace } = windowed;
    useLayoutEffect(() => {
        const conversationId = state.selectedConversationId;
        if (restoringFor.current !== conversationId) {
            restoringFor.current = conversationId;
            const place = conversationId ? placesFor(client).get(conversationId) : undefined;
            pendingPlace.current = conversationId && place ? { conversationId, place } : undefined;
        }
        // Wait for the render that has stopped following the tail, or the hook pins to the bottom.
        const pending = pendingPlace.current;
        if (!pending || isFollowingTail || state.events[0]?.convo_id !== pending.conversationId) return;
        pendingPlace.current = undefined;
        if (restorePlace(pending.place)) {
            lastScrollTop.current = scrollRef.current?.scrollTop ?? 0;
            return;
        }
        placesFor(client).delete(pending.conversationId);
        setFollow(true);
    }, [client, state.selectedConversationId, state.events, rowKeys, restorePlace, isFollowingTail]);

    // Read state: report which rows were on screen. A layout effect, so a conversation switch
    // re-binds before any row of the new conversation can be counted under the old one. A
    // read-only subagent transcript reports nothing.
    const seenConversationId = isReadOnly ? undefined : state.selectedConversationId;
    useLayoutEffect(() => {
        const root = scrollRef.current;
        const list = listRef.current;
        if (!seenConversationId || !root || !list) return;
        return observeSeenRows({ tracker: client.seen, convoId: seenConversationId, root, list });
    }, [client, seenConversationId, chatsSkin]);

    // New messages are announced through a live region of their own. The list is not one: with
    // the transcript windowed, rows mount and unmount as the reader scrolls, and a live list would
    // read those out as if they had just arrived. Only a newer last event in the same conversation
    // counts, so opening a conversation and loading its history announce nothing.
    // A repeat of the same text would not change the region, so every other announcement ends in
    // a no-break space; a switch clears it.
    const [arrival, setArrival] = useState("");
    const lastEvent = useRef<{ conversationId: string; seq: number } | undefined>(undefined);
    useEffect(() => {
        const last = visibleEvents.at(-1);
        const previous = lastEvent.current;
        lastEvent.current = last && { conversationId: last.convo_id, seq: last.seq };
        if (!last || last.convo_id !== state.selectedConversationId || last.sender.startsWith("user:")) return;
        if (previous?.conversationId !== last.convo_id || last.seq <= previous.seq) return;
        const text = people
            ? people.announce(last)
            : `${displaySender(last.sender)}: ${eventSnippet(last.type, last.payload) || "new message"}`;
        if (!text) return;
        setArrival((current) => (current === text ? `${text}\u00a0` : text));
    }, [visibleEvents, state.selectedConversationId, people]);
    useLayoutEffect(() => setArrival(""), [state.selectedConversationId]);

    const loadEarlierMessages = (): void => {
        const node = scrollRef.current;
        // The new look's windowed list anchors the reader at the latest scroll position.
        // A snapshot from the start of the request can undo scrolling or a jump to latest
        // when the older page arrives.
        if (node && !chatsSkin) {
            historyScrollAnchor.current = {
                conversationId: state.selectedConversationId,
                scrollHeight: node.scrollHeight,
                scrollTop: node.scrollTop,
                oldestSeq: visibleEvents[0]?.seq,
            };
        }
        void client.loadOlderHistory();
    };

    // Jump to a message: once the client has loaded the history holding the target seq it hands
    // over `focusTarget`; scroll that row into view and flash it. Rows are found by their
    // data-event-id, so the memoised rows take no extra props. The row may not be mounted (the
    // transcript is windowed), so it is revealed first at its estimated position. Sizing rows for
    // real as they mount moves the target, so the position is re-checked each frame until it holds
    // still — and given up the moment the user scrolls themself.
    const focusHighlight = useRef<{ row: HTMLElement; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
    const focusTarget = state.focusTarget;
    const { reveal } = windowed;
    useLayoutEffect(() => {
        const node = scrollRef.current;
        if (!node || !focusTarget || focusTarget.conversationId !== state.selectedConversationId) return;
        const foldedRun = quietPlan?.folded.get(focusTarget.seq);
        if (quietCoordinator && foldedRun) {
            setAllCoordinatorEvents(true);
            return;
        }
        client.clearFocusTarget(focusTarget.token);
        // A hit on a bridge copy folded into a voice note lands on that note.
        const seq = foldedRun
            ? focusTarget.seq
            : landingSeq(
                  visibleEvents.map((event) => event.seq),
                  voiceNotes.copyNote.get(focusTarget.seq) ?? focusTarget.seq,
              );
        let index = seq === undefined ? -1 : rowKeys.indexOf(`${state.selectedConversationId}:e-${seq}`);
        if (index < 0)
            index = displayRows.findIndex((row) =>
                (row.kind === "systemGroup" || row.kind === "quietFold"
                    ? row.events
                    : row.kind === "event"
                      ? row.mediaEvents
                      : undefined
                )?.some((event) => event.seq === seq),
            );
        // Show the work OFF: a step or a narration line lives inside its turn's tile.
        const turnOfSeq =
            seq === undefined || index >= 0
                ? undefined
                : turnsRef.current.find((candidate) => candidate.events.some((event) => event.seq === seq));
        if (turnOfSeq) index = rowKeys.indexOf(`${state.selectedConversationId}:t-${turnOfSeq.key}`);
        if (index < 0) return;
        const rowFor = (): HTMLElement | null =>
            node.querySelector<HTMLElement>(`[data-event-id="${seq}"]`) ??
            (turnOfSeq ? node.querySelector<HTMLElement>(`li[data-turn="${turnOfSeq.key}"]`) : null);
        cancelPendingScrollFrame();
        historyScrollAnchor.current = undefined;
        historyScrollRestored.current = false;
        // A jump wins over a remembered place still waiting to be restored.
        pendingPlace.current = undefined;
        setFollow(false);
        if (!rowFor()) reveal(index);

        const flash = (row: HTMLElement): void => {
            const previous = focusHighlight.current;
            if (previous) {
                clearTimeout(previous.timer);
                previous.row.classList.remove("mj_EventTile_focused");
            }
            row.classList.add("mj_EventTile_focused");
            const timer = setTimeout(() => {
                row.classList.remove("mj_EventTile_focused");
                if (focusHighlight.current?.row === row) focusHighlight.current = undefined;
            }, FOCUS_HIGHLIGHT_MS);
            focusHighlight.current = { row, timer };
        };

        const run = ++focusRun.current;
        const stop = (): void => {
            if (focusRun.current === run) focusRun.current += 1;
        };
        const userScroll = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
        for (const type of userScroll) node.addEventListener(type, stop, { once: true, passive: true });
        let frames = 0;
        let still = 0;
        let flashed = false;
        const place = (): void => {
            const live = focusRun.current === run;
            const target = live ? rowFor() : null;
            if (target) {
                const group = target.closest<HTMLDetailsElement>(".mj_SystemGroup");
                if (group) group.open = true;
                target.querySelector<HTMLButtonElement>('.mj_QuietFoldEntry[aria-expanded="false"]')?.click();
                if (!flashed) {
                    if (findMatches?.get(focusTarget.seq) !== "current") flash(target);
                    flashed = true;
                }
                const top = focusScrollTop(node, target);
                if (Math.abs(node.scrollTop - top) > 1) {
                    node.scrollTop = top;
                    still = 0;
                } else {
                    still += 1;
                }
            }
            // Until the revealed row has mounted, keep waiting for it (within the frame budget).
            if (live && still < 3 && ++frames < 60) {
                requestAnimationFrame(place);
                return;
            }
            for (const type of userScroll) node.removeEventListener(type, stop);
        };
        place();
    }, [
        client,
        focusTarget,
        quietCoordinator,
        quietPlan,
        displayRows,
        state.selectedConversationId,
        visibleEvents,
        voiceNotes,
        rowKeys,
        reveal,
        cancelPendingScrollFrame,
        findMatches,
        setAllCoordinatorEvents,
    ]);
    useEffect(
        () => () => {
            focusRun.current += 1;
            if (focusHighlight.current) clearTimeout(focusHighlight.current.timer);
        },
        [],
    );

    // ⇧⌘U / Ctrl+Shift+U, the floating pill's shortcut, is bound with the app's other shortcuts
    // (shortcuts.ts useAppShortcuts), live whenever a conversation is open.

    // The activity indicator ('Thinking' / 'Running …') and the fire-and-forget tool-call cards
    // both ride ephemeral frames whose turn-end 'idle'/'end' frame is never replayed
    // (lib/journal-publisher.js publishActivity), so a dropped final frame would otherwise strand
    // a stale "Thinking" or a dangling 'running' tool card until the next turn. Gate both
    // on the durable, replayed run-state: only render while the session is actually running; the
    // model reconcile (refreshConversations) prunes any tool card that lingers in the map.
    const rowProps = {
        client,
        answeredPromptReplies,
        spawnOutcomes,
        agentChatResolutions,
        coordinatorDecisions,
        itemCards,
        isReadOnly,
        queueEvents,
        inRoom: roomWithPerson,
        rowHandlers: menu.rowHandlers,
    };

    const stopTurn = !people && !isReadOnly && state.selectedConversationId && (
        <StopTurnButton
            key={state.selectedConversationId}
            client={client}
            conversationId={state.selectedConversationId}
            running={sessionRunning}
        />
    );
    const jumpToLastOwn = !isFollowingTail && (
        <button
            type="button"
            className="mj_JumpToLastOwn"
            aria-label="Jump to my last message"
            title={`Jump to my last message (${jumpToLastOwnShortcutLabel()})`}
            onClick={() => void client.jumpToLastOwnMessage()}
        >
            <ArrowUpToLineIcon aria-hidden />
        </button>
    );
    const jumpToLatest = (): void => {
        pendingPlace.current = undefined;
        setFollow(true);
        scrollToBottom();
    };
    const timelineMain = (
        <main className="mj_ChatView_timeline" data-testid="timeline" data-people-chat={people ? "" : undefined}>
            <div className="mj_ScreenReaderOnly" aria-live="polite" aria-atomic="true">
                {arrival}
            </div>
            <div className="mj_ChatView_messagePanel mj_AutoHideScrollbar" ref={scrollRef} onScroll={onScroll}>
                <ol className="mj_ChatView_messageList" ref={listRef}>
                    {people?.emptyLabel && !displayRows.length && !state.hasOlderHistory && !state.loadingHistory && (
                        <li className="mj_PeopleLine">{people.emptyLabel}</li>
                    )}
                    {state.hasOlderHistory && (
                        <li className="mj_HistoryRow">
                            <button
                                className="mj_LoadHistory"
                                onClick={loadEarlierMessages}
                                disabled={state.loadingHistory}
                            >
                                {state.loadingHistory ? "Loading…" : "Load earlier messages"}
                            </button>
                        </li>
                    )}
                    <li
                        className="mj_TimelineSpacer"
                        aria-hidden="true"
                        ref={windowed.beforeRef}
                        style={{ height: windowed.range.before }}
                    />
                    {displayRows.slice(windowed.range.start, windowed.range.end).map((row) => {
                        if (row.kind === "divider") {
                            // A centred dated label flanked by hairline rules (§ upload-first ref).
                            return (
                                <li key={row.key} className="mj_DateDivider" role="separator">
                                    <span className="mj_DateDivider_rule" aria-hidden="true" />
                                    <span className="mj_DateDivider_label">{formatDayDivider(row.timestamp)}</span>
                                    <span className="mj_DateDivider_rule" aria-hidden="true" />
                                </li>
                            );
                        }
                        if (row.kind === "turn") {
                            return (
                                <AgentTurnRow
                                    key={row.key}
                                    {...rowProps}
                                    turn={row.turn}
                                    header={row.header}
                                    live={
                                        row.turn === lastTurn
                                            ? lastTurnLive
                                            : {
                                                  mode:
                                                      stepsOf(row.turn.items).at(-1)?.status === "stopped"
                                                          ? "stopped"
                                                          : "done",
                                              }
                                    }

                                    helpers={turnHelpers.get(row.turn.key)}
                                    helperThread={helperThread}
                                    expandHeadlines={expandedHelperTurns.has(row.turn.key)}
                                    quiet={quietMode && !helperThread}
                                    findMatches={findMatches}
                                />
                            );
                        }
                        if (row.kind === "notice") {
                            return (
                                <TurnNoticeRow
                                    key={row.key}
                                    event={row.event}
                                    highlighted={false}
                                    findMatch={findMatches?.get(row.event.seq)}
                                />
                            );
                        }
                        if (row.kind === "helper") {
                            return <DevHelperRow key={row.key} client={client} child={row.child} />;
                        }
                        if (row.kind === "quietFold") {
                            if (people)
                                return (
                                    <people.Updates
                                        key={row.key}
                                        events={row.events}
                                        expanded={
                                            displayMode === "developer" ||
                                            row.events.some((event) => event.seq === focusTarget?.seq)
                                        }
                                    />
                                );
                            return (
                                chatsSkin && (
                                    <chatsSkin.QuietFold
                                        key={row.key}
                                        events={row.events}
                                        compact={batchQuiet}
                                        renderItem={(event) => renderItemMarker(event, client)}
                                        onOpen={(room) =>
                                            void client.selectConversation(room, { suppressNotFound: true })
                                        }
                                    />
                                )
                            );
                        }
                        if (row.kind === "systemGroup") {
                            if (!chatsSkin) return null;
                            return (
                                <chatsSkin.SystemGroup
                                    key={row.key}
                                    count={row.events.length}
                                    ts={row.ts}
                                    live={row.live}
                                    failed={row.failed}
                                    expanded={row.events.some(
                                        (event) => findMatches?.has(event.seq) || focusTarget?.seq === event.seq,
                                    )}
                                >
                                    {row.events.map((event) => (
                                        <MemoEventRow
                                            key={event.seq}
                                            {...rowProps}
                                            event={event}

                                            findMatch={findMatches?.get(event.seq)}
                                            continuation={false}
                                            lastInSection
                                        />
                                    ))}
                                </chatsSkin.SystemGroup>
                            );
                        }
                        if (row.kind === "event") {
                            if (people) return people.row(row.event, row.key);
                            return (
                                <MemoEventRow
                                    key={row.key}
                                    {...rowProps}
                                    event={row.event}
                                    mediaEvents={row.mediaEvents}
                                    findMatches={findMatches}

                                    findMatch={findMatches?.get(row.event.seq)}
                                    continuation={row.continuation}
                                    lastInSection={row.lastInSection}
                                    voiceNoteWords={voiceNotes.words.get(row.event.seq)}
                                />
                            );
                        }
                        const message = row.message;
                        if (people) return people.pending(message, row.key);
                        return message.kind === "image" || message.kind === "file" ? (
                            <PendingAttachment
                                key={row.key}
                                client={client}
                                message={message}
                                isReadOnly={isReadOnly}
                                online={state.connection === "online"}
                            />
                        ) : (
                            <PendingText
                                key={row.key}
                                client={client}
                                message={message}
                                online={state.connection === "online"}
                            />
                        );
                    })}
                    <li
                        className="mj_TimelineSpacer"
                        aria-hidden="true"
                        ref={windowed.afterRef}
                        style={{ height: windowed.range.after }}
                    />
                    {!people &&
                        Object.values(state.textStreams).map((text, index) => (
                            <li
                                className="mj_EventTile mj_EventTile_lastInSection"
                                key={`text-stream-${index}`}
                                data-layout="bubble"
                                data-self="false"
                            >
                                <span className="mj_SenderName">
                                    {chatsSkin ? (
                                        <chatsSkin.SenderInitial
                                            client={client}
                                            name={streamName}
                                            coordinator={coordinatorStream}
                                            streamConversationId={state.selectedConversationId}
                                        />
                                    ) : (
                                        <MsgAvatar coordinatorClient={coordinatorStream ? client : undefined} />
                                    )}
                                    <span className="mj_SenderName_displayName">{streamName}</span>
                                </span>
                                <div className="mj_EventTile_line">
                                    <div className="mj_TextBody mj_EventTile_content">
                                        <div className="mj_Markdown mj_Markdown_streaming">
                                            <MarkdownBody text={text} streaming label={`stream-${index}`} />
                                            <span className="mj_Cursor" />
                                        </div>
                                    </div>
                                </div>
                            </li>
                        ))}
                    {sessionRunning &&
                        showTheWork &&
                        Object.values(state.toolStreams).map((stream) => (
                            <ToolStream key={stream.messageRef} stream={stream} />
                        ))}
                    {!chatsSkin &&
                        showActivityIndicator &&
                        state.activity &&
                        state.activity.state !== "idle" &&
                        sessionRunning && (
                            <li className="mj_TypingIndicator mj_Activity">
                                <span />
                                <span />
                                <span />
                                {state.activity.state === "thinking"
                                    ? "Thinking"
                                    : `Running ${state.activity.detail || "a tool"}`}
                            </li>
                        )}
                    {(process.env.NODE_ENV === "test" || process.env.MATRON_FIXTURES === "true") &&
                        chatsSkin &&
                        !isReadOnly &&
                        !people && <FixtureDocCard />}
                </ol>
            </div>
            {chatsSkin ? (
                <div className="mn_ChatControls">
                    {sessionRunning && (
                        <div className="mj_TypingIndicator mj_Activity" data-spec="chat.activity">
                            <ActivityDots />
                            <chatsSkin.ActivityText
                                text={
                                    lastTurnLive.mode === "running" && lastTurnLive.running
                                        ? liveLine(lastTurnLive.running)
                                        : state.activity?.state === "thinking"
                                          ? "Thinking…"
                                          : "Working…"
                                }
                                since={lastTurnLive.mode === "running" ? lastTurnLive.runningSince : undefined}
                            />
                        </div>
                    )}
                    {jumpToLastOwn}
                    {!isFollowingTail && (
                        <ChatJumpToLatest sent={Boolean(staySent)} onClick={jumpToLatest}>
                            <chatsSkin.JumpGlyph />
                        </ChatJumpToLatest>
                    )}
                    {stopTurn}
                </div>
            ) : (
                <>
                    {stopTurn}
                    {jumpToLastOwn}
                    {!isFollowingTail && (
                        <JumpToBottom
                            sentReplies={staySent ? repliesSince(visibleEvents, staySent) : undefined}
                            onClick={jumpToLatest}
                        />
                    )}
                </>
            )}
            {/* The timeline announces replies as they arrive. */}
            <span className="mj_ScreenReaderOnly mj_JumpToBottom_sent" aria-live="polite">
                {sentAnnouncement(staySent)}
            </span>
            {!isReadOnly && state.selectedConversationId && (
                <QuoteReplyLayer
                    panel={scrollRef}
                    events={state.events}
                    session={state.session}
                    skin={chatsSkin}
                    coordinator={state.coordinatorConvoId}
                />
            )}
            {menu.state && (
                <EventRowMenu
                    menu={menu}
                    newLook={Boolean(chatsSkin)}
                    onReply={isReadOnly ? undefined : replyFromMenu}
                    // A voice note's words replace the bridge's copy of them (foldVoiceNotes), so the
                    // note offers Copy for the words its bubble shows.
                    voiceWords={
                        isVoiceNote(menu.state.target)
                            ? (voiceNotes.words.get(menu.state.target.seq) ??
                              voiceNoteJournalWords(voiceLookups)(menu.state.target))
                            : undefined
                    }
                    onSource={(event, opener) => {
                        sourceOpenerRef.current = opener;
                        setSourceEvent(event);
                    }}
                />
            )}
            {sourceEvent && (
                <EventSourceSheet
                    event={sourceEvent}
                    newLook={Boolean(chatsSkin)}
                    opener={sourceOpenerRef.current}
                    onClose={() => setSourceEvent(undefined)}
                />
            )}
            {viewer}
        </main>
    );

    return (
        <MediaViewerContext.Provider value={mediaViewerValue}>
            <CardDetailsContext.Provider value={cardDetails}>
                <QuietTimeline.Provider value={quietMode}>
                    <StructuredChatEvents.Provider value={batchQuiet}>
                        <QuietFolds.Provider value={quietMode && quietCoordinator}>
                            <LatestAgentReply.Provider value={latestAgentReply}>
                                {timelineMain}
                            </LatestAgentReply.Provider>
                        </QuietFolds.Provider>
                    </StructuredChatEvents.Provider>
                </QuietTimeline.Provider>
            </CardDetailsContext.Provider>
        </MediaViewerContext.Provider>
    );
}

const SLASH_LISTBOX_ID = "mj_SlashPalette_listbox";
const slashRowId = (index: number): string => `${SLASH_LISTBOX_ID}_opt_${index}`;

// The palette's second mode, for a fully typed command: its arguments first (few and short), then
// any recent folders (up to eight), as the Mac composer orders them.
type PaletteSuggestion = { kind: "argument"; argument: ArgSuggestion } | { kind: "folder"; path: string };

function SlashCommandPalette({
    commands,
    suggestions,
    highlighted,
    onHighlight,
    onSelectCommand,
    onSelectSuggestion,
}: {
    commands: BotCommand[];
    suggestions: PaletteSuggestion[];
    highlighted: number | null;
    onHighlight: (index: number | null) => void;
    onSelectCommand: (command: BotCommand) => void;
    onSelectSuggestion: (suggestion: PaletteSuggestion) => void;
}): React.ReactElement {
    const highlightedRow = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (highlighted !== null) highlightedRow.current?.scrollIntoView({ block: "nearest" });
    }, [highlighted]);

    const rowProps = (
        index: number,
        onClick: () => void,
    ): React.HTMLAttributes<HTMLDivElement> & {
        ref?: React.Ref<HTMLDivElement>;
    } => ({
        className: `mj_SlashPalette_row${highlighted === index ? " mj_SlashPalette_row_highlighted" : ""}`,
        id: slashRowId(index),
        ref: highlighted === index ? highlightedRow : undefined,
        role: "option",
        "aria-selected": highlighted === index,
        onMouseEnter: () => onHighlight(index),
        onMouseDown: (event) => event.preventDefault(),
        onClick,
    });

    return (
        <div className="mj_SlashPalette" id={SLASH_LISTBOX_ID} role="listbox" aria-label="Suggestions">
            {suggestions.length > 0
                ? suggestions.map((suggestion, index) =>
                      suggestion.kind === "argument" ? (
                          <div
                              key={`arg:${suggestion.argument.value}`}
                              {...rowProps(index, () => onSelectSuggestion(suggestion))}
                          >
                              <span className="mj_SlashPalette_trigger">
                                  {suggestion.argument.label ?? suggestion.argument.value}
                              </span>
                              {suggestion.argument.summary && (
                                  <span className="mj_SlashPalette_summary">{suggestion.argument.summary}</span>
                              )}
                          </div>
                      ) : (
                          <div
                              key={`dir:${suggestion.path}-${index}`}
                              {...rowProps(index, () => onSelectSuggestion(suggestion))}
                          >
                              <span className="mj_SlashPalette_trigger">{suggestion.path}</span>
                          </div>
                      ),
                  )
                : commands.map((command, index) => (
                      <SlashPaletteRow
                          key={command.trigger}
                          command={command}
                          {...rowProps(index, () => onSelectCommand(command))}
                      />
                  ))}
        </div>
    );
}

/**
 * A conversation's voice note finished while no composer is mounted (stopped from the app-wide bar
 * on another page): it goes out on its own. Resolves to why it didn't, for the bar's Retry row.
 */
const VOICE_STORAGE_FULL = "Not enough storage on this device to keep the recording. Free some space and try again.";

async function sendVoiceNoteAway(
    client: MatronJournalClient,
    blob: Blob,
    { contextKey, sessionGen }: VoiceRecordingContext,
): Promise<string | null> {
    try {
        const outcome = await client.sendVoiceNote(blob, contextKey, sessionGen);
        if (outcome === "sent" || outcome === "persisted-terminal") return null;
        if (outcome === "storage-full") return VOICE_STORAGE_FULL;
        return outcome === "skipped" ? "This conversation can't take it now." : "Couldn't save the recording.";
    } catch {
        return "Couldn't save the recording.";
    }
}

function Composer({
    client,
    state,
    drafts,
    draftReloadTick,
    reloadDraft,
    sendingConvos,
    draftRevisions,
    sentHistory,
    people,
}: {
    client: MatronJournalClient;
    state: ClientState;
    drafts: DraftStore;
    draftReloadTick: number;
    reloadDraft: (conversationId: string) => void;
    sendingConvos: React.RefObject<Set<string>>;
    draftRevisions: React.RefObject<Map<string, number>>;
    sentHistory: SentMessageHistory;
    people?: import("./people-chat").PeopleComposer;
}): React.ReactElement {
    const [body, setBody] = useState("");
    const mentionPicker = useRef<import("./PeopleMentionPicker").MentionPickerHandle>(null);
    // The voice-note path reads the draft from a callback that outlives renders.
    const bodyRef = useRef(body);
    bodyRef.current = body;
    const [highlighted, setHighlighted] = useState<number | null>(null);
    const [dismissed, setDismissed] = useState<string | null>(null);
    const [nonDurable, setNonDurable] = useState(false);
    const store = useMemo(() => makeRecentFoldersStore(state.session), [state.session]);
    const [dismissedSeq, setDismissedSeq] = useState(0);
    const textarea = useRef<HTMLTextAreaElement | null>(null);
    const convoId = state.selectedConversationId;
    const feedback = useFeedback();
    const chatsSkin = useContext(ChatsLookContext);
    const convoIdRef = useRef(convoId);
    convoIdRef.current = convoId;
    const prevConvoIdRef = useRef(convoId);
    const draftTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const draftTimerConvoRef = useRef<string | undefined>(undefined);
    const suggestions: PaletteSuggestion[] = people
        ? []
        : [
              ...argSuggestions(body, CLAUDE_BRIDGE_COMMANDS, state.sessionStatus).map(
                  (argument): PaletteSuggestion => ({
                      kind: "argument",
                      argument,
                  }),
              ),
              ...folderSuggestions(body, store).map((path): PaletteSuggestion => ({ kind: "folder", path })),
          ];
    const commands = people ? [] : filterCommands(CLAUDE_BRIDGE_COMMANDS, body);
    const open = body !== dismissed && (suggestions.length > 0 || (isCommandMode(body) && commands.length > 0));

    // A finished voice note goes to the conversation it was recorded in. The typed draft goes with
    // it as its caption, so the agent gets both in one turn — unless a text send of it is already
    // in flight. Like the send button, the draft clears as the send starts and comes back if the
    // voice note couldn't be saved; the recording is then kept for Retry or Discard.
    const onVoiceRecorded = async (
        blob: Blob,
        { contextKey: capturedConvo, sessionGen }: VoiceRecordingContext,
    ): Promise<string | null> => {
        const caption =
            convoIdRef.current === capturedConvo && !sendingConvos.current.has(capturedConvo)
                ? bodyRef.current.trim()
                : "";
        if (caption) {
            // The caption leaves the field now, so it joins sent history now (ending any walk) rather
            // than after the upload: a failed note puts it back in the field anyway.
            sentHistory.record(caption, capturedConvo);
            clearSentDraftRef.current(capturedConvo, draftRevisions.current.get(capturedConvo) ?? 0);
        }
        const outcome = await client
            .sendVoiceNote(blob, capturedConvo, sessionGen, caption || undefined)
            .catch(() => "persist-failed");
        if (outcome !== "sent" && outcome !== "persisted-terminal") {
            if (caption) restoreDraftRef.current(capturedConvo, caption);
            return outcome === "storage-full" ? VOICE_STORAGE_FULL : "Couldn't save the recording.";
        }
        return null;
    };
    const deliverVoiceNoteAway = (blob: Blob, context: VoiceRecordingContext): Promise<string | null> =>
        sendVoiceNoteAway(client, blob, context);
    // The note outlives this composer: it keeps recording across conversation switches and pages,
    // and one finished while no composer is mounted goes out on its own, the draft left in place.
    const voiceConversation = state.conversations.find((conversation) => conversation.id === convoId);
    const voice = useVoiceRecorder({
        contextKey: convoId,
        client,
        onRecorded: onVoiceRecorded,
        kind: "conversation",
        title: voiceConversation ? displayTitle(voiceConversation) : "this conversation",
        deliverAway: deliverVoiceNoteAway,
        bars: Boolean(chatsSkin),
    });
    const { voiceState } = voice;

    // Mirror the store's canonical per-convo durability flag into React state, but only for the
    // currently-selected conversation — a late async persist/clear for A must not clobber B's badge.
    const syncDurability = useCallback(
        (cid: string) => {
            if (convoIdRef.current === cid) setNonDurable(drafts.durability(cid) === "non-durable");
        },
        [drafts],
    );
    const cancelDraftDebounce = useCallback(() => {
        if (draftTimerRef.current) {
            clearTimeout(draftTimerRef.current);
            draftTimerRef.current = undefined;
        }
        draftTimerConvoRef.current = undefined;
    }, []);
    // Cancel the pending debounce, but if it belonged to a DIFFERENT conversation than `keepCid`
    // (a cross-convo late send: switch to B + type while A's send is in flight), flush that convo
    // first so it isn't stranded. Never flush `keepCid`'s own timer — the caller is about to
    // clear/persist it explicitly, and force-persisting a just-sent draft here would make it
    // resurrect after a clear-failure (final-review round-3).
    const cancelDebounceKeeping = useCallback(
        (keepCid: string) => {
            const pendingCid = draftTimerConvoRef.current;
            cancelDraftDebounce();
            if (pendingCid && pendingCid !== keepCid) {
                drafts.persist(pendingCid);
                syncDurability(pendingCid);
            }
        },
        [cancelDraftDebounce, drafts, syncDurability],
    );
    const flushDraft = useCallback(() => {
        cancelDraftDebounce();
        const cid = prevConvoIdRef.current;
        if (cid) {
            drafts.persist(cid);
            syncDurability(cid);
        }
    }, [cancelDraftDebounce, drafts, syncDurability]);

    const setBodyDraft = useCallback(
        (next: string) => {
            // Any edit — typing, a palette pick, a restored draft — ends a sent-message walk.
            sentHistory.endRecall();
            setBody(next);
            const cid = convoIdRef.current;
            if (!cid) return;
            draftRevisions.current.set(cid, (draftRevisions.current.get(cid) ?? 0) + 1);
            drafts.setDraft(cid, next);
            if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
            draftTimerConvoRef.current = cid;
            draftTimerRef.current = setTimeout(() => {
                drafts.persist(cid);
                syncDurability(cid);
                draftTimerRef.current = undefined;
                draftTimerConvoRef.current = undefined;
            }, 250);
        },
        [draftRevisions, drafts, syncDurability, sentHistory],
    );

    useEffect(() => {
        const onVis = (): void => {
            if (document.visibilityState === "hidden") flushDraft();
        };
        window.addEventListener("pagehide", flushDraft);
        document.addEventListener("visibilitychange", onVis);
        return () => {
            window.removeEventListener("pagehide", flushDraft);
            document.removeEventListener("visibilitychange", onVis);
            flushDraft();
        };
    }, [flushDraft]);

    useLayoutEffect(() => {
        const prev = prevConvoIdRef.current;
        if (prev && prev !== convoId) flushDraft();
        const { text, ok } = convoId ? drafts.read(convoId) : { text: "", ok: true };
        setBody(ok ? text : "");
        setDismissed(null);
        setHighlighted(null);
        // A recalled sent line is shown but never written to the draft store, so the real draft
        // is what loads here; just drop the walk.
        sentHistory.endRecall();
        // Sync the badge FROM the store for the newly-selected convo — never a blind reset, so a
        // still-non-durable convo keeps its warning across switch-away/back (and a clear-failure flag surfaces).
        setNonDurable(convoId ? drafts.durability(convoId) === "non-durable" : false);
        prevConvoIdRef.current = convoId;
    }, [convoId, draftReloadTick]); // eslint-disable-line react-hooks/exhaustive-deps

    const selectCommand = (command: BotCommand): void => {
        setBodyDraft(applyCommand(command.trigger));
        setHighlighted(null);
        textarea.current?.focus();
    };
    // Tab and Enter pick the row at `index`. A status frame can shorten the argument list under a
    // held highlight, so a row that is no longer there picks nothing (and Enter then sends).
    const pickRow = (index: number): boolean => {
        if (suggestions.length > 0) {
            if (!suggestions[index]) return false;
            selectSuggestion(suggestions[index]);
        } else {
            if (!commands[index]) return false;
            selectCommand(commands[index]);
        }
        return true;
    };
    // A folder completes the line, so the palette closes on it; an argument leaves a space after
    // it, and the palette goes on to offer whatever the command still accepts.
    const selectSuggestion = (suggestion: PaletteSuggestion): void => {
        if (suggestion.kind === "folder") {
            const nextBody = applyFolder(body, suggestion.path);
            setBodyDraft(nextBody);
            setDismissed(nextBody);
        } else {
            setBodyDraft(applyArgument(body, suggestion.argument.value));
        }
        setHighlighted(null);
        textarea.current?.focus();
    };
    // After a send took the draft (a text message, or a voice note carrying it as caption): clear it,
    // unless the user edited it during the send.
    const clearSentDraft = (cid: string, submittedRevision: number): void => {
        // Cancel cid's own pending timer without persisting (we clear/persist it below), but
        // flush any pending timer owned by another convo the user switched to during the send.
        cancelDebounceKeeping(cid);
        const draftUnchanged = (draftRevisions.current.get(cid) ?? 0) === submittedRevision;
        if (draftUnchanged) drafts.clear(cid);
        else drafts.persist(cid);
        syncDurability(cid);
        reloadDraft(cid);
        if (draftUnchanged && convoIdRef.current === cid) {
            setBody("");
            // The send glyph unmounts once the body is empty; keep focus in the composer.
            textarea.current?.focus();
            setDismissed(null);
        }
    };
    const clearSentDraftRef = useRef(clearSentDraft);
    clearSentDraftRef.current = clearSentDraft;
    // Puts back a draft a failed send took — unless the user has typed something new since.
    const restoreDraft = (cid: string, text: string): void => {
        if (drafts.read(cid).text.trim()) return;
        if (convoIdRef.current === cid) {
            setBodyDraft(text);
            return;
        }
        drafts.setDraft(cid, text);
        drafts.persist(cid);
        syncDurability(cid);
    };
    const restoreDraftRef = useRef(restoreDraft);
    restoreDraftRef.current = restoreDraft;
    // Terminal-style recall of this conversation's sent messages. A recalled line is only
    // shown — not written to the draft store — so the stored draft stays the real one, and
    // leaving mid-walk can't save a recalled line as the draft. Editing it makes it the draft.
    const showRecalled = (text: string | undefined): void => {
        if (text === undefined) return;
        mentionPicker.current?.recall(text, sentHistory.isNavigating);
        setBody(text);
        setHighlighted(null);
        setDismissed(null);
        resizeAfterRecall.current = true;
    };
    const resizeAfterRecall = useRef(false);
    // Size the box to its content for every body change: typing, a restored draft, a recalled line.
    const textareaRef = useAutoGrow(textarea, body, chatsSkin ? CHATS_FIELD_MAX_PX : undefined);
    const enterKeyHint = useComposerEnterKeyHint();
    useLayoutEffect(() => {
        if (!resizeAfterRecall.current || !textarea.current) return;
        resizeAfterRecall.current = false;
        const node = textarea.current;
        node.setSelectionRange(node.value.length, node.value.length);
    }, [body]);
    const tray = convoId ? (state.composerAttachments[convoId] ?? []) : [];
    // The quotes waiting to go in front of the text (Reply with a quote): chips above the field.
    const quoteDraft = quoteDraftKey(state.session, convoId);
    // The message text a send carries: the quotes, a blank line, then what was typed (quotedSend).
    const withQuotes = (cid: string, typed: string) =>
        quotedSend(quoteDraftKey(client.getSnapshot().session, cid), typed);
    // A send already uploading, or a file that can never upload, holds the send until it's done or removed.
    const trayHeld = tray.some((item) => item.unsendable || item.state === "queued" || item.state === "uploading");
    // With files in the tray the text leaves with them, as one turn: it rides on the first file.
    const sendStaged = async (cid: string, submitted: string): Promise<void> => {
        const staged = client.getSnapshot().composerAttachments[cid] ?? [];
        if (staged.some((item) => item.unsendable || item.state === "queued" || item.state === "uploading")) return;
        const caption = submitted.trim();
        const quoted = withQuotes(cid, caption);
        const submittedRevision = draftRevisions.current.get(cid) ?? 0;
        sendingConvos.current.add(cid);
        // Like a voice note: the text leaves the field as the send starts (the uploads take a while)
        // and comes back if it didn't go out.
        if (caption) {
            sentHistory.record(caption, cid);
            clearSentDraft(cid, submittedRevision);
        }
        try {
            const { captionDelivered } = await client.sendStagedFiles(cid, quoted.text);
            // Once the caption is with the files (sent, or kept on a retry tile) it owns the quotes.
            if (captionDelivered) quoted.drop();
            if (caption && !captionDelivered) restoreDraft(cid, submitted);
            const folder = captionDelivered ? recentFolderArgument(submitted) : undefined;
            if (folder) store.record(folder);
        } catch (error) {
            console.warn("matron: attachments not sent", error);
            feedback?.({ sendFailure: "attachments" });
            if (caption) restoreDraft(cid, submitted);
        } finally {
            sendingConvos.current.delete(cid);
        }
    };
    // While the microphone is starting, a send would post the text alone and leave the note to follow
    // without it; once it records, the recording bar's stop-and-send is the one send, the text with it.
    const send = async (): Promise<void> => {
        if (people?.disabledReason || people?.sendBlocked) return;
        const cid = convoIdRef.current;
        const submitted = body;
        if (!cid || sendingConvos.current.has(cid) || voiceState === "requesting") return;
        if (!people && (client.getSnapshot().composerAttachments[cid] ?? []).length > 0) {
            await sendStaged(cid, submitted);
            return;
        }
        if (!submitted.trim()) return;
        const submittedRevision = draftRevisions.current.get(cid) ?? 0;
        const quoted = people ? { text: submitted, drop: () => undefined } : withQuotes(cid, submitted);
        sendingConvos.current.add(cid);
        try {
            const picker = mentionPicker.current;
            if (await (picker ? picker.send(submitted) : client.sendMessage(quoted.text, cid))) {
                quoted.drop();
                // Recall gives back what was typed, not the quotes in front of it.
                sentHistory.record(submitted.trim(), cid);
                const folder = people ? undefined : recentFolderArgument(submitted);
                if (folder) store.record(folder);
                clearSentDraft(cid, submittedRevision);
                picker?.sent();
            }
        } catch (error) {
            console.warn("matron: message not queued (outbox write failed)", error);
            feedback?.({ sendFailure: "message" });
        } finally {
            sendingConvos.current.delete(cid);
        }
    };
    return (
        <div
            className="mj_Composer"
            role="region"
            aria-label="Message composer"
            ref={voice.containerRef}
            data-people-readonly={people?.disabledReason ? "" : undefined}
        >
            <div
                className="mj_Composer_wrapper"
                data-look={chatsSkin ? "new" : undefined}
                // The new look's working line along the bar runs while the chat's agent works.
                data-running={chatsSkin && client.selectedConversation()?.session_state === "running" ? "" : undefined}
            >
                {(people ? state.connection === "online" : !chatsSkin || state.connection !== "online") &&
                    state.connectionError &&
                    state.connectionErrorSeq !== dismissedSeq && (
                        <div className="mj_ConnectionError">
                            <span role="status">{state.connectionError}</span>
                            {state.connection !== "online" && (
                                <button
                                    className="mj_ConnectionError_reconnect"
                                    type="button"
                                    onClick={() => client.reconnect()}
                                >
                                    Reconnect
                                </button>
                            )}
                            <button
                                className="mj_ConnectionError_dismiss"
                                type="button"
                                aria-label="Dismiss error"
                                title="Dismiss error"
                                onClick={() => setDismissedSeq(state.connectionErrorSeq)}
                            >
                                <CloseIcon />
                            </button>
                        </div>
                    )}
                {people && (
                    <people.Picker
                        ref={mentionPicker}
                        chat={people.chat}
                        client={client}
                        disabled={!!people.disabledReason || !state.peopleChatEnabled}
                        refused={people.refused}
                        sending={sendingConvos}
                        body={body}
                        textarea={textarea}
                        change={setBodyDraft}
                    />
                )}
                {!people && <VoiceErrorBanner recorder={voice} />}
                {nonDurable && (
                    <div className="mj_DraftNonDurable" role="status">
                        Draft won't be saved — storage full
                    </div>
                )}
                {open && (
                    <SlashCommandPalette
                        commands={commands}
                        suggestions={suggestions}
                        highlighted={highlighted}
                        onHighlight={setHighlighted}
                        onSelectCommand={selectCommand}
                        onSelectSuggestion={selectSuggestion}
                    />
                )}
                {!people && quoteDraft && <QuoteTray draft={quoteDraft} field={textarea} />}
                {!people && convoId && tray.length > 0 && (
                    <AttachmentTray
                        attachments={tray}
                        onRemove={(id) => {
                            client.removeStagedFile(convoId, id);
                            // The pressed button goes with its chip; keep keyboard focus in the composer.
                            textarea.current?.focus();
                        }}
                        onRetry={() => void send()}
                    />
                )}
                {!people && chatsSkin && (voiceState === "recording" || voiceState === "review") ? (
                    <chatsSkin.NewVoiceRecordingBar recorder={voice} />
                ) : !people && (voiceState === "recording" || voiceState === "review") ? (
                    <VoiceRecordingBar recorder={voice} />
                ) : (
                    <div className="mj_ComposerRow">
                        {/* Mac composer: attach outside the field on the left; mic and the send glyph on the right. */}
                        {!people && (
                            <ComposerAttach
                                onFiles={(files) => client.stageFiles(files)}
                                glyph={chatsSkin ? <chatsSkin.AttachGlyph /> : undefined}
                                phoneMenu={Boolean(chatsSkin)}
                                contextKey={convoId}
                            />
                        )}
                        <div className="mj_ComposerField" onClick={() => textarea.current?.focus()}>
                            <div className="mj_ComposerInput">
                                <textarea
                                    className="mj_ComposerInput_input"
                                    ref={textareaRef}
                                    rows={1}
                                    enterKeyHint={enterKeyHint}
                                    value={body}
                                    onBlur={flushDraft}
                                    onChange={(event) => {
                                        const nextBody = event.target.value;
                                        mentionPicker.current?.edited(nextBody);
                                        setBodyDraft(nextBody);
                                        setHighlighted(null);
                                        if (dismissed !== null && nextBody !== dismissed) setDismissed(null);
                                    }}
                                    onKeyDown={(event) => {
                                        if (isImeComposing(event) || mentionPicker.current?.keyDown(event)) return;
                                        // An active walk owns Up/Down outright: a recalled one-word
                                        // command opens the palette, and letting it take the arrows
                                        // would trap the walk there. Otherwise the palette's arrows
                                        // come first, and Up starts a walk only from an empty field
                                        // (in a draft it moves the caret).
                                        // Plain arrows only: with a modifier they keep their usual
                                        // caret and selection meaning (the desktop app's moveUp:/moveDown:).
                                        const plainArrow =
                                            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
                                            !event.shiftKey &&
                                            !event.altKey &&
                                            !event.metaKey &&
                                            !event.ctrlKey;
                                        if (convoId && plainArrow) {
                                            const walking = sentHistory.isNavigating;
                                            if (event.key === "ArrowUp" && (walking || (!open && body === ""))) {
                                                event.preventDefault();
                                                showRecalled(sentHistory.recallOlder(convoId, body));
                                                return;
                                            }
                                            if (event.key === "ArrowDown" && walking) {
                                                event.preventDefault();
                                                showRecalled(sentHistory.recallNewer(convoId));
                                                return;
                                            }
                                        }
                                        if (
                                            chatsSkin &&
                                            convoId &&
                                            event.key === "Escape" &&
                                            !open &&
                                            sentHistory.isNavigating
                                        ) {
                                            event.preventDefault();
                                            event.stopPropagation();
                                            showRecalled(sentHistory.cancelRecall(convoId));
                                            return;
                                        }
                                        if (open) {
                                            const count = suggestions.length || commands.length;
                                            if (event.key === "ArrowDown") {
                                                event.preventDefault();
                                                setHighlighted((current) =>
                                                    current === null ? 0 : (current + 1) % count,
                                                );
                                                return;
                                            }
                                            if (event.key === "ArrowUp") {
                                                event.preventDefault();
                                                setHighlighted((current) =>
                                                    current === null ? count - 1 : (current - 1 + count) % count,
                                                );
                                                return;
                                            }
                                            if (event.key === "Tab") {
                                                event.preventDefault();
                                                pickRow(highlighted ?? 0);
                                                return;
                                            }
                                            if (event.key === "Escape") {
                                                event.preventDefault();
                                                setDismissed(body);
                                                setHighlighted(null);
                                                return;
                                            }
                                            if (
                                                event.key === "Enter" &&
                                                !event.shiftKey &&
                                                highlighted !== null &&
                                                pickRow(highlighted)
                                            ) {
                                                event.preventDefault();
                                                return;
                                            }
                                        }
                                        // Esc with no palette or recall walk open removes the newest quote.
                                        if (
                                            event.key === "Escape" &&
                                            quoteDraft &&
                                            !sentHistory.isNavigating &&
                                            removeLastQuote(quoteDraft)
                                        ) {
                                            event.preventDefault();
                                            event.stopPropagation();
                                            return;
                                        }
                                        if (isSendKey(event)) {
                                            event.preventDefault();
                                            void send();
                                        }
                                    }}
                                    onPaste={(event) => {
                                        if (people) return;
                                        const files = namedPastedFiles(event.clipboardData);
                                        if (files.length > 0) {
                                            event.preventDefault();
                                            client.stageFiles(files);
                                        }
                                    }}
                                    placeholder={
                                        people
                                            ? (people.disabledReason ?? people.hint)
                                            : state.connection === "online"
                                              ? "Message…"
                                              : "Reconnecting…"
                                    }
                                    disabled={!!people?.disabledReason}
                                    aria-label={people?.label ?? "Message your agent"}
                                    aria-describedby="mj-composer-hint"
                                    role={people ? undefined : "combobox"}
                                    aria-expanded={people ? undefined : open}
                                    aria-controls={people ? undefined : SLASH_LISTBOX_ID}
                                    aria-activedescendant={highlighted !== null ? slashRowId(highlighted) : undefined}
                                />
                            </div>
                        </div>
                        {!people && (
                            <VoiceMicButton
                                recorder={voice}
                                className="mj_ComposerControl mj_ComposerMic"
                                icon={chatsSkin ? <chatsSkin.MicGlyph /> : undefined}
                            />
                        )}
                        {/* Mac: the send glyph (arrow.up.circle.fill) appears only once there is
                            something to send — text, or a file in the tray. */}
                        {/* The new Chats look keeps Send in place (dimmed while empty) so it never moves. */}
                        {(body.trim() || (!people && tray.length > 0) || chatsSkin || people) && (
                            <button
                                className="mj_ComposerSend"
                                data-people-send-blocked={people?.sendBlocked ? "" : undefined}
                                type="button"
                                disabled={
                                    people
                                        ? !!people.disabledReason || people.sendBlocked || !body.trim()
                                        : trayHeld || voiceState === "requesting" || (!body.trim() && tray.length === 0)
                                }
                                onClick={() => void send()}
                                aria-label="Send message"
                            >
                                {chatsSkin ? <chatsSkin.SendGlyph /> : <ArrowUpCircleIcon />}
                            </button>
                        )}
                    </div>
                )}
                {/* The old hint row's instructions, kept for assistive tech only (the Mac shows none). */}
                <span id="mj-composer-hint" className="mj_ScreenReaderOnly">
                    {people ? "Shift+Enter for newline" : "/ commands · shift+enter for newline"}
                </span>
            </div>
        </div>
    );
}

/**
 * The files waiting above the composer between attaching and sending: a thumbnail for an image, a
 * named chip for anything else, each with a remove button. While a send uploads them each shows
 * its progress; one that failed says why and offers a retry, which sends again with the text.
 */
function AttachmentTray({
    attachments,
    onRemove,
    onRetry,
}: {
    attachments: ComposerAttachment[];
    onRemove: (id: string) => void;
    onRetry: () => void;
}): React.ReactElement {
    // A failed send says so out loud too: the chip's label changes, but a label change isn't announced.
    const failure = attachments.find((item) => item.state === "failed" && !item.unsendable);
    const preview = useStagedPreview(attachments);
    // On a phone the viewer mounts on the body, clear of the composer's stacking context (its
    // Remove would sit under the chat header). Wider, it stays in place and the rail stays usable.
    const phoneViewer = useWindowAtMost(SHELL_PHONE_MAX) && windowAtMost(SHELL_PHONE_MAX, false);
    // The picture on screen in the viewer, which may not be the one it was opened on.
    const shown = preview.items.find((item) => item.mediaId === preview.shownId);
    const shownAttachment = attachments.find((item) => item.id === preview.shownId);
    // Focus goes back to the thumbnail of the picture on screen when the viewer closes, which is
    // the one that opened it unless the user has stepped to another.
    const trayRef = useRef<HTMLDivElement>(null);
    const shownThumb =
        [...(trayRef.current?.querySelectorAll<HTMLElement>("[data-staged-id]") ?? [])].find(
            (thumb) => thumb.dataset.stagedId === preview.shownId,
        ) ?? preview.opener;
    const viewer = shown ? (
        <MediaViewer
            client={preview.source}
            items={preview.items}
            initialMediaId={shown.mediaId}
            opener={shownThumb}
            onClose={preview.close}
            onShow={preview.show}
            canDownload={false}
            stripLabel="Pictures attached to this message"
            // A file that is on its way out can no longer be taken back.
            onRemove={
                shownAttachment && !isStagedBusy(shownAttachment)
                    ? (item) => {
                          preview.close();
                          onRemove(item.mediaId);
                      }
                    : undefined
            }
        />
    ) : null;
    return (
        <>
            <div ref={trayRef} className="mj_AttachmentTray" role="list" aria-label="Attachments">
                {attachments.map((attachment) => (
                    <StagedAttachmentChip
                        key={attachment.id}
                        attachment={attachment}
                        onRemove={() => onRemove(attachment.id)}
                        onRetry={onRetry}
                        onPreview={
                            isStagedPicture(attachment) ? (opener) => preview.open(attachment.id, opener) : undefined
                        }
                    />
                ))}
            </div>
            <span className="mj_AttachmentTray_status" role="status">
                {failure ? `${failure.file.name} was not sent: ${failure.error ?? "upload failed"}` : ""}
            </span>
            {shown && (phoneViewer ? createPortal(viewer, document.body) : viewer)}
        </>
    );
}

const isStagedBusy = (attachment: ComposerAttachment): boolean =>
    attachment.state === "queued" || attachment.state === "uploading";

/** The tray shows it as a thumbnail, so it can be opened full size. A failed one shows as a named chip. */
const isStagedPicture = (attachment: ComposerAttachment): boolean =>
    attachment.file.type.startsWith("image/") && !attachment.unsendable && attachment.state !== "failed";

/** The staged pictures as the media viewer's items, in tray order. The attachment id stands in for a media id. */
export function stagedPreviewItems(attachments: readonly ComposerAttachment[]): MediaItem[] {
    return attachments.filter(isStagedPicture).map(({ id, file }) => ({
        mediaId: id,
        // Classified like a file event, never as a bridge image event: a staged SVG then takes
        // the viewer's inert data: URL path instead of being trusted as a raster image.
        kind: mediaRenderKind(false, file.type, file.name),
        fileKind: fileKindFromMime(file.type),
        isImageEvent: false,
        contentType: file.type,
        filename: file.name,
        size: file.size,
    }));
}

/**
 * Full-size preview of the pictures waiting in the tray, in the viewer the timeline uses. The
 * files are still on this device, so the viewer reads them from object URLs made here on first
 * use, and released when the picture leaves the tray or the tray goes away.
 */
function useStagedPreview(attachments: readonly ComposerAttachment[]): {
    items: MediaItem[];
    source: MediaUrlSource;
    /** The picture on screen, while the viewer is open. */
    shownId: string | undefined;
    opener: HTMLElement | null;
    open: (id: string, opener: HTMLElement | null) => void;
    show: (item: MediaItem) => void;
    close: () => void;
} {
    const [open, setOpen] = useState<{ id: string; opener: HTMLElement | null }>();
    const items = useMemo(() => stagedPreviewItems(attachments), [attachments]);
    const files = useRef(new Map<string, File>());
    files.current = new Map(attachments.map((attachment) => [attachment.id, attachment.file]));
    const urls = useRef(new Map<string, string>());
    const source = useMemo<MediaUrlSource>(
        () => ({
            mediaUrl: (id) => {
                const file = files.current.get(id);
                if (!file || typeof URL.createObjectURL !== "function") {
                    return Promise.reject(new Error("This attachment is no longer in the message."));
                }
                let url = urls.current.get(id);
                if (!url) {
                    url = URL.createObjectURL(file);
                    urls.current.set(id, url);
                }
                return Promise.resolve(url);
            },
        }),
        [],
    );
    useEffect(() => {
        for (const [id, url] of urls.current) {
            if (files.current.has(id)) continue;
            URL.revokeObjectURL(url);
            urls.current.delete(id);
        }
    }, [attachments]);
    useEffect(() => {
        const made = urls.current;
        return () => {
            for (const url of made.values()) URL.revokeObjectURL(url);
            made.clear();
        };
    }, []);
    const close = useCallback(() => setOpen(undefined), []);
    // The viewer closes when the picture on screen leaves the tray (sent, failed, or another
    // conversation's tray). Forget it then, so it can't open by itself if that picture comes back.
    const shownId = open?.id;
    const gone = shownId !== undefined && !items.some((item) => item.mediaId === shownId);
    useEffect(() => {
        if (gone) setOpen(undefined);
    }, [gone]);
    return {
        items,
        source,
        shownId: gone ? undefined : shownId,
        opener: open?.opener ?? null,
        open: useCallback((id, opener) => setOpen({ id, opener }), []),
        show: useCallback(
            (item) => setOpen((was) => (was && was.id !== item.mediaId ? { ...was, id: item.mediaId } : was)),
            [],
        ),
        close,
    };
}

function StagedAttachmentChip({
    attachment,
    onRemove,
    onRetry,
    onPreview,
}: {
    attachment: ComposerAttachment;
    onRemove: () => void;
    onRetry: () => void;
    /** Open the picture full size; unset for a chip that is not a picture. */
    onPreview?: (opener: HTMLElement) => void;
}): React.ReactElement {
    const skin = useContext(ChatsLookContext);
    const { file, state } = attachment;
    const isImage = file.type.startsWith("image/") && !attachment.unsendable;
    const [previewUrl, setPreviewUrl] = useState<string>();
    useEffect(() => {
        if (!isImage || typeof URL.createObjectURL !== "function") return undefined;
        const url = URL.createObjectURL(file);
        setPreviewUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [file, isImage]);
    const busy = isStagedBusy(attachment);
    // A failed image shows as a named chip, so the reason it failed is on screen, not only in a tooltip.
    const thumbnail = isImage && state !== "failed" ? previewUrl : undefined;
    const percent = Math.round(Math.min(Math.max(attachment.progress ?? 0, 0), 1) * 100);
    const size = skin ? skin.attachmentSize(file.size) : (formatBytes(file.size) ?? "");
    const status =
        state === "uploading"
            ? `uploading, ${percent} percent`
            : state === "queued"
              ? "waiting to upload"
              : state === "failed"
                ? `not sent: ${attachment.error ?? "upload failed"}`
                : undefined;
    const KindIcon = FILE_KIND_ICON[fileKindFromMime(file.type)];
    return (
        <div
            role="listitem"
            className={[
                "mj_StagedAttachment",
                thumbnail ? "mj_StagedAttachment_image" : "mj_StagedAttachment_file",
                `mj_StagedAttachment_${state}`,
            ].join(" ")}
            aria-label={[`${isImage ? "Image" : "File"} attachment, ${file.name}, ${size}`, status]
                .filter(Boolean)
                .join(", ")}
            title={attachment.error ? `${file.name}: ${attachment.error}` : file.name}
        >
            {thumbnail && onPreview ? (
                // The thumbnail is too small to tell one screenshot from another: it opens the
                // picture full size.
                <button
                    type="button"
                    className="mj_StagedAttachment_preview"
                    data-staged-id={attachment.id}
                    aria-label={`Preview ${file.name}`}
                    title={`Preview ${file.name}`}
                    onClick={(event) => onPreview(event.currentTarget)}
                >
                    <img className="mj_StagedAttachment_thumb" src={thumbnail} alt="" />
                </button>
            ) : thumbnail ? (
                <img className="mj_StagedAttachment_thumb" src={thumbnail} alt="" />
            ) : (
                <KindIcon className="mj_StagedAttachment_icon" aria-hidden />
            )}
            {(!thumbnail || skin) && (
                <span className="mj_StagedAttachment_meta">
                    <span className="mj_StagedAttachment_name">{file.name}</span>
                    <span className="mj_StagedAttachment_detail">
                        {state === "failed" ? (attachment.error ?? "Upload failed") : size}
                    </span>
                </span>
            )}
            {busy && (
                <span className="mj_StagedAttachment_progress" aria-hidden="true">
                    <span className="mj_StagedAttachment_progressFill" style={{ width: `${percent}%` }} />
                </span>
            )}
            {state === "failed" && !attachment.unsendable && (
                <button
                    type="button"
                    className="mj_StagedAttachment_retry"
                    aria-label={`Retry sending ${file.name}`}
                    title="Retry"
                    onClick={onRetry}
                >
                    <RefreshIcon aria-hidden />
                </button>
            )}
            {!busy && (
                <button
                    type="button"
                    className="mj_StagedAttachment_remove"
                    aria-label={`Remove ${file.name}`}
                    title="Remove"
                    onClick={onRemove}
                >
                    <CloseIcon aria-hidden />
                </button>
            )}
        </div>
    );
}

// Quiet keeps the helper pills out of the header until the header menu asks for them, per parent chat.
const shownHelperLists = new Set<string>();
const helperListWatchers = new Set<() => void>();
const watchHelperLists = (watch: () => void): (() => void) => {
    helperListWatchers.add(watch);
    return () => void helperListWatchers.delete(watch);
};
function toggleHelperList(parentId: string): void {
    if (!shownHelperLists.delete(parentId)) shownHelperLists.add(parentId);
    helperListWatchers.forEach((watch) => watch());
}

export function SubagentStrip({
    client,
    state,
    mode,
}: {
    client: MatronJournalClient;
    state: ClientState;
    mode: "parent" | "child";
}): React.ReactElement | null {
    const skin = useContext(ChatsLookContext);
    const selected = state.conversations.find((conversation) => conversation.id === state.selectedConversationId);
    const siblingOrChildParentId = mode === "parent" ? state.selectedConversationId : selected?.parent_convo_id;
    const siblingOrChildren = childrenOf(state.conversations, siblingOrChildParentId);
    const listShown = useSyncExternalStore(
        watchHelperLists,
        () => shownHelperLists.has(siblingOrChildParentId ?? ""),
        () => false,
    );
    const pillsHidden = useDisplayMode(client) === "quiet" && !!skin && !listShown && mode === "parent";
    // in child view the escape names its destination — look up the parent conversation.
    const parent =
        mode === "child" && selected?.parent_convo_id
            ? state.conversations.find((conversation) => conversation.id === selected.parent_convo_id)
            : undefined;
    if ((siblingOrChildren.length === 0 || pillsHidden) && !parent) return null;

    const runningFirst = (conversations: Conversation[]): Conversation[] => [
        ...conversations.filter((conversation) => conversation.session_state === "running"),
        ...conversations.filter((conversation) => conversation.session_state !== "running"),
    ];
    const ordered = runningFirst(siblingOrChildren);
    // What the slot beside the chat shows: the pill of a subagent open there is marked current.
    const sidePane = chatSidePane(state);
    return (
        // §10.11: a non-scrolling row — the back chip + hairline stay PINNED while only the
        // pill run scrolls, so the escape never scrolls off among many siblings.
        <div className="mj_SubagentStrip" role="group" aria-label="Subagents">
            {parent && (
                <>
                    <button
                        className="mj_SubagentBack"
                        type="button"
                        title="Back to the parent conversation (Esc)"
                        aria-label={`Back to ${skin ? skin.headerChatTitle(state, parent) : conversationTitle(parent)}`}
                        onClick={() => void client.selectConversation(parent.id)}
                    >
                        <ChevronLeftIcon className="mj_SubagentBack_icon" aria-hidden="true" />
                        <span className="mj_SubagentBack_name">
                            <TaggedTitle conversation={parent} agents={state.agents} />
                        </span>
                    </button>
                    <span className="mj_SubagentStrip_hairline" aria-hidden="true" />
                </>
            )}
            {ordered.length > 0 && !pillsHidden && (
                <div className="mj_SubagentStrip_run" role="list">
                    <span className="mj_SubagentStripLabel" aria-hidden="true">
                        {skin ? <skin.HelperLabel /> : "Subagents"}
                    </span>
                    {ordered.map((child) => {
                        const isCurrent = mode === "child" && child.id === state.selectedConversationId;
                        // In a parent, the subagent open in the pane beside it.
                        const inPane =
                            mode === "parent" && sidePane?.kind === "subchat" && sidePane.childId === child.id;
                        const isRunning = child.session_state === "running";
                        const outcomeStatus = accessibleOutcome(classifyOutcome(child));
                        const className = [
                            "mj_SubagentPill",
                            !isRunning && "mj_SubagentPill_finished",
                            (isCurrent || inPane) && "mj_SubagentPill_current",
                        ]
                            .filter(Boolean)
                            .join(" ");
                        return (
                            <div key={child.id} role="listitem" className="mj_SubagentPill_wrapper">
                                <button
                                    className={className}
                                    aria-label={`Open subagent ${skin?.chatTopicTitle(child) ?? conversationTitle(child)}, ${outcomeStatus}`}
                                    aria-current={isCurrent || inPane ? "true" : undefined}
                                    disabled={isCurrent}
                                    onClick={() => client.openSubChat(child.id)}
                                >
                                    {skin ? (
                                        <skin.HelperChip child={child} client={client} metadata />
                                    ) : (
                                        <>
                                            <WorkerMark
                                                conversation={child}
                                                className="mj_WorkerMark mj_SubagentPill_icon"
                                            />
                                            <OutcomeGlyph conversation={child} className="mj_SubagentPill_icon" />
                                            <span className="mj_SubagentPill_name">
                                                <TaggedTitle conversation={child} agents={state.agents} />
                                            </span>
                                        </>
                                    )}
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

/**
 * Surface A — the pinned conversation summary (design 2026-08). A running,
 * server-generated digest rendered as a bullet list, pinned between the SubagentStrip
 * and the Timeline. The bar IS the expand control; the body is aria-live="polite" so a
 * server refresh is announced without stealing the operator's focus. The feed landed in
 * Pinned summary: the owning bridge publishes its rolling digest to conversations.summary and
 * the call site in SignedInApp parses it via `conversationSummary()`. A conversation with
 * no digest passes null and this renders nothing at all.
 *
 */
export type ConversationSummary = {
    /** Condensed bullet lines (each rendered with a • marker). Server-clamped to 20. */
    bullets: string[];
    state?: "ready";
    /** Epoch-ms of the last server refresh. The relative label is derived client-side
        (repo wire convention: timestamps are epoch-ms, relative text is recomputed on the
        client — a server-formatted "Nm ago" string would freeze when the feed does not
        republish an unchanged summary every minute). */
    updatedAtMs?: number;
};

/** Bullets longer than this clamp to 2 lines with an in-place Expand control. */
const PINNED_SUMMARY_CLAMP_CHARS = 160;

export function PinnedSummary({
    summary,
    defaultCollapsed = false,
    skin,
    source,
}: {
    summary: ConversationSummary | null;
    defaultCollapsed?: boolean;
    skin?: ChatsSkin;
    source?: string;
}): React.ReactElement | null {
    const bodyId = useId();
    const [collapsed, setCollapsed] = useState(defaultCollapsed);
    const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set<number>());
    // Ticks once a minute so the "updated Nm ago" label advances on an idle page instead of
    // freezing at render time (the label is derived client-side from updatedAtMs).
    const now = useMinuteClock();
    // Per-bullet Expand is keyed by array index, so a refresh that reorders bullets must clear
    // it, or an unrelated new bullet inherits the old expansion. The call site additionally keys
    // <PinnedSummary> by conversation id, so collapsed/expanded reset on a conversation switch.
    const bulletsKey = JSON.stringify(summary?.bullets ?? []);
    useEffect(() => {
        setExpanded(new Set<number>());
    }, [bulletsKey]);
    if (!summary || summary.bullets.length === 0) {
        return null;
    }
    const bullets = summary.bullets;
    const blocks = skin?.summaryBlocks(source ?? "");
    const lead = blocks?.[0]?.text ?? bullets[0] ?? "";
    const toggleExpanded = (index: number): void => {
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(index)) next.delete(index);
            else next.add(index);
            return next;
        });
    };
    return (
        <div className="mj_PinnedSummary" data-collapsed={collapsed ? "true" : "false"}>
            <button
                type="button"
                className="mj_PinnedSummary_bar"
                aria-expanded={!collapsed}
                aria-controls={bodyId}
                onClick={() => setCollapsed((value) => !value)}
            >
                <PinIcon className="mj_PinnedSummary_pin" aria-hidden />
                <span className="mj_PinnedSummary_label">Summary</span>
                <span className="mj_PinnedSummary_lead">{collapsed ? lead : ""}</span>
                {summary.updatedAtMs !== undefined ? (
                    <span className="mj_PinnedSummary_meta">updated {formatSampleAge(now - summary.updatedAtMs)}</span>
                ) : null}
                <ChevronDownIcon className="mj_PinnedSummary_chev" aria-hidden />
            </button>
            {!collapsed && (
                <div className="mj_PinnedSummary_body" id={bodyId} aria-live="polite">
                    <div className="mj_PinnedSummary_scroll">
                        {skin && blocks ? (
                            <skin.SummaryBody blocks={blocks} />
                        ) : (
                            <ul className="mj_PinnedSummary_list">
                                {bullets.map((text, index) => {
                                    const clampable = text.length > PINNED_SUMMARY_CLAMP_CHARS;
                                    const open = expanded.has(index);
                                    return (
                                        <li key={index} className="mj_PinnedSummary_item">
                                            <span
                                                className={
                                                    clampable && !open ? "mj_PinnedSummary_item_clamp" : undefined
                                                }
                                            >
                                                {text}
                                            </span>
                                            {clampable && (
                                                <button
                                                    type="button"
                                                    className="mj_PinnedSummary_more"
                                                    onClick={() => toggleExpanded(index)}
                                                >
                                                    {open ? "Show less" : "Expand"}
                                                </button>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

/** Shared transcript state: fold replies and card outcomes before hiding display-only events. */
function foldTranscript(events: readonly JournalEvent[], voiceLookups: VoiceNoteLookups) {
    const queuedReleasePromptSeqs = new Set<number>();
    const legacyQueuePromptSeqs = new Set<number>();
    const permissionRequestSeqs = new Set<number>();
    const answeredPromptReplies = new Map<string, { choice?: string }>();
    const spawnOutcomes = new Map<string, EventPayload>();
    for (const event of events) {
        if (event.type === "permission_request") permissionRequestSeqs.add(event.seq);
        else if (event.type === "prompt") {
            if (asString(event.payload.kind) === "queued_release") queuedReleasePromptSeqs.add(event.seq);
            else if (isLegacyQueuePrompt(event)) legacyQueuePromptSeqs.add(event.seq);
        } else if (event.type === "prompt_reply") {
            const targetSeq = asNumber(event.payload.target_seq, Number.NaN);
            if (Number.isSafeInteger(targetSeq) && targetSeq >= 0) {
                const choice = asString(event.payload.choice, asString(event.payload.label)) || undefined;
                answeredPromptReplies.set(`${event.convo_id}:${targetSeq}`, { choice });
            }
        } else if (event.type === "spawn_outcome" && typeof event.payload.request_id === "string") {
            spawnOutcomes.set(event.payload.request_id, event.payload);
        }
    }
    const itemCards = foldItemCards(events);
    const voiceNotes = foldVoiceNotes(events, voiceNoteJournalWords(voiceLookups));
    const agentChatResolutions = readAgentChatResolutions(events);
    const coordinatorDecisions = readCoordinatorDecisions(events);
    const visibleEvents = events.filter(
        (event) =>
            !isFoldedTranscriptEvent(event, {
                queuedReleasePromptSeqs,
                legacyQueuePromptSeqs,
                permissionRequestSeqs,
                itemCards,
                voiceNotes,
            }),
    );
    return {
        visibleEvents,
        voiceNotes,
        answeredPromptReplies,
        spawnOutcomes,
        itemCards,
        agentChatResolutions,
        coordinatorDecisions,
    };
}

// The subagent pane's rows: what the chat's own transcript shows for a read-only subagent, with
// the same folding (answered prompts, released queue items, decided permissions, restated item
// cards, spawn and chat-request outcomes).
function subChatTranscript(events: JournalEvent[], client: MatronJournalClient, skin?: ChatsSkin): SubChatRow[] {
    const {
        visibleEvents,
        voiceNotes,
        answeredPromptReplies,
        spawnOutcomes,
        itemCards,
        agentChatResolutions,
        coordinatorDecisions,
    } = foldTranscript(events, client.voiceNoteLookups);
    const queueEvents = events;
    const rows = (skin?.quietTranscript(visibleEvents) ?? visibleEvents).map((event) => ({ kind: "event", event }));
    return (skin?.groupMediaRows(rows, events, (id) => client.isMediaExpired(id)) ?? rows).map(
        ({ event, mediaEvents }: { event: JournalEvent; mediaEvents?: JournalEvent[] }) => ({
            event,
            content:
                skin && mediaEvents ? (
                    <skin.ChatMedia client={client} events={mediaEvents} />
                ) : (
                    <EventContent
                        client={client}
                        event={event}
                        answeredPromptReplies={answeredPromptReplies}
                        spawnOutcomes={spawnOutcomes}
                        agentChatResolutions={agentChatResolutions}
                        coordinatorDecisions={coordinatorDecisions}
                        itemCards={itemCards}
                        isReadOnly
                        queueEvents={queueEvents}
                        voiceNoteWords={voiceNotes.words.get(event.seq)}
                    />
                ),
        }),
    );
}

// Settings, files and task detail can use their new looks independently of Chats.
const DeferredFeedbackToast = deferred(
    () => import("./new/primitives/primitives").then((module) => module.FeedbackToast),
    () => null,
    false,
);

function SignedInApp({ client, state }: { client: MatronJournalClient; state: ClientState }): React.ReactElement {
    const [feedback, showFeedback] = useState<Feedback>();
    const shellVariant = useLook("shell");
    const shellLook = process.env.MATRON_FIXTURES === "false" ? "new" : shellVariant;
    const chatsLook = useLook("chats");
    const shellHistory = useShellHistory(client, undefined, shellLook === "new");
    const installedWindow = useInstalledWindow();
    const addressNotFound = shellLook === "new" && shellHistory.unresolved !== null;
    const leftPanel = useLeftPanelResize(
        shellLook === "new",
        chatsLook === "new" ? CHATS_LIST_DEFAULT_WIDTH : LEFT_PANEL_DEFAULT_WIDTH,
    );
    const [draftReloadTicks, setDraftReloadTicks] = useState<Record<string, number>>({});
    const [bodyEl, setBodyEl] = useState<HTMLElement | null>(null);
    // The new Chats look's skin, once loaded; undefined renders the current look.
    const chatsSkin = useChatsLook();
    useEffect(() => {
        if (!chatsSkin) showFeedback(undefined);
    }, [chatsSkin]);
    // The new tasks look, once its chunk is here: its styles for the chat's item cards are scoped
    // under the wrapper's attribute (the tracker and the tasks pane switch their own markup).
    const tasksLook = useTasksLook();
    // Meter count drives the usage collapse threshold: the synthetic ctx bar, each non-blank
    // account limit, and the host cpu/ram meters. >4 (host cpu/ram present) needs the wider
    // pane before the 3-column grid renders inline instead of collapsing to the popover.
    // Derived from the SAME builder the headers render, and filtered by the same non-blank
    // label rule UsageCluster applies, so the count cannot disagree with what is on screen —
    // counting status.limits alone undercounts by two now that the host meters are
    // synthesized from status.vitals rather than carried inside limits[].
    const meterCount = buildUsageMeters(
        state.sessionStatus,
        state.sessionStatus?.limits?.filter((limit) => limit.label.trim()),
        boxVitalsOf(state, client.selectedConversation()),
    ).filter((meter) => meter.label.trim()).length;
    const collapse = useAdaptiveHeader(bodyEl, meterCount);
    // The command palette puts the caret back in the composer on screen after a pick.
    const appContent = useRef<HTMLDivElement>(null);
    // Desktop notifications and the unread count in the title / app badge, while signed in.
    useEffect(() => notificationsFor(client).start(), [client]);
    // A voice note outlives every page but not the signed-in app: leaving it releases the microphone.
    useEffect(() => () => voiceNoteSessionFor(client).reset(), [client]);
    const voiceNoteBarVisible = useVoiceNoteBarVisible(client);
    const openVoiceNoteTarget = useCallback(
        (kind: string, contextKey: string): void => {
            if (kind === "conversation") void client.selectConversation(contextKey);
            else if (kind === "item") client.openTrackerItem(Number(contextKey));
        },
        [client],
    );
    // Settings, the tracker and the other sheets load in their own chunks: fetch them once the
    // first screen is up, so they open instantly later.
    useEffect(() => {
        let cancelled = false;
        let cancelIdle: (() => void) | undefined;
        // Do not start unrelated lazy downloads while the first screen is still waiting for
        // its skin; the idle loader then waits for a quiet moment.
        void preloadSignedInSkins().then(() => {
            if (!cancelled) cancelIdle = preloadDeferredUi();
        });
        return () => {
            cancelled = true;
            cancelIdle?.();
        };
    }, []);
    const drafts = useMemo(() => makeDraftStore(state.session, true), [state.session]);
    // Staged files, unsaved drafts and attachments the outbox couldn't save outlive the open
    // conversation, but not the page: the browser asks before closing or reloading it, and only while
    // something would really be lost. Messages and attachments already in the outbox are safe.
    useEffect(() => {
        const guard = (event: BeforeUnloadEvent): void => {
            const { selectedConversationId } = client.getSnapshot();
            // What was typed in the last moment may not be saved yet.
            if (selectedConversationId) drafts.persist(selectedConversationId);
            if (!drafts.hasMemoryOnlyDrafts() && !client.hasUnsafeUnsentWork()) return;
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", guard);
        return () => window.removeEventListener("beforeunload", guard);
    }, [client, drafts]);
    const sendingConvos = useRef<Set<string>>(new Set());
    const draftRevisions = useRef<Map<string, number>>(new Map());
    // Sent-message recall is per account, like the drafts; it lives for the page session only.
    const sentHistory = useMemo(() => new SentMessageHistory(), [state.session]); // eslint-disable-line react-hooks/exhaustive-deps

    // Markdown attachment preview: a side panel to the right of the conversation or item.
    const markdownPreview = useMarkdownPreviewPanel();
    // The file preview asks first when a file link opens.
    const filePreviewIntercept = useRef<FileLinkIntercept | undefined>(undefined);
    const fileViewer = useFileViewerPanel(markdownPreview.close, filePreviewIntercept);
    const closeFileViewer = fileViewer.close;
    useEffect(() => {
        if (markdownPreview.target) closeFileViewer();
    }, [markdownPreview.target, closeFileViewer]);
    const closeMarkdownPreviewPanel = markdownPreview.close;
    const closeFileViewerPanel = fileViewer.close;
    // The chat's side pane gives up the slot: one panel at a time (new/side-panel/side-panel.ts).
    const closeSidePane = useCallback(() => {
        const pane = chatSidePane(client.getSnapshot());
        if (pane?.kind === "subchat") client.closeSubChat();
        else if (pane?.kind === "tasks") client.toggleChatTasks(false);
    }, [client]);
    // The file preview takes the slot beside the view: the panels and the chat's side pane give it up.
    // A file from the task sidebar covers it instead (FilePreviewRoot), keeping its draft.
    const closePreviewNeighbours = useCallback(
        (keepTasks?: boolean) => {
            closeMarkdownPreviewPanel();
            closeFileViewerPanel();
            if (!keepTasks) closeSidePane();
        },
        [closeSidePane, closeMarkdownPreviewPanel, closeFileViewerPanel],
    );
    // So do the Markdown inspector and the file viewer when they open.
    const inspectorOpen = Boolean(markdownPreview.target || fileViewer.target);
    useEffect(() => {
        if (inspectorOpen) closeSidePane();
    }, [inspectorOpen, closeSidePane]);
    // Every tracker link in markdown shows what its number points at (tracker-link-title.tsx).
    const trackerLinkInfo = useCallback<TrackerLinkInfo>((user, num) => client.trackerLinkInfo(user, num), [client]);
    const closeMarkdownPreview = markdownPreview.close;
    // Compare with the initial view so a file deep link opened on mount stays open.
    const previewView = [
        state.selectedConversationId,
        state.trackerView?.open,
        state.trackerView?.view,
        state.trackerView?.selectedItemId,
    ];
    const previousPreviewView = useRef(previewView);
    // It belongs to the view it was opened from: moving to another conversation or item closes it.
    useEffect(() => {
        if (previewView.some((value, index) => value !== previousPreviewView.current[index])) {
            closeMarkdownPreview();
            closeFileViewer();
        }
        previousPreviewView.current = previewView;
    }, [
        state.selectedConversationId,
        state.trackerView?.open,
        state.trackerView?.view,
        state.trackerView?.selectedItemId,
        closeMarkdownPreview,
        closeFileViewer,
    ]);

    const selected = client.selectedConversation();
    const childMode = selected != null && isSubChat(selected);
    const peopleChat = selected?.people_chat;

    // §10.11.E: Escape unwinds ONE layer at a time, outermost-last. Inner layers (source
    // viewer, upload/new-session modals, open menus) own their own Escape and close first;
    // this handler is the INNERMOST rung — when nothing else is open and you are inside a
    // subagent, Escape returns to the parent (the same action as the back chip). The
    // DOM-presence guard enforces "one layer per press": while any overlay is still mounted
    // (it hasn't unmounted yet during this same keydown), this rung defers to it.
    const parentId = childMode ? selected?.parent_convo_id : undefined;
    const hasParent = Boolean(
        parentId && parentId !== selected?.id && state.conversations.some((c) => c.id === parentId),
    );
    useEffect(() => {
        if (!hasParent || !parentId) return undefined;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || event.defaultPrevented || state.trackerView?.view === "settings") return;
            // Any inner overlay still mounted → it owns this press; defer.
            if (document.querySelector(ESCAPE_OWNERS + ",.mj_MdPreview,[data-side-panel]")) return;
            event.preventDefault();
            void client.selectConversation(parentId);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [hasParent, parentId, client, state.trackerView?.view]);

    // The new frame binds its own keys (Alt+digit in a browser tab, the full set in the installed
    // window); the current frame keeps today's.
    const newShell = shellLook === "new";
    useGoToNumberShortcut(client, !newShell);
    // Ctrl/⌘F finds in the conversation on screen; with none open the browser keeps the key.
    const selectedChat = Boolean(state.selectedConversationId) && !state.trackerView?.open;
    const chatOnScreen = selectedChat && !state.opsView?.open;
    useFindInChatShortcut(client, !newShell && selectedChat && (!peopleChat || !chatOnScreen));
    const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
    useShortcutCommand("showShortcuts", () => setShortcutSheetOpen(true));
    const showDestination = (destination: ShellDestination): void => {
        if (destination === "ops") {
            if (!state.opsView?.open) client.openOpsView();
            return;
        }
        if (destination === "chats") {
            // As the rail's Chats: the list, never the Coordinator.
            client.showChats(windowAtMost(SHELL_STACKED_MAX, false));
            return;
        }
        client.closeOpsView();
        void showSection(
            client,
            destination === "forYou" ? "decisions" : destination === "coordinator" ? "coordinator" : destination,
        );
    };
    useShellShortcuts(
        {
            destination: showDestination,
            search: () => client.openSearch(),
            gotoNumber: () => client.openGoToNumber(),
            findInChat: chatOnScreen && !peopleChat ? () => client.openChatSearch() : undefined,
            searchAll: () => dispatchShortcutCommand("searchAllChats"),
            newSession: () => dispatchShortcutCommand("newSession"),
            jumpToMine: () => void client.jumpToLastOwnMessage(),
            back: shellHistory.back,
            forward: shellHistory.forward,
            settings: () => dispatchShortcutCommand("openSettings"),
            showShortcuts: () => setShortcutSheetOpen(true),
        },
        { enabled: newShell },
    );

    const reloadDraft = useCallback(
        (conversationId: string) =>
            setDraftReloadTicks((ticks) => ({ ...ticks, [conversationId]: (ticks[conversationId] ?? 0) + 1 })),
        [],
    );
    // ⇧⌘K: the slash palette, for a conversation with a composer on screen (Mac: the chat view's).
    const [paletteOpen, setPaletteOpen] = useState(false);
    const composerConvo =
        state.selectedConversationId &&
        !state.trackerView?.open &&
        !childMode &&
        !peopleChat &&
        (!chatsSkin || (!addressNotFound && !state.opsView?.open))
            ? state.selectedConversationId
            : null;
    useEffect(() => setPaletteOpen(false), [composerConvo]);
    useAppShortcuts(client, {
        enabled: true,
        paletteOnly: newShell,
        onCommandPalette: composerConvo ? () => setPaletteOpen((open) => !open) : undefined,
    });
    // A pick replaces the draft with the command, ready for arguments, as the composer's own palette does.
    const pickCommand = (command: BotCommand): void => {
        setPaletteOpen(false);
        if (!composerConvo) return;
        const text = applyCommand(command.trigger);
        sentHistory.endRecall();
        draftRevisions.current.set(composerConvo, (draftRevisions.current.get(composerConvo) ?? 0) + 1);
        drafts.setDraft(composerConvo, text);
        drafts.persist(composerConvo);
        reloadDraft(composerConvo);
        requestAnimationFrame(() => {
            // A dialog opened in the meantime (the palette again, at once) keeps its focus.
            if (document.activeElement?.closest('[aria-modal="true"]')) return;
            const input = appContent.current?.querySelector<HTMLTextAreaElement>(".mj_ComposerInput_input");
            input?.focus();
            input?.setSelectionRange(text.length, text.length);
        });
    };

    // The one pane beside the chat: a subagent (opened from a Subtask line or a subagent pill) or
    // the chat's Tasks & decisions. Only the subagent pane measures the chat area; the Tasks pane
    // decides from its own media query whether it covers the chat.
    const sidePane = chatSidePane(state);
    // The task sidebar open in the new tasks look: a file tapped in it opens the preview in its place.
    const tasksBeneath = tasksLook && sidePane?.kind === "tasks" && !!state.chatTasks;
    // Per chat, the pane that was open comes back with the chat (new/side-panel/side-panel.ts).
    const sidePaneChat = chatOnScreen ? state.selectedConversationId : undefined;
    const chatAreaRef = useRef<HTMLDivElement>(null);
    const fixtureDocs = useContext(DocsSourceContext);
    const docsChat =
        chatsSkin &&
        selected &&
        !childMode &&
        !addressNotFound &&
        !shellHistory.more &&
        !peopleChat &&
        (state.docsEnabled || fixtureDocs?.enabled)
            ? sidePaneChat
            : undefined;
    const [chatDocs, publishDocs] = useState<ChatDocs>();
    const docs =
        docsChat && chatDocs?.conversationId === docsChat && chatDocs?.account === state.session ? chatDocs : undefined;
    const narrowDocs = docs?.narrow === true;
    useChatSidePanelMemory(client, sidePaneChat, sidePane, inspectorOpen || Boolean(docs?.selected));
    // The chat's side pane opening takes the slot from the Markdown inspector and the file viewer.
    const sidePaneOpen = sidePane?.kind;
    useEffect(() => {
        if (sidePaneOpen) {
            closeMarkdownPreviewPanel();
            closeFileViewerPanel();
        }
    }, [sidePaneOpen, closeMarkdownPreviewPanel, closeFileViewerPanel]);
    const [settingsHost, setSettingsHost] = useState<HTMLDivElement | null>(null);
    const chatArea = useChatArea(appContent, chatAreaRef, sidePane?.kind === "subchat");
    const helperCoversChat = sidePane?.kind === "subchat" && paneCoversChat(chatArea, Boolean(chatsSkin));
    const helperParent = sidePane?.kind === "subchat" ? sidePane.parentId : undefined;
    const helperOpener = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        const active = document.activeElement;
        helperOpener.current =
            helperParent && active instanceof HTMLElement && active !== document.body ? active : null;
    }, [helperParent]);
    useLayoutEffect(() => {
        // Take the opener above before making the chat inert, even if the pane is still loading.
        if (chatsSkin) chatAreaRef.current?.toggleAttribute("inert", helperCoversChat);
    }, [chatsSkin, helperCoversChat]);

    // Back and Forward in the installed window: one set, in the header of what is on screen.
    // The width steps are read from the frame's wrapper, the container its stylesheet queries.
    const appWrapper = useRef<HTMLDivElement>(null);
    const shellSteps = useShellSteps(appWrapper, shellLook === "new");
    const phoneHomeScreen = shellLook === "new" && isPhoneHomeScreen();
    useLayoutEffect(() => {
        const frame = appWrapper.current;
        const viewport = window.visualViewport;
        if (!frame || !viewport) return;
        let active = true;
        let stop: (() => void) | undefined;
        void import(/* webpackChunkName: "keyboard" */ "./keyboard-viewport").then(
            ({ watchKeyboard }) => {
                if (active) stop = watchKeyboard(frame, viewport, phoneHomeScreen, SHELL_PHONE_MAX);
            },
            () => undefined,
        );
        return () => {
            active = false;
            stop?.();
        };
    }, [phoneHomeScreen]);
    // Without its tab bar (the chunk failed to load) a phone keeps the rail: see shell.pcss.
    const tabBarStatus = useDeferredStatus(ShellTabBar);
    const { more, dismissMore } = shellHistory;
    useEffect(() => {
        if (shellLook === "new" && more && (!shellSteps.phone || tabBarStatus === "failed")) dismissMore();
    }, [shellLook, more, shellSteps.phone, tabBarStatus, dismissMore]);
    const slot = historySlot(
        {
            trackerOpen: Boolean(state.trackerView?.open),
            opsOpen: Boolean(state.opsView?.open),
            chatOpen: Boolean(state.selectedConversationId),
            notFound: addressNotFound,
            coordinator: shellTab(state) === "coordinator",
            chatCover: helperCoversChat
                ? "subchat"
                : sidePane?.kind === "tasks" && state.chatTasks
                  ? "tasks"
                  : undefined,
        },
        shellSteps.stacked,
    );
    // Follow the same resolved locations that the shell writes into browser history.
    // A list or loading item does not become a recent detail; signing out drops the stack.
    const [visits, setVisits] = useState<Visit[]>([]);
    const historyActive = newShell && shellSteps.phone;
    const location = historyActive ? routeFromState(state, state.session?.username ?? "") : undefined;
    const route = location?.route;
    const visitId = route?.kind === "chat" ? route.conversationId : undefined;
    const visitNum = route?.kind === "number" && route.numberKind === "item" ? route.num : undefined;
    const current = visitId !== undefined || visitNum !== undefined ? location?.path : undefined;
    const item = state.trackerItem?.item;
    const conversation = visitId === undefined ? undefined : state.conversations.find((row) => row.id === visitId);
    const visitKind = visitNum !== undefined && item?.num === visitNum ? item.kind : undefined;
    const visitBox = conversation ? chatsSkin?.headerBoxName(state, conversation) : undefined;
    const visitPin = conversation
        ? state.journalPins
            ? state.journalPins.find((pin) => pin.convo_id === conversation.id)
            : state.pinnedIds.has(conversation.id)
              ? true
              : undefined
        : undefined;
    const pin = visitPin === true ? true : visitPin ? pinGlyph(visitPin) : undefined;
    const room = Boolean(conversation && isRoomConversation(conversation));
    const boxLetter = boxInitial(visitBox);
    const boxColor = visitBox ? boxSlot(visitBox) : undefined;
    const routeTitle = location?.title.replace(/ — Matron$/, "") ?? "";
    const title =
        chatsSkin && conversation
            ? chatsSkin.headerChatTitle(state, conversation)
            : visitPin && visitPin !== true
              ? visitPin.label
              : conversation
                ? splitTitle(conversationTitle(conversation)).title || routeTitle
                : routeTitle;
    // Memoize by display primitives so transcript/roster updates cannot churn the stack.
    const visit = useMemo<Visit | undefined>(() => {
        if (!current) return undefined;
        if (visitNum !== undefined && visitKind)
            return { key: current, kind: "item", num: visitNum, itemKind: visitKind, title };
        if (visitId !== undefined)
            return { key: current, kind: "chat", id: visitId, title, room, boxLetter, boxColor, pin };
        return undefined;
    }, [current, visitNum, visitKind, visitId, title, room, boxLetter, boxColor, pin]);
    useLayoutEffect(() => {
        if (!historyActive || !visit || shellHistory.more || addressNotFound) return;
        setVisits((stack) => recordVisit(stack, visit));
    }, [historyActive, visit, shellHistory.more, addressNotFound]);
    const chooseVisit = useVisitChooser(client);
    const backHistory = useMemo(
        () => (historyActive ? { current, visits, choose: chooseVisit } : undefined),
        [historyActive, current, visits, chooseVisit],
    );
    const { canBack, canForward, back, forward } = shellHistory;
    const shellHistoryArrows = useMemo(
        () =>
            shellLook === "new" && installedWindow
                ? { controls: { canBack, canForward, back, forward }, slot, phone: shellSteps.phone }
                : undefined,
        [shellLook, installedWindow, canBack, canForward, back, forward, slot, shellSteps.phone],
    );

    // Quiet has no "large conversation" bar: Compact is in the ⋯ menu.
    const hideCompactNudge = useDisplayMode(client) === "quiet" && !!chatsSkin;
    const findInChat =
        state.chatSearch && state.chatSearch.conversationId === state.selectedConversationId ? (
            <FindInChatBar client={client} search={state.chatSearch} skin={chatsSkin} />
        ) : null;
    // Remount disclosure when either the conversation or its look changes.
    const summaryConversation = state.conversations.find(
        (conversation) => conversation.id === state.selectedConversationId,
    );
    // The Coordinator chat shows no pinned summary: it runs for weeks across every topic, so a
    // two-line rolling summary of it says nothing useful.
    const coordinatorOpen = !!state.coordinatorConvoId && state.selectedConversationId === state.coordinatorConvoId;
    const pinnedSummary = coordinatorOpen ? null : (
        <PinnedSummary
            key={`summary:${state.selectedConversationId ?? "no-convo"}:${chatsSkin ? "new" : "current"}`}
            defaultCollapsed={Boolean(chatsSkin)}
            summary={conversationSummary(summaryConversation)}
            skin={chatsSkin}
            source={summaryConversation?.summary}
        />
    );

    const subagentStrip = <SubagentStrip client={client} state={state} mode={childMode ? "child" : "parent"} />;

    const connectionInChat = chatsSkin?.connectionInChat(state, addressNotFound);
    const dropAllowed = !peopleChat && (!chatsSkin || (!shellSteps.phone && !childMode));
    const drop = useFileDrop(
        dropAllowed,
        (files) => {
            if (!childMode) client.stageFiles(files);
        },
        state.selectedConversationId,
    );
    const closeDoc = docs?.close;
    const openDocLink = useCallback<MatronJournalClient["openTrackerLink"]>(
        (kind, target) => {
            closeDoc?.();
            client.openTrackerLink(kind, target);
        },
        [client, closeDoc],
    );
    const docPanel = docs?.selected && (
        <docs.Panel
            writable={
                composerConvo === docs.conversationId &&
                state.connection === "online" &&
                !state.archivedIds.has(docs.conversationId) &&
                selected?.session_state !== "closed" &&
                selected?.session_state !== "archived" &&
                !failedSends(state.pendingMessages, state.composerAttachments[docs.conversationId]).size
            }
            docs={docs}
            narrow={narrowDocs}
            host={chatAreaRef}
            onTrackerLink={openDocLink}
        />
    );
    const chatView = state.selectedConversationId ? (
        <div className={`mj_ChatView${drop.active ? " mj_ChatView_dragActive" : ""}`} {...drop.handlers}>
            {drop.active && (
                <div className="mj_DragOverlay" {...(chatsSkin ? lookAttribute("new") : {})} aria-hidden="true">
                    Drop files to attach
                </div>
            )}
            <div
                ref={setBodyEl}
                className="mj_ChatView_body"
                data-layout="bubble"
                {...(chatsSkin && coordinatorOpen ? { "data-coordinator": "" } : {})}
                {...(chatsSkin || peopleChat
                    ? lookAttribute("new")
                    : chatsLook === "current"
                      ? { "data-palette": "current" }
                      : {})}
            >
                {peopleChat ? (
                    <PeopleScreen
                        key={peopleChat.convo_id}
                        chat={peopleChat}
                        reloadDraft={reloadDraft}
                        draftRevisions={draftRevisions}
                        client={client}
                        state={state}
                        render={(header, timeline, composer) => (
                            <>
                                <ChatHeader client={client} state={state} peopleHeader={header} />
                                <Timeline client={client} state={state} people={timeline} />
                                <Composer
                                    client={client}
                                    state={state}
                                    people={composer}
                                    drafts={drafts}
                                    draftReloadTick={draftReloadTicks[state.selectedConversationId ?? ""] ?? 0}
                                    reloadDraft={reloadDraft}
                                    sendingConvos={sendingConvos}
                                    draftRevisions={draftRevisions}
                                    sentHistory={sentHistory}
                                />
                            </>
                        )}
                    />
                ) : (
                    <>
                        {childMode ? (
                            <SubChatHeader client={client} state={state} collapse={collapse} />
                        ) : (
                            <ChatHeader
                                client={client}
                                state={state}
                                collapse={collapse}
                                onDocumentBack={
                                    narrowDocs && docs?.selected && docs.reading ? () => docs.close(true) : undefined
                                }
                            />
                        )}
                        {narrowDocs && docs?.selected && (
                            <>
                                <docs.ui.DocsPhoneSwitch docs={docs} />
                                {docPanel}
                            </>
                        )}
                        {/* In the new look Find in chat stays first, then the helper strip directly
                    above the summary. The compact nudge stays below the summary. */}
                        {chatsSkin && findInChat}
                        {chatsSkin && subagentStrip}
                        {chatsSkin && pinnedSummary}
                        {!childMode && !hideCompactNudge && (
                            <CompactNudge
                                key={state.selectedConversationId}
                                context={state.sessionStatus?.context}
                                send={(command) => client.sendMessage(command, state.selectedConversationId)}
                            />
                        )}
                        {!chatsSkin && subagentStrip}
                        {!chatsSkin && pinnedSummary}
                        {!chatsSkin && findInChat}
                        {connectionInChat && <ConnectionBanner client={client} state={state} skin={chatsSkin} />}
                        <RichTextContext.Provider value={Boolean(chatsSkin)}>
                            <Timeline client={client} state={state} isReadOnly={childMode} />
                        </RichTextContext.Provider>
                        {childMode ? (
                            <ReadOnlyHint />
                        ) : (
                            <Composer
                                client={client}
                                state={state}
                                drafts={drafts}
                                draftReloadTick={draftReloadTicks[state.selectedConversationId] ?? 0}
                                reloadDraft={reloadDraft}
                                sendingConvos={sendingConvos}
                                draftRevisions={draftRevisions}
                                sentHistory={sentHistory}
                            />
                        )}
                    </>
                )}
            </div>
        </div>
    ) : null;

    const app = (
        <MarkdownPreviewContext.Provider value={markdownPreview.context}>
            <TrackerLinkInfoContext.Provider value={trackerLinkInfo}>
                <div
                    ref={appWrapper}
                    className="mj_App_wrapper"
                    data-shell={shellLook === "new" ? "new" : undefined}
                    data-installed-window={newShell && installedWindow ? "" : undefined}
                    data-phone-home-screen={phoneHomeScreen ? "" : undefined}
                    data-tabbar={
                        shellLook !== "new"
                            ? undefined
                            : tabBarStatus === "failed"
                              ? "failed"
                              : more || shellTabBarVisible(state)
                                ? "on"
                                : undefined
                    }
                    data-chat-list={shellLook === "new" && !shellChatListShown(state) ? "hidden" : undefined}
                    data-tasks={tasksLook ? "new" : undefined}
                >
                    {!(connectionInChat || (peopleChat && chatOnScreen && !addressNotFound)) && (
                        <ConnectionBanner client={client} state={state} skin={chatsSkin} />
                    )}
                    <UpdatePrompt skin={chatsSkin} />
                    {state.session &&
                        state.passkey?.key &&
                        (state.passkey.phase === "awaiting_attach" || state.passkey.phase === "needs_attach") && (
                            <PasskeyPrompt client={client} />
                        )}
                    {newShell && shortcutSheetOpen && <ShortcutSheet onClose={() => setShortcutSheetOpen(false)} />}
                    <div ref={appContent} className="mj_App">
                        <ConversationList
                            client={client}
                            state={state}
                            width={leftPanel.width}
                            settingsHost={settingsHost}
                        />
                        <div
                            className="mj_ResizeHandle mj_ResizeHandle--horizontal"
                            data-id="lp-resizer"
                            {...leftPanel.handle}
                        >
                            <div />
                        </div>
                        <div
                            ref={chatAreaRef}
                            // Covered by the subagent pane, the chat stays mounted but out of reach.
                            inert={chatsSkin ? undefined : helperCoversChat}
                            className={`mj_ChatView_wrapper ${mainSurfaceOpen(state) || addressNotFound ? "" : "mj_Chat_mobileHidden"}${voiceNoteBarVisible ? " mj_ChatView_wrapper_voiceNote" : ""}`}
                        >
                            {addressNotFound ? (
                                <AddressNotFound
                                    onHome={() => client.openTrackerView({ view: "inbox" })}
                                    reason={shellHistory.unresolved?.reason}
                                    num={
                                        shellHistory.unresolved?.route.kind === "number"
                                            ? shellHistory.unresolved.route.num
                                            : undefined
                                    }
                                />
                            ) : state.trackerView?.open && state.trackerView.view === "settings" ? (
                                <div
                                    ref={setSettingsHost}
                                    style={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0 }}
                                />
                            ) : state.trackerView?.open ? (
                                <TrackerPane
                                    client={client}
                                    state={state}
                                    visible={!(newShell && shellSteps.phone && more)}
                                />
                            ) : state.opsView?.open ? (
                                <BoxesPage client={client} state={state} />
                            ) : state.selectedConversationId ? (
                                chatView
                            ) : (
                                <WelcomeScreen brand={state.config.brand || "Matron"} />
                            )}
                            <VoiceNoteBar client={client} onOpen={openVoiceNoteTarget} />
                        </div>
                        {/* One slot beside the chat, shared by Docs, Tasks and helper sessions. */}
                        {!narrowDocs && docPanel ? (
                            docPanel
                        ) : sidePane?.kind === "subchat" ? (
                            <SubChatPane
                                key={sidePane.parentId}
                                client={client}
                                conversations={state.conversations}
                                parentId={sidePane.parentId}
                                childId={sidePane.childId}
                                area={chatArea}
                                host={chatAreaRef}
                                opener={helperOpener}
                                transcript={(events, client) => subChatTranscript(events, client, chatsSkin)}
                            />
                        ) : sidePane?.kind === "tasks" && state.chatTasks ? (
                            <ChatTasksPane
                                client={client}
                                pane={state.chatTasks}
                                convoId={sidePane.convoId}
                                conversations={state.conversations}
                            />
                        ) : null}
                        {fileViewer.target ? (
                            <FileViewerPanel client={client} target={fileViewer.target} onClose={fileViewer.close} />
                        ) : null}
                        <FilePreviewHost
                            client={client}
                            row={appContent}
                            host={chatAreaRef}
                            split={Boolean(state.trackerView?.open)}
                            intercept={filePreviewIntercept}
                            items={Boolean(chatsSkin && chatOnScreen)}
                            docsOpen={Boolean(docs?.selected)}
                            othersOpen={Boolean(
                                markdownPreview.target || fileViewer.target || (sidePane && !tasksBeneath),
                            )}
                            tasks={tasksBeneath}
                            convoId={sidePaneChat}
                            closeOthers={
                                docs?.selected
                                    ? (keepTasks) => {
                                          docs.close();
                                          closePreviewNeighbours(keepTasks);
                                      }
                                    : closePreviewNeighbours
                            }
                            viewKey={filePreviewViewKey(previewView, state.opsView?.open)}
                        />
                        {markdownPreview.target ? (
                            <MarkdownPreviewPanel
                                client={client}
                                target={markdownPreview.target}
                                onClose={markdownPreview.close}
                            />
                        ) : null}
                    </div>
                    {state.goToNumberOpen && <GoToNumberDialog client={client} />}
                    {paletteOpen && composerConvo && (
                        <CommandPalette
                            newLook={Boolean(chatsSkin)}
                            onPick={pickCommand}
                            onClose={() => setPaletteOpen(false)}
                        />
                    )}
                </div>
            </TrackerLinkInfoContext.Provider>
        </MarkdownPreviewContext.Provider>
    );
    return (
        <MoreNavigationContext.Provider value={shellLook === "new" ? shellHistory : undefined}>
            <BackHistoryContext.Provider value={backHistory}>
                <ShellHistoryContext.Provider value={shellHistoryArrows}>
                    <ChatsLookContext.Provider value={chatsSkin}>
                        <FeedbackContext.Provider value={showFeedback}>
                            <ChatDocsContext.Provider value={docs}>
                                {docsChat && state.session && chatsSkin && (
                                    <DocsController
                                        key={docsChat}
                                        client={client}
                                        conversationId={docsChat}
                                        account={state.session}
                                        agent={
                                            selected?.agent_kind === "claude"
                                                ? "Claude"
                                                : selected?.agent_kind === "codex"
                                                  ? "Codex"
                                                  : chatsSkin.streamAgentName(state.events).replace(/^agent$/i, "Agent")
                                        }
                                        mission={
                                            state.conversationMissions?.convoId === docsChat
                                                ? state.conversationMissions.links.find((link) => link.current)?.id
                                                : undefined
                                        }
                                        closeNeighbours={closePreviewNeighbours}
                                        neighboursOpen={Boolean(sidePane || inspectorOpen)}
                                        host={chatAreaRef}
                                        publish={publishDocs}
                                    />
                                )}
                                {app}
                            </ChatDocsContext.Provider>
                            {state.docsShareEnabled &&
                                state.docShareAsk &&
                                state.docShareAsk.account === state.session && (
                                    <DocSharePicker
                                        key={state.docShareAsk.doc_id}
                                        client={client}
                                        id={state.docShareAsk.doc_id}
                                        askContact={state.docShareAsk.contact_id}
                                        close={() => client.closeDocShareAsk()}
                                        done={() => {
                                            client.closeDocShareAsk();
                                            void client.loadInbox();
                                        }}
                                    />
                                )}
                            {phoneHomeScreen &&
                                createPortal(
                                    <div aria-hidden="true" className="mn_ShellStatusEdge" data-look="new" />,
                                    document.body,
                                )}
                            {chatsSkin ? (
                                <chatsSkin.FeedbackHost
                                    client={client}
                                    state={state}
                                    feedback={feedback}
                                    show={showFeedback}
                                />
                            ) : feedback ? (
                                <DeferredFeedbackToast feedback={feedback} onExpire={() => showFeedback(undefined)} />
                            ) : null}
                        </FeedbackContext.Provider>
                    </ChatsLookContext.Provider>
                </ShellHistoryContext.Provider>
            </BackHistoryContext.Provider>
        </MoreNavigationContext.Provider>
    );
}

export function MatronApp({ client }: { client: MatronJournalClient }): React.ReactElement {
    const zone = useDeviceZone();
    const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
    // /app/reset-password#token=…: the page for a reset link, signed in or not.
    const [resetLink, setResetLink] = useState(takeResetLink);
    const look = useLook("signin");
    // Where a reset link sent the user next: the sign-in screen (or its Forgot password? step) for
    // the link's own journal, which may not be the one this browser last signed in to.
    const [afterReset, setAfterReset] = useState<{ server: string; forgot: boolean }>();
    useEffect(() => {
        if (state.phase !== "loading") dismissBootSplash();
    }, [state.phase]);
    // Quotes waiting above a composer belong to the account: signing out or switching empties them.
    const quoteAccount = state.phase === "signed-in" ? state.session : null;
    useEffect(() => syncQuoteAccount(quoteAccount), [quoteAccount]);
    if (state.phase === "loading")
        return (
            <div className="mj_App_splash mj_Loading">
                {look === "new" ? (
                    <span className="mn_BrandMark mn_SplashMark" data-look="new" role="img" aria-label="Matron" />
                ) : (
                    <img src={matronLogo} alt="Matron" />
                )}
                <span role="status">Connecting…</span>
            </div>
        );
    const resetServer = state.config.journal_server_url?.trim() || window.location.origin;
    if (resetLink) {
        return (
            <ResetPasswordPage
                client={client}
                server={resetServer}
                token={resetLink.token}
                brand={state.config.brand || "Matron"}
                logo={matronLogo}
                signedIn={state.phase !== "signed-out"}
                onLeave={(next) => {
                    leaveResetPage();
                    setResetLink(null);
                    setAfterReset({ server: resetServer, forgot: next === "forgot" });
                }}
            />
        );
    }
    if (state.phase === "signed-out" && state.startProblem)
        return <ErrorView page problem={state.startProblem} retry={() => window.location.reload()} />;
    if (state.phase === "signed-out")
        return (
            <LoginScreen
                client={client}
                state={state}
                initialForgot={afterReset?.forgot}
                initialServer={afterReset?.server}
            />
        );
    return (
        <DeviceZone value={zone}>
            <SignedInApp client={client} state={state} />
        </DeviceZone>
    );
}

function FixtureDocCard() {
    const docs = useContext(ChatDocsContext);
    return docs?.card ? <docs.ui.DocsCard /> : null;
}
