package io.snailecho;

import java.util.List;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
interface StudioBroadcastMapper {
    record Listing(String id, String title, int durationSeconds) {}
    record Attempt(String id, String title, int durationSeconds, String retellStyle, String sourceRoundId,
                   String sourceAudioId, String sourceObjectKey, String status, String submissionId, byte[] reportCiphertext) {}
    record Cleanup(String id, boolean discardOriginal) {}
    record Job(String id, String attemptId, String mimeType, int byteSize, String sourceRoundId,
               int durationSeconds, boolean started, boolean expired, String providerTaskId) {
        String recordingKey() { return recordingKey(id); }
        static String recordingKey(String id) { return "broadcast-retells/" + id; }
        String asrKey() { return S3AudioStorage.asrKey(id); }
    }

    @Select("""
        SELECT b.id, r.topic AS title, r.duration_seconds
        FROM studio_broadcasts b JOIN rooms r ON r.id = b.room_id
        WHERE r.owner_id <> #{actor}
        ORDER BY b.published_at DESC, b.id DESC
        """)
    List<Listing> list(String actor);

    @Select("SELECT id FROM studio_broadcasts WHERE room_id = #{roomId}")
    String publicationForRoom(String roomId);

    @Select("SELECT r.owner_id FROM studio_broadcasts b JOIN rooms r ON r.id = b.room_id WHERE b.id = #{id} FOR UPDATE")
    String publicationOwner(String id);

    @Insert("""
        INSERT INTO studio_broadcasts (id, room_id, source_round_id, source_audio_id)
        VALUES (#{id}, #{room}, #{round}, #{audio})
        """)
    void publish(@Param("id") String id, @Param("room") String room, @Param("round") String round,
                 @Param("audio") String audio);

    @Insert("""
        INSERT INTO studio_broadcast_attempts (id, broadcast_id, listener_id) VALUES (#{id}, #{broadcast}, #{listener})
        ON DUPLICATE KEY UPDATE id = id
        """)
    void createAttempt(@Param("id") String id, @Param("broadcast") String broadcast, @Param("listener") String listener);

    @Select("SELECT id FROM studio_broadcast_attempts WHERE broadcast_id = #{broadcast} AND listener_id = #{listener} ORDER BY created_at DESC, id DESC LIMIT 1")
    String attemptForListener(@Param("broadcast") String broadcast, @Param("listener") String listener);

    @Select("SELECT id FROM studio_broadcast_attempts WHERE previous_attempt_id = #{id} AND listener_id = #{listener}")
    String successor(@Param("id") String id, @Param("listener") String listener);

    @Insert("""
        INSERT INTO studio_broadcast_attempts (id, broadcast_id, listener_id, previous_attempt_id)
        SELECT #{next}, broadcast_id, listener_id, id FROM studio_broadcast_attempts WHERE id = #{id}
        """)
    void replay(@Param("id") String id, @Param("next") String next);

    @Select("""
        SELECT t.id, r.topic AS title, r.duration_seconds, r.retell_style, b.source_round_id,
               b.source_audio_id, a.object_key AS source_object_key, COALESCE(s.status, 'listening') AS status,
               s.id AS submission_id, s.report_ciphertext
        FROM studio_broadcast_attempts t JOIN studio_broadcasts b ON b.id = t.broadcast_id
        JOIN rooms r ON r.id = b.room_id JOIN audio_assets a ON a.id = b.source_audio_id
        LEFT JOIN studio_broadcast_submissions s ON s.id = t.current_submission_id
        WHERE t.id = #{id} AND t.listener_id = #{listener}
        """)
    Attempt attempt(@Param("id") String id, @Param("listener") String listener);

    @Select("SELECT id FROM studio_broadcast_attempts WHERE id = #{id} AND listener_id = #{listener} FOR UPDATE")
    String lockAttempt(@Param("id") String id, @Param("listener") String listener);

    @Insert("""
        INSERT INTO studio_broadcast_submissions (id, attempt_id, mime_type, byte_size)
        VALUES (#{id}, #{attempt}, #{mime}, #{size})
        """)
    void insertSubmission(@Param("id") String id, @Param("attempt") String attempt,
                          @Param("mime") String mime, @Param("size") int size);

