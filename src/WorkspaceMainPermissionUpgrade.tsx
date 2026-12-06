import type { makeT } from "./i18n";
import type { WorkspaceDevModel, WorkspaceDevView } from "./workspace-dev-state";
import { mainPermissionUpgrade } from "./workspace-main-permission-upgrade";

export function WorkspaceMainPermissionUpgrade({ model, view, t, disconnected }: {
  model: WorkspaceDevModel; view: WorkspaceDevView; t: ReturnType<typeof makeT>; disconnected: boolean;
}) {
  const offer = mainPermissionUpgrade(view, model.supportsRuntimePermissions(), model.runtimePlatform());
  if (!offer) return null;
  return <div className="wsd-notice" role="status" data-main-permission-upgrade>
    <span>{t("ws.permissions.mainUpgradeNote")}</span>
    <button type="button" className="hs-btn pri" disabled={offer.disabled || disconnected}
      onClick={() => { if (!disconnected && !offer.disabled) void model.upgradeMainPermissionTier(offer.target); }}>
      {t("ws.permissions.mainUpgradeAction")}
    </button>
  </div>;
}
