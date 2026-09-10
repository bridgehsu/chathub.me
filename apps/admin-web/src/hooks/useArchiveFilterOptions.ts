/*
 * 归档页共用：客服 / 环境下拉选项。
 */
import { useMemo } from "react";
import { useAsync } from "./useAsync";
import { getArchiveFilterOptions } from "../api/archiveApi";
import { t, useLocale } from "../i18n";

export function useArchiveFilterOptions() {
  const locale = useLocale();
  const { data, loading, error, reload } = useAsync(() => getArchiveFilterOptions(), []);

  const operatorOptions = useMemo(
    () => [
      { value: "", label: t("全部客服") },
      ...(data?.operators ?? []).map((o) => ({
        value: o.user_id,
        label: o.name?.trim() || o.user_id,
      })),
    ],
    [data?.operators, locale]
  );

  const envOptions = useMemo(
    () => [
      { value: "", label: t("全部环境") },
      ...(data?.env_ids ?? []).map((id) => ({ value: id, label: id })),
    ],
    [data?.env_ids, locale]
  );

  return { operatorOptions, envOptions, loading, error, reload };
}
