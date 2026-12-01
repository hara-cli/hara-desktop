import { QuestionMarkCircleIcon } from "@heroicons/react/24/outline";
import type { makeT } from "./i18n";
import type { WorkspaceDevAsyncAsk, WorkspaceDevQuestion, WorkspaceQuestionConversation } from "./workspace-dev-state";
import { connectionRecoveryReason } from "./workspace-resume";
import { formatMessage } from "./i18n-runtime.ts";
import { workspaceQuestionDetails, type ToolRecoveryAction, type WorkspaceQuestionDecision } from "./workspace-question-details";

type Translate = ReturnType<typeof makeT>;
/**
 * The "type an answer" label is translated, so Core can echo it back in any script.
 * Values come from `ws.question.otherInput`; the two literal strings cover older
 * sessions that still carry the pre-B1 wording.
 */
const OTHER_INPUT_OPTIONS = new Set([
  "Other (type an answer)", "其它（输入）", "其它（輸入）",
  formatMessage("zh-Hans", "ws.question.otherInput"),
  formatMessage("zh-Hant", "ws.question.otherInput"),
]);
const answerChoices = (options: string[]) => options.filter(option => !OTHER_INPUT_OPTIONS.has(option.trim()));
function optionLabel(t: Translate, option: string, reason?: WorkspaceDevQuestion["reason"]): string {
  if (reason === "runaway_guard") {
    if (["Continue", "继续", "繼續"].includes(option)) return t("ws.question.guardContinue");
    if (["Stop", "停止"].includes(option)) return t("ws.question.guardStop");
  }
  return option;
}

/** The custom-input action never submits its label as a user decision. */
export function WorkspaceQuestionOptions({ id, options, t, disabled, onAnswer, onTypeAnswer, reason }: {
  id: string; options: string[]; t: Translate; disabled: boolean; reason?: WorkspaceDevQuestion["reason"];
  onAnswer(questionId: string, answer: string): void; onTypeAnswer?(): void;
}) {
  const choices = answerChoices(options);
  return choices.length ? <div className="wsd-ask-options" role="group" aria-label={t("ws.question.choices")}>{choices.map((option, index) =>
    <button type="button" className="hs-btn sec" key={`${id}:${index}`} disabled={disabled} onClick={() => onAnswer(id, option)}>{optionLabel(t, option, reason)}</button>)}
    <button type="button" className="hs-btn sec" data-question-action="type" disabled={disabled || !onTypeAnswer} onClick={onTypeAnswer}>{t("ws.question.otherInput")}</button>
  </div> : null;
}

// Core's built-in question copy is fixed when the question is created, in the session's language. Show the
// viewer's language for those exact templates; any other model-written question stays verbatim.
// B2: Core marks its built-in questions with messageKey. Older snapshots without it fall back to the exact Core
// literals (en / zh-Hans) or any shipped locale's rendering of the same template (B0); other questions stay verbatim.
const CORE_QUESTION_LITERALS: Record<WorkspaceDevQuestion["reason"], string[]> = {
  lookup_missing: ["Two lookups did not identify the target. Which colleague or item do you mean? Please provide its name, former name or location.", "两次查找仍未确认目标。你指的是哪位同事或哪项内容？请补充名字、原名或位置。"],
  lookup_ambiguous: ["Several evidenced matches remain. Which one do you mean?", "找到了多个可能的对象。你指的是哪一个？"],
  tool_problem: ["This step failed twice. Progress is saved. What should be corrected or clarified before continuing?", "当前步骤连续遇到问题，进度已保留。你希望先处理哪个卡点，或补充什么信息？"],
  budget_warning: ["This task is near its budget limit. Continue from the saved point within the original remaining allowance? Your answer will not reset the budget.", "本次任务快到预算上限，已保留当前位置。是否在原剩余额度内继续？回答不会重置预算。"],
  runaway_guard: ["Execution reached the runaway-loop safety checkpoint. Progress is saved. Check whether it is advancing, then choose Continue or Stop.", "连续执行已达到防死循环熔断点，进度已保留。请检查是否仍在推进，再选择继续或停止。"],
  explicit: ["Please provide the information needed to continue this step.", "请补充继续当前步骤所需的信息。"],
};
const CORE_QUESTION_REASONS = Object.keys(CORE_QUESTION_LITERALS) as WorkspaceDevQuestion["reason"][];
const CORE_QUESTION_TEMPLATES = Object.fromEntries(CORE_QUESTION_REASONS.map(reason => [reason, [...new Set([
  ...CORE_QUESTION_LITERALS[reason], ...["en", "zh-Hans", "zh-Hant"].map(locale => formatMessage(locale, `ws.question.template.${reason}`)),
])]])) as Record<WorkspaceDevQuestion["reason"], string[]>;
export function workspaceQuestionText(t: Translate, question: Pick<WorkspaceDevQuestion, "reason" | "question" | "messageKey">): string {
  return question.messageKey === `core.question.${question.reason}` || CORE_QUESTION_TEMPLATES[question.reason]?.includes(question.question.trim()) ? t(`ws.question.template.${question.reason}`) : question.question;
}