    @Update("UPDATE studio_broadcast_attempts SET current_submission_id = #{submission} WHERE id = #{id}")
    void attachSubmission(@Param("id") String id, @Param("submission") String submission);

    @Select("""
        SELECT id FROM studio_broadcast_submissions
        WHERE status IN ('pending', 'running') AND available_at <= CURRENT_TIMESTAMP(6)
        ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    String due();

    @Update("""
        UPDATE studio_broadcast_submissions SET status = 'running', lease_token = #{lease},
            available_at = TIMESTAMPADD(SECOND, 120, CURRENT_TIMESTAMP(6))
        WHERE id = #{id}
        """)
    void claim(@Param("id") String id, @Param("lease") String lease);

    @Select("""
        SELECT s.id, s.attempt_id, s.mime_type, s.byte_size, b.source_round_id, r.duration_seconds,
               s.provider_started_at IS NOT NULL AS started,
               COALESCE(s.provider_started_at <= TIMESTAMPADD(SECOND, -180, CURRENT_TIMESTAMP(6)), FALSE) AS expired,
               s.provider_task_id
        FROM studio_broadcast_submissions s JOIN studio_broadcast_attempts t ON t.id = s.attempt_id
        JOIN studio_broadcasts b ON b.id = t.broadcast_id JOIN rooms r ON r.id = b.room_id WHERE s.id = #{id}
        """)
    Job job(String id);

    String OWNED = " WHERE id = #{id} AND status = 'running' AND lease_token = #{lease} AND available_at > CURRENT_TIMESTAMP(6)";

    @Update("UPDATE studio_broadcast_submissions SET provider_started_at = CURRENT_TIMESTAMP(6)" + OWNED
            + " AND provider_started_at IS NULL")
    int startProvider(@Param("id") String id, @Param("lease") String lease);

    @Update("""
        UPDATE studio_broadcast_submissions SET status = 'pending', lease_token = NULL,
            provider_task_id = COALESCE(#{task,jdbcType=VARCHAR}, provider_task_id),
            available_at = TIMESTAMPADD(SECOND, 3, CURRENT_TIMESTAMP(6))
        """ + OWNED)
    void defer(@Param("id") String id, @Param("lease") String lease, @Param("task") String task);

    @Update("""
        UPDATE studio_broadcast_submissions SET status = 'ready', lease_token = NULL,
            report_ciphertext = #{report}, cleanup_at = CURRENT_TIMESTAMP(6)
        """ + OWNED)
    void complete(@Param("id") String id, @Param("lease") String lease, @Param("report") byte[] report);

    @Update("""
        UPDATE studio_broadcast_submissions SET status = 'failed', lease_token = NULL,
            cleanup_at = CURRENT_TIMESTAMP(6)
        """ + OWNED)
    void fail(@Param("id") String id, @Param("lease") String lease);

    @Update("""
        UPDATE studio_broadcast_submissions SET status = IF(failures >= 2, 'failed', 'pending'), lease_token = NULL,
            cleanup_at = IF(failures >= 2, CURRENT_TIMESTAMP(6), NULL),
            available_at = TIMESTAMPADD(SECOND, 4, CURRENT_TIMESTAMP(6)), failures = failures + 1
        """ + OWNED)
    void retry(@Param("id") String id, @Param("lease") String lease);

    @Select("""
        SELECT id, status = 'failed' AS discard_original FROM studio_broadcast_submissions
        WHERE cleanup_at <= CURRENT_TIMESTAMP(6)
        ORDER BY cleanup_at, id LIMIT 25
        """)
    List<Cleanup> cleanupDue();

    @Update("UPDATE studio_broadcast_submissions SET cleanup_at = NULL WHERE id = #{id}")
    void cleaned(String id);

    @Update("""
        UPDATE studio_broadcast_submissions SET cleanup_at = TIMESTAMPADD(MINUTE, 5, CURRENT_TIMESTAMP(6))
        WHERE id = #{id} AND cleanup_at <= CURRENT_TIMESTAMP(6)
        """)
    void retryCleanup(String id);
}
