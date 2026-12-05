import { useId, useState } from "react";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ExclamationCircleIcon,
  NoSymbolIcon,
  QuestionMarkCircleIcon,
  UserIcon,
  XCircleIcon,
} from "@heroicons/react/24/outline";
import { Avatar } from "./WorkspaceShell";
import type { makeT } from "./i18n";
import type { WorkspaceDevAgent } from "./workspace-dev-state";
import {
  SUBTASK_HIDDEN,
  summarizeSubtasks,
  type WorkSubtaskItem,
  type WorkSubtaskResultCode,
} from "./workspace-chat-subtasks";
import "./workspace-subtasks.css";

type T = ReturnType<typeof makeT>;

function isActiveColleague(agent: WorkspaceDevAgent | undefined): agent is WorkspaceDevAgent {
  return Boolean(agent && !agent.archivedAt && agent.state !== "archived" && agent.state !== "disabled");
}

function ResultIcon({ code }: { code: WorkSubtaskResultCode }) {
  switch (code) {
    case "verified":
      return <CheckCircleIcon aria-hidden="true" />;
    case "retained_receipt":
      return <ArrowPathIcon aria-hidden="true" />;
    case "needs_input":
      return <QuestionMarkCircleIcon aria-hidden="true" />;
    case "usage_exhausted":
      return <ExclamationCircleIcon aria-hidden="true" />;
    case "cancelled":
      return <NoSymbolIcon aria-hidden="true" />;
    case "failed":
    default:
      return <XCircleIcon aria-hidden="true" />;
  }
}

export function SubtaskAvatar({ item, agent }: { item: WorkSubtaskItem; agent?: WorkspaceDevAgent }) {
  if (item.name === SUBTASK_HIDDEN || !agent) {
    return (
      <span className="wsd-subtasks-avatar wsd-subtasks-avatar-generic" aria-hidden="true">
        <UserIcon />
      </span>
    );
  }
  return (
    <span className="wsd-subtasks-avatar" aria-hidden="true">
      <Avatar agent={agent} />
    </span>
  );
}

export function WorkspaceSubtasksCard({
  subtasks,
  moreSubtasks,
  agents,
  currentScope,
  onSelectAgent,
  onViewLog,
  t,
}: {
  subtasks: readonly WorkSubtaskItem[];
  moreSubtasks?: number;
  agents?: readonly WorkspaceDevAgent[];
  currentScope?: () => boolean;
  onSelectAgent?: (agentId: string) => void;
  onViewLog?: () => void;
  t: T;
}) {
  const { total, waiting, unfinished, defaultExpanded } = summarizeSubtasks(subtasks, moreSubtasks);
  const [open, setOpen] = useState(defaultExpanded);
  const listId = useId();
  if (!subtasks.length) return null;

  const agentById = new Map((agents ?? []).map(agent => [agent.agentId, agent]));

  const handleNavigate = (agentId: string) => {
    if (!onSelectAgent) return;
    if (currentScope && !currentScope()) return;
    if (!isActiveColleague(agentById.get(agentId))) return;
    onSelectAgent(agentId);
  };

  return (
    <div className="wsd-subtasks" data-subtasks-card="">
      <button
        type="button"
        className="wsd-subtasks-summary"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(v => !v)}
      >
        <ChevronRightIcon className="wsd-subtasks-chev" aria-hidden="true" />
        <span>
          {t("ws.subtasks.title")}：{t(total === 1 ? "ws.subtasks.countOne" : "ws.subtasks.countMany", { n: total })}
        </span>
        {waiting > 0 ? (
          <span className="wsd-subtasks-badge-waiting">
            <span aria-hidden="true">· </span>
            {t("ws.subtasks.waitingCount", { n: waiting })}
          </span>
        ) : null}
        {unfinished > 0 ? (
          <span className="wsd-subtasks-badge-unfinished">
            <span aria-hidden="true">· </span>
            {t("ws.subtasks.unfinishedCount", { n: unfinished })}
          </span>
        ) : null}
      </button>

      <div id={listId} className="wsd-subtasks-body" hidden={!open}>
        <ol className="wsd-subtasks-list" aria-label={t("ws.subtasks.listLabel")}>
          {open
            ? subtasks.map(item => {
                const agent = agentById.get(item.agentId);
                const active = isActiveColleague(agent);
                const nameHidden = item.name === SUBTASK_HIDDEN;
                const labelHidden = item.taskLabel === SUBTASK_HIDDEN;
                const code: WorkSubtaskResultCode = item.resultCode ?? "failed";
                const canJump = Boolean(onSelectAgent && active && (code === "retained_receipt" || code === "needs_input"));
                const actionKey = code === "retained_receipt" ? "ws.subtasks.action.viewPrevious" : "ws.subtasks.action.answer";
                return (
                  <li key={item.id} className="wsd-subtasks-row" data-subtask-id={item.id}>
                    <SubtaskAvatar item={item} agent={nameHidden ? undefined : agent} />
                    <span className="wsd-subtasks-name">
                      {nameHidden ? t("ws.subtasks.hiddenName") : item.name}
                    </span>
                    <span
                      className={`wsd-subtasks-task${labelHidden ? " is-hidden" : ""}`}
                      title={labelHidden ? t("ws.subtasks.hiddenTaskHint") : item.taskLabel}
                    >
                      {labelHidden ? t("ws.subtasks.hiddenTask") : item.taskLabel}
                    </span>
                    <span className="wsd-subtasks-result" data-result={code}>
                      <ResultIcon code={code} />
                      <span>{t(`ws.subtasks.result.${code}`)}</span>
                      {canJump ? (
                        <button
                          type="button"
                          className="wsd-subtasks-link"
                          onClick={() => handleNavigate(item.agentId)}
                        >
                          {t(actionKey)}
                        </button>
                      ) : null}
                    </span>
                  </li>
                );
              })
            : null}
        </ol>
        {open && moreSubtasks && moreSubtasks > 0 ? (
          <div className="wsd-subtasks-more">
            <span>{t("ws.subtasks.more", { n: moreSubtasks })}</span>
            {onViewLog ? (
              <>
                <span aria-hidden="true">·</span>
                <button type="button" className="wsd-subtasks-link" onClick={onViewLog}>
                  {t("ws.subtasks.viewLog")}
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
