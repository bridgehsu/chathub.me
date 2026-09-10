import { t } from "../../i18n/t";
import { cls } from "./helpers";

export interface WaExpandEdgeProps {
  expandEdgeHot: boolean;
  showExpandTip: boolean;
  onHotChange: (hot: boolean) => void;
  onExitExpand?: () => void;
}

export const WaExpandEdge = ({
  expandEdgeHot,
  showExpandTip,
  onHotChange,
  onExitExpand
}: WaExpandEdgeProps) => (
  <div
    className={cls(
      "hx-wa__expand-edge",
      expandEdgeHot && "hx-wa__expand-edge--open",
      showExpandTip && "hx-wa__expand-edge--tip"
    )}
    onMouseEnter={() => onHotChange(true)}
    onMouseLeave={() => onHotChange(false)}
  >
    {showExpandTip ? (
      <div className="hx-wa__expand-tip" role="status">
        {t("若要退出全屏模式，请按")} <span className="hx-wa__expand-tip__key">Esc</span>
      </div>
    ) : null}
    {expandEdgeHot && !showExpandTip ? (
      <button
        type="button"
        className="hx-wa__expand-close"
        title={t("退出全屏（Esc）")}
        aria-label={t("退出全屏")}
        onClick={() => onExitExpand?.()}
      >
        ×
      </button>
    ) : null}
  </div>
);
