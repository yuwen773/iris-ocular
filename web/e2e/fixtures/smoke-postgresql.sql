-- Only the disposable database created by scripts/verify-web-smoke.sh.
BEGIN;
CREATE TEMP TABLE smoke_actor ON COMMIT DROP AS
SELECT id FROM diagnosis.t_user
WHERE current_database() = 'iris_smoke_test'
  AND useraccount = :'smoke_account'
  AND useraccount LIKE 'irisSmokeFixture%'
  AND isdelete = 0;

DO $$
BEGIN
  IF (SELECT count(*) FROM smoke_actor) <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one synthetic account in iris_smoke_test';
  END IF;
END $$;

INSERT INTO diagnosis.t_diagnosis
  (id, url, userid, result, confidence, probability, severity, modelversion, humanreviewstatus, recommendations)
SELECT 81001, '', id, 'glaucoma', 0.7, 70, 'moderate',
       'synthetic-smoke', 'AWAITING_REVIEW', 'Synthetic fixture. Not medical advice.'
FROM smoke_actor;

INSERT INTO diagnosis.t_news
  (id, title, userid, content, summary, coverimg, status, publishtime)
SELECT 81002, 'Synthetic smoke bulletin', id, '<p>Synthetic smoke content. Not medical advice.</p>',
       'Synthetic smoke content. Not medical advice.', '', 1, '2026-11-15T10:00:00Z'
FROM smoke_actor;
COMMIT;
