/*
 * IM 归档页：账号下拉（无环境）。
 */
import { useMemo } from "react";
import { useAsync } from "./useAsync";
import { getImArchiveFilterOptions } from "../api/archiveApi";

export function useImArchiveFilterOptions() {
  const { data, loading, error, reload } = useAsync(() => getImArchiveFilterOptions(), []);

  const accountOptions = useMemo(
    () => [
      { value: "", label: "全部账号" },
      ...(data?.accounts ?? []).map((o) => ({
        value: o.user_id,
        label: o.name?.trim() || o.user_id,
      })),
    ],
    [data?.accounts]
  );

  return { accountOptions, loading, error, reload };
}
