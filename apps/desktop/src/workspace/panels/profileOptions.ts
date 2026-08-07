/** 客户画像地区 / 语言基础选项（可搜索下拉）。 */

export const PROFILE_REGION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "马来西亚", label: "马来西亚" },
  { value: "新加坡", label: "新加坡" },
  { value: "印度尼西亚", label: "印度尼西亚" },
  { value: "泰国", label: "泰国" },
  { value: "越南", label: "越南" },
  { value: "菲律宾", label: "菲律宾" },
  { value: "中国大陆", label: "中国大陆" },
  { value: "中国香港", label: "中国香港" },
  { value: "中国台湾", label: "中国台湾" },
  { value: "日本", label: "日本" },
  { value: "韩国", label: "韩国" },
  { value: "美国", label: "美国" },
  { value: "英国", label: "英国" },
  { value: "澳大利亚", label: "澳大利亚" },
  { value: "印度", label: "印度" },
  { value: "阿联酋", label: "阿联酋" },
  { value: "沙特阿拉伯", label: "沙特阿拉伯" },
  { value: "其他", label: "其他" }
];

export const PROFILE_LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "简体中文", label: "简体中文" },
  { value: "繁体中文", label: "繁体中文" },
  { value: "英语", label: "英语" },
  { value: "马来语", label: "马来语" },
  { value: "印尼语", label: "印尼语" },
  { value: "泰语", label: "泰语" },
  { value: "越南语", label: "越南语" },
  { value: "菲律宾语", label: "菲律宾语" },
  { value: "日语", label: "日语" },
  { value: "韩语", label: "韩语" },
  { value: "阿拉伯语", label: "阿拉伯语" },
  { value: "其他", label: "其他" }
];

export type ProfileChatType = "direct" | "group";

/** 群聊不建画像：优先用 IPC chat_type，再按会话 id 启发式兜底。 */
export function resolveProfileChatType(
  conversationId: string,
  chatType?: ProfileChatType | null
): ProfileChatType {
  if (chatType === "group" || chatType === "direct") return chatType;
  const id = String(conversationId || "").trim();
  if (!id) return "direct";
  if (/@g\.us$/i.test(id) || /@newsletter$/i.test(id)) return "group";
  if (id.startsWith("-") || (/^-?\d+$/.test(id) && Number(id) < 0)) return "group";
  return "direct";
}
