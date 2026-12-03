package io.snailecho;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class StudioLobbyService {
    private static final int PAGE_SIZE = 20;
    private static final String ROOM_SELECT = """
            SELECT r.id, r.mode, r.visibility, r.duration_seconds, r.status, COALESCE(r.created_at, TIMESTAMP('2000-01-01')) AS created,
                (SELECT q.stage FROM rounds q WHERE q.room_id = r.id ORDER BY q.sequence_no DESC LIMIT 1) AS stage,
            """;
    private final JdbcTemplate db;
    private final boolean publicLobby;
    private final SoloPracticeScoring materials;

    StudioLobbyService(JdbcTemplate db, @Value("${echo.studio.public-lobby:true}") boolean publicLobby,
                       SoloPracticeScoring materials) {
        this.db = db;
        this.publicLobby = publicLobby;
        this.materials = materials;
    }

    record Item(String id, String title, String mode, String visibility, int duration, String status,
                String stage, String role) {}
    record LobbyPage(List<Item> items, String nextCursor) {}
    private record Entry(Item item, Instant created) {}

    LobbyPage list(String actor, String scope, String cursor) {
        if (!List.of("public", "mine").contains(scope)) throw ApiFailure.invalid();
        var arguments = new ArrayList<Object>();
        arguments.add(actor);
        String sql;
        if ("mine".equals(scope)) {
            sql = ROOM_SELECT + """
                    r.topic AS title, mine.role
                    FROM rooms r JOIN room_members mine ON mine.room_id = r.id
                    WHERE mine.session_id = ? AND r.status <> 'CLOSED'
                    UNION ALL
                    SELECT p.id, 'practice', 'private', p.duration_seconds,
                        CASE
                           WHEN a.status = 'failed' OR (a.id IS NULL AND t.submitted_at IS NOT NULL) THEN 'FAILED'
                           WHEN p.current_attempt IS NULL THEN 'WAITING'
                           ELSE 'ACTIVE'
                        END,
                        p.created_at, NULL, p.material_id, 'listener'
                    FROM studio_practice_rooms p
                    LEFT JOIN studio_practice_attempts t ON t.analysis_id = p.current_attempt
                    LEFT JOIN solo_analysis a ON a.id = p.current_attempt
                    LEFT JOIN studio_practice_reports archived ON archived.room_id = p.id
                    WHERE p.owner_id = ? AND archived.room_id IS NULL
                    """;
            arguments.add(actor);
        } else {
            if (!publicLobby) return new LobbyPage(List.of(), null);
            sql = ROOM_SELECT + """
                    CASE r.mode WHEN 'sync' THEN '双人练习 · 立即开始' ELSE '双人练习 · 稍后开始' END AS title,
                    NULL AS role
                    FROM rooms r
                    WHERE NOT EXISTS (SELECT 1 FROM room_members mine WHERE mine.room_id = r.id AND mine.session_id = ?)
                    AND
                    """ + RoomMapper.PUBLIC_SEAT_AVAILABLE;
        }
        if (cursor != null) {
            String[] parts = cursor.split("~", -1);
            if (parts.length != 2 || cursor.length() > 90) throw ApiFailure.invalid();
            try {
                var time = Instant.parse(parts[0]);
                if (time.isBefore(Instant.parse("1999-12-31T00:00:00Z")) || time.isAfter(Instant.now().plusSeconds(60))) {
                    throw ApiFailure.invalid();
                }
                var timestamp = Timestamp.from(time);
                arguments.add(timestamp);
                arguments.add(timestamp);
                arguments.add(UUID.fromString(parts[1]).toString());
            } catch (DateTimeParseException | IllegalArgumentException failure) {
                throw ApiFailure.invalid();
            }
            sql = "SELECT * FROM (" + sql + ") lobby WHERE created < ? OR (created = ? AND id < ?)";
        }
        var entries = db.query(sql + " ORDER BY created DESC, id DESC LIMIT " + (PAGE_SIZE + 1), (rs, row) -> {
            var mode = rs.getString("mode");
            var title = rs.getString("title");
            if ("practice".equals(mode)) title = materials.material(title).title();
            return new Entry(new Item(rs.getString("id"), title, mode, rs.getString("visibility"),
                    rs.getInt("duration_seconds"), rs.getString("status"),
                    "public".equals(scope) ? null : rs.getString("stage"), rs.getString("role")),
                    rs.getTimestamp("created").toInstant());
        }, arguments.toArray());
        if (entries.size() <= PAGE_SIZE) return new LobbyPage(entries.stream().map(Entry::item).toList(), null);
        var page = entries.subList(0, PAGE_SIZE);
        var last = page.getLast();
        return new LobbyPage(page.stream().map(Entry::item).toList(), last.created() + "~" + last.item().id());
    }
}
