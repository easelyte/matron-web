/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Item detail — header (kind glyph, #num · kind, status pill), the context block (the item's
 * mission and the conversation that owns it — the one that filed it — each a jump), the item body,
 * its comment thread (status rows rendered as centered muted lines from the structured
 * transition, with any closing/reopening note beneath as an ordinary comment card; a comment that
 * asks a follow-up question carries its own one-tap answer buttons; an open item carries its own
 * item-level buttons under the body, such as a notice's Seen), a pinned reply
 * composer, and a resolve/reopen menu. All mutations go through the client; the store refetch keeps
 * the thread live.
 */

import { SHARE_DOC, answerTo, isDocAsk } from "../types";
import { PeopleChatQuote } from "../people-chat-quotes";
import { isOwnReply, ItemReplyDeliveryLine, readQueuedWithdrawal, useItemQueue } from "./ItemReplyDeliveryLine";
import { QUEUE_TIMEOUT, useHoldExpired, useQueuedActions } from "../QueuedReplyControls";
import { queueAllows, type QueueChoice } from "../queue-command";
import type { QueueCard, ReleasedAction } from "../queued-release";
import { ApprovalKeySheet } from "./ApprovalKeySheet";
import React, {
    createContext,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import { PrototypeIcon } from "../new/prototype-icon";
import { AttachGlyph, MicGlyph, SendGlyph } from "../new/composer-glyphs";
import { createPortal } from "react-dom";

import {
    AgentSpawnCard,
    type AgentSpawnDecision,
    CARD_SEND_FAILED,
    cardWrite,
    isAnswerableAgentSpawn,
} from "../agent-spawn-card";
import { JOURNAL_ATTACHMENTS_MAX, JOURNAL_BODY_MAX, JournalApiError, bodyTooLongMessage } from "../api";
import { type MatronJournalClient, type TrackerCommentOutcome, voiceNoteFile } from "../client";
import { copyFeedback, useFeedback } from "../feedback";
import { copyText, stripTrailingLineBreaks } from "../clipboard";
import { JumpToBottom, scrollToEnd } from "../jump-to-bottom";
import { newReplyCount, replyBaseline, sendDecision, type ReplyBaseline } from "../stay-reading";
import { CHATS_FIELD_MAX_PX } from "../chats-look";
import { NewVoiceRecordingBar } from "../new/chats/NewVoiceRecordingBar";
import { ComposerAttach, useFileDrop } from "../composer-attachments";
import { holdComposerFont, isSendKey, useAutoGrow, useComposerEnterKeyHint } from "../composer-input";
import { stopSpawnedSession } from "../coordinator-consent";
import { filesDeepLinkHash, handleViewerLinkClick, viewerFilePath } from "../files-link";
import {
    ChevronDownIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    ClipboardIcon,
    CloseIcon,
    CheckIcon,
    RefreshIcon,
    SwapIcon,
    ProjectsIcon,
    KebabIcon,
    SendIcon,
} from "../icons";
import { PillButton, Sheet } from "../new/primitives/primitives";
import { deferred } from "../lazy";
import { isHttpsSecretHref, isSecretRequest, secretRequestLink, trustedSecretUrl } from "./secret-request-link";
import type { SecretEntryProps } from "./SecretEntrySheet";
import "./item-detail-body.pcss";
import "./secret-entry-frame.pcss";
import { itemLink, parseOwnTrackerUrl } from "../link-path";
import { OwnerLocalFilesContext, parseTrackerHref } from "../markdown";
import { useMediaViewerState, MediaViewerContext } from "../media-viewer";
import { namedPastedFiles } from "../pasted-files";
import { passkeyAnswers, passkeyFailureMessage, passkeyMaySign, type PasskeyView } from "../passkeys";
import {
    asString,
    type Session,
    type SpawnConsentRows,
    spawnOutcomeKind,
    spawnOutcomeSnippet,
    type TrackerAttachment,
    type TrackerComment,
    type TrackerCommentWrite,
    type TrackerItem,
    type Mission,
    type TrackerLink,
    type TrackerLinkHandler,
    type TrackerResolution,
} from "../types";
import { useVoiceRecorder, VoiceErrorBanner, VoiceMicButton, VoiceRecordingBar } from "../voice-recorder";
import {
    isPeopleChatConsent,
    availableResolutions,
    chosenLabels,
    formatRelativeTime,
    humanizeSize,
    approvalKeyNote,
    APPROVE_ON_DEVICE,
    isConsentItem,
    isAffirmativeAnswer,
    isRouteElsewhere,
    itemStatusText,
    needsApprovalKey,
    kindLabel,
    needsUser,
    offeredItemActions,
    retiredActionSets,
    keepsAnswersAfterReply,
    newestActionSet,
    resolveActionLabel,
    ROUTE_ELSEWHERE_LABEL,
    contributorWords,
    spawnConsentRequestId,
    statusRowText,
    plural,
    CONSENT_LABEL,
    recommendedAction,
    recommendedReason,
} from "./format";
import { CommentBubbleGlyph, MissionGlyph, TrackerGlyph } from "./glyphs";
import { useHandoverCaption } from "./handover";
import {
    avatarInitial,
    detailAge,
    detailAgeText,
    type DetailStatus,
    TasksDetailContext,
    useDetailVariant,
} from "./detail-variant";
import {
    type CommentAuthor,
    commentAuthor,
    itemMission,
    itemMissionText,
    itemOriginLabel,
    itemOriginParts,
} from "./item-context";
import { buildTrackerMediaCorpus, InlineBody } from "./ItemAttachments";
import {
    clearItemDraftIfSent,
    draftPrefix,
    ITEM_DRAFT_SENT,
    type ItemDraftSent,
    readItemDraft,
    readItemDraftEntry,
    saveItemDraft,
} from "./offline";
import { hidingReplacedComments } from "./replaced-comments";
import { hidingAutoApprovedReplies, withoutRepeatedApproval } from "./auto-approved";
import { useDisplayMode } from "../display-mode";
import { useWorkingLabel, WorkingIndicator } from "./working";
import { DetailBack } from "../new/shell/BackHistory";
import { TrackerHeadArrows } from "../new/shell/HistoryArrows";
import { StatusGlyph } from "../new/primitives/primitives";
import { ChatBubbleIcon } from "../new/shell/rail-icons";

/** Answers one of a comment's buttons; resolves once the tap is sent (or has failed). */
type TapAction = (comment: TrackerComment, label: string) => Promise<void>;

/** What the buttons need of an item to tell whether its taps need the approval key, and of which kind. */
type GatedItem = Pick<TrackerItem, "id" | "step_up" | "consent" | "subject">;

/** This browser's passkey, as the buttons that need the approval key see it. */
interface PasskeyGate {
    passkey?: PasskeyView;
    passkeyRefusedItems?: ReadonlySet<string>;
    busy: boolean;
    /** Sets the passkey up on this sign-in (the browser's passkey prompt, then a phone or Mac). */
    attach: () => void;
}

const PasskeyGateContext = createContext<PasskeyGate>({ busy: false, attach: () => undefined });

/**
 * The line under buttons that need the approval key and cannot be tapped here. With no passkey in
 * this browser it says to use the iPhone or Mac, as before. With one, it says what stands between
 * the passkey and this question, and offers the step this browser can take.
 */
function ApprovalKeyNote({
    item,
    comment,
    everyButton,
}: {
    item: GatedItem;
    comment: TrackerComment | null;
    everyButton: boolean;
}): React.ReactElement {
    const gate = useContext(PasskeyGateContext);
    const plain = approvalKeyNote(everyButton);
    const passkey = gate.passkey;
    const here = passkey && passkeyMaySign({ item, comment }) && gate.passkeyRefusedItems?.has(item.id) !== true;
    if (!here || !passkey) return <p className="mj_TrackerActions_keyNote">{plain}</p>;
    const fingerprint = passkey.key ? (
        <>
            {" "}
            Fingerprint <code>{passkey.key.fingerprint}</code>.
        </>
    ) : null;
    switch (passkey.phase) {
        case "needs_attach":
            return (
                <p className="mj_TrackerActions_keyNote" data-passkey="needs-attach">
                    {plain} Or set up your passkey for this sign-in.{" "}
                    <button
                        type="button"
                        className="mj_TrackerActions_keyNoteButton"
                        disabled={gate.busy}
                        onClick={gate.attach}
                    >
                        Use passkey
                    </button>
                </p>
            );
        case "awaiting_attach":
            return (
                <p className="mj_TrackerActions_keyNote" data-passkey="awaiting-attach" role="status">
                    Approve this browser's passkey on your iPhone or Mac, then answer here.{fingerprint}
                </p>
            );
        case "awaiting_enrol":
            return (
                <p className="mj_TrackerActions_keyNote" data-passkey="awaiting-enrol" role="status">
                    {plain} Your passkey is waiting to be approved there.{fingerprint}
                </p>
            );
        case "suspended":
            return (
                <p className="mj_TrackerActions_keyNote" data-passkey="suspended">
                    {plain} Your passkey is suspended: confirm or remove it there.
                </p>
            );
        default:
            return (
                <p className="mj_TrackerActions_keyNote">
                    {plain}
                    {passkey.offered && passkey.hasDeviceKey
                        ? " You can add a passkey for this browser in Settings."
                        : ""}
                </p>
            );
    }
}

/** The line under buttons this browser's passkey will sign. */
const PASSKEY_TAP_NOTE = "This needs your approval key. Tapping a button asks for your passkey.";
/** Sends the labels ticked on a comment's multi-select question as one answer. */
type SendSelection = (comment: TrackerComment, selected: string[]) => Promise<void>;

/**
 * A multi-select question's answers: one row with a tick box per label and a Send button that
 * posts every ticked label as one answer. The rows start ticked as the user's latest answer
 * (`chosen`) left them, and those rows stay marked as chosen; the user can change the ticks and
 * send again, and the journal keeps the latest answer. Send waits for at least one tick and for a
 * selection that differs from the latest answer, just as re-tapping a chosen one-tap button does
 * nothing. `readOnly` keeps the rows as the record of what was offered and chosen (a closed item)
 * with no Send: they show the latest answer, never ticks the user changed but did not send. The owner remounts it (a `key` on the answer) when the latest answer changes, so a
 * refetched answer resets the ticks. Beside Send, one toggle ticks every label ("Select all") or,
 * once every label is ticked, none ("Unselect all"); like a tick, it sends nothing.
 */
function MultiSelectActions({
    actions,
    chosen,
    disabled,
    readOnly = false,
    className,
    onSend,
}: {
    actions: string[];
    chosen: string[];
    disabled: boolean;
    readOnly?: boolean;
    className?: string;
    onSend: (selected: string[]) => void;
}): React.ReactElement | null {
    const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(chosen));
    if (actions.length === 0) return null;
    const selected = actions.filter((label) => ticked.has(label));
    const unchanged = selected.length === chosen.length && selected.every((label) => chosen.includes(label));
    const allTicked = selected.length === actions.length;
    const toggle = (label: string): void =>
        setTicked((current) => {
            const next = new Set(current);
            if (next.has(label)) next.delete(label);
            else next.add(label);
            return next;
        });
    return (
        <div
            className={`mj_TrackerChecklist${className ? ` ${className}` : ""}`}
            role="group"
            aria-label="Choose answers"
        >
            {actions.map((label) => {
                const isChosen = chosen.includes(label);
                return (
                    <label key={label} className={`mj_TrackerCheck${isChosen ? " mj_TrackerCheck_chosen" : ""}`}>
                        <input
                            type="checkbox"
                            className="mj_TrackerCheck_box"
                            checked={readOnly ? isChosen : ticked.has(label)}
                            disabled={disabled || readOnly}
                            onChange={() => toggle(label)}
                        />
                        <span className="mj_TrackerCheck_label">{label}</span>
                    </label>
                );
            })}
            {readOnly ? null : (
                <div className="mj_TrackerChecklist_foot">
                    <button
                        type="button"
                        className="mj_TrackerChecklist_all"
                        disabled={disabled}
                        onClick={() => setTicked(allTicked ? new Set() : new Set(actions))}
                    >
                        {allTicked ? "Unselect all" : "Select all"}
                    </button>
                    <button
                        type="button"
                        className="mj_TrackerChecklist_send"
                        disabled={disabled || selected.length === 0 || unchanged}
                        onClick={() => onSend(selected)}
                    >
                        Send
                    </button>
                </div>
            )}
        </div>
    );
}

/**
 * Where an earlier set of answers was posed and never answered, once a newer question has replaced
 * it (the new look): a short note instead of buttons, so only the newest set can be tapped.
 */
function ReplacedActions({ className }: { className?: string }): React.ReactElement {
    return (
        <p className={`mj_TrackerActions_replaced${className ? ` ${className}` : ""}`}>Replaced by a newer question</p>
    );
}

/**
 * The one-tap answers an agent offered with a follow-up question, under the comment that asks. The
 * user's latest tap is marked (`chosen_action`); while the item is open another button can still be
 * tapped, and the journal keeps the latest. On a closed item the row is the record of what was
 * offered and chosen, so the buttons are inert. A journal that predates comment actions sends no
 * `actions` and nothing is drawn.
 */
function CommentActions({
    item,
    comment,
    disabled,
    readOnly,
    replaced,
    onTap,
    onSendSelection,
}: {
    item: GatedItem;
    comment: TrackerComment;
    disabled: boolean;
    readOnly: boolean;
    /** A newer question replaced this set before it was answered: a note stands in for it. */
    replaced: boolean;
    onTap: TapAction;
    onSendSelection: SendSelection;
}): React.ReactElement | null {
    const variant = useDetailVariant();
    const [approval, setApproval] = useState(false);
    const gate = useContext(PasskeyGateContext);
    const actions = comment.actions ?? [];
    if (actions.length === 0) return null;
    if (replaced && !comment.retired) return <ReplacedActions />;
    readOnly ||= !!comment.retired;
    if (comment.multi_select) {
        const chosen = chosenLabels(comment, actions);
        return (
            <MultiSelectActions
                key={chosen.join("\n")}
                className={comment.retired ? "mj_TrackerActions_retired" : undefined}
                actions={actions}
                chosen={chosen}
                disabled={disabled || readOnly}
                readOnly={readOnly}
                onSend={(selected) => void onSendSelection(comment, selected)}
            />
        );
    }
    const inert = disabled || readOnly;
    const gated = actions.filter((label) => needsApprovalKey(item, label, comment));
    // A button that needs the approval key is tapped here only when this browser's passkey may sign it.
    const byPasskey = gated.length > 0 && passkeyAnswers(gate, { item, comment });
    // The recommendation is visible until the user has answered.
    const recommended = readOnly || comment.chosen_action ? null : recommendedAction(comment, actions);
    const reason = recommended ? recommendedReason(comment, actions) : null;
    return (
        <>
            {approval && !readOnly && (
                <ApprovalKeySheet title="Approval requested" body={comment.body} onBack={() => setApproval(false)} />
            )}
            <div
                className={`mj_TrackerActions${readOnly ? " mj_TrackerActions_record" : ""}${comment.retired ? " mj_TrackerActions_retired" : ""}`}
                role="group"
                aria-label="Quick replies"
            >
                {actions.map((label) => {
                    const chosen = comment.chosen_action === label;
                    const keyed = gated.includes(label);
                    return (
                        <button
                            key={label}
                            type="button"
                            className={`mj_TrackerAction${chosen ? " mj_TrackerAction_chosen" : ""}${label === recommended ? " mj_TrackerAction_recommended" : ""}`}
                            aria-pressed={chosen}
                            disabled={
                                inert || (keyed && !byPasskey && variant !== "new") || (keyed && byPasskey && gate.busy)
                            }
                            title={keyed && !byPasskey ? APPROVE_ON_DEVICE : undefined}
                            onClick={() => (keyed && !byPasskey ? setApproval(true) : void onTap(comment, label))}
                        >
                            {label}
                        </button>
                    );
                })}
            </div>
            {reason ? <p className="mj_TrackerActions_keyNote mj_TrackerActions_reason">{reason}</p> : null}
            {gated.length > 0 && !readOnly ? (
                byPasskey ? (
                    <p className="mj_TrackerActions_keyNote" data-passkey="ready">
                        {PASSKEY_TAP_NOTE}
                    </p>
                ) : (
                    <ApprovalKeyNote item={item} comment={comment} everyButton={gated.length === actions.length} />
                )
            ) : null}
        </>
    );
}

/**
 * The one-tap answers an agent filed with the item itself, under its body. Tapping one answers
 * exactly as typing its label would. The chosen one is filled and does nothing when tapped again;
 * the others stay tappable so the user can change their mind. Every button is disabled while the
 * item has a write in flight, since a tap racing a close would reopen the item it closes.
 */
function ItemActions({
    item,
    actions,
    chosen,
    sending,
    primary,
    disabled,
    readOnly = false,
    superseded = false,
    onTap,
}: {
    item: GatedItem &
        Pick<TrackerItem, "title" | "body" | "retired" | "recommended_action" | "recommended_reason" | "multi_select">;
    actions: string[];
    chosen: string | null;
    sending: string | null;
    primary?: string;
    disabled: boolean;
    /** Shown as a record (the new look's earlier sets): nothing can be tapped and no key note. */
    readOnly?: boolean;
    /** A newer set replaced this one (the new look): it stays under the body, not at the foot. */
    superseded?: boolean;
    onTap: (label: string) => void;
}): React.ReactElement | null {
    const variant = useDetailVariant();
    const [approval, setApproval] = useState(false);
    const gate = useContext(PasskeyGateContext);
    if (actions.length === 0) return null;
    readOnly ||= !!item.retired;
    // A button that needs the approval key stays visible, so the user sees what is asked. It is
    // tapped here only when this browser's passkey may sign it; otherwise on the iPhone or Mac.
    const gated = actions.filter((label) => needsApprovalKey(item, label));
    const decline = actions.find((label) => !gated.includes(label) && /^(decline|deny|reject|no)$/i.test(label));
    const byPasskey = gated.length > 0 && passkeyAnswers(gate, { item, comment: null });
    // The recommendation is visible until the user has answered.
    const recommended = readOnly || chosen || primary ? null : recommendedAction(item, actions);
    const reason = recommended ? recommendedReason(item, actions) : null;
    return (
        <>
            {approval && !readOnly && (
                <ApprovalKeySheet
                    title={item.title}
                    body={item.body}
                    onBack={() => setApproval(false)}
                    onDecline={
                        decline
                            ? () => {
                                  setApproval(false);
                                  onTap(decline);
                              }
                            : undefined
                    }
                />
            )}
            <div
                className={`mj_TrackerActions mj_TrackerItemActions${readOnly ? " mj_TrackerActions_record" : ""}${superseded ? " mj_TrackerActions_superseded" : ""}${item.retired ? " mj_TrackerActions_retired" : ""}`}
                role="group"
                aria-label="Quick replies"
            >
                {actions.map((label) => {
                    const isChosen = label === chosen;
                    const keyed = gated.includes(label);
                    return (
                        <button
                            key={label}
                            type="button"
                            className={`mj_TrackerAction${isChosen ? " mj_TrackerAction_chosen" : !readOnly && !chosen && label === primary ? " mj_TrackerAction_affirmative" : ""}${label === recommended ? " mj_TrackerAction_recommended" : ""}`}
                            aria-pressed={isChosen}
                            aria-busy={sending === label || undefined}
                            disabled={
                                disabled ||
                                readOnly ||
                                (keyed && !byPasskey && variant !== "new") ||
                                (keyed && byPasskey && gate.busy)
                            }
                            title={keyed && !byPasskey ? APPROVE_ON_DEVICE : undefined}
                            onClick={
                                isChosen ? undefined : () => (keyed && !byPasskey ? setApproval(true) : onTap(label))
                            }
                        >
                            {sending === label ? "Sending…" : label}
                        </button>
                    );
                })}
            </div>
            {reason ? <p className="mj_TrackerActions_keyNote mj_TrackerActions_reason">{reason}</p> : null}
            {gated.length > 0 && !readOnly ? (
                byPasskey ? (
                    <p className="mj_TrackerActions_keyNote" data-passkey="ready">
                        {PASSKEY_TAP_NOTE}
                    </p>
                ) : (
                    <ApprovalKeyNote item={item} comment={null} everyButton={gated.length === actions.length} />
                )
            ) : null}
        </>
    );
}

/**
 * The agent-spawn ask a consent item stands for, read from the conversation that asked and read
 * again whenever that conversation moves (a card arriving, its outcome landing). Undefined until
 * the first read for this ask finishes, and for an item that is not a spawn consent item.
 */
function useSpawnConsentRows(
    client: MatronJournalClient,
    convoId: string,
    requestId: string | null,
    convoSeq: number | undefined,
): SpawnConsentRows | undefined {
    const [read, setRead] = useState<{ key: string; rows: SpawnConsentRows } | null>(null);
    const key = requestId ? `${convoId}\n${requestId}` : "";
    useEffect(() => {
        if (!requestId) return;
        let live = true;
        void client.spawnConsentRows(convoId, requestId).then((rows) => {
            if (live) setRead({ key, rows });
        });
        return (): void => {
            live = false;
        };
    }, [client, convoId, requestId, convoSeq, key]);
    return read && read.key === key ? read.rows : undefined;
}

/**
 * The spawn consent card for a consent item, between the item's links and its body so the answer
 * sits near the top. The full card when its own event is in this browser's store: what the user
 * approves is then exactly what the timeline card shows, through the same answer call. Without it
 * there is nothing to approve: the id in the item's link is agent-written and could name an ask the
 * user has never seen, so the placeholder offers no buttons. It says the card has not arrived while
 * the ask may still be waiting, or how the ask ended when its outcome is here (the latest history
 * page can hold the outcome but not the older card) or the item is closed. A closed item settles the
 * card: the journal closes it the moment the ask is answered.
 */
function SpawnConsentCard({
    rows,
    closed,
    answersBelow,
    answersHere = true,
    idleNote,
    onAnswer,
    onOpenRoom,
    onStopSession,
}: {
    rows: SpawnConsentRows;
    closed: boolean;
    /** The item carries its own Approve and Decline, drawn under its body. */
    answersBelow: boolean;
    /** False when the ask is answered only on the item's own buttons (a step-up ask). */
    answersHere?: boolean;
    idleNote?: string;
    onAnswer: (decision: AgentSpawnDecision, signal?: AbortSignal) => Promise<void>;
    onOpenRoom: (roomId: string) => void;
    onStopSession: (convoId: string) => void;
}): React.ReactElement {
    const { request, outcome, coordinatorDecision } = rows;
    const variant = useDetailVariant();
    if (request) {
        const answerable = isAnswerableAgentSpawn(request.payload);
        return (
            <div className="mj_TrackerConsent">
                <AgentSpawnCard
                    inItem
                    idleNote={idleNote}
                    event={request}
                    outcome={outcome}
                    coordinatorDecision={coordinatorDecision}
                    isReadOnly={!answerable}
                    answersElsewhere={!answersHere}
                    // Answered on the item's buttons, the card never saw the tap: until its outcome
                    // arrives it must not read as answered elsewhere or expired.
                    settled={answersHere ? closed : false}
                    onAnswer={answerable && answersHere ? onAnswer : undefined}
                    onOpen={onOpenRoom}
                    onStopSession={onStopSession}
                    {...(variant === "new"
                        ? {
                              denyLabel: "Decline",
                              taskHead: <SpawnTaskHead task={String(request.payload.task ?? "")} />,
                          }
                        : {})}
                />
            </div>
        );
    }
    const roomId = outcome && spawnOutcomeKind(outcome) === "started" ? asString(outcome.room_id) : "";
    return (
        <div className="mj_TrackerConsent">
            <div className="mj_PromptCard mj_PromptCard_spawn mj_TrackerConsent_waiting">
                <div className="mj_PromptHeader">
                    <span className="mj_PromptLabel">Agent spawn request</span>
                </div>
                <p className="mj_TrackerConsent_note">
                    {outcome
                        ? spawnOutcomeSnippet(outcome)
                        : closed
                          ? "This request is no longer waiting for an answer."
                          : "The request card hasn't reached this browser yet." +
                            (answersBelow
                                ? " Approve or Decline below answers it as the card would."
                                : " It can be approved once it arrives, or from the conversation it was asked in.")}
                </p>
                {roomId ? (
                    <div className="mj_PromptResolved">
                        <button type="button" className="mj_SpawnOpenButton" onClick={() => onOpenRoom(roomId)}>
                            Open
                        </button>
                    </div>
                ) : null}
            </div>
        </div>
    );
}

/** The new look's label over an approval's task, with a Copy for the task's text. */
function SpawnTaskHead({ task }: { task: string }): React.ReactElement {
    const feedback = useFeedback(useDetailVariant() === "new");
    const [copied, setCopied] = useState<boolean | null>(null);
    useEffect(() => {
        if (copied === null) return undefined;
        const timer = setTimeout(() => setCopied(null), 1_500);
        return () => clearTimeout(timer);
    }, [copied]);
    return (
        <div className="mj_SpawnTaskHead">
            <span className="mj_SpawnDetail_label">Task</span>
            <button
                type="button"
                className="mj_SpawnTaskHead_copy"
                aria-label="Copy the task"
                onClick={() =>
                    void copyText(stripTrailingLineBreaks(task)).then((ok) =>
                        feedback ? feedback(copyFeedback(ok)) : setCopied(ok),
                    )
                }
            >
                <ClipboardIcon aria-hidden="true" />
                {copied === null ? "Copy" : copied ? "Copied" : "Copy failed"}
            </button>
        </div>
    );
}

/**
 * An ordinary comment card: author, relative time, then the markdown body (links live) with the
 * comment's own attachments placed inline where it refers to them and the rest after it.
 */
function CommentCard({
    client,
    item,
    comment,
    author,
    onOpenConvo,
    onTrackerLink,
    actionsDisabled,
    actionsReadOnly,
    actionsReplaced,
    onTap,
    onSendSelection,
    delivery,
}: {
    client: MatronJournalClient;
    /** The item the comment is on: its step-up mark covers the comment's buttons too. */
    item: GatedItem;
    comment: TrackerComment;
    author: CommentAuthor | null;
    onOpenConvo: (convoId: string) => void;
    onTrackerLink: TrackerLinkHandler;
    actionsDisabled: boolean;
    actionsReadOnly: boolean;
    actionsReplaced: boolean;
    onTap: TapAction;
    onSendSelection: SendSelection;
    delivery?: React.ReactNode;
}): React.ReactElement {
    // An agent's comment is headed with the box that wrote it and, when the journal knows it, the
    // conversation (which opens on click); "Agent" only when neither is known.
    // Another person's comment comes with its attribution as `author.box` even when it is marked
    // as the user's.
    const who = comment.author === "user" && !author ? "You" : author?.box || (author?.conversation ? null : "Agent");
    const convoId = author?.convoId;
    const hasBody = Boolean(comment.body.trim());
    const feedback = useFeedback(useDetailVariant() === "new");
    const [copyLabel, setCopyLabel] = useState("Copy");
    const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const mountedRef = useRef(true);
    const copyOperationRef = useRef(0);

    function clearCopyTimer(): void {
        if (timerRef.current === undefined) return;
        clearTimeout(timerRef.current);
        timerRef.current = undefined;
    }

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            clearCopyTimer();
        };
    }, []);

    async function handleCopy(): Promise<void> {
        if (!hasBody) return;
        const operation = ++copyOperationRef.current;
        clearCopyTimer();
        const copied = await copyText(stripTrailingLineBreaks(comment.body));
        if (!mountedRef.current || operation !== copyOperationRef.current) return;
        if (feedback) {
            feedback(copyFeedback(copied));
            return;
        }
        setCopyLabel(copied ? "Copied" : "Copy failed");
        clearCopyTimer();
        timerRef.current = setTimeout(() => {
            setCopyLabel("Copy");
            timerRef.current = undefined;
        }, 1_500);
    }

    const variant = useDetailVariant();
    return (
        <div className={`mj_TrackerComment mj_TrackerComment_${comment.author}`}>
            <div className="mj_TrackerComment_head">
                {variant === "new" && comment.author === "agent" ? (
                    <span className="mj_TrackerAvatar" aria-hidden="true">
                        {avatarInitial(who ?? author?.conversation)}
                    </span>
                ) : null}
                {who ? <span className="mj_TrackerComment_author">{who}</span> : null}
                {author?.conversation && convoId ? (
                    <button
                        type="button"
                        className="mj_TrackerComment_convo"
                        aria-label={`Open the conversation ${author.conversation}`}
                        title={author.conversation}
                        onClick={() => onOpenConvo(convoId)}
                    >
                        {author.conversation}
                    </button>
                ) : null}
                <span className="mj_TrackerComment_time">
                    {variant === "new" ? detailAgeText(comment.created_at) : formatRelativeTime(comment.created_at)}
                </span>
                {hasBody ? (
                    <button
                        type="button"
                        className="mj_TrackerComment_copy"
                        aria-label="Copy comment"
                        onClick={handleCopy}
                    >
                        <ClipboardIcon />
                        {copyLabel}
                    </button>
                ) : null}
            </div>
            <InlineBody
                client={client}
                body={comment.body}
                attachments={comment.attachments ?? []}
                label={`comment-${comment.id}`}
                onTrackerLink={onTrackerLink}
            />
            <CommentActions
                item={item}
                comment={comment}
                disabled={actionsDisabled}
                readOnly={actionsReadOnly}
                replaced={actionsReplaced}
                onTap={onTap}
                onSendSelection={onSendSelection}
            />
            {delivery}
        </div>
    );
}

