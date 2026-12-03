package io.snailecho;

import java.io.UncheckedIOException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class StudioPracticeRoomService {
    record RoomView(String id, String materialId, String materialTitle, int durationSeconds, Instant createdAt,
                    String analysisId, String status, Report report) {}
    record Attempt(String analysisId) {}
    record Point(String id, String text) {}
    record Report(String analysisId, String materialId, String materialTitle, int durationSeconds,
                  List<Point> points, List<String> accuratePointIds, String comparisonSource, String adviceSource,
                  boolean accepted, List<String> retellTags, List<String> listenerSelfTags, Instant archivedAt) {}
    record Binding(String roomId, String owner, String materialId, int durationSeconds, String currentAttempt) {}

    private static final String ROOM_VIEW = """
            SELECT r.id, r.material_id, r.duration_seconds, r.created_at, r.current_attempt, p.projection,
                CASE
                    WHEN p.analysis_id IS NOT NULL THEN 'archived'
                    WHEN s.status IS NOT NULL THEN s.status
                    WHEN a.submitted_at IS NOT NULL THEN 'expired'
                    WHEN r.current_attempt IS NOT NULL THEN 'recording'
                    ELSE 'created'
                END AS status
            FROM studio_practice_rooms r
            LEFT JOIN studio_practice_attempts a ON a.analysis_id=r.current_attempt
            LEFT JOIN solo_analysis s ON s.id=a.analysis_id
            LEFT JOIN studio_practice_reports p ON p.room_id=r.id
            """;

    private final JdbcTemplate db;
    private final SoloPracticeScoring materials;
    private final ObjectProvider<TextVault> vault;
    private final ObjectMapper json;

    StudioPracticeRoomService(JdbcTemplate db, SoloPracticeScoring materials, ObjectProvider<TextVault> vault, ObjectMapper json) {
        this.db = db;
        this.materials = materials;
        this.vault = vault;
        this.json = json;
    }

    @Transactional
    RoomView create(String owner, String key, String material, int duration) {
        materials.validateMaterial(material);
        if (!List.of(30, 60, 120, 300).contains(duration)) throw new ApiFailure(400, "INVALID_INPUT");
        db.update("""
                INSERT INTO studio_practice_rooms (id, owner_id, create_key, material_id, duration_seconds)
                VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id=id
                """, UUID.randomUUID().toString(), owner, key, material, duration);
        var room = db.query(ROOM_VIEW + " WHERE r.owner_id=? AND r.create_key=?", this::roomView, owner, key).getFirst();
        if (!room.materialId().equals(material) || room.durationSeconds() != duration) {
            throw new ApiFailure(409, "PRACTICE_CREATE_KEY_CONFLICT");
        }
        return room;
    }

    RoomView view(String id, String owner) {
        return db.query(ROOM_VIEW + " WHERE r.id=? AND r.owner_id=?", this::roomView, id, owner)
                .stream().findFirst().orElseThrow(StudioPracticeRoomService::missing);
    }

    @Transactional
    Attempt start(String id, String owner, String key) {
        lockRoom(id, owner);
        var previous = db.queryForList("SELECT analysis_id FROM studio_practice_attempts WHERE room_id=? AND attempt_key=?",
                String.class, id, key);
        if (!previous.isEmpty()) return new Attempt(previous.getFirst());
        if (archived(id)) throw new ApiFailure(409, "PRACTICE_ALREADY_ARCHIVED");
        String analysisId = UUID.randomUUID().toString();
        db.update("INSERT INTO studio_practice_attempts (analysis_id, room_id, attempt_key) VALUES (?, ?, ?)", analysisId, id, key);
        db.update("UPDATE studio_practice_rooms SET current_attempt=? WHERE id=?", analysisId, id);
        return new Attempt(analysisId);
    }

    Binding checkAttempt(String analysisId, String owner, boolean lock) {
        var rooms = db.queryForList("SELECT room_id FROM studio_practice_attempts WHERE analysis_id=?", String.class, analysisId);
        if (rooms.isEmpty()) return null;
        String id = rooms.getFirst();
        var bound = roomBinding(id, owner, lock);
        if (!analysisId.equals(bound.currentAttempt())) throw new ApiFailure(409, "PRACTICE_ATTEMPT_SUPERSEDED");
        return bound;
    }

    void checkAudio(String analysisId, String owner, String material, int duration, boolean lock) {
        var attempt = checkAttempt(analysisId, owner, lock);
        if (attempt == null) return;
        if (!attempt.materialId().equals(material) || attempt.durationSeconds() != duration) {
            throw new ApiFailure(409, "PRACTICE_ATTEMPT_SETTINGS_CHANGED");
        }
        if (archived(attempt.roomId())) throw new ApiFailure(409, "PRACTICE_ALREADY_ARCHIVED");
        if (hasSubmitted(analysisId) && !hasAnalysis(analysisId, lock)) throw new ApiFailure(409, "PRACTICE_ATTEMPT_EXPIRED");
    }

    void markSubmitted(String analysisId) {
        db.update("""
                UPDATE studio_practice_attempts SET submitted_at=CURRENT_TIMESTAMP(6)
                WHERE analysis_id=? AND submitted_at IS NULL
                """, analysisId);
    }

    boolean archived(String roomId) {
        return !db.queryForList("SELECT analysis_id FROM studio_practice_reports WHERE room_id=?", String.class, roomId).isEmpty();
    }

    void archive(String roomId, Report report) {
        try {
            byte[] projection = vault().seal(scope(report.analysisId()), json.writeValueAsString(report));
            db.update("INSERT INTO studio_practice_reports (room_id, analysis_id, projection) VALUES (?, ?, ?)",
                    roomId, report.analysisId(), projection);
        } catch (JsonProcessingException error) {
            throw new UncheckedIOException(error);
        }
    }

    Report report(String analysisId, String owner) {
        return db.query("""
                SELECT p.projection FROM studio_practice_reports p JOIN studio_practice_rooms r ON r.id=p.room_id
                WHERE p.analysis_id=? AND r.owner_id=?
                """, (rs, row) -> decodeReport(analysisId, rs.getBytes(1)), analysisId, owner)
                .stream().findFirst().orElseThrow(StudioPracticeRoomService::missing);
    }

    Report decodeReport(String analysisId, byte[] ciphertext) {
        try {
            return json.readValue(vault().open(scope(analysisId), ciphertext), Report.class);
        } catch (JsonProcessingException error) {
            throw new UncheckedIOException(error);
        }
    }

    private RoomView roomView(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        String analysisId = rs.getString("current_attempt");
        byte[] projection = rs.getBytes("projection");
        var report = projection == null ? null : decodeReport(analysisId, projection);
        String material = rs.getString("material_id");
        String title = report == null ? materials.material(material).title() : report.materialTitle();
        return new RoomView(rs.getString("id"), material, title, rs.getInt("duration_seconds"),
                rs.getTimestamp("created_at").toInstant(), analysisId, rs.getString("status"), report);
    }

    private void lockRoom(String id, String owner) {
        roomBinding(id, owner, true);
    }

    private Binding roomBinding(String id, String owner, boolean lock) {
        return db.query("""
                SELECT id, owner_id, material_id, duration_seconds, current_attempt FROM studio_practice_rooms
                WHERE id=? AND owner_id=?
                """ + (lock ? " FOR UPDATE" : ""), (rs, row) -> new Binding(rs.getString(1), rs.getString(2),
                rs.getString(3), rs.getInt(4), rs.getString(5)), id, owner)
                .stream().findFirst().orElseThrow(StudioPracticeRoomService::missing);
    }

    private boolean hasSubmitted(String analysisId) {
        return !db.queryForList("SELECT analysis_id FROM studio_practice_attempts WHERE analysis_id=? AND submitted_at IS NOT NULL",
                String.class, analysisId).isEmpty();
    }

    private boolean hasAnalysis(String analysisId, boolean lock) {
        return !db.queryForList("SELECT id FROM solo_analysis WHERE id=?" + (lock ? " FOR UPDATE" : ""),
                String.class, analysisId).isEmpty();
    }

    private TextVault vault() {
        var result = vault.getIfAvailable();
        if (result == null) throw new ApiFailure(503, "PRACTICE_REPORT_UNAVAILABLE");
        return result;
    }

    private static String scope(String analysisId) { return "studio-practice-report:" + analysisId; }

    private static ApiFailure missing() { return new ApiFailure(404, "PRACTICE_ROOM_NOT_FOUND"); }
}
