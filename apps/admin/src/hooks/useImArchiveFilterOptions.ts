/*
 * IM 归档页：账号下拉（无环境）。
 */
import { useMemo } from "react";
import { useAsync } from "./useAsync";
import { getImArchiveFilterOptions } from "../api/archiveApi";
import { t, useLocale } from "../i18n";

export function useImArchiveFilterOptions() {
  const locale = useLocale();
  const { data, loading, error, reload } = useAsync(() => getImArchiveFilterOptions(), []);

  const accountOptions = useMemo(
    () => [
      { value: "", label: t("全部账号") },
      ...(data?.accounts ?? []).map((o) => ({
        value: o.user_id,
        label: o.name?.trim() || o.user_id,
      })),
    ],
    [data?.accounts, locale]
  );

  return { accountOptions, loading, error, reload };
}
