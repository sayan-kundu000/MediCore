-- 002_indexes_and_constraints.sql
-- Indexes for measured query patterns + DB-level concurrency & integrity triggers

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_providers_department ON providers(department_id);
CREATE INDEX IF NOT EXISTS idx_patients_mrn ON patients(mrn);
CREATE INDEX IF NOT EXISTS idx_patients_primary_provider ON patients(primary_provider_id);
CREATE INDEX IF NOT EXISTS idx_consents_patient_scope ON consents(patient_id, scope, grantee_role);
CREATE INDEX IF NOT EXISTS idx_appointments_provider_time ON appointments(provider_id, starts_at, ends_at) WHERE status IN ('SCHEDULED', 'CHECKED_IN', 'IN_PROGRESS');
CREATE INDEX IF NOT EXISTS idx_appointments_patient_time ON appointments(patient_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_waitlist_provider_date ON waitlist_entries(provider_id, preferred_date, priority, created_at) WHERE status = 'WAITING';
CREATE INDEX IF NOT EXISTS idx_encounters_patient ON encounters(patient_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_encounters_provider ON encounters(provider_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_diagnoses_encounter ON diagnoses(encounter_id);
CREATE INDEX IF NOT EXISTS idx_med_orders_patient ON medication_orders(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_orders_status ON lab_orders(status, ordered_at DESC);
CREATE INDEX IF NOT EXISTS idx_lab_orders_patient ON lab_orders(patient_id, ordered_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_patient ON invoices(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_patient ON audit_logs(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_outcome ON audit_logs(outcome, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_background_jobs_pending ON background_jobs(status, run_after) WHERE status IN ('PENDING', 'FAILED');

-- Trigger 1: Prevent overlapping active appointments for the same doctor/provider at the DB level
CREATE OR REPLACE FUNCTION prevent_overlapping_provider_appointment()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IN ('SCHEDULED', 'CHECKED_IN', 'IN_PROGRESS') THEN
    IF EXISTS (
      SELECT 1
      FROM appointments a
      WHERE a.provider_id = NEW.provider_id
        AND a.id <> NEW.id
        AND a.status IN ('SCHEDULED', 'CHECKED_IN', 'IN_PROGRESS')
        AND a.starts_at < NEW.ends_at
        AND a.ends_at > NEW.starts_at
    ) THEN
      RAISE EXCEPTION 'APPOINTMENT_TIME_CONFLICT: Provider % already has an overlapping active appointment between % and %',
        NEW.provider_id, NEW.starts_at, NEW.ends_at
        USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_overlapping_appointment ON appointments;
CREATE TRIGGER trg_prevent_overlapping_appointment
BEFORE INSERT OR UPDATE OF provider_id, starts_at, ends_at, status ON appointments
FOR EACH ROW
EXECUTE FUNCTION prevent_overlapping_provider_appointment();

-- Trigger 2: Prevent associating a lab result with the wrong patient (Assessment 15 & data integrity)
CREATE OR REPLACE FUNCTION enforce_lab_result_patient_match()
RETURNS TRIGGER AS $$
DECLARE
  expected_patient UUID;
BEGIN
  SELECT patient_id INTO expected_patient FROM lab_orders WHERE id = NEW.lab_order_id;
  IF expected_patient IS NULL THEN
    RAISE EXCEPTION 'LAB_ORDER_NOT_FOUND: %', NEW.lab_order_id USING ERRCODE = '23503';
  END IF;
  IF expected_patient <> NEW.patient_id THEN
    RAISE EXCEPTION 'LAB_PATIENT_MISMATCH: Lab result patient % does not match lab order patient %',
      NEW.patient_id, expected_patient
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_lab_result_patient_match ON lab_results;
CREATE TRIGGER trg_enforce_lab_result_patient_match
BEFORE INSERT OR UPDATE OF lab_order_id, patient_id ON lab_results
FOR EACH ROW
EXECUTE FUNCTION enforce_lab_result_patient_match();

-- Optional GiST Exclusion Constraint on full PostgreSQL servers with btree_gist available
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS btree_gist;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_no_overlapping_appointments'
  ) THEN
    ALTER TABLE appointments
      ADD CONSTRAINT excl_no_overlapping_appointments
      EXCLUDE USING gist (
        provider_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
      )
      WHERE (status IN ('SCHEDULED', 'CHECKED_IN', 'IN_PROGRESS'));
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'btree_gist exclusion constraint skipped in embedded mode (trigger still active): %', SQLERRM;
END $$;