/**
 * One thread entry. A `status` comment is the transition as a small centred line ("Agent closed this
 * as done"); the note the closer/reopener wrote travels as that comment's body and, when present,
 * renders beneath the line as an ordinary comment card so it reads (and links) like any comment.
 */
function CommentRow({
    client,
    item,
    comment,
    author,
    onOpenConvo,
    onTrackerLink,
    actionsDisabled,
    actionsReadOnly,
    actionsReplaced,
    onTap,
    onSendSelection,
    delivery,
}: {
    client: MatronJournalClient;
    /** The item the comment is on: its step-up mark covers the comment's buttons too. */
    item: GatedItem;
    comment: TrackerComment;
    author: CommentAuthor | null;
    onOpenConvo: (convoId: string) => void;
    onTrackerLink: TrackerLinkHandler;
    actionsDisabled: boolean;
    actionsReadOnly: boolean;
    actionsReplaced: boolean;
    onTap: TapAction;
    onSendSelection: SendSelection;
    delivery?: React.ReactNode;
}): React.ReactElement {
    const card = (
        <CommentCard
            client={client}
            item={item}
            comment={comment}
            author={author}
            onOpenConvo={onOpenConvo}
            onTrackerLink={onTrackerLink}
            actionsDisabled={actionsDisabled}
            actionsReadOnly={actionsReadOnly}
            actionsReplaced={actionsReplaced}
            onTap={onTap}
            onSendSelection={onSendSelection}
            delivery={delivery}
        />
    );
    if (comment.kind === "status") {
        const text = statusRowText(comment);
        const hasNote = comment.body.trim().length > 0;
        if (!text && !hasNote) {
            return <div className="mj_TrackerStatusRow" aria-hidden="true" />;
        }
        return (
            <>
                {text ? <div className="mj_TrackerStatusRow">{text}</div> : null}
                {hasNote ? card : null}
            </>
        );
    }
    return card;
}

