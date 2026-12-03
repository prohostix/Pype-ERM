-- Answers to a university's custom enrollment form fields, keyed by the field's id:
--   { "cf_ab12cd34": { "label": "...", "type": "text" | "number", "value": ... } }
-- Additive and safe to run before deploying the new code. Field definitions live in
-- University."enrollmentFormConfig"->'customFields' (no change needed).
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "customFields" JSONB DEFAULT '{}';

-- The same answers while an application is still an enrollment (public invite form), copied to the student later.
ALTER TABLE "Enrollment" ADD COLUMN IF NOT EXISTS "customFields" JSONB DEFAULT '{}';
