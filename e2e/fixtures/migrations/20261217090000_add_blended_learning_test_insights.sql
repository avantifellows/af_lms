-- Mirrors db-service migration
-- 20261217090000_add_blended_learning_test_insights:
-- ai_test_insight_requests.source ('ai_test_insights' default | 'blended_learning'),
-- nullable school_id guarded by ati_requests_school_required_check,
-- and blended_learning_conversations.insight_request_id (composite FK to
-- ai_test_insight_requests(id, student_id), kind CHECK, partial unique index).
-- Re-diff with .mex/patterns/mirror-db-service-schema-in-e2e.md if that migration changes.

ALTER TABLE ai_test_insight_requests
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'ai_test_insights';

ALTER TABLE ai_test_insight_requests
  ALTER COLUMN school_id DROP NOT NULL;

ALTER TABLE ai_test_insight_requests
  DROP CONSTRAINT IF EXISTS ati_requests_source_check;

ALTER TABLE ai_test_insight_requests
  ADD CONSTRAINT ati_requests_source_check
  CHECK (source IN ('ai_test_insights', 'blended_learning'));

ALTER TABLE ai_test_insight_requests
  DROP CONSTRAINT IF EXISTS ati_requests_school_required_check;

ALTER TABLE ai_test_insight_requests
  ADD CONSTRAINT ati_requests_school_required_check
  CHECK (source = 'blended_learning' OR school_id IS NOT NULL);

ALTER TABLE blended_learning_conversations
  ADD COLUMN IF NOT EXISTS insight_request_id bigint;

COMMENT ON COLUMN blended_learning_conversations.insight_request_id IS
  'The Test Insight attached to this Conversation, if any. NULL on an Attempt and on Conversations saved without one';

ALTER TABLE blended_learning_conversations
  DROP CONSTRAINT IF EXISTS blended_learning_conversations_insight_request_id_fkey;

ALTER TABLE blended_learning_conversations
  ADD CONSTRAINT blended_learning_conversations_insight_request_id_fkey
  FOREIGN KEY (insight_request_id, student_id)
  REFERENCES ai_test_insight_requests(id, student_id);

ALTER TABLE blended_learning_conversations
  DROP CONSTRAINT IF EXISTS bl_conversations_insight_request_check;

ALTER TABLE blended_learning_conversations
  ADD CONSTRAINT bl_conversations_insight_request_check
  CHECK (insight_request_id IS NULL OR kind = 'conversation');

CREATE UNIQUE INDEX IF NOT EXISTS bl_conversations_insight_request_unique
  ON blended_learning_conversations (insight_request_id)
  WHERE insight_request_id IS NOT NULL;
