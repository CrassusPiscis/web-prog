CREATE TABLE IF NOT EXISTS student_revision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision BIGINT NOT NULL DEFAULT 0
);
INSERT INTO student_revision(id, revision) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS student_outbox (
    id BIGINT PRIMARY KEY,
    action VARCHAR(16) NOT NULL,
    student_id BIGINT NOT NULL,
    student_name VARCHAR(255) NOT NULL,
    actor VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS student_import_receipts (
    request_id VARCHAR(36) PRIMARY KEY,
    actor VARCHAR(100) NOT NULL,
    created_count INTEGER NOT NULL,
    updated_count INTEGER NOT NULL,
    skipped_count INTEGER NOT NULL,
    revision BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
                                        id BIGSERIAL PRIMARY KEY,
                                        full_name VARCHAR(255) NOT NULL,
    student_group VARCHAR(10) NOT NULL,
    isu_id BIGINT NOT NULL UNIQUE,
    dormitory VARCHAR(255) NOT NULL,
    room INTEGER NOT NULL CHECK (room > 0),
    move_in_date DATE NOT NULL,
    foreigner BOOLEAN NOT NULL,
    notes TEXT
    );

CREATE TABLE IF NOT EXISTS app_users (
                                         id BIGSERIAL PRIMARY KEY,

                                         username VARCHAR(100) NOT NULL UNIQUE,

    email VARCHAR(255) NOT NULL UNIQUE,

    password_hash VARCHAR(255) NOT NULL,

    role VARCHAR(20) NOT NULL
    CHECK (role IN ('ADMIN', 'USER'))
    );
