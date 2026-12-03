CREATE TABLE studio_practice_rooms (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    create_key VARCHAR(100) COLLATE utf8mb4_0900_bin NOT NULL,
    material_id VARCHAR(16) NOT NULL,
    duration_seconds SMALLINT UNSIGNED NOT NULL,
    current_attempt CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE (owner_id, create_key),
    INDEX studio_practice_owner_recent (owner_id, created_at DESC, id),
    FOREIGN KEY (owner_id) REFERENCES anonymous_sessions(id),
    CHECK (duration_seconds IN (30, 60, 120, 300))
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE studio_practice_attempts (
    analysis_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempt_key VARCHAR(100) COLLATE utf8mb4_0900_bin NOT NULL,
    submitted_at TIMESTAMP(6) NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE (room_id, attempt_key),
    FOREIGN KEY (room_id) REFERENCES studio_practice_rooms(id)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE studio_practice_reports (
    room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    analysis_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    projection BLOB NOT NULL,
    archived_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (room_id) REFERENCES studio_practice_rooms(id)
) DEFAULT CHARACTER SET utf8mb4;