function SecretEntryPlaceholder({ href, onClose }: { href?: string; onClose: () => void }): React.ReactElement {
    return (
        <Sheet
            className="mn_SecretEntry_sheet"
            title="Enter secret"
            closeLabel="Cancel"
            onClose={onClose}
            footer={<></>}
        >
            {href ? (
                <a
                    className="mn_SecretEntry_browser"
                    href={href}
                    target="_blank"
                    rel="noreferrer noopener"
                    onClick={onClose}
                >
                    Open in browser instead
                </a>
            ) : (
                <p className="mn_SecretEntry_line" role="status">
                    <span className="mj_Spinner mn_SecretEntry_spin" aria-hidden="true" />
                    Opening the request…
                </p>
            )}
        </Sheet>
    );
}

const noSubscription = (): (() => void) => () => {};

const SecretEntry = deferred<SecretEntryProps>(
    () => import("./SecretEntrySheet").then((module) => module.default),
    ({ href, onClose }, failed) => <SecretEntryPlaceholder href={failed ? href : undefined} onClose={onClose} />,
    false,
);

/**
 * One `item.links[]` chip. The protocol lets a link carry any URL, including the in-app
 * `matron://` scheme, so this applies the SAME guard the markdown renderer does (parseTrackerHref):
 * a valid `matron://item/<N>` / `matron://mission/<N>` opens it in-app, as does an https
 * `/u/<name>/<n>` link to this deployment (parseOwnTrackerUrl); a Files deep link opens the pane in
 * this window; other http(s) opens in a new tab; anything else (an unknown scheme, a malformed
 * tracker link, javascript:) renders as inert text — a custom or unsafe scheme is never handed to
 * the browser as a live href.
 */
