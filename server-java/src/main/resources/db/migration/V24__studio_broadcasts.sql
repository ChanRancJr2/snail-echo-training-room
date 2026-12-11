ALTER TABLE rooms
    ADD COLUMN broadcast BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE studio_broadcasts (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    source_round_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source_audio_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    published_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX studio_broadcast_timeline (published_at, id),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (source_round_id) REFERENCES rounds(id),
    FOREIGN KEY (source_audio_id) REFERENCES audio_assets(id)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE studio_broadcast_attempts (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    broadcast_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    listener_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    current_submission_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    UNIQUE (broadcast_id, listener_id),
    FOREIGN KEY (broadcast_id) REFERENCES studio_broadcasts(id),
    FOREIGN KEY (listener_id) REFERENCES anonymous_sessions(id)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE studio_broadcast_submissions (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    attempt_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    mime_type VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    byte_size INT NOT NULL,
    status ENUM('pending', 'running', 'ready', 'failed') NOT NULL DEFAULT 'pending',
    available_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    failures SMALLINT NOT NULL DEFAULT 0,
    provider_started_at TIMESTAMP(6),
    provider_task_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin,
    cleanup_at TIMESTAMP(6),
    report_ciphertext BLOB,
    INDEX studio_broadcast_due (status, available_at, id),
    INDEX studio_broadcast_cleanup (cleanup_at, id),
    FOREIGN KEY (attempt_id) REFERENCES studio_broadcast_attempts(id),
    CHECK (byte_size BETWEEN 64 AND 15000000)
) DEFAULT CHARACTER SET utf8mb4;