export function WorkspaceToolFailureDetails({ details, t }: { details: ReturnType<typeof workspaceQuestionDetails>; t: Translate }) {
  if (!details.failures.length) return null;
  return <><ul className="hd-tool-failures">{details.failures.map((failure, index) => <li key={index}>
    <strong>{t(`ws.question.action.${failure.action}`)}</strong>{failure.target ? <> · <bdi>{failure.target}</bdi></> : null}
    <span>{t(`ws.question.cause.${failure.cause}`)} · {t(`ws.question.outcome.${failure.outcome}`)}
      {failure.attempts !== null ? <> · {t("ws.question.attempts", { n: failure.attempts })}</> : null}</span>
    {failure.technicalCode ? <details><summary>{t("ws.runtimeDiagnostic.title")}</summary><code>{failure.technicalCode}</code></details> : null}
  </li>)}</ul></>;
}

export function WorkspaceToolRecoveryOptions({ details, t, disabled, choose }: {
  details: ReturnType<typeof workspaceQuestionDetails>; t: Translate; disabled: boolean; choose(action: ToolRecoveryAction): void;
}) {
  const primary = details.choices.find(choice => choice.recommended)?.action ?? details.choices[0]?.action;
  return <div className="wsd-ask-options" role="group" aria-label={t("ws.question.choices")}>
    {details.choices.map(choice => <button key={choice.action} type="button" className={choice.action === primary ? "hs-btn pri" : "hs-btn sec"}
      onClick={() => choose(choice.action)} disabled={disabled}>{t(`ws.question.recover.${choice.action}`)}</button>)}
  </div>;
}

function QuestionContext({ details, question, t }: { details: ReturnType<typeof workspaceQuestionDetails>; question: string; t: Translate }) {
  const missing = details.missing === question.trim() ? undefined : details.missing;
  if (!details.why && !missing && !details.checked.length) return null;
  return <dl className="hd-question-context">
    {details.why ? <div><dt>{t("ws.question.context.why")}</dt><dd>{details.why}</dd></div> : null}
    {missing ? <div><dt>{t("ws.question.context.missing")}</dt><dd>{missing}</dd></div> : null}
    {details.checked.length ? <div><dt>{t("ws.question.context.checked")}</dt><dd><ul>{details.checked.map((item, index) =>
      <li key={index}>{t(`ws.question.context.source.${item.source}`)} · {t(`ws.question.context.result.${item.result}`)}</li>)}</ul></dd></div> : null}
  </dl>;
}

/** A question is scoped server state. No default, timeout answer, retry timer or browser storage.
 * The card sits in the message stream and offers only choices; free text goes through the one chat
 * composer below, which answers this question while it is pending. */
