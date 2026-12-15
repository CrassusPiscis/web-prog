-- Run only AFTER scripts/migrate-student-events.mjs has preserved the old records in Node.
DROP TABLE IF EXISTS student_outbox;