function LinkChip({
    link,
    onTrackerLink,
}: {
    link: TrackerLink;
    onTrackerLink: TrackerLinkHandler;
}): React.ReactElement {
    const ownerLocalFiles = useContext(OwnerLocalFilesContext);
    const label = link.title?.trim() || link.url;
    if (ownerLocalFiles && viewerFilePath(link.url)) {
        return <span className="mj_TrackerLinkChip mj_TrackerLinkChip_inert">{label}</span>;
    }
    const tracker = parseTrackerHref(link.url);
    if (!tracker && parseOwnTrackerUrl(link.url)) {
        return (
            <a
                className="mj_TrackerLinkChip mj_TrackerLink"
                href={link.url}
                onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    onTrackerLink("link", link.url);
                }}
            >
                {label}
            </a>
        );
    }
    if (tracker) {
        return (
            <a
                className="mj_TrackerLinkChip mj_TrackerLink"
                href={link.url}
                onClick={(event) => {
                    event.preventDefault();
                    onTrackerLink(tracker.kind, tracker.num);
                }}
            >
                {label}
            </a>
        );
    }
    const filePath = viewerFilePath(link.url);
    if (filePath) {
        return (
            <a
                className="mj_TrackerLinkChip"
                href={link.url}
                {...(!filesDeepLinkHash(link.url) ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
                onClick={(clickEvent) => handleViewerLinkClick(clickEvent, filePath)}
            >
                {label}
            </a>
        );
    }
    if (!/^https?:\/\//i.test(link.url)) {
        return (
            <span className="mj_TrackerLinkChip mj_TrackerLinkChip_inert" title={link.url}>
                {label}
            </span>
        );
    }
    return (
        <a className="mj_TrackerLinkChip" href={link.url} target="_blank" rel="noreferrer noopener">
            {label}
        </a>
    );
}

/** A file waiting in the reply box's tray; `preview` is an object URL for an image's thumbnail. */
interface StagedFile {
    id: string;
    file: File;
    preview?: string;
}

function stageFile(file: File): StagedFile {
    const preview =
        file.type.startsWith("image/") && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : undefined;
    return { id: crypto.randomUUID(), file, preview };
}

function releaseStaged(staged: StagedFile): void {
    if (staged.preview && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(staged.preview);
}

/** The staged files above the reply box: a thumbnail or a name chip each, with a remove button.
 *  `locked` while a send is taking them, so a file can't leave the tray after its comment is planned. */
function StagedTray({
    staged,
    locked,
    onRemove,
}: {
    staged: StagedFile[];
    locked: boolean;
    onRemove: (id: string) => void;
}): React.ReactElement | null {
    if (staged.length === 0) return null;
    return (
        <div className="mj_TrackerComposer_tray" role="list" aria-label="Attachments to send">
            {staged.map(({ id, file, preview }) => (
                <span key={id} className="mj_TrackerComposer_chip" role="listitem" title={file.name}>
                    {/* Only ever an object URL minted for the file; anything else draws no thumbnail. */}
                    {preview?.startsWith("blob:") ? (
                        <img className="mj_TrackerComposer_thumb" src={preview} alt="" />
                    ) : null}
                    <span className="mj_TrackerComposer_chipName">{file.name}</span>
                    <span className="mj_TrackerAttachmentChip_size">{humanizeSize(file.size)}</span>
                    <button
                        type="button"
                        className="mj_TrackerComposer_chipRemove"
                        aria-label={`Remove ${file.name}`}
                        disabled={locked}
                        onClick={() => onRemove(id)}
                    >
                        <CloseIcon />
                    </button>
                </span>
            ))}
        </div>
    );
}

/** The idempotency-key slot for a draft: its text plus its staged files, in order. */
function draftOf(body: string, files: StagedFile[]): string {
    return [body, ...files.map((entry) => entry.id)].join("\n");
}

/** A comment that went out from the tray and failed: its text and its files' staged ids. */
interface AttemptedComment {
    body: string;
    ids: string[];
}

/** One comment a send posts: `retry` when it is a failed comment going again as it was,
 *  `carriesText` when it is the one that takes the box's text. */
interface PlannedComment {
    body: string;
    files: StagedFile[];
    retry: boolean;
    carriesText: boolean;
}

/**
 * The comments a reply goes out as, in tray order.
 *
 * A run of files that already went out as one comment and failed (`attempted`) may have landed, so
 * it goes again exactly as it was — its own text and files, hence the same idempotency key — and a
 * copy that did land is not posted twice. The files around it are split into comments of at most
 * JOURNAL_ATTACHMENTS_MAX. The box's text goes on one comment only: an attempted comment that
 * already carries that same text, else the first new comment, else a comment of its own at the end.
 */
function planReply(
    text: string,
    files: readonly StagedFile[],
    attempted: readonly AttemptedComment[],
): PlannedComment[] {
    const planned: PlannedComment[] = [];
    let run: StagedFile[] = [];
    const flushRun = (): void => {
        for (let start = 0; start < run.length; start += JOURNAL_ATTACHMENTS_MAX) {
            planned.push({
                body: "",
                files: run.slice(start, start + JOURNAL_ATTACHMENTS_MAX),
                retry: false,
                carriesText: false,
            });
        }
        run = [];
    };
    let index = 0;
    while (index < files.length) {
        const group = attempted.find(
            (comment) => comment.ids.length > 0 && comment.ids.every((id, offset) => files[index + offset]?.id === id),
        );
        if (group) {
            flushRun();
            const groupFiles = files.slice(index, index + group.ids.length);
            planned.push({ body: group.body, files: groupFiles, retry: true, carriesText: false });
            index += group.ids.length;
        } else {
            run.push(files[index]);
            index += 1;
        }
    }
    flushRun();
    if (!text) return planned.length > 0 ? planned : [{ body: "", files: [], retry: false, carriesText: false }];
    const sameText = planned.find((comment) => comment.retry && comment.body === text);
    if (sameText) {
        sameText.carriesText = true;
        return planned;
    }
    const fresh = planned.find((comment) => !comment.retry);
    if (fresh) {
        fresh.body = text;
        fresh.carriesText = true;
        return planned;
    }
    return [...planned, { body: text, files: [], retry: false, carriesText: true }];
}

/**
 * A typed reply the journal did not take, shown beside the box until the next send or a discard.
 * The text and the files that did not go stay in the box, so Send retries exactly them.
 */
interface ReplyFailure {
    /** Why, in the journal's words when it gave any. */
    reason: string;
    /** Files that went out in earlier comments of the same reply before this one failed. */
    sentFiles: number;
    /** Files of the reply that did not go. */
    unsentFiles: number;
}

/** The voice error line for a note that did not go: the journal's reason when it gave one. */
function voiceFailureMessage(outcome: TrackerCommentOutcome): string {
    const reason = outcome.ok ? undefined : outcome.reason;
    return reason ? `Couldn't send the voice note — ${reason}` : "Couldn't send the voice note — try again.";
}

/** "Reply not sent." or, after earlier comments of the reply went, which of its files did not. */
function replyFailureHeadline(failure: ReplyFailure): string {
    if (failure.sentFiles === 0) return "Reply not sent.";
    const total = failure.sentFiles + failure.unsentFiles;
    return `${failure.sentFiles} of ${plural(total, "file")} sent; ${failure.unsentFiles} not sent.`;
}

/**
 * A voice note that had to go alone (the tray was full, or a typed send held the draft) and failed.
 * It is held beside the box, not put in the tray, so it never displaces a staged file and its retry
 * is exactly the same comment: the same idempotency key and the same uploaded blob ref.
 */
interface HeldVoiceNote {
    entry: StagedFile;
    key: string;
}

function makeReplySends() {
    const listeners = new Set<() => void>();
    const voices = new Map<object, object>();
    let typed = false;
    const notify = (): void => listeners.forEach((listener) => listener());
    return {
        // Text-only drafts outlive the mounted composer. Attachment and edit keys stay with their tray.
        textKeys: new Map<string, string>(),
        answerKeys: new Map<string, string>(),
        pending: (composer: object): boolean => typed || [...voices.values()].some((owner) => owner !== composer),
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        startTyped(): () => void {
            typed = true;
            notify();
            return () => {
                typed = false;
                notify();
            };
        },
        startVoice(composer: object): () => void {
            // Each recording gets its own entry, even when uploads overlap in one composer.
            const recording = {};
            voices.set(recording, composer);
            notify();
            return () => {
                voices.delete(recording);
                notify();
            };
        },
    };
}

const replySendsByClient = new WeakMap<
    MatronJournalClient,
    { generation: number; items: Map<string, ReturnType<typeof makeReplySends>> }
>();

function itemReplySends(client: MatronJournalClient, itemId: string): ReturnType<typeof makeReplySends> {
    let scope = replySendsByClient.get(client);
    if (!scope || scope.generation !== client.sessionGeneration) {
        scope = { generation: client.sessionGeneration, items: new Map() };
        replySendsByClient.set(client, scope);
    }
    let sends = scope.items.get(itemId);
    if (!sends) {
        sends = makeReplySends();
        scope.items.set(itemId, sends);
    }
    return sends;
}

export function ItemDetail(props: React.ComponentProps<typeof ItemThread>): React.ReactElement {
    const { client, item, onBack } = props;
    const available = useSyncExternalStore(client.subscribe ?? noSubscription, () =>
        isPeopleChatConsent(item.consent) ? client.getSnapshot().peopleChatEnabled : true,
    );
    if (!available)
        return (
            <div className="mj_TrackerEmpty" role="status">
                <p>{available === false ? "People chats are turned off on this Matron." : "Checking people chats…"}</p>
                <button type="button" className="mj_TrackerTextButton" onClick={onBack}>
                    Back
                </button>
            </div>
        );
    return (
        <ItemThread
            key={JSON.stringify([props.client.sessionGeneration, props.item.id, props.item.origin_convo_id])}
            {...props}
        />
    );
}

function ItemThread({
    item,
    comments,
    client,
    onBack,
    back,
    onClose,
    inPreview = false,
    openAtLatest = false,
    loading = false,
    refreshNotice,
    passkey,
    passkeyRefusedItems,
    passkeyBusy = false,
    session: givenSession,
    shared,
}: {
    item: TrackerItem;
    comments: TrackerComment[];
    client: MatronJournalClient;
    onBack: () => void;
    /** Where the back button goes, shown beside its chevron ("‹ Tasks"); else a bare chevron to For you. */
    back?: string;
    /** Given, a close button ends the header (the chat's task sidebar closes with it). */
    onClose?: () => void;
    /** The preview header owns the title and retains the origin even in its own conversation. */
    inPreview?: boolean;
    /** For you opens with the latest activity in view. */
    openAtLatest?: boolean;
    loading?: boolean;
    refreshNotice?: React.ReactNode;
    /** The signed-in session (the client's own by default): the reply being typed is kept under it. */
    session?: Session;
    /** This browser's passkey for approvals, from the client's state; undefined while unknown. */
    passkey?: PasskeyView;
    /** Items the journal refused a passkey tap on: their boxes check approvals themselves. */
    passkeyRefusedItems?: ReadonlySet<string>;
    /** A passkey step is running (the browser's prompt is up). */
    passkeyBusy?: boolean;
    /** Another person's item (new/projects/SharedItemPage.tsx): read only, unless its share lets the
     *  user comment, close and reopen. `client` here is a stand-in; `shared.client` is the app's. */
    shared?: { client: MatronJournalClient; write: boolean };
}): React.ReactElement {
    const snapshot = client.getSnapshot();
    const session = givenSession ?? snapshot.session;
    const sends = itemReplySends(client, item.id);
    // The reply being typed is kept per item in this browser, so a reload, a Back, or a look at
    // another item does not lose it. It is forgotten once sent or cleared. Staged files are not kept.
    const [reply, setReply] = useState(() => {
        const stored = readItemDraftEntry(session, item.id);
        // A reply whose send was started before a reload and never seen to finish comes back with the
        // key it went out under, so sending that same text again cannot post it twice.
        if (stored.key && stored.text.trim()) sends.textKeys.set(draftOf(stored.text.trim(), []), stored.key);
        return stored.text;
    });
    /** The user changed the reply (typed, or discarded it): the box and the kept copy follow. */
    const setReplyText = (text: string): void => {
        replyRef.current = text;
        setReply(text);
        // Text that is (again) exactly what a send went out as keeps that send's id with it.
        const key = text.trim() ? sends.textKeys.get(draftOf(text.trim(), [])) : undefined;
        saveItemDraft(session, item.id, text, { key });
    };
    // The reply shown here was sent by an earlier instance of this box (a send that finished after
    // a Back and a return): it has gone, so it leaves this box too.
    useLayoutEffect(() => {
        const onSent = (event: Event): void => {
            const { scope, itemId, text } = (event as CustomEvent<ItemDraftSent>).detail;
            if (itemId !== item.id || !session || scope !== draftPrefix(session)) return;
            // That send is over, and so is its id: the same words typed later are a new reply.
            // Unless this box is itself sending right now: if that is the same reply going again
            // and it fails, a further try must still carry the id the journal already knows.
            if (!busyRef.current) sends.textKeys.delete(draftOf(text, []));
            if (queueEditRef.current || replyRef.current.trim() !== text) return;
            replyRef.current = "";
            setReply("");
        };
        window.addEventListener(ITEM_DRAFT_SENT, onSent);
        return () => window.removeEventListener(ITEM_DRAFT_SENT, onSent);
    }, [item.id, session, sends]);
    // A send can finish after this box is gone (Back, another item); it must not then write over a
    // reply typed since.
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    const [staged, setStaged] = useState<StagedFile[]>([]);
    const [localBusy, setBusy] = useState(false);
    const composer = useRef({}).current;
    const pending = useSyncExternalStore(sends.subscribe, () => sends.pending(composer));
    const busy = localBusy || pending;
    const [replyFailure, setReplyFailure] = useState<ReplyFailure | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [moveTo, setMoveTo] = useState<{ itemId: string; missions?: Mission[]; error?: string }>();
    const [itemActionStatus, setItemActionStatus] = useState<string>();

    const [queueEdit, setQueueEdit] = useState<{
        comment: TrackerComment;
        card?: QueueCard;
        deadline?: number;
        previous: { reply: string; staged: StagedFile[]; failure: ReplyFailure | null };
    }>();
    const [cancelEditFailed, setCancelEditFailed] = useState(false);
    const queueEditRef = useRef(queueEdit);
    queueEditRef.current = queueEdit;
    const editRequest = useRef<AbortController | undefined>(undefined);
    const holdExpired = useHoldExpired(queueEdit?.deadline);

    // The voice-note path reads the draft and tray from a callback that outlives renders.
    const replyRef = useRef(reply);
    replyRef.current = reply;
    const stagedRef = useRef(staged);
    stagedRef.current = staged;
    const busyRef = useRef(busy);
    busyRef.current = busy;
    // The box is disabled while a reply posts, which drops its focus. A reply sent with
    // Cmd/Ctrl+Enter means the user is still typing, so hand the focus back once the post settles,
    // but only for the item that sent it and only if the focus is still nowhere (the drop itself):
    // a deliberate move to another control while the post was pending is left alone.
    const replyBoxRef = useRef<HTMLTextAreaElement>(null);
    const replyEnterKeyHint = useComposerEnterKeyHint();
    const refocusReplyRef = useRef<string | null>(null);
    useEffect(() => {
        if (busy || refocusReplyRef.current === null) return;
        const requestedFor = refocusReplyRef.current;
        refocusReplyRef.current = null;
        if (requestedFor !== item.id) return;
        const active = document.activeElement;
        if (active === null || active === document.body || active === replyBoxRef.current) {
            replyBoxRef.current?.focus();
        }
    }, [busy, item.id]);
    const [heldVoice, setHeldVoice] = useState<HeldVoiceNote[]>([]);
    const heldVoiceRef = useRef(heldVoice);
    heldVoiceRef.current = heldVoice;
    // Stable idempotency keys bound to a draft — its TEXT and its staged files (draftOf). A failed
    // send keeps the draft, so a retry of the SAME draft must reuse its key — otherwise a comment
    // that committed before its response was lost would be duplicated on retry (F1). A changed
    // draft is a different comment and gets its own key; a confirmed send drops the key. A failed
    // voice note that took the draft registers its key here under the draft it puts back, so
    // pressing Send on that unchanged draft replays the same comment under the same key.
    const draftKeysRef = useRef<Map<string, string>>(new Map());
    const keyFor = (draft: string, keys = draftKeysRef.current): string => {
        let key = keys.get(draft);
        if (!key) {
            key = crypto.randomUUID();
            keys.set(draft, key);
        }
        return key;
    };
    // Each staged file's upload, kept until it is sent: a retry posts the same blob refs (so the
    // retried payload matches the key) and does not upload the file again.
    const uploadsRef = useRef<Map<string, TrackerAttachment>>(new Map());
    // Each comment that went out from the tray and failed — its text and its files' staged ids — so
    // Send goes out with that same comment again rather than a different one (planReply). One is
    // dropped once it is sent, or when one of its files is removed (it is a new comment then).
    const attemptedRef = useRef<AttemptedComment[]>([]);
    const forgetAttempted = (ids: readonly string[]): void => {
        attemptedRef.current = attemptedRef.current.filter((group) => !group.ids.some((id) => ids.includes(id)));
    };
    const rememberAttempted = (body: string, files: readonly StagedFile[]): void => {
        const ids = files.map((entry) => entry.id);
        forgetAttempted(ids);
        if (ids.length > 0) attemptedRef.current = [...attemptedRef.current, { body, ids }];
    };

    // This browser's passkey, for the buttons that need the approval key.
    const passkeyGate = useMemo<PasskeyGate>(
        () => ({ passkey, passkeyRefusedItems, busy: passkeyBusy, attach: () => void client.attachPasskey() }),
        [client, passkey, passkeyRefusedItems, passkeyBusy],
    );

    // Read state: an open item counts as seen, with its comments up to the newest one rendered, and
    // is reported again whenever a newer comment renders.
    const newestCommentAt = comments.reduce((newest, comment) => Math.max(newest, comment.created_at), 0);
    useEffect(() => {
        client.seen.setItemOnScreen(item.id, newestCommentAt);
    }, [client, item.id, newestCommentAt]);
    useEffect(() => () => client.seen.removeItem(item.id), [client, item.id]);

    // The tray's thumbnails are object URLs; let them go with the box.
    useEffect(
        () => () => {
            stagedRef.current.forEach(releaseStaged);
            heldVoiceRef.current.forEach((held) => releaseStaged(held.entry));
            queueEditRef.current?.previous.staged.forEach(releaseStaged);
            editRequest.current?.abort();
        },
        [],
    );

    // Every file is kept: a reply with more than the journal takes on one comment goes as several.
    // Any edit of the draft (text, a file added or removed) makes it a different reply from the one
    // a failure notice describes, so the notice goes; the next failed send raises a fresh one.
    const editReply = (text: string): void => {
        // An edit of a queued reply is not the draft: the draft comes back when the edit ends.
        if (queueEditRef.current) {
            replyRef.current = text;
            setReply(text);
        } else setReplyText(text);
        setReplyFailure(null);
    };
    const addFiles = (files: File[]): void => {
        if (files.length === 0 || queueEditRef.current || shared) return;
        setStaged((current) => [...current, ...files.map(stageFile)]);
        setReplyFailure(null);
    };
    const removeStaged = (id: string): void => {
        forgetAttempted([id]);
        setReplyFailure(null);
        setStaged((current) => {
            const gone = current.find((entry) => entry.id === id);
            if (gone) releaseStaged(gone);
            return current.filter((entry) => entry.id !== id);
        });
        uploadsRef.current.delete(id);
    };
    // The files went out with a comment: drop their thumbnails and remembered uploads.
    const forgetSent = (sent: StagedFile[]): void => {
        forgetAttempted(sent.map((entry) => entry.id));
        for (const entry of sent) {
            releaseStaged(entry);
            uploadsRef.current.delete(entry.id);
        }
    };

    /** Uploads what is not uploaded yet; null when any upload failed (the client has said why). */
    const uploadStaged = async (files: StagedFile[]): Promise<TrackerAttachment[] | null> => {
        const attachments = await Promise.all(
            files.map(async (entry) => {
                const known = uploadsRef.current.get(entry.id);
                if (known) return known;
                const attachment = await client.uploadTrackerAttachment(entry.file);
                if (attachment) uploadsRef.current.set(entry.id, attachment);
                return attachment;
            }),
        );
        return attachments.every((attachment) => attachment !== null) ? (attachments as TrackerAttachment[]) : null;
    };

    /** Uploads (or reuses) the files and posts one comment. An upload failure has already been
     *  reported by the client, naming the file. */
    const postComment = async (body: string, files: StagedFile[], key: string): Promise<TrackerCommentOutcome> => {
        const attachments = await uploadStaged(files);
        if (!attachments) return { ok: false, reason: "A file did not upload." };
        const write: TrackerCommentWrite = body ? { body } : {};
        if (attachments.length > 0) write.attachments = attachments;
        const away = sendDecision(!awayRef.current) === "stay"; // at the foot follows, as before
        const baseline = replyBaseline(agentReplyIds.current);
        const outcome =
            (item.consent || item.labels.includes(CONSENT_LABEL)) && !attachments.length
                ? await cardWrite((signal) => client.postTrackerComment(item.num, write, key, undefined, signal)).catch(
                      () => ({ ok: false as const, reason: CARD_SEND_FAILED }),
                  )
                : await client.postTrackerComment(item.num, write, key);
        // Sent from further up the thread: the view stays, and the jump button says so.
        if (outcome.ok && away && awayRef.current) setStaySent({ baseline });
        return outcome;
    };

    const selectedConvoId = snapshot.selectedConversationId;
    const variant = useDetailVariant();
    const secretRequest = variant === "new" && !shared && isSecretRequest(item);
    const [activeSecret, setActiveSecret] = useState<{
        itemId: string;
        href: string;
        client: MatronJournalClient;
        session: typeof snapshot.session;
    }>();
    // Keep an open sheet through the item's close marker so it can show the send result.
    const secretLink =
        variant === "new" && (secretRequest || activeSecret?.itemId === item.id) ? secretRequestLink(item) : undefined;
    const secretHost = secretLink && new URL(secretLink.url).hostname;
    const viewerOrigins = useSyncExternalStore(client.subscribe ?? noSubscription, () => {
        const { config, phase } = client.getSnapshot();
        return config?.secret_viewer_origins ?? (phase === "loading" ? null : undefined);
    });
    const waitingForConfig = viewerOrigins === null;
    const secretUrl = secretLink && trustedSecretUrl(secretLink, viewerOrigins);
    const secretOpener = useRef<HTMLButtonElement>(null);
    const showSecret =
        activeSecret?.itemId === item.id &&
        activeSecret.client === client &&
        activeSecret.session === snapshot.session &&
        variant === "new" &&
        secretLink?.url === activeSecret.href;
    useLayoutEffect(() => {
        if (activeSecret && !showSecret) setActiveSecret(undefined);
    }, [activeSecret, showSecret]);
    useEffect(() => {
        if (showSecret && secretUrl) void SecretEntry.preload().catch(() => undefined);
    }, [showSecret, secretUrl?.href]);
    function closeSecret(): void {
        setActiveSecret(undefined);
        secretOpener.current?.focus();
    }
    const [questionItem, setQuestionItem] = useState<string>();
    const askOnly = !!secretLink && questionItem !== item.id;
    // Keyed on the conversation list (replaced on a rename or load), so the line follows it live.
    const conversations = snapshot.conversations;

    // A spawn consent item carries the ask's card, answered here as in the conversation.
    const spawnRequestId = spawnConsentRequestId(item);
    const originSeq = conversations.find((conversation) => conversation.id === item.origin_convo_id)?.last_seq;
    const spawnRows = useSpawnConsentRows(client, item.origin_convo_id, spawnRequestId, originSeq);
    // The thread as shown: a reply the user cancelled and then sent again edited is left out, so the
    // edit stands alone in its place. Quiet and Standard also leave out the agent's replies on a
    // request the Coordinator approved by itself, unless it failed.
    const displayMode = useDisplayMode(client);
    const thread = useMemo(() => {
        const visible = hidingAutoApprovedReplies(hidingReplacedComments(comments), displayMode, spawnRows);
        const decision = variant === "new" && spawnRows?.request ? spawnRows.coordinatorDecision : undefined;
        if (!decision?.approved || !decision.reason) return visible;
        return visible.map((comment) => withoutRepeatedApproval(comment, decision));
    }, [comments, displayMode, spawnRows, variant]);
    const threadRef = useRef(thread);
    threadRef.current = thread;
    // The replies in the thread, and whether the reader is away from its foot (see the jump button).
    const agentReplyIds = useRef<string[]>([]);
    agentReplyIds.current = useMemo(
        () => thread.filter((c) => c.author === "agent" && c.kind === "comment").map((c) => c.id),
        [thread],
    );
    const awayRef = useRef(false);
    const [staySent, setStaySent] = useState<{ baseline: ReplyBaseline } | null>(null);
    useEffect(() => setStaySent(null), [item.id]);
    // The full card, task and all, is on the page: the body would repeat it. A read-only card (no
    // task) or a body with attachments keeps the body.
    const spawnCardDrawn =
        !!spawnRequestId &&
        !!spawnRows?.request &&
        isAnswerableAgentSpawn(spawnRows.request.payload) &&
        (item.attachments ?? []).length === 0;
    const answerSpawn = async (decision: AgentSpawnDecision, signal?: AbortSignal): Promise<void> => {
        if (spawnRequestId)
            await cardWrite(
                (request) => client.answerSpawnConsent(item.num, spawnRequestId, decision, request),
                signal,
            );
    };
    const openSpawnRoom = (roomId: string): void => {
        client.closeTrackerView();
        void client.selectConversation(roomId, { suppressNotFound: true });
    };
    const stopSpawnSession = (convoId: string): void => {
        void stopSpawnedSession(convoId, (target) => client.sendMessage("/stop", target));
    };

    const urgent = needsUser(item);
    const hasUserReply = useMemo(
        () => comments.some((comment) => comment.author === "user" && comment.withdrawn_at == null),
        [comments],
    );
    // A consent item still waiting for its answer offers no close: Approve and Decline are its only
    // honest ones, and dismissing it would hide an ask that stays open on the journal. The journal
    // closes the item itself once the ask is decided. One whose outcome is in has nothing to hide.
    const awaitingConsent = isConsentItem(item) && !spawnRows?.outcome;
    const mayWrite = !shared || shared.write;
    const resolutions =
        mayWrite && item.state === "open" && !awaitingConsent ? availableResolutions(item, hasUserReply) : [];
    const agents = snapshot.agents;
    const originLabel = useMemo(() => itemOriginLabel(item, conversations, agents), [item, conversations, agents]);
    const sharedComposer = variant === "new" && !inPreview;
    const oldestOwnReply = useMemo(
        () =>
            thread.reduce(
                (time, comment) => (isOwnReply(comment) ? Math.min(time, comment.created_at) : time),
                Infinity,
            ),
        [thread],
    );
    const queueFeed = useItemQueue(client, variant === "new" ? item.origin_convo_id : "", item.id, oldestOwnReply);
    const queueFeedRef = useRef(queueFeed);
    queueFeedRef.current = queueFeed;
    const queue = useQueuedActions(client, queueFeed.resolve);
    const refreshedWithdrawals = useRef(new Set<string>());
    const pendingWithdrawals = JSON.stringify(
        comments.flatMap((comment) => {
            if (comment.withdrawn_at != null || !isOwnReply(comment) || (busy && queueEdit?.comment.id === comment.id))
                return [];
            const card = queueFeed.cards.get(comment.id);
            return card && queueFeed.resolve(card) === "cancel" ? [comment.id] : [];
        }),
    );
    useEffect(() => {
        const ids: string[] = JSON.parse(pendingWithdrawals);
        if (!ids.length) return;
        const controller = new AbortController();
        const { signal } = controller;
        const generation = client.sessionGeneration;
        const timeout = setTimeout(() => controller.abort(), QUEUE_TIMEOUT);
        void Promise.all(
            ids
                .filter((id) => !refreshedWithdrawals.current.has(id))
                .map(async (id) => {
                    const detail = await readQueuedWithdrawal(client, item.num, id, signal);
                    if (detail && !signal.aborted && client.sessionGeneration === generation) {
                        refreshedWithdrawals.current.add(id);
                        client.refreshQueuedItem(item.num);
                    }
                }),
        )
            .catch(() => undefined)
            .finally(() => clearTimeout(timeout));
        return () => {
            clearTimeout(timeout);
            controller.abort();
        };
    }, [client, item.num, pendingWithdrawals, queueFeed.live]);
    const drop = useFileDrop(
        variant === "new" && !shared && !loading && !busy && !askOnly && !showSecret && !queueEdit,
        addFiles,
        item.id,
    );
    const actionFeedback = useFeedback(variant === "new");
    const originParts = useMemo(() => itemOriginParts(item, conversations, agents), [item, conversations, agents]);
    // The new look's reply box names who the reply goes to: the agent that wrote last, else the
    // origin's box.
    const replyTarget = useMemo(() => {
        for (let index = thread.length - 1; index >= 0; index -= 1) {
            const comment = thread[index];
            if (comment.author !== "agent" || comment.kind !== "comment") continue;
            const author = commentAuthor(comment, conversations, agents);
            const name = author?.box || author?.conversation;
            if (name) return name;
        }
        return originParts.box ?? "the agent";
    }, [thread, conversations, agents, originParts.box]);
    // Always drawn for an item filed from a conversation, unless the detail is shown inside that
    // conversation; a granted or shared item has no origin ("") and so no row.
    const showOrigin = item.origin_convo_id !== "" && (inPreview || item.origin_convo_id !== selectedConvoId);
    // The new tasks look's detail has no kind word and no origin row.
    const tasksDetail = useContext(TasksDetailContext);
    const fieldOrigin = showOrigin && !tasksDetail;
    // The new look heads the item with its owner chat. It links only when that chat is in this
    // account's conversation list; a deleted chat, or one this account cannot open, reads as plain text.
    const ownerChat = fieldOrigin && variant === "new" ? (originParts.title ?? originLabel) : null;
    const ownerChatOpen = conversations.some((conversation) => conversation.id === item.origin_convo_id);
    // The Origin fact beside it: the box when known (the header already names the chat), else the chat.
    const originFact = originParts.box ? (
        <span className="mj_TrackerFields_box">
            <span className="mj_TrackerFields_dot" aria-hidden="true" />
            {originParts.box}
        </span>
    ) : (
        (originParts.title ?? originLabel)
    );
    const filedBy = contributorWords(item.contributor);
    const handoverCaption = useHandoverCaption(item.handover);

    // The item's mission, named from the missions list (it follows renames live).
    const missionNum = item.mission_num;
    const missions = snapshot.missions;
    const mission = missionNum ? itemMission(item, missions) : undefined;
    const missionListed = mission !== undefined;
    // A mission missing from a loaded missions list gets ONE refresh of that list per mission (it
    // may be new since the list loaded); until then, and if it stays missing (closed, or hidden from
    // this user), the label falls back to "Mission #num".
    const missionsRefreshedFor = useRef<number | null>(null);
    useEffect(() => {
        if (!missionNum || missions === undefined || missionListed) return;
        if (missionsRefreshedFor.current === missionNum) return;
        missionsRefreshedFor.current = missionNum;
        void client.loadMissions();
    }, [client, missionNum, missions, missionListed]);

    const restoreDraft = (): void => {
        if (!queueEdit) return;
        const { previous } = queueEdit;
        queueEditRef.current = undefined;
        setQueueEdit(undefined);
        setCancelEditFailed(false);
        setReply(session ? readItemDraft(session, item.id) : previous.reply);
        setStaged(previous.staged);
        setReplyFailure(previous.failure);
    };

    const editResolution =
        queueEdit?.comment.withdrawn_at != null ? "cancel" : queueEdit?.card && queueFeed.resolve(queueEdit.card);

    const cancelEdit = (): void => {
        if (!queueEdit || busyRef.current) return;
        if (
            queueEdit.card &&
            queueEdit.deadline &&
            Date.now() < queueEdit.deadline &&
            !editResolution &&
            !client.sendQueuedReply(queueEdit.card, "edit_cancel")
        ) {
            setCancelEditFailed(true);
            return;
        }
        restoreDraft();
        replyBoxRef.current?.focus();
    };

    const actOnReply = (
        comment: TrackerComment,
        card: QueueCard | undefined,
        resolution: ReleasedAction | undefined,
        choice: QueueChoice,
    ): void => {
        if (choice === "edit_cancel") {
            cancelEdit();
            return;
        }
        if (choice !== "edit") {
            if (card && queueFeed.isLive()) void queue.run(card, choice);
            return;
        }
        if (queueEditRef.current || busyRef.current || voice.voiceState !== "idle") return;
        if (resolution === "expired" && !queueFeed.isLive()) return;
        let deadline: number | undefined;
        if (!resolution) {
            if (!card?.edit || !queueFeed.isLive() || !client.sendQueuedReply(card, "edit")) return;
            deadline = Date.now() + card.edit.holdSeconds * 1000;
        }
        const next = { comment, card, deadline, previous: { reply, staged, failure: replyFailure } };
        queueEditRef.current = next;
        setQueueEdit(next);
        setReply(comment.body);
        setStaged([]);
        setReplyFailure(null);
        replyBoxRef.current?.focus();
    };

    const sendEditedReply = async (body: string): Promise<void> => {
        if (!queueEdit || !body) return;
        const { card, comment } = queueEdit;
        const generation = client.sessionGeneration;
        const controller = new AbortController();
        const { signal } = controller;
        editRequest.current = controller;
        const current = (): boolean => !signal.aborted && client.sessionGeneration === generation;
        const failed = (reason: string): void => setReplyFailure({ reason, sentFiles: 0, unsentFiles: 0 });
        busyRef.current = true;
        setBusy(true);
        setReplyFailure(null);
        try {
            let resolution = editResolution;
            if (!resolution && card && queueFeed.isLive()) resolution = await queue.run(card, "cancel");
            if (!current()) return;
            if (resolution !== "cancel" && resolution !== "expired") {
                failed(
                    resolution
                        ? "The original was already sent."
                        : "Cancellation is unconfirmed. Your edit is still here.",
                );
                return;
            }
            if (
                resolution === "expired" &&
                (!queueFeedRef.current.isLive() ||
                    !card ||
                    queueFeedRef.current.cards.get(comment.id)?.event.sender !== card.event.sender ||
                    queueFeedRef.current.resolve(card) !== "expired" ||
                    !client.canReplyToQueue(item.origin_convo_id))
            ) {
                failed("Wait for the queue to reconnect and check delivery. Your edit is still here.");
                return;
            }
            const replaces = resolution === "cancel" ? comment.id : undefined;
            if (replaces) {
                const timeout = setTimeout(() => controller.abort(), QUEUE_TIMEOUT);
                try {
                    const detail = await readQueuedWithdrawal(client, item.num, replaces, signal);
                    if (!detail) {
                        if (client.sessionGeneration === generation)
                            failed("The journal has not confirmed withdrawal. Your edit is still here.");
                        return;
                    }
                    if (!current()) return;
                    if (!refreshedWithdrawals.current.has(replaces)) {
                        refreshedWithdrawals.current.add(replaces);
                        if (!comments.some((row) => row.id === replaces && row.withdrawn_at != null))
                            client.refreshQueuedItem(item.num);
                    }
                    const replacement = detail.comments.find((row) => row.replaces === replaces);
                    if (replacement) {
                        if (replacement.body === body) restoreDraft();
                        else failed("The original already has a replacement. Your edit is still here.");
                        return;
                    }
                } finally {
                    clearTimeout(timeout);
                }
            }
            if (!current()) return;
            const draft = JSON.stringify([comment.id, replaces, body]);
            const write: TrackerCommentWrite = replaces ? { body, replaces } : { body };
            const outcome = await client.postTrackerComment(item.num, write, keyFor(draft));
            if (!current()) return;
            if (outcome.ok) {
                draftKeysRef.current.delete(draft);
                restoreDraft();
            } else {
                failed(outcome.reason ?? "The edited reply did not go.");
            }
        } catch {
            if (client.sessionGeneration === generation)
                failed("Could not confirm the edited reply. Your edit is still here.");
        } finally {
            editRequest.current = undefined;
            busyRef.current = false;
            setBusy(false);
        }
    };

    const deliveryFor = (comment: TrackerComment): React.ReactNode => {
        if (variant !== "new" || !item.origin_convo_id || !isOwnReply(comment)) return null;
        const card = queueFeed.cards.get(comment.id);
        const resolution = comment.withdrawn_at != null ? "cancel" : card && queueFeed.resolve(card);
        const writable = !!queueFeed.live && !!card;
        const editing = queueEdit?.comment.id === comment.id;
        const editable =
            !queueEdit &&
            !busy &&
            voice.voiceState === "idle" &&
            !!comment.body.trim() &&
            !comment.attachments?.length &&
            client.canReplyToQueue(item.origin_convo_id) &&
            (resolution === "cancel" ||
                (resolution === "expired" && queueFeed.live) ||
                (writable && card?.edit?.mode === "resend" && queueAllows(card, "cancel")));
        return (
            <ItemReplyDeliveryLine
                card={card}
                resolution={resolution}
                pending={card && queue.pending(card)}
                failure={card && queue.failure(card)}
                editing={editing}
                holdExpired={holdExpired}
                writable={writable}
                editable={editable}
                sendLabel={card && queueFeed.sendLabel(card)}
                editFailure={
                    editing && cancelEditFailed
                        ? "Could not cancel the edit. Reconnect and try Cancel again."
                        : undefined
                }
                onAction={(choice) => actOnReply(comment, card, resolution, choice)}
            />
        );
    };

    // A typed reply is one comment, or — with more files than the journal takes on one — several,
    // in order: the text and the first JOURNAL_ATTACHMENTS_MAX files, then the rest in batches
    // with no text (planReply; a comment that failed before goes again exactly as it was). The tray is locked while they go, so the planned comments are
    // the files the user sees. Each comment that lands takes its files out of the tray (and the
    // first, the text); the first that fails stops the send and says why beside the box, keeping
    // its files, every later one, and the text if it had not gone, so nothing is ever dropped (F2).
    // Send then retries exactly what is left: the failed comment again as the same files, and each
    // comment keeps its key across retries of the same draft so the server can dedupe an
    // ambiguous-delivery replay (F1).
    // While the microphone is starting for this box, a send would post the text alone and leave the
    // note to follow as a comment of its own; the recording bar's stop-and-send is the one send then.
    const send = async (refocusAfter = false): Promise<void> => {
        const body = reply.trim();
        const files = staged;
        if (
            (!body && files.length === 0) ||
            busyRef.current ||
            sends.pending(composer) ||
            voice.voiceState === "requesting"
        )
            return;
        if (queueEdit) {
            await sendEditedReply(body);
            return;
        }
        // Only a send that actually starts may ask for the focus back; a keypress that sends nothing
        // must not leave the flag set for some later, unrelated busy cycle.
        if (refocusAfter) refocusReplyRef.current = item.id;
        const finishSend = sends.startTyped();
        setReplyFailure(null);
        const asking = liveSet === item.id ? item : thread.find((entry) => entry.id === liveSet);
        const retire = beginRetirement(keepsAnswersAfterReply(item, asking) ? null : liveSet);
        let delivered = false;
        try {
            let sentFiles = 0;
            for (const comment of planReply(body, files, attemptedRef.current)) {
                const batch = comment.files;
                const draft = draftOf(comment.body, batch);
                const keys = batch.length === 0 ? sends.textKeys : draftKeysRef.current;
                const key = keyFor(draft, keys);
                // Kept with the text until the outcome is known. Files are not kept across a reload,
                // so only a text-only reply can be sent again as it was.
                if (comment.carriesText && batch.length === 0 && mountedRef.current) {
                    saveItemDraft(session, item.id, reply, { key });
                }
                const typedAt = readItemDraftEntry(session, item.id).at;
                const outcome = await postComment(comment.body, batch, key);
                if (!outcome.ok) {
                    rememberAttempted(comment.body, batch);
                    setReplyFailure({
                        reason: outcome.reason ?? "The reply did not go.",
                        sentFiles,
                        unsentFiles: files.length - sentFiles,
                    });
                    return;
                }
                delivered = true;
                if (comment.carriesText) {
                    replyRef.current = "";
                    setReply("");
                    clearItemDraftIfSent(session, item.id, comment.body, typedAt);
                }
                forgetSent(batch);
                setStaged((current) => current.filter((entry) => !batch.includes(entry)));
                keys.delete(draft);
                sentFiles += batch.length;
            }
        } finally {
            retire(delivered);
            finishSend();
        }
    };

    /** Drops a reply the journal did not take: its text and every file still in the tray. */
    const discardReply = (): void => {
        for (const entry of stagedRef.current) {
            releaseStaged(entry);
            uploadsRef.current.delete(entry.id);
        }
        draftKeysRef.current.clear();
        sends.textKeys.clear();
        attemptedRef.current = [];
        setStaged([]);
        setReplyText("");
        setReplyFailure(null);
    };

    // A finished voice note is ONE comment: the typed text as its body, the recording as the first
    // attachment, then the staged files — unless a typed send is already taking those, or the
    // recording and the tray would not fit on one comment, when the note goes alone. Like the chat
    // composer, the draft and tray clear as the send starts. On failure nothing is ever dropped:
    //  - a note that took the draft puts the recording back first in the tray, the files after it,
    //    then anything staged meanwhile; Send goes out with the note's comment exactly as it was —
    //    its text too — then the rest (planReply). The text comes back to the box only if nothing
    //    new was typed; new text goes on a comment of its own.
    //  - a note that went alone is held beside the box (Retry / Discard), never in the tray.
    // Either way the retry is the same comment under the same key with the same uploaded blob refs
    // (the recording's upload is remembered under its staged id), so an ambiguous delivery is not
    // duplicated.
    const sendVoiceNote = async (blob: Blob): Promise<void> => {
        const recording = stageFile(voiceNoteFile(blob));
        const takeDraft =
            !queueEditRef.current &&
            !busyRef.current &&
            !sends.pending(composer) &&
            stagedRef.current.length < JOURNAL_ATTACHMENTS_MAX;
        const draftText = takeDraft ? replyRef.current : "";
        const body = draftText.trim();
        const files = takeDraft ? stagedRef.current : [];
        const typedAt = readItemDraftEntry(session, item.id).at;
        if (takeDraft) {
            // The refs too: a send that fails before the next render must see the box as cleared.
            replyRef.current = "";
            stagedRef.current = [];
            // The box clears; the kept copy stays until the note is known to have gone.
            setReply("");
            setStaged([]);
            // The draft a failure notice was about is going out with the note.
            setReplyFailure(null);
        }
        const parts = [recording, ...files];
        const draft = draftOf(body, parts);
        const key = keyFor(draft);
        const finishSend = takeDraft ? sends.startVoice(composer) : undefined;
        let outcome: TrackerCommentOutcome;
        try {
            outcome = await postComment(body, parts, key);
        } catch {
            outcome = { ok: false };
        }
        try {
            if (outcome.ok) {
                forgetSent(parts);
                draftKeysRef.current.delete(draft);
                // The box takes another reply meanwhile: that one stays, even the same words again.
                if (takeDraft && body) clearItemDraftIfSent(session, item.id, body, typedAt);
                return;
            }
            if (takeDraft) {
                rememberAttempted(body, parts);
                setStaged((current) => [...parts, ...current]);
                // Only into a box that is still there and still empty. The kept copy is still there
                // too, unless something was typed and cleared since: then it is kept again. Text another
                // tab has kept meanwhile is newer, and stays.
                if (body && !queueEditRef.current && !replyRef.current.trim() && mountedRef.current) {
                    replyRef.current = draftText;
                    setReply(draftText);
                    if (!readItemDraft(session, item.id).trim()) saveItemDraft(session, item.id, draftText);
                }
            } else {
                draftKeysRef.current.delete(draft);
                setHeldVoice((current) => [...current, { entry: recording, key }]);
            }
            voice.reportSendFailure(voiceFailureMessage(outcome));
        } finally {
            finishSend?.();
        }
    };
    const retryHeldVoice = async (held: HeldVoiceNote): Promise<void> => {
        if (busy) return;
        setBusy(true);
        try {
            let outcome: TrackerCommentOutcome;
            try {
                outcome = await postComment("", [held.entry], held.key);
            } catch {
                outcome = { ok: false };
            }
            if (outcome.ok) {
                forgetSent([held.entry]);
                setHeldVoice((current) => current.filter((entry) => entry !== held));
            } else {
                voice.reportSendFailure(voiceFailureMessage(outcome));
            }
        } finally {
            setBusy(false);
        }
    };
    const discardHeldVoice = (held: HeldVoiceNote): void => {
        forgetSent([held.entry]);
        setHeldVoice((current) => current.filter((entry) => entry !== held));
    };
    const voice = useVoiceRecorder({
        // Another person's #12 is not the user's own, which may have a note going.
        contextKey: shared ? undefined : String(item.num),
        client: shared?.client ?? client,
        onRecorded: (blob) => void sendVoiceNote(blob),
        kind: "item",
        bars: sharedComposer,
        allowReview: false,
        title: item.title || `#${item.num}`,
    });

    const growingReplyRef = useAutoGrow(replyBoxRef, reply, CHATS_FIELD_MAX_PX);

    // A tap on a comment's button is a comment whose body is the label, addressed to the asking
    // comment. Same retry rule as a typed reply: a tap that failed keeps its key, so tapping the same
    // button again cannot post the answer twice if the first one did land. One slot per asking
    // comment, holding the LAST attempted label: tapping a different button replaces it and a sent
    // tap clears it, so a key from an older failed attempt can never be replayed after the answer
    // has moved on (the journal would hand back that old comment and the new choice would be lost).
    const tapKeysRef = useRef<Map<string, { label: string; key: string }>>(new Map());
    // A tap the journal accepted, per asking comment, held against the comment it answered: a sent
    // answer refreshes the item but can leave the thread as it was (its re-read failed), and the
    // thread must not still offer the agent's recommendation or miss the choice. A re-read thread
    // brings new comment objects, which replace it; a failed tap records nothing.
    const [confirmedTaps, setConfirmedTaps] = useState<ReadonlyMap<string, { label: string; on: TrackerComment }>>(
        () => new Map(),
    );
    const withConfirmedTap = (comment: TrackerComment): TrackerComment => {
        const confirmed = confirmedTaps.get(comment.id);
        return confirmed && confirmed.on === comment ? { ...comment, chosen_action: confirmed.label } : comment;
    };
    const tap = async (comment: TrackerComment, label: string): Promise<void> => {
        if (busy) return;
        let slot = tapKeysRef.current.get(comment.id);
        if (!slot || slot.label !== label) {
            slot = { label, key: crypto.randomUUID() };
            tapKeysRef.current.set(comment.id, slot);
        }
        setBusy(true);
        const retire = beginRetirement(comment.id);
        let delivered = false;
        try {
            // Where the tap needs the approval key and this browser's passkey may answer, it signs.
            const ok = passkeyAnswers(passkeyGate, { item, comment })
                ? await client.tapItem({ item, comment, label }, slot.key)
                : await client.commentItem(item.num, { action: label, reply_to: comment.id }, slot.key);
            delivered = ok;
            if (ok) {
                tapKeysRef.current.delete(comment.id);
                // Held against the thread's own row (the button hands back a copy carrying the tap).
                const on = threadRef.current.find((entry) => entry.id === comment.id) ?? comment;
                setConfirmedTaps((current) => new Map(current).set(comment.id, { label, on }));
            }
        } finally {
            retire(delivered);
            setBusy(false);
        }
    };

    // A multi-select answer is one comment carrying every ticked label (`selected`, never with
    // `action`); the journal writes the body ("A, C") itself. It follows the tap's retry rule, with
    // the whole selection standing for the label: one slot per question (the asking comment's id,
    // or the item's id for the item's own list), so a failed send retried with the same ticks keeps
    // its key and any other selection gets a fresh one.
    const selectionKeysRef = useRef<Map<string, { signature: string; key: string }>>(new Map());
    const postSelection = async (slotId: string, selected: string[], replyTo?: string): Promise<void> => {
        if (busy || selected.length === 0) return;
        const signature = selected.join("\n");
        let slot = selectionKeysRef.current.get(slotId);
        if (!slot || slot.signature !== signature) {
            slot = { signature, key: crypto.randomUUID() };
            selectionKeysRef.current.set(slotId, slot);
        }
        setBusy(true);
        const retire = beginRetirement(slotId);
        let delivered = false;
        try {
            const write: TrackerCommentWrite = replyTo ? { selected, reply_to: replyTo } : { selected };
            const ok = await client.commentItem(item.num, write, slot.key);
            delivered = ok;
            if (ok && selectionKeysRef.current.get(slotId) === slot) selectionKeysRef.current.delete(slotId);
        } finally {
            retire(delivered);
            setBusy(false);
        }
    };
    const sendSelection = (comment: TrackerComment, selected: string[]): Promise<void> =>
        postSelection(comment.id, selected, comment.id);

    // A tap on one of the item's own buttons: a comment whose body is the label, with no reply_to
    // (the journal records it as the item's `chosen_action`, and closes a notice answered Seen).
    // The tap shows as chosen while it is on its way. Same retry rule as a comment's buttons: one
    // slot holding the last attempted label, so a failed tap retried keeps its key and a different
    // label gets a fresh one. Both the slot and the marker name the item they belong to: this view
    // is reused when another item is opened, and a key from one item's failed tap must never be
    // replayed as another item's answer.
    // A spawn item whose answerable card is drawn above answers on the card's own buttons; the
    // item's Approve and Decline (the same answer on the journal) would only repeat them. Until the
    // card read finishes neither is offered, so a button cannot appear and then vanish under a tap.
    // A step-up spawn ask (one aimed at a protected box) is answered on the item's own buttons,
    // whose Approve says to use the iPhone or Mac and whose Decline works here; its card is shown
    // read-only.
    const cardAnswers =
        !!spawnRequestId &&
        item.step_up !== true &&
        (spawnRows === undefined || (!!spawnRows.request && isAnswerableAgentSpawn(spawnRows.request.payload)));
    const offeredActions = cardAnswers || secretLink || shared ? [] : offeredItemActions(item);
    const [sendingAction, setSendingAction] = useState<string | null>(null);
    const [actionFailure, setActionFailure] = useState<{ text: string; settled?: boolean }>();
    const chosenAction =
        [sendingAction, item.chosen_action].find((label) => label && offeredActions.includes(label)) ?? null;
    // Retire only the answered set, including while its write is in flight. Keep successful
    // writes retired while a refetch catches up; a failed write restores the same set for retry.
    const [optimisticallyRetired, setOptimisticallyRetired] = useState<ReadonlyMap<string, number>>(() => new Map());
    // A confirmed withdrawal supersedes the optimistic retirement for that answer set.
    const withdrawals = new Map<string, number>();
    const retired = retiredActionSets(item, thread, withdrawals);
    const beginRetirement = (id: string | null): ((ok: boolean) => void) => {
        if (variant !== "new" || !id) return () => undefined;
        setOptimisticallyRetired((current) => new Map(current).set(id, withdrawals.get(id) ?? 0));
        return (ok) => {
            if (!ok)
                setOptimisticallyRetired((current) => {
                    const next = new Map(current);
                    next.delete(id);
                    return next;
                });
        };
    };
    const isRetired = (id: string): boolean =>
        variant === "new" && (retired.has(id) || optimisticallyRetired.get(id) === (withdrawals.get(id) ?? 0));
    const newest = newestActionSet(item, offeredActions, thread);
    const newestSet: string | null = newest?.id ?? null;
    const liveSet = newestSet && isRetired(newestSet) ? null : newestSet;
    const isRecord = (setId: string): boolean => variant === "new" && setId !== liveSet;
    const isSuperseded = (setId: string): boolean => variant === "new" && newestSet !== null && setId !== newestSet;
    const itemReplaced = offeredActions.length > 0 && isSuperseded(item.id);
    const tapItemAction = async (label: string): Promise<void> => {
        if (busy || !offeredActions.includes(label) || label === chosenAction) return;
        if (isDocAsk(item.consent) && label === SHARE_DOC) {
            await client.reviewDocShare(item.num, item.share_ask ?? item.google_share_ask);
            return;
        }
        if (actionFailure?.settled || sends.pending(composer)) return;
        const key = sends.answerKeys.get(label) ?? crypto.randomUUID();
        sends.answerKeys.set(label, key);
        const finish = sends.startTyped();
        setSendingAction(label);
        setActionFailure(undefined);
        try {
            const ok = await cardWrite((signal, offClock) =>
                passkeyAnswers(passkeyGate, { item, comment: null })
                    ? client.tapItem({ item, comment: null, label }, key, signal, offClock)
                    : client.commentItem(item.num, answerTo(item.consent, label), key, signal),
            );
            if (ok) {
                sends.answerKeys.delete(label);
                beginRetirement(item.id)(true);
            } else setActionFailure({ text: CARD_SEND_FAILED });
        } catch (error) {
            if (
                error instanceof JournalApiError &&
                (error.status === 404 || error.body?.reason === "already_answered")
            ) {
                const message = error.body?.message;
                setActionFailure({
                    settled: true,
                    text: typeof message === "string" ? message : "This request is no longer waiting.",
                });
            } else setActionFailure({ text: passkeyFailureMessage(error) ?? CARD_SEND_FAILED });
        } finally {
            finish();
            setSendingAction(null);
        }
    };

    const resolve = async (resolution: TrackerResolution): Promise<void> => {
        if (busy) return;
        setMenuOpen(false);
        setBusy(true);
        try {
            await client.closeTrackerItem(item.num, resolution);
        } finally {
            setBusy(false);
        }
    };

    const reopen = async (): Promise<void> => {
        if (busy) return;
        setMenuOpen(false);
        setBusy(true);
        try {
            await client.reopenTrackerItem(item.num);
        } finally {
            setBusy(false);
        }
    };

    const openConvo = (convoId: string): void => {
        client.closeTrackerView();
        void client.selectConversation(convoId);
    };
    const openToConvo = (): void => openConvo(item.origin_convo_id);
    const openMission = (): void => {
        if (missionNum) client.openTrackerMission(missionNum);
    };
    const missionText = missionNum ? itemMissionText(missionNum, mission) : "";

    // Set / clear the explicit "handle elsewhere" routing label. Distinct from the
    // informational "opened from another chat" line: this is the operator saying the item belongs in
    // a different session's context, not just noting where it came from.
    const toggleRouteElsewhere = async (): Promise<void> => {
        if (busy) return;
        setMenuOpen(false);
        setBusy(true);
        try {
            const labels = isRouteElsewhere(item)
                ? item.labels.filter((label) => label !== ROUTE_ELSEWHERE_LABEL)
                : [...item.labels, ROUTE_ELSEWHERE_LABEL];
            await client.setItemLabels(item.num, labels);
        } finally {
            setBusy(false);
        }
    };

    // A consent card closes when its request is decided and the journal refuses to reopen it (409),
    // so a closed one offers no Reopen.
    const canReopen = mayWrite && item.state === "closed" && !isConsentItem(item);
    // Even an item with no close/reopen action can toggle the route-elsewhere routing label, but a
    // spawn consent card is answered in place and routing it elsewhere makes no sense.
    const canRoute = !shared && !isConsentItem(item);
    const showMenu = canRoute || canReopen || resolutions.length > 0;
    const canMove = variant === "new" && canRoute;
    const openMove = async (): Promise<void> => {
        setMenuOpen(false);
        setMoveTo({ itemId: item.id });
        await client.loadMissions();
        const state = client.getSnapshot();
        setMoveTo((current) =>
            current?.itemId === item.id
                ? {
                      itemId: item.id,
                      missions: state.missionsError ? undefined : state.missions,
                      error: state.missionsError,
                  }
                : current,
        );
    };
    const move = async (mission: Mission): Promise<void> => {
        if (busy || !canMove || moveTo?.itemId !== item.id) return;
        setBusy(true);
        try {
            const ok = await client.moveItemToMission(item.num, mission.num);
            if (ok) {
                setMoveTo(undefined);
                setItemActionStatus("Moved to " + mission.title);
            } else setMoveTo((current) => current && { ...current, error: "Couldn't move the item. Try again." });
        } finally {
            setBusy(false);
        }
    };
    const copyLink = async (): Promise<void> => {
        setMenuOpen(false);
        const session = client.getSnapshot().session;
        if (!session) return;
        const ok = await copyText(itemLink(session.serverUrl, session.username, item.num));
        if (actionFeedback) actionFeedback(copyFeedback(ok));
        else setItemActionStatus(ok ? "Link copied" : "Couldn't copy link");
    };

    // matron://item / matron://mission deep links inside the item body + comment threads open the
    // target tracker surface in-app (F6) — same handler the timeline uses.
    const onTrackerLink: TrackerLinkHandler = (kind, target) => client.openTrackerLink(kind, target);

    // The lightbox: every image in the body and the thread, in the order they render. A click on any
    // tracker image opens it at that image.
    const mediaCorpus = useMemo(() => buildTrackerMediaCorpus(item, thread), [item, thread]);
    const { value: mediaViewerValue, viewer, close: closeViewer } = useMediaViewerState(client, mediaCorpus);
    useEffect(closeViewer, [item.id, closeViewer]);

    // The indicator is the last thing in the thread. When it appears for a reader who is already
    // near the foot of the thread (they have just tapped or replied), bring it into view; a reader
    // further up is left where they are.
    const working = useWorkingLabel(item.working, item.consent !== "chat");
    const scrollRef = useRef<HTMLDivElement>(null);
    // ItemDetail keys each thread by item id, so only its opening render can request this scroll.
    const scrollOnOpen = useRef(openAtLatest && thread.length > 0);
    const pinnedEnd = useRef<number | null>(null);
    const [showJump, setShowJump] = useState(false);
    const updateJump = (alignEnd: boolean): void => {
        const node = scrollRef.current;
        if (!node) return;
        const end = node.scrollHeight - node.clientHeight;
        const previousEnd = pinnedEnd.current;
        // Fonts, images, and replies can extend the thread. Follow only while the reader is still
        // at the previous end, even if a resize or scroll event arrives before the observer runs.
        if (alignEnd || (previousEnd !== null && end > previousEnd && node.scrollTop >= previousEnd - 1)) {
            node.scrollTop = Math.max(0, end);
        }
        const away = end - node.scrollTop > 1;
        pinnedEnd.current = openAtLatest && thread.length > 0 && !away ? Math.max(0, end) : null;
        awayRef.current = away;
        setShowJump(away);
        if (!away) setStaySent(null);
    };
    // The scroll box stays the same size when comments or images arrive. Watch its contents too.
    useLayoutEffect(() => {
        if (variant !== "new") return;
        const node = scrollRef.current;
        if (!node) return;
        let cancelOpeningScroll: (() => void) | undefined;
        let frame: number | undefined;
        let alignEnd = false;
        const scheduleUpdate = (): void => {
            frame ??= requestAnimationFrame(() => {
                frame = undefined;
                const align = alignEnd;
                if (align) cancelOpeningScroll?.();
                updateJump(align);
            });
        };
        if (scrollOnOpen.current) {
            scrollOnOpen.current = false;
            updateJump(true);
            // The phone layout and fonts can settle after the first measurement. Give them one
            // more measurement, unless the reader has already interacted with the thread.
            const inputs = ["wheel", "pointerdown", "keydown"];
            const pane = node.closest(".mj_TrackerDetail");
            const openingTop = node.scrollTop;
            let cancelled = false;
            const onScroll = (): void => {
                // The initial alignment also emits a scroll event.
                if (node.scrollTop !== openingTop) cancel();
            };
            const cancel = (): void => {
                cancelled = true;
                alignEnd = false;
                for (const type of inputs) node.removeEventListener(type, cancel);
                pane?.removeEventListener("focusin", cancel);
                node.removeEventListener("scroll", onScroll);
            };
            cancelOpeningScroll = cancel;
            for (const type of inputs) node.addEventListener(type, cancel, { passive: true });
            pane?.addEventListener("focusin", cancel);
            node.addEventListener("scroll", onScroll, { passive: true });
            void Promise.resolve(document.fonts?.ready).then(() => {
                if (cancelled) return;
                alignEnd = true;
                scheduleUpdate();
            });
        } else {
            updateJump(false);
        }
        const observer =
            typeof ResizeObserver === "undefined"
                ? undefined
                : new ResizeObserver(() => {
                      // Reading scrollHeight can lay out an attachment preview that is still settling.
                      // Measure after resize delivery so WebKit can deliver that change in the next frame.
                      scheduleUpdate();
                  });
        if (observer) {
            observer.observe(node);
            for (const child of node.children) observer.observe(child);
        }
        return () => {
            cancelOpeningScroll?.();
            observer?.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
        };
    }, [variant, item, thread, working]);
    const showsWorking = working !== null;
    const shownFor = useRef<{ id: string; shown: boolean } | null>(null);
    useEffect(() => {
        const prior = shownFor.current;
        shownFor.current = { id: item.id, shown: showsWorking };
        if (!prior || prior.id !== item.id || prior.shown || !showsWorking) return;
        const node = scrollRef.current;
        // Room for the reply that was just added above the indicator.
        if (node && node.scrollHeight - node.scrollTop - node.clientHeight < 320) node.scrollTop = node.scrollHeight;
    }, [item.id, showsWorking]);
    // The new look's header and facts (FD-1, FD-2, FD-4) and the first message's choice marker (FD-7).
    const headKind =
        item.kind === "question" && (item.consent || item.labels.includes(CONSENT_LABEL)) ? "approval" : item.kind;
    const headKindLabel = headKind === "approval" ? "Approval" : kindLabel(item.kind);
    const pillStatus: DetailStatus = urgent
        ? "needs-you"
        : item.state === "closed"
          ? "done"
          : item.awaiting === "agent"
            ? "working"
            : "open";
    const headAge = detailAge(item.created_at);
    // A consent item's link names the ask it stands for; the new look shows the ask, not its address.
    const shownLinks = item.links.filter(
        (link) =>
            link !== secretLink &&
            (variant !== "new" || !String(link.url).startsWith("matron://consent/")) &&
            (!secretRequest || link.title !== "Enter secret" || isHttpsSecretHref(link.url)),
    );
    // The consent marker is what makes the item an approval (the kind word says so already).
    const factLabels = item.labels.filter(
        (label) => label !== ROUTE_ELSEWHERE_LABEL && label !== CONSENT_LABEL && !(secretLink && label === "secret"),
    );
    // Only when the item's own set is the newest and the thread runs on past the message that posed it.
    const choiceMark: "below" | { chose: string } | null =
        variant !== "new" || newestSet !== item.id || thread.length === 0 || spawnCardDrawn
            ? null
            : chosenAction && !sendingAction
              ? { chose: chosenAction }
              : liveSet === item.id && item.state === "open"
                ? "below"
                : null;

    const awaitingApproval =
        headKind === "approval" &&
        needsUser(item) &&
        !actionFailure?.settled &&
        ((spawnCardDrawn && !spawnRows?.outcome && !spawnRows?.coordinatorDecision) ||
            (offeredActions.includes("Approve") && offeredActions.includes("Decline")));
    const tapNote =
        !sendingAction &&
        !actionFailure &&
        awaitingApproval &&
        thread.some(
            (comment) =>
                isOwnReply(comment) &&
                !comment.action &&
                !comment.withdrawn_at &&
                /^(?:yes|no|approve|decline)[.!]?$/i.test(comment.body.trim()),
        )
            ? "This card needs a tap on Approve or Decline."
            : undefined;
    const replyInput = (
        <textarea
            ref={variant === "new" ? growingReplyRef : replyBoxRef}
            autoFocus={!!secretLink && !askOnly && !showSecret}
            className={sharedComposer ? "mj_TrackerComposer_input mj_ComposerInput_input" : "mj_TrackerComposer_input"}
            rows={1}
            enterKeyHint={variant === "new" ? replyEnterKeyHint : undefined}
            placeholder={
                awaitingApproval
                    ? "Tap to decide…"
                    : shared
                      ? "Write a comment…"
                      : variant === "new"
                        ? "Reply to " + replyTarget + "…"
                        : "Reply…"
            }
            value={reply}
            disabled={busy}
            onFocus={holdComposerFont}
            onChange={(event) => editReply(event.target.value)}
            onPaste={(event) => {
                const files = event.clipboardData ? namedPastedFiles(event.clipboardData) : [];
                if (files.length > 0) {
                    event.preventDefault();
                    addFiles(files);
                }
            }}
            onKeyDown={(event) => {
                // The new look sends like the chat composer (Enter sends, Shift+Enter
                // is a new line, nothing while an IME composes); the current look
                // keeps Enter for new lines and sends on Cmd/Ctrl+Enter.
                const sends =
                    variant === "new" ? isSendKey(event) : (event.metaKey || event.ctrlKey) && event.key === "Enter";
                if (sends) {
                    event.preventDefault();
                    void send(true);
                }
            }}
        />
    );
    const replyControls = (
        <>
            <VoiceErrorBanner recorder={voice} newLook={variant === "new"} />
            {heldVoice.map((held) => (
                <div key={held.entry.id} className="mj_TrackerComposer_heldVoice" role="status">
                    <span className="mj_TrackerComposer_heldVoiceText">Voice note not sent</span>
                    <button
                        type="button"
                        className="mj_TrackerComposer_heldVoiceRetry"
                        aria-label="Retry the voice note"
                        disabled={busy}
                        onClick={() => void retryHeldVoice(held)}
                    >
                        Retry
                    </button>
                    <button
                        type="button"
                        className="mj_TrackerComposer_heldVoiceDiscard"
                        aria-label="Discard the voice note"
                        disabled={busy}
                        onClick={() => discardHeldVoice(held)}
                    >
                        Discard
                    </button>
                </div>
            ))}
            {replyFailure && (reply.trim() || staged.length > 0) ? (
                <div className="mj_TrackerComposer_failure" role="alert">
                    <span className="mj_TrackerComposer_failureText">
                        {replyFailureHeadline(replyFailure)} {replyFailure.reason}
                    </span>
                    <button
                        type="button"
                        className="mj_TrackerComposer_failureRetry"
                        aria-label="Retry the reply"
                        disabled={busy}
                        onClick={() => void send()}
                    >
                        Retry
                    </button>
                    <button
                        type="button"
                        className="mj_TrackerComposer_failureDiscard"
                        aria-label="Discard the reply"
                        disabled={busy}
                        onClick={queueEdit ? cancelEdit : discardReply}
                    >
                        Discard
                    </button>
                </div>
            ) : null}
            {queueEdit && !thread.some(({ id }) => id === queueEdit.comment.id) && (
                <button type="button" className="mj_TrackerTextButton" disabled={busy} onClick={cancelEdit}>
                    Cancel edit
                </button>
            )}
            <StagedTray staged={staged} locked={busy} onRemove={removeStaged} />
            {reply.trim().length > JOURNAL_BODY_MAX ? (
                <div className="mj_TrackerComposer_limit" role="status">
                    {bodyTooLongMessage()} ({reply.trim().length.toLocaleString("en-US")} now.)
                </div>
            ) : null}
            {staged.length > JOURNAL_ATTACHMENTS_MAX ? (
                <div className="mj_TrackerComposer_limit" role="status">
                    {staged.length} files will go as {planReply(reply.trim(), staged, attemptedRef.current).length}{" "}
                    replies of up to {JOURNAL_ATTACHMENTS_MAX}.
                </div>
            ) : null}
            {voice.voiceState === "recording" ? (
                sharedComposer ? (
                    <NewVoiceRecordingBar recorder={voice} sendLabel="Stop and send voice reply" />
                ) : (
                    <VoiceRecordingBar recorder={voice} sendLabel="Stop and send voice reply" />
                )
            ) : (
                <div className={sharedComposer ? "mj_ComposerRow" : "mj_TrackerComposer_row"}>
                    {shared ? null : (
                        <ComposerAttach
                            className="mj_TrackerComposer_attach"
                            inputClassName="mj_TrackerComposer_file"
                            label="Attach photos or files"
                            disabled={busy || !!queueEdit}
                            phoneMenu={sharedComposer}
                            contextKey={item.num}
                            glyph={
                                inPreview ? (
                                    <PrototypeIcon name="clip" />
                                ) : variant === "new" ? (
                                    <AttachGlyph />
                                ) : undefined
                            }
                            onFiles={addFiles}
                        />
                    )}
                    {sharedComposer ? (
                        <div className="mj_ComposerField">
                            <div className="mj_ComposerInput">{replyInput}</div>
                        </div>
                    ) : (
                        replyInput
                    )}
                    {shared ? null : (
                        <VoiceMicButton
                            recorder={voice}
                            className="mj_ComposerControl mj_ComposerMic mj_TrackerComposer_mic"
                            label="Record a voice reply"
                            disabled={!!queueEdit}
                            icon={
                                sharedComposer ? (
                                    <MicGlyph />
                                ) : variant === "new" ? (
                                    <PrototypeIcon name="mic" />
                                ) : undefined
                            }
                        />
                    )}
                    <button
                        type="button"
                        className={
                            sharedComposer ? "mj_TrackerComposer_send mj_ComposerSend" : "mj_TrackerComposer_send"
                        }
                        aria-label="Send reply"
                        aria-busy={pending || undefined}
                        disabled={(!reply.trim() && staged.length === 0) || busy || voice.voiceState === "requesting"}
                        onClick={() => void send()}
                    >
                        {variant === "new" ? <SendGlyph /> : <SendIcon />}
                    </button>
                </div>
            )}
        </>
    );

    const detail = (
        <div className="mj_TrackerDetail" {...(variant === "new" ? drop.handlers : {})}>
            {moveTo?.itemId === item.id && canMove && (
                <Sheet title="Move to mission" onClose={() => setMoveTo(undefined)} busy={busy}>
                    {moveTo.error && <p role="alert">{moveTo.error}</p>}
                    {moveTo.error && !moveTo.missions && (
                        <button type="button" onClick={() => void openMove()}>
                            Try again
                        </button>
                    )}
                    {!moveTo.missions && !moveTo.error && <p>Loading missions…</p>}
                    {moveTo.missions
                        ?.filter((m) => m.state === "open" && m.num !== missionNum)
                        .map((m) => (
                            <button
                                key={m.id}
                                className="mj_TrackerMenu_item"
                                type="button"
                                disabled={busy}
                                onClick={() => void move(m)}
                            >
                                #{m.num} · {m.title}
                            </button>
                        ))}
                    {moveTo.missions && !moveTo.missions.some((m) => m.state === "open" && m.num !== missionNum) && (
                        <p>No other open missions.</p>
                    )}
                </Sheet>
            )}
            {itemActionStatus && <p role="status">{itemActionStatus}</p>}
            <div className="mj_TrackerDetail_head">
                <DetailBack
                    includeCurrent={tasksDetail}
                    onChoose={tasksDetail ? onBack : undefined}
                    className={`mj_TrackerBack${back ? " mj_TrackerBack_labelled" : ""}`}
                    aria-label={`Back to ${back ?? "For you"}`}
                    onClick={onBack}
                >
                    <ChevronLeftIcon />
                    {back ? <span className="mj_TrackerBack_text">{back}</span> : null}
                </DetailBack>
                <div className="mj_TrackerItemHead_meta">
                    <span className="mj_TrackerItemHead_kind" data-kind={variant === "new" ? headKind : undefined}>
                        <span
                            className="mj_TrackerItemHead_glyph"
                            role={variant === "new" ? "img" : undefined}
                            aria-label={variant === "new" ? headKindLabel : undefined}
                            aria-hidden={variant !== "new" || undefined}
                        >
                            <TrackerGlyph kind={item.kind} />
                        </span>
                        <span className="mj_TrackerItemHead_number">#{item.num}</span>
                        {tasksDetail ? null : (
                            <span className="mj_TrackerItemHead_kindWord" aria-hidden={variant === "new" || undefined}>
                                {" · "}
                                {headKindLabel}
                            </span>
                        )}
                    </span>
                    <span
                        className={`mj_TrackerStatusPill ${
                            urgent ? "mj_TrackerStatusPill_needsyou" : "mj_TrackerStatusPill_muted"
                        }`}
                        data-status={variant === "new" ? pillStatus : undefined}
                    >
                        {variant === "new" ? (
                            <StatusGlyph status={pillStatus === "open" ? "working" : pillStatus} />
                        ) : null}
                        {itemStatusText(item)}
                    </span>
                    {variant === "new" && headAge.age ? (
                        <span className="mj_TrackerItemHead_age">
                            {headAge.age}
                            {headAge.ago ? <span className="mj_TrackerItemHead_ago"> ago</span> : null}
                        </span>
                    ) : null}
                </div>
                {ownerChat !== null && ownerChatOpen ? (
                    <button
                        type="button"
                        className="mj_TrackerFields_link mn_FyOwnerChat"
                        aria-label={`Open the chat ${ownerChat}`}
                        title={ownerChat}
                        onClick={openToConvo}
                    >
                        <span className="mj_TrackerContext_glyph" aria-hidden="true">
                            <ChatBubbleIcon />
                        </span>
                        <span className="mn_FyOwnerChat_title">{ownerChat}</span>
                        <ChevronRightIcon className="mn_FyOwnerChat_chevron" aria-hidden="true" />
                    </button>
                ) : null}
                {ownerChat !== null && !ownerChatOpen ? (
                    <span
                        className="mj_TrackerItemHead_age mn_FyOwnerChat"
                        title={`${ownerChat} cannot be opened here`}
                    >
                        <span className="mj_TrackerContext_glyph" aria-hidden="true">
                            <ChatBubbleIcon />
                        </span>
                        <span className="mn_FyOwnerChat_title">{ownerChat}</span>
                    </span>
                ) : null}
                {showMenu ? (
                    <div className="mj_TrackerMenu">
                        <button
                            type="button"
                            className="mj_IconButton mj_TrackerMenu_button"
                            aria-label="Item actions"
                            aria-expanded={menuOpen}
                            disabled={busy || loading}
                            onClick={() => setMenuOpen((value) => !value)}
                        >
                            <KebabIcon />
                        </button>
                        {menuOpen ? (
                            <div
                                className="mj_TrackerMenu_list mn_Menu_opaque"
                                data-look={variant === "new" ? "new" : undefined}
                                role="menu"
                            >
                                {canReopen ? (
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className="mj_TrackerMenu_item"
                                        onClick={() => void reopen()}
                                    >
                                        {variant === "new" && <RefreshIcon />}
                                        Reopen
                                    </button>
                                ) : (
                                    resolutions.map((resolution) => (
                                        <button
                                            key={resolution}
                                            type="button"
                                            role="menuitem"
                                            className={`mj_TrackerMenu_item${
                                                resolution === "cancelled" ? " mj_TrackerMenu_item_danger" : ""
                                            }`}
                                            onClick={() => void resolve(resolution)}
                                        >
                                            {variant === "new" &&
                                                (resolution === "cancelled" ? <CloseIcon /> : <CheckIcon />)}
                                            {resolveActionLabel(resolution)}
                                        </button>
                                    ))
                                )}
                                {canRoute ? (
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className="mj_TrackerMenu_item"
                                        onClick={() => void toggleRouteElsewhere()}
                                    >
                                        {variant === "new" && <SwapIcon />}
                                        {isRouteElsewhere(item) ? "Handle here" : "Route elsewhere"}
                                    </button>
                                ) : null}
                                {canMove && (
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className="mj_TrackerMenu_item"
                                        onClick={() => void openMove()}
                                    >
                                        <ProjectsIcon />
                                        Move to mission…
                                    </button>
                                )}
                                {variant === "new" && canRoute && (
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className="mj_TrackerMenu_item"
                                        onClick={() => void copyLink()}
                                    >
                                        <ClipboardIcon />
                                        Copy link
                                    </button>
                                )}
                            </div>
                        ) : null}
                    </div>
                ) : null}
                <TrackerHeadArrows />
                {onClose ? (
                    <button
                        type="button"
                        className="mj_IconButton mj_TrackerDetail_close"
                        aria-label="Close"
                        title="Close"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                ) : null}
            </div>

            <div
                className="mj_TrackerDetail_scroll"
                ref={scrollRef}
                aria-busy={loading || undefined}
                inert={loading || undefined}
                onScroll={variant === "new" ? () => updateJump(false) : undefined}
            >
                {variant === "new" && (missionNum || fieldOrigin || filedBy || factLabels.length > 0) ? (
                    <dl className="mj_TrackerFields">
                        {missionNum ? (
                            <div className="mj_TrackerFields_row">
                                <dt>Mission</dt>
                                <dd>
                                    <button
                                        type="button"
                                        className="mj_TrackerFields_link"
                                        aria-label={`Open mission ${missionText}`}
                                        onClick={openMission}
                                    >
                                        <span className="mj_TrackerContext_glyph" aria-hidden="true">
                                            <MissionGlyph state={mission?.state ?? "open"} />
                                        </span>
                                        {missionText}
                                    </button>
                                </dd>
                            </div>
                        ) : null}
                        {/* The header names the owner chat, so the Origin fact keeps the box only when
                            the box is known; without one it names the chat, as before. */}
                        {fieldOrigin ? (
                            <div className="mj_TrackerFields_row">
                                <dt>Origin</dt>
                                <dd>
                                    {ownerChatOpen ? (
                                        <button
                                            type="button"
                                            className="mj_TrackerFields_link"
                                            aria-label={`Opened from ${originLabel}, open the conversation`}
                                            onClick={openToConvo}
                                        >
                                            {originFact}
                                        </button>
                                    ) : (
                                        <span className="mj_TrackerFields_link">{originFact}</span>
                                    )}
                                </dd>
                            </div>
                        ) : null}
                        {filedBy ? (
                            <div className="mj_TrackerFields_row">
                                <dt>Filed by</dt>
                                <dd>{filedBy}</dd>
                            </div>
                        ) : null}
                        {factLabels.length > 0 ? (
                            <div className="mj_TrackerFields_row">
                                <dt>Labels</dt>
                                <dd>{factLabels.join(", ")}</dd>
                            </div>
                        ) : null}
                    </dl>
                ) : null}
                {variant === "new" && handoverCaption ? (
                    <div className="mj_TrackerHandover">{handoverCaption}</div>
                ) : null}
                {variant === "current" && (missionNum || showOrigin || filedBy || handoverCaption) ? (
                    <div className="mj_TrackerContext">
                        {missionNum ? (
                            <button
                                type="button"
                                className="mj_TrackerContext_row mj_TrackerContext_mission"
                                aria-label={`Open mission ${missionText}`}
                                title={missionText}
                                onClick={openMission}
                            >
                                <span className="mj_TrackerContext_glyph" aria-hidden="true">
                                    <MissionGlyph state={mission?.state ?? "open"} />
                                </span>
                                <span className="mj_TrackerContext_text">{missionText}</span>
                            </button>
                        ) : null}
                        {showOrigin ? (
                            <button
                                type="button"
                                className="mj_TrackerContext_row mj_TrackerOrigin"
                                aria-label={`Opened from ${originLabel}, open the conversation`}
                                title={originLabel}
                                onClick={openToConvo}
                            >
                                <span className="mj_TrackerContext_glyph" aria-hidden="true">
                                    <CommentBubbleGlyph />
                                </span>
                                <span className="mj_TrackerContext_text">Opened from {originLabel}</span>
                            </button>
                        ) : null}
                        {filedBy ? (
                            <div className="mj_TrackerContext_row mj_TrackerContributor">Filed by {filedBy}</div>
                        ) : null}
                        {handoverCaption ? <div className="mj_TrackerHandover">{handoverCaption}</div> : null}
                    </div>
                ) : null}

                {!inPreview && <h1 className="mj_TrackerItemTitle">{item.title}</h1>}
                {refreshNotice}

                {/* The route-elsewhere flag renders as its own actionable chip, not a raw label. */}
                {isRouteElsewhere(item) ? (
                    <div className="mj_TrackerLabels">
                        <span className="mj_TrackerLabel mj_TrackerLabel_routeElsewhere">↪ Handle elsewhere</span>
                    </div>
                ) : null}
                {variant === "current" && item.labels.some((label) => label !== ROUTE_ELSEWHERE_LABEL) ? (
                    <div className="mj_TrackerLabels">
                        {item.labels
                            .filter((label) => label !== ROUTE_ELSEWHERE_LABEL)
                            .map((label) => (
                                <span key={label} className="mj_TrackerLabel">
                                    {label}
                                </span>
                            ))}
                    </div>
                ) : null}

                {secretLink && (
                    <section className="mj_TrackerLinks mn_SecretRequest" aria-label="Secret request">
                        <div className="mn_SecretActions">
                            {(secretUrl || waitingForConfig) && (
                                <button
                                    type="button"
                                    className="mn_PillButton mn_PillButton_filled"
                                    ref={secretOpener}
                                    onClick={() => {
                                        if (showSecret) return;
                                        secretOpener.current?.focus();
                                        setActiveSecret({
                                            itemId: item.id,
                                            href: secretLink.url,
                                            client,
                                            session: snapshot.session,
                                        });
                                    }}
                                >
                                    <PrototypeIcon name="lock" />
                                    Enter secret
                                </button>
                            )}
                            {!waitingForConfig && (
                                <a
                                    className="mn_PillButton mn_PillButton_outline"
                                    href={secretLink.url}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                >
                                    Open in browser
                                </a>
                            )}
                        </div>
                        <p>Goes straight to {secretHost}. Never through chat or the tracker.</p>
                    </section>
                )}
                {shownLinks.length > 0 && (
                    <div className="mj_TrackerLinks">
                        {shownLinks.map((link) => (
                            <LinkChip key={link.url} link={link} onTrackerLink={onTrackerLink} />
                        ))}
                    </div>
                )}

                {spawnRequestId && spawnRows ? (
                    <SpawnConsentCard
                        answersBelow={offeredActions.length > 0}
                        idleNote={cardAnswers ? tapNote : undefined}
                        answersHere={item.step_up !== true}
                        rows={spawnRows}
                        closed={item.state === "closed"}
                        onAnswer={answerSpawn}
                        onOpenRoom={openSpawnRoom}
                        onStopSession={stopSpawnSession}
                    />
                ) : null}

                {/* The item's body attachments ride with the body: placed inline where it refers to
                    them, the rest after it. A consent item's body is the journal's plain-text copy of
                    the request, for places that cannot draw the card; once the card itself is drawn
                    the body would show the same request twice, so it is left out. */}
                {variant === "new" && !spawnCardDrawn ? (
                    <div className="mj_TrackerComment_head mj_TrackerBodyHead">
                        {item.created_by === "agent" ? (
                            <span className="mj_TrackerAvatar" aria-hidden="true">
                                {avatarInitial(originParts.box ?? "Agent")}
                            </span>
                        ) : null}
                        <span className="mj_TrackerComment_author">
                            {item.created_by === "user" ? "You" : (originParts.box ?? "Agent")}
                        </span>
                        <span className="mj_TrackerComment_time">{detailAgeText(item.created_at)}</span>
                    </div>
                ) : null}
                {spawnCardDrawn ? null : item.consent === "people_chat_card" ? (
                    <PeopleChatQuote body={item.body} />
                ) : (
                    <InlineBody
                        client={client}
                        body={item.body}
                        attachments={item.attachments ?? []}
                        label={`item-${item.num}`}
                        onTrackerLink={onTrackerLink}
                        proseClassName="mj_TrackerProse mj_TrackerItemBody"
                        peopleInvite={item.consent === "people_chat"}
                        consentQuote={item.labels.includes("consent")}
                    />
                )}
                {choiceMark ? (
                    <p className="mj_TrackerChoiceMark">
                        {choiceMark === "below" ? (
                            <>
                                <ChevronDownIcon aria-hidden="true" />
                                Choice below
                            </>
                        ) : (
                            `You chose: ${choiceMark.chose}`
                        )}
                    </p>
                ) : null}

                {actionFailure?.settled || (isRetired(item.id) && !item.retired) ? null : itemReplaced &&
                  !item.retired ? (
                    <ReplacedActions className="mj_TrackerActions_superseded" />
                ) : item.multi_select ? (
                    <MultiSelectActions
                        key={`${item.id}\n${chosenLabels(item, offeredActions).join("\n")}`}
                        className={`mj_TrackerItemActions${isSuperseded(item.id) ? " mj_TrackerActions_superseded" : ""}${item.retired ? " mj_TrackerActions_retired" : ""}`}
                        actions={offeredActions}
                        chosen={chosenLabels(item, offeredActions)}
                        disabled={busy || isRecord(item.id) || !!item.retired}
                        readOnly={isRecord(item.id) || !!item.retired}
                        onSend={(selected) => void postSelection(item.id, selected)}
                    />
                ) : (
                    <ItemActions
                        item={item}
                        actions={offeredActions}
                        chosen={chosenAction}
                        sending={sendingAction}
                        primary={
                            variant !== "new"
                                ? undefined
                                : headKind === "approval"
                                  ? offeredActions.find(isAffirmativeAnswer)
                                  : item.kind === "notice"
                                    ? "Seen"
                                    : undefined
                        }
                        disabled={busy}
                        readOnly={isRecord(item.id)}
                        superseded={isSuperseded(item.id)}
                        onTap={(label) => void tapItemAction(label)}
                    />
                )}

                {actionFailure && offeredActions.length > 0 ? (
                    <p className="mj_TrackerActions_keyNote" role={actionFailure.settled ? "status" : "alert"}>
                        {actionFailure.text}
                    </p>
                ) : null}
                {!cardAnswers && tapNote && <p className="mj_TrackerActions_keyNote">{tapNote}</p>}

                {thread.length > 0 ? (
                    <div className="mj_TrackerThread">
                        {thread.map((comment) => (
                            <CommentRow
                                key={comment.id}
                                client={client}
                                item={item}
                                comment={
                                    isRetired(comment.id) && !comment.retired
                                        ? { ...comment, actions: [] }
                                        : withConfirmedTap(comment)
                                }
                                author={commentAuthor(comment, conversations, agents)}
                                onOpenConvo={openConvo}
                                onTrackerLink={onTrackerLink}
                                actionsDisabled={busy}
                                actionsReadOnly={item.state === "closed" || isRecord(comment.id)}
                                actionsReplaced={isSuperseded(comment.id)}
                                onTap={tap}
                                onSendSelection={sendSelection}
                                delivery={deliveryFor(comment)}
                            />
                        ))}
                    </div>
                ) : null}

                {!sharedComposer && <WorkingIndicator label={working} />}
            </div>

            <div className="mj_TrackerComposer" ref={voice.containerRef} inert={loading || undefined}>
                {drop.active && (
                    <div className="mj_DragOverlay" data-look="new" aria-hidden="true">
                        Drop files to attach
                    </div>
                )}
                {variant === "new" && showJump && (
                    <JumpToBottom
                        sentReplies={staySent ? newReplyCount(agentReplyIds.current, staySent.baseline) : undefined}
                        liveLine
                        onClick={() => {
                            const node = scrollRef.current;
                            if (!node) return;
                            setStaySent(null);
                            scrollToEnd(node);
                        }}
                    >
                        <PrototypeIcon name="arrdn" />
                    </JumpToBottom>
                )}
                {secretLink && (
                    <div className="mn_SecretClarify">
                        <PillButton
                            variant="outline"
                            aria-expanded={!askOnly}
                            onClick={() => setQuestionItem(askOnly ? item.id : undefined)}
                        >
                            Ask a question
                        </PillButton>
                        <p>{`For questions only. The secret goes in the ${secretUrl ? "secure sheet" : "browser form"}.`}</p>
                    </div>
                )}
                {askOnly || !mayWrite ? null : sharedComposer ? (
                    <>
                        <WorkingIndicator label={working} floating />
                        <div className="mj_Composer_wrapper" data-look="new">
                            {replyControls}
                        </div>
                    </>
                ) : (
                    replyControls
                )}
            </div>
            {showSecret &&
                (secretUrl ? (
                    <SecretEntry href={activeSecret.href} host={secretUrl.hostname} onClose={closeSecret} />
                ) : (
                    <SecretEntryPlaceholder
                        href={waitingForConfig ? undefined : activeSecret.href}
                        onClose={closeSecret}
                    />
                ))}
            {/* Portalled to the body so the tracker pane's stacking context never caps the lightbox. */}
            {viewer && createPortal(viewer, document.body)}
        </div>
    );

    return (
        <PasskeyGateContext.Provider value={passkeyGate}>
            <MediaViewerContext.Provider value={mediaViewerValue}>{detail}</MediaViewerContext.Provider>
        </PasskeyGateContext.Provider>
    );
}
