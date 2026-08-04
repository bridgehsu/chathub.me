import { describe, expect, it } from "vitest";
import {
  isWeakBrowseIdentity,
  mergeBrowseConversations,
  pickBestPeerName,
  type BrowseMergeCard
} from "../src/archive/browse-merge.js";

function card(partial: Partial<BrowseMergeCard> & Pick<BrowseMergeCard, "conversation_ref" | "chat_type" | "title">): BrowseMergeCard {
  return {
    conversation_refs: [partial.conversation_ref],
    peer_name: null,
    peer_account: null,
    group_name: null,
    message_count: 1,
    last_at: "2026-08-04T00:00:00.000Z",
    ...partial
  };
}

describe("browse-merge", () => {
  it("merges weak direct orphan into strong same-name peer", () => {
    const out = mergeBrowseConversations([
      card({
        conversation_ref: "strong",
        chat_type: "direct",
        title: "Bridge.Hsu",
        peer_name: "Bridge.Hsu",
        peer_account: "269166338691313@lid",
        message_count: 13,
        last_at: "2026-08-04T08:55:00.000Z"
      }),
      card({
        conversation_ref: "orphan",
        chat_type: "direct",
        title: "Bridge.Hsu",
        peer_name: "Bridge.Hsu",
        peer_account: null,
        message_count: 1,
        last_at: "2026-08-04T08:01:00.000Z"
      })
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.conversation_ref).toBe("strong");
    expect(out[0]!.conversation_refs.sort()).toEqual(["orphan", "strong"]);
    expect(out[0]!.message_count).toBe(14);
  });

  it("merges weak group orphan into strong same group name", () => {
    const out = mergeBrowseConversations([
      card({
        conversation_ref: "g1",
        chat_type: "group",
        title: "测试004",
        group_name: "测试004",
        peer_account: "120363431679088942@g.us",
        message_count: 13
      }),
      card({
        conversation_ref: "g2",
        chat_type: "group",
        title: "测试004",
        group_name: "测试004",
        peer_account: null,
        message_count: 3
      })
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.message_count).toBe(16);
    expect(out[0]!.conversation_refs.sort()).toEqual(["g1", "g2"]);
  });

  it("does not merge two strong groups that only share a name", () => {
    const out = mergeBrowseConversations([
      card({
        conversation_ref: "a",
        chat_type: "group",
        title: "导出测试",
        group_name: "导出测试",
        peer_account: "120363429147057005@g.us",
        message_count: 21
      }),
      card({
        conversation_ref: "b",
        chat_type: "group",
        title: "导出测试",
        group_name: "导出测试",
        peer_account: "120363427780898804@g.us",
        message_count: 9
      })
    ]);
    expect(out).toHaveLength(2);
  });

  it("does not merge two strong directs with different peers even if names collide briefly", () => {
    const out = mergeBrowseConversations([
      card({
        conversation_ref: "a",
        chat_type: "direct",
        title: "恩华",
        peer_name: "恩华",
        peer_account: "111@lid",
        platform: "whatsapp",
        message_count: 5
      }),
      card({
        conversation_ref: "b",
        chat_type: "direct",
        title: "恩华",
        peer_name: "恩华",
        peer_account: "222@lid",
        platform: "whatsapp",
        message_count: 3
      })
    ]);
    expect(out).toHaveLength(2);
  });

  it("merges telegram directs with same display name when peer ids drifted", () => {
    const out = mergeBrowseConversations([
      card({
        conversation_ref: "tg-main",
        chat_type: "direct",
        title: "King Lee",
        peer_name: "King Lee",
        peer_account: "tg:10001",
        platform: "telegram",
        self_account: "tg:9001",
        message_count: 66,
        last_at: "2026-08-04T10:10:42.000Z"
      }),
      card({
        conversation_ref: "tg-orphan",
        chat_type: "direct",
        title: "King Lee",
        peer_name: "King Lee",
        peer_account: "tg:10002",
        platform: "telegram",
        self_account: "tg:9001",
        message_count: 1,
        last_at: "2026-08-04T09:58:35.000Z"
      })
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.message_count).toBe(67);
    expect(out[0]!.conversation_refs.sort()).toEqual(["tg-main", "tg-orphan"]);
    expect(out[0]!.conversation_ref).toBe("tg-main");
  });

  it("marks cards without peer_account as weak", () => {
    expect(isWeakBrowseIdentity({ chat_type: "direct", peer_account: null, group_name: null })).toBe(true);
    expect(isWeakBrowseIdentity({ chat_type: "direct", peer_account: "1@lid", group_name: null })).toBe(false);
    expect(isWeakBrowseIdentity({ chat_type: "group", peer_account: null, group_name: "x" })).toBe(true);
    expect(isWeakBrowseIdentity({ chat_type: "group", peer_account: "1@g.us", group_name: "x" })).toBe(false);
  });

  it("pickBestPeerName prefers frequent non-phone labels", () => {
    expect(
      pickBestPeerName(["+44 7999 617316", "Bridge.Hsu", "葵 许", "Bridge.Hsu", "许葵", "Bridge.Hsu"])
    ).toBe("Bridge.Hsu");
  });
});
