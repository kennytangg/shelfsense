-- Low now reaches 30% of a shelf's fully stocked coverage (was 75%). Thresholds are
-- stored per shelf at setup, so saved ones move with the rule. Custom thresholds stay.
UPDATE shelves
SET settings = settings || jsonb_build_object(
  'empty_threshold', 0.11 * (settings->>'stocked_coverage')::float8,
  'full_threshold', 0.30 * (settings->>'stocked_coverage')::float8
)
WHERE settings->>'stocked_coverage' IS NOT NULL;

UPDATE shelves
SET settings = settings || '{"empty_threshold":0.11,"full_threshold":0.3}'::jsonb
WHERE settings->>'stocked_coverage' IS NULL
  AND (settings->>'empty_threshold')::float8 = 0.15
  AND (settings->>'full_threshold')::float8 = 0.6;