export function WorkspaceUserQuestion({ conversation, t, disabled, supported, onAnswer, onRepair, onPause, onTypeAnswer, onDecide, assumptionDraft }: {
  conversation: WorkspaceQuestionConversation; t: Translate; disabled: boolean; supported: boolean;
  onAnswer(questionId: string, answer: string): void; onRepair(): void; onPause?(questionId: string): void; onTypeAnswer?(): void;
  onDecide?(questionId: string, decision: WorkspaceQuestionDecision): void; assumptionDraft?: string;
}) {
  const question = conversation.pendingQuestion; if (!question) return null;
  const finishing = ["running", "draining"].includes(conversation.state);
  const connection = connectionRecoveryReason(conversation);
  const blocked = disabled || !supported || finishing || Boolean(connection) || conversation.resumeAdmission?.allowed === false;
  const titleId = `question-${question.id}`;
  const details = workspaceQuestionDetails(question);
  const legacyOptions = question.reason === "tool_problem" && details.outcomeUnknown ? [] : question.options;
  const hasChoices = answerChoices(legacyOptions).length > 0;
  const toolFailure = question.reason === "tool_problem" && details.failures.length > 0;
  const typedChoices = toolFailure && details.choices.length > 0 && onDecide;
  const assumption = assumptionDraft?.trim() ?? "";
  const prompt = workspaceQuestionText(t, question);
  return <section className="wsd-ask wsd-user-question is-thread" aria-labelledby={titleId} data-pill-target={toolFailure ? "blocked" : undefined} data-task-state="awaiting_user" data-answer-mode={hasChoices ? "options" : "free-text"}>
    <header className="wsd-ask-head"><QuestionMarkCircleIcon className="hico" aria-hidden="true" /><span className="wsd-ask-title">{toolFailure ? t(details.headingTarget ? "ws.question.failureFor" : "ws.question.failureHeading", { name: details.headingTarget ?? "" }) : question.header ?? t("ws.question.title")}</span>
      {!toolFailure ? <span className="wsd-ask-reason" role="status">{t(question.intent && hasChoices ? `ws.question.intent.${question.intent}` : `ws.question.reason.${question.reason}`)}</span> : null}</header>
    <p id={titleId} className="wsd-user-question-text">{prompt}</p>
    {toolFailure ? <WorkspaceToolFailureDetails details={details} t={t} /> : <QuestionContext details={details} question={question.question} t={t} />}
    {finishing ? <p role="status">{t("ws.resume.finishing")}</p> : null}
    {!supported ? <p role="alert">{t("ws.question.unsupported")}</p> : null}
    {conversation.resumeAdmission?.allowed === false ? <p role="alert">{t("ws.resume.budget")}</p> : null}
    {connection ? <><p role="alert">{t(`ws.resume.${connection}`)}</p><button type="button" className="hs-btn sec" onClick={onRepair} disabled={disabled}>{t("ws.resume.repairAction")}</button></> : null}
    {typedChoices
      ? <WorkspaceToolRecoveryOptions details={details} t={t} disabled={blocked} choose={action => typedChoices(question.id, { kind: "tool_problem", action })} />
      : <WorkspaceQuestionOptions id={question.id} options={legacyOptions} reason={question.reason} t={t} disabled={blocked} onAnswer={onAnswer} onTypeAnswer={onTypeAnswer} />}
    {details.canContinueWithAssumption && onDecide ? <div className="wsd-ask-options">
      <button type="button" className="hs-btn sec" disabled={blocked || !assumption || assumption.length > 500 || assumption === "/continue"}
        onClick={() => onDecide(question.id, { kind: "continue_with_assumption", assumption })}>{t("ws.question.assume")}</button>
      <small>{t("ws.question.assumeHint")}</small>
    </div> : null}
    <footer className="wsd-ask-foot"><small>{t(hasChoices ? "ws.question.composerHint" : "ws.question.freeTextHint")} {t("ws.question.saved")} {t("ws.question.noDefault")}</small>{onPause ? <button type="button" className="hs-btn sec" data-question-action="pause" disabled={disabled || !supported || finishing} onClick={() => onPause(question.id)}>{t("ws.question.pause")}</button> : null}</footer>
  </section>;
}

/** Non-blocking (async) asks posted while the task keeps working. They sit above the normal composer
 * and never replace or lock it; cards offer only choices. With exactly one open ask the composer
 * answers it, so free text never needs a second input. No default answer; an unanswered card closes
 * when the run ends. */
export function WorkspaceAsyncQuestions({ asks, t, disabled, onAnswer, onTypeAnswer }: {
  asks: WorkspaceDevAsyncAsk[]; t: Translate; disabled: boolean; onAnswer(questionId: string, answer: string): void; onTypeAnswer?(): void;
}) {
  if (!asks.length) return null;
  return <div className="wsd-ask-async-list" data-composer="async-questions">{asks.map(ask => <WorkspaceAsyncQuestion key={ask.requestId} ask={ask} t={t} disabled={disabled} onAnswer={onAnswer} onTypeAnswer={asks.length === 1 ? onTypeAnswer : undefined} viaComposer={asks.length === 1} />)}</div>;
}
function WorkspaceAsyncQuestion({ ask, t, disabled, onAnswer, onTypeAnswer, viaComposer }: { ask: WorkspaceDevAsyncAsk; t: Translate; disabled: boolean; onAnswer(questionId: string, answer: string): void; onTypeAnswer?(): void; viaComposer: boolean }) {
  const item = ask.questions[0]; if (!item) return null;
  const titleId = `async-question-${ask.requestId}`;
  return <section className="wsd-ask is-async" aria-labelledby={titleId} data-delivery="async">
    <header className="wsd-ask-head"><QuestionMarkCircleIcon className="hico" aria-hidden="true" /><span className="wsd-ask-title">{item.header ?? t("ws.question.async.title")}</span></header>
    <p id={titleId} className="wsd-user-question-text">{workspaceQuestionText(t, { question: item.question, reason: ask.metadata.reason })}</p>
    <QuestionContext details={workspaceQuestionDetails(ask.metadata)} question={item.question} t={t} />
    <WorkspaceQuestionOptions id={ask.requestId} options={item.options} reason={ask.metadata.reason} t={t} disabled={disabled} onAnswer={onAnswer} onTypeAnswer={onTypeAnswer} />
    <footer className="wsd-ask-foot"><small>{viaComposer ? `${t(answerChoices(item.options).length ? "ws.question.async.composerHint" : "ws.question.freeTextHint")} ` : ""}{t("ws.question.async.note")}</small></footer>
  </section>;
}
