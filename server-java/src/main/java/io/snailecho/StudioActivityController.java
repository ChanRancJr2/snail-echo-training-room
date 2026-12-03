package io.snailecho;

import java.io.UncheckedIOException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class StudioActivityController {
    private static final String ROOM_REPORTS = """
            SELECT q.id, r.id AS room_id, r.mode, r.topic, q.version, r.duration_seconds,
                   IF(q.speaker_session_id = m.session_id, 'speaker', 'listener') AS seat,
                   IF(q.speaker_session_id = m.session_id, listener.nickname, speaker.nickname) AS partner,
                   q.archived_at, COALESCE(q.archived_at, la.committed_at, sa.committed_at) AS recorded_at,
                   c.review_ciphertext
            FROM room_members m JOIN rooms r ON r.id = m.room_id
            JOIN rounds q ON q.room_id = r.id AND q.stage = 'ARCHIVED'
            LEFT JOIN anonymous_sessions speaker ON speaker.id = q.speaker_session_id
            LEFT JOIN anonymous_sessions listener ON listener.id = q.listener_session_id
            LEFT JOIN audio_assets la ON la.id = q.listener_audio_id
            LEFT JOIN audio_assets sa ON sa.id = q.speaker_audio_id
            LEFT JOIN round_comparisons c ON c.round_id = q.id
            WHERE m.session_id = ? AND m.role <> 'observer'
              AND m.session_id IN (q.speaker_session_id, q.listener_session_id)
            """;
    private static final String PRACTICE_REPORTS = """
            SELECT r.id, r.material_id, r.total, r.created_at, r.duration_seconds, r.accepted,
                   r.whole_round_feedback, p.projection, p.room_id AS practice_room_id
            FROM single_practice_reports r
            LEFT JOIN studio_practice_reports p ON p.analysis_id = r.id
                AND EXISTS (SELECT 1 FROM studio_practice_rooms room WHERE room.id = p.room_id AND room.owner_id = r.session_id)
            WHERE r.session_id = ?
            """;

    private final JdbcTemplate db;
    private final SessionService sessions;
    private final ObjectProvider<ComparisonService> comparisons;
    private final ObjectProvider<SoloPracticeAnalysis> soloAnalysis;
    private final ObjectProvider<StudioPracticeRoomService> practiceRooms;

    StudioActivityController(JdbcTemplate db, SessionService sessions, ObjectProvider<ComparisonService> comparisons,
                             ObjectProvider<SoloPracticeAnalysis> soloAnalysis,
                             ObjectProvider<StudioPracticeRoomService> practiceRooms) {
        this.db = db;
        this.sessions = sessions;
        this.comparisons = comparisons;
        this.soloAnalysis = soloAnalysis;
        this.practiceRooms = practiceRooms;
    }

    record ActiveRoom(String id, String topic, String mode, int duration, String stage, String visibility) {}
    record TrainingRecord(String id, String roomId, String mode, String topic, String partner,
                          String role, long version, Integer accurate, Integer total, Instant date, String dateKind,
                          int duration, String practiceRoomId) {}
    record Week(int rounds, int audited, long accurate, long total, Long completedSeconds, int activityDates) {}
    record Activity(List<ActiveRoom> active, List<TrainingRecord> recent, Week week) {}
    record PracticeReport(TrainingRecord record, boolean accepted, List<String> retellTags, List<String> listenerSelfTags) {}

    @GetMapping("/api/studio/activity")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ResponseEntity<Activity> activity(@CookieValue(value = "echo_session", required = false) String token,
                                             @RequestParam(defaultValue = "Asia/Shanghai") String zone) {
        String actor = sessions.require(token).id();
        if (!ZoneId.getAvailableZoneIds().contains(zone)) throw ApiFailure.invalid();
        var timeZone = ZoneId.of(zone);
        var monday = LocalDate.now(timeZone).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        var since = Timestamp.from(monday.atStartOfDay(timeZone).toInstant());
        var until = Timestamp.from(monday.plusWeeks(1).atStartOfDay(timeZone).toInstant());
        var active = db.query("""
                SELECT r.id, r.topic, r.mode, r.duration_seconds, q.stage, r.visibility
                FROM room_members m JOIN rooms r ON r.id = m.room_id
                LEFT JOIN rounds q ON q.room_id = r.id AND q.sequence_no =
                      (SELECT MAX(sequence_no) FROM rounds WHERE room_id = r.id)
                WHERE m.session_id = ? AND r.status <> 'CLOSED'
                ORDER BY CASE r.status WHEN 'ACTIVE' THEN 0 ELSE 1 END, r.version DESC, r.id
                LIMIT 20
                """, (rs, n) -> new ActiveRoom(rs.getString("id"), rs.getString("topic"),
                rs.getString("mode"), rs.getInt("duration_seconds"), rs.getString("stage"),
                rs.getString("visibility")), actor);
        if (active.isEmpty()) {
            active = db.query("""
                    SELECT r.id, r.material_id, r.duration_seconds,
                           CASE WHEN s.status IS NOT NULL THEN s.status
                                WHEN a.submitted_at IS NOT NULL THEN 'expired'
                                WHEN r.current_attempt IS NOT NULL THEN 'recording'
                                ELSE 'created' END AS stage
                    FROM studio_practice_rooms r
                    LEFT JOIN studio_practice_attempts a ON a.analysis_id = r.current_attempt
                    LEFT JOIN solo_analysis s ON s.id = a.analysis_id
                    LEFT JOIN studio_practice_reports p ON p.room_id = r.id
                    WHERE r.owner_id = ? AND p.room_id IS NULL
                    ORDER BY r.created_at DESC, r.id LIMIT 1
                    """, (rs, n) -> new ActiveRoom(rs.getString("id"), rs.getString("material_id"), "practice",
                    rs.getInt("duration_seconds"), rs.getString("stage"), "private"), actor);
        }
        var rooms = db.query(ROOM_REPORTS + " ORDER BY recorded_at DESC, q.sequence_no DESC, q.id LIMIT 30",
                (rs, n) -> roomRecord(rs), actor);
        var solo = db.query(PRACTICE_REPORTS + " ORDER BY r.created_at DESC, r.id LIMIT 30",
                (rs, n) -> practiceReport(rs).record(), actor);
        var recent = Stream.concat(rooms.stream(), solo.stream())
                .sorted(Comparator.comparing(TrainingRecord::date, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(30).toList();

        var week = new WeekTotals();
        db.query(ROOM_REPORTS + """
                 AND COALESCE(q.archived_at, la.committed_at, sa.committed_at) >= ?
                 AND COALESCE(q.archived_at, la.committed_at, sa.committed_at) < ?
                """, (RowCallbackHandler) rs -> week.add(roomRecord(rs)), actor, since, until);
        db.query(PRACTICE_REPORTS + " AND r.created_at >= ? AND r.created_at < ?",
                (RowCallbackHandler) rs -> week.add(practiceReport(rs).record()), actor, since, until);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Activity(active, recent, week.view()));
    }

    @GetMapping("/api/studio/activity/practice-reports/{id}")
    ResponseEntity<PracticeReport> practiceReport(@CookieValue(value = "echo_session", required = false) String token,
                                                  @PathVariable UUID id) {
        String actor = sessions.require(token).id();
        var report = db.query(PRACTICE_REPORTS + " AND r.id = ?", (rs, n) -> practiceReport(rs), actor, id.toString())
                .stream().findFirst().orElseThrow(() -> new ApiFailure(404, "REPORT_NOT_FOUND"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(report);
    }

    private TrainingRecord roomRecord(ResultSet rs) throws SQLException {
        String id = rs.getString("id");
        var comparison = comparisons.getIfAvailable();
        var score = comparison == null ? null : comparison.archivedScore(id, rs.getBytes("review_ciphertext"));
        var date = date(rs, "recorded_at");
        var archivedAt = date(rs, "archived_at");
        return new TrainingRecord(id, rs.getString("room_id"), rs.getString("mode"), rs.getString("topic"),
                rs.getString("partner"), rs.getString("seat"), rs.getLong("version"),
                score == null ? null : score.accurate(), score == null ? null : score.total(), date,
                archivedAt != null ? "archive" : date == null ? null : "activity", rs.getInt("duration_seconds"), null);
    }

    private PracticeReport practiceReport(ResultSet rs) throws SQLException {
        String id = rs.getString("id");
        int total = rs.getInt("total");
        boolean accepted = rs.getBoolean("accepted");
        List<String> selected = null;
        List<String> retell = null;
        List<String> self = null;
        var studio = practiceRooms.getIfAvailable();
        byte[] projection = rs.getBytes("projection");
        var analysis = soloAnalysis.getIfAvailable();
        byte[] feedback = rs.getBytes("whole_round_feedback");
        try {
            if (studio != null && projection != null) {
                var report = studio.decodeReport(id, projection);
                selected = report.accuratePointIds();
                total = report.points().size();
                accepted = report.accepted();
                retell = report.retellTags();
                self = report.listenerSelfTags();
            } else if (analysis != null && feedback != null) {
                var report = analysis.archivedFeedback(id, feedback);
                selected = report.accuratePointIds();
                retell = report.retellTags();
                self = report.listenerSelfTags();
            }
        } catch (IllegalStateException | UncheckedIOException unreadableReport) {
            // Keep the archive record visible if the feedback ciphertext is unreadable.
        }
        Integer accurate = selected == null || selected.size() > total ? null : selected.size();
        var record = new TrainingRecord(id, null, "practice", rs.getString("material_id"), null, "listener", 0,
                accurate, total, date(rs, "created_at"), "archive", rs.getInt("duration_seconds"),
                rs.getString("practice_room_id"));
        return new PracticeReport(record, accepted, retell, self);
    }

    private static Instant date(ResultSet rs, String field) throws SQLException {
        var value = rs.getTimestamp(field);
        return value == null ? null : value.toInstant();
    }

    private static final class WeekTotals {
        private int rounds;
        private int audited;
        private long accurate;
        private long total;
        private int activityDates;

        void add(TrainingRecord record) {
            rounds++;
            if ("activity".equals(record.dateKind())) activityDates++;
            if (record.accurate() != null && record.total() != null && record.total() > 0) {
                audited++;
                accurate += record.accurate();
                total += record.total();
            }
        }

        Week view() {
            return new Week(rounds, audited, accurate, total, null, activityDates);
        }
    }
}
