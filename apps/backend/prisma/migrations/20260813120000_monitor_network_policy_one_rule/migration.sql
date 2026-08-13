-- 将历史“一条策略多条规则”拆分为多条策略，保留全部规则数据。
-- 每条新增策略只包含原策略中的一条规则；原策略保留第一条规则。
BEGIN;

WITH expanded AS (
  SELECT
    policy.*,
    rule.value AS rule_json,
    rule.ordinality AS rule_number
  FROM "monitor_network_policies" AS policy
  CROSS JOIN LATERAL jsonb_array_elements(policy."rules_json"::jsonb)
    WITH ORDINALITY AS rule(value, ordinality)
  WHERE jsonb_typeof(policy."rules_json"::jsonb) = 'array'
    AND jsonb_array_length(policy."rules_json"::jsonb) > 1
), extras AS (
  SELECT * FROM expanded WHERE rule_number > 1
)
INSERT INTO "monitor_network_policies" (
  "id", "tenant_id", "name", "description", "version", "enabled",
  "rules_json", "created_by", "created_at", "updated_at"
)
SELECT
  'mnp_' || md5(id || ':' || rule_number::text || ':' || clock_timestamp()::text),
  "tenant_id",
  left("name" || ' - rule ' || rule_number || ' ' || substr(md5(id || ':' || rule_number::text), 1, 6), 128),
  "description",
  md5("version" || ':' || rule_number::text || ':' || clock_timestamp()::text),
  "enabled",
  jsonb_build_array(rule_json)::text,
  "created_by",
  "created_at",
  "updated_at"
FROM extras;

UPDATE "monitor_network_policies" AS policy
SET
  "rules_json" = jsonb_build_array(policy."rules_json"::jsonb -> 0)::text,
  "version" = md5(policy."version" || ':one-rule:' || clock_timestamp()::text),
  "updated_at" = CURRENT_TIMESTAMP
WHERE jsonb_typeof(policy."rules_json"::jsonb) = 'array'
  AND jsonb_array_length(policy."rules_json"::jsonb) > 1;

-- 数据完成拆分后，在数据库层强制每条策略只能保存一条规则。
ALTER TABLE "monitor_network_policies"
  ADD CONSTRAINT "chk_monitor_network_policy_single_rule"
  CHECK (
    jsonb_typeof("rules_json"::jsonb) = 'array'
    AND jsonb_array_length("rules_json"::jsonb) = 1
  );

COMMIT;
