CREATE TABLE studio_private_phrases (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    body VARBINARY(2500) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX studio_phrases_owner (session_id, created_at, id),
    FOREIGN KEY (session_id) REFERENCES anonymous_sessions(id)
);

CREATE TABLE studio_lesson_progress (
    session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    lesson_id VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    completed_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (session_id, lesson_id),
    FOREIGN KEY (session_id) REFERENCES anonymous_sessions(id)
);
