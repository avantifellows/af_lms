-- Mirrors db-service 20261207115635_add_history_to_user_permission_and_centre_positions.exs:
-- append-only change history on LMS staff rows (see src/lib/staff-history.ts).
-- Re-runnable.

ALTER TABLE user_permission ADD COLUMN IF NOT EXISTS updated_by text;
ALTER TABLE user_permission ADD COLUMN IF NOT EXISTS history jsonb DEFAULT '[]'::jsonb NOT NULL;

ALTER TABLE centre_positions ADD COLUMN IF NOT EXISTS updated_by text;
ALTER TABLE centre_positions ADD COLUMN IF NOT EXISTS history jsonb DEFAULT '[]'::jsonb NOT NULL;

ALTER TABLE user_permission DROP CONSTRAINT IF EXISTS user_permission_history_is_array;
ALTER TABLE user_permission
  ADD CONSTRAINT user_permission_history_is_array CHECK (jsonb_typeof(history) = 'array');

ALTER TABLE centre_positions DROP CONSTRAINT IF EXISTS centre_positions_history_is_array;
ALTER TABLE centre_positions
  ADD CONSTRAINT centre_positions_history_is_array CHECK (jsonb_typeof(history) = 'array');

-- Backfill: one 'assigned' entry per filled live seat that has no history yet.
UPDATE centre_positions
SET history = jsonb_build_array(jsonb_build_object(
  'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'by', 'system',
  'source', 'backfill',
  'action', 'assigned',
  'user_id', user_id,
  'role', role,
  'hr_code', hr_code,
  'effective_on', NULL,
  'reason', 'backfill'
))
WHERE user_id IS NOT NULL AND deleted_at IS NULL AND history = '[]'::jsonb;
