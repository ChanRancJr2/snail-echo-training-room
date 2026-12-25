package io.snailecho;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Semaphore;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

@Service
@ConditionalOnProperty(name = {"echo.processing.enabled", "echo.storage.enabled"}, havingValue = "true")
class StudioBroadcastService {
    record Reference(String id) {}
    record Report(int level, List<String> covered, List<String> missing, String suggestion,
                  @JsonInclude(JsonInclude.Include.NON_NULL) String retellTranscript) {}
    record AttemptView(String id, String title, int durationSeconds, String sourceAudioUrl, String status,
                       Report report, @JsonInclude(JsonInclude.Include.NON_NULL) List<String> keywordHints,
                       @JsonInclude(JsonInclude.Include.NON_NULL) String retellAudioUrl,
                       @JsonInclude(JsonInclude.Include.NON_NULL) String sourceTranscript) {}

    private final StudioBroadcastMapper db;
    private final RoomMapper rooms;
    private final AudioMapper audio;
    private final TranscriptionMapper transcriptions;
    private final PointMapper points;
    private final S3AudioStorage storage;
    private final TextVault vault;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;
    private final boolean publicLobby;
    private final boolean processingAvailable;
    private final Semaphore transfers = new Semaphore(4);

    StudioBroadcastService(StudioBroadcastMapper db, RoomMapper rooms, AudioMapper audio, PointMapper points,
                           TranscriptionMapper transcriptions,
                           S3AudioStorage storage, TextVault vault, ObjectMapper json, PlatformTransactionManager manager,
                           Optional<ArkComparison> ark,
                           @Value("${echo.studio.public-lobby:true}") boolean publicLobby,
                           @Value("${echo.processing.mode:}") String transcriptionMode) {
        this.db = db;
        this.rooms = rooms;
        this.audio = audio;
        this.transcriptions = transcriptions;
        this.points = points;
        this.storage = storage;
        this.vault = vault;
        this.json = json;
        this.publicLobby = publicLobby;
        this.processingAvailable = "mock".equals(transcriptionMode) || ark.isPresent();
        this.transaction = new TransactionTemplate(manager);
        this.transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    List<StudioBroadcastMapper.Listing> list(String actor) {
        return publicLobby ? db.list(actor) : List.of();
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Reference publish(String roomId, String actor) {
        ensureEnabled();
        var room = rooms.lockRoom(roomId);
        if (room == null || !room.broadcast() || !actor.equals(room.ownerId())
                || !"async".equals(room.mode()) || !"public".equals(room.initialVisibility())) {
            throw new ApiFailure(404, "BROADCAST_ROOM_NOT_FOUND");
        }
        String published = db.publicationForRoom(roomId);
        if (published != null) return new Reference(published);
        var round = rooms.latestRound(roomId);
        if (!"ACTIVE".equals(room.status()) || round == null || !"ASYNC_PENDING".equals(round.stage())
                || !actor.equals(round.speakerSessionId()) || round.speakerAudioId() == null
                || points.list(round.id()).isEmpty()) {
            throw new ApiFailure(409, "BROADCAST_SOURCE_NOT_CONFIRMED");
        }
        var recording = audio.byId(round.id(), round.speakerAudioId());
        if (recording == null || recording.objectKey() == null || !"speaker".equals(recording.kind())
                || !round.id().equals(recording.roundId()) || !actor.equals(recording.sessionId())) {
            throw new ApiFailure(409, "AUDIO_UNAVAILABLE");
        }
        String id = uuid();
        db.publish(id, roomId, round.id(), recording.id());
        rooms.advanceVersion(roomId);
        return new Reference(id);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Reference createAttempt(String id, String actor) {
        ensureEnabled();
        String owner = db.publicationOwner(id);
        if (owner == null || actor.equals(owner)) throw new ApiFailure(404, "BROADCAST_NOT_FOUND");
        String existing = db.attemptForListener(id, actor);
        if (existing != null) return new Reference(existing);
        db.createAttempt(uuid(), id, actor);
        return new Reference(db.attemptForListener(id, actor));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Reference replay(String id, String actor) {
        ensureEnabled();
        if (db.lockAttempt(id, actor) == null) throw notFound();
        String existing = db.successor(id, actor);
        if (existing != null) return new Reference(existing);
        if (!"ready".equals(requireAttempt(id, actor).status())) throw new ApiFailure(409, "BROADCAST_NOT_FINISHED");
        String next = uuid();
        db.replay(id, next);
        return new Reference(next);
    }

    AttemptView get(String id, String actor) {
        var attempt = requireAttempt(id, actor);
        String status = "running".equals(attempt.status()) ? "pending" : attempt.status();
        List<String> hints = "keywords".equals(attempt.retellStyle())
                ? confirmedPoints(attempt.sourceRoundId()).stream().map(p -> PointService.keywordHint(p.text())).toList()
                : null;
        boolean ready = "ready".equals(status);
        return new AttemptView(attempt.id(), attempt.title(), attempt.durationSeconds(),
                storage.downloadUrl(attempt.sourceObjectKey()), status,
                ready ? readReport(attempt) : null, hints,
                ready ? storage.downloadUrl(StudioBroadcastMapper.Job.recordingKey(attempt.submissionId())) : null,
                ready ? sourceTranscript(attempt.sourceAudioId()) : null);
    }

    private String sourceTranscript(String audioId) {
        var job = transcriptions.byId(audioId);
        return job != null && "DONE".equals(job.status()) && job.resultCiphertext() != null
                ? vault.open("transcript:" + audioId, job.resultCiphertext()) : null;
    }

    void submit(String id, String actor, MultipartFile recording) {
        ensureEnabled();
        if (!acceptsRecording(requireAttempt(id, actor))) return;
        if (!transfers.tryAcquire()) throw new ApiFailure(503, "AUDIO_STORAGE_BUSY");
        try {
            byte[] bytes = readRecording(recording);
            String mime = AudioFormat.detect(bytes);
            if (mime == null) throw new ApiFailure(400, "UNSUPPORTED_AUDIO");
            String submission = uuid();
            String key = StudioBroadcastMapper.Job.recordingKey(submission);
            storage.putPrivateAudio(key, mime, bytes);
            // A database connection loss can leave the commit outcome unknown. Only discard a known loser.
            boolean accepted = Boolean.TRUE.equals(transaction.execute(tx -> {
                if (db.lockAttempt(id, actor) == null) throw notFound();
                if (!acceptsRecording(requireAttempt(id, actor))) return false;
                db.insertSubmission(submission, id, mime, bytes.length);
                db.attachSubmission(id, submission);
                return true;
            }));
            if (!accepted) storage.discard(key);
        } finally {
            transfers.release();
        }
    }

    List<ArkComparison.Point> confirmedPoints(String roundId) {
        return points.list(roundId).stream().map(point -> new ArkComparison.Point(point.id(), point.category(),
                vault.open("point:" + point.id(), point.contentCiphertext()))).toList();
    }

    byte[] sealReport(String id, Report report) {
        try {
            return vault.seal("broadcast-report:" + id, json.writeValueAsString(report));
        } catch (JsonProcessingException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    private Report readReport(StudioBroadcastMapper.Attempt attempt) {
        try {
            return json.readValue(vault.open("broadcast-report:" + attempt.id(), attempt.reportCiphertext()), Report.class);
        } catch (JsonProcessingException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    private StudioBroadcastMapper.Attempt requireAttempt(String id, String actor) {
        if (!publicLobby) throw notFound();
        var attempt = db.attempt(id, actor);
        if (attempt == null) throw notFound();
        return attempt;
    }

    private void ensureEnabled() {
        if (!publicLobby) throw new ApiFailure(404, "BROADCAST_NOT_FOUND");
        if (!processingAvailable) throw new ApiFailure(503, "BROADCAST_PROCESSING_UNAVAILABLE");
    }

    private static boolean acceptsRecording(StudioBroadcastMapper.Attempt attempt) {
        return "listening".equals(attempt.status()) || "failed".equals(attempt.status());
    }

    private static byte[] readRecording(MultipartFile recording) {
        if (recording.getSize() < 64 || recording.getSize() > AudioFormat.MAX_BYTES) {
            throw new ApiFailure(400, "INVALID_AUDIO");
        }
        try (var input = recording.getInputStream()) {
            byte[] bytes = input.readNBytes(AudioFormat.MAX_BYTES + 1);
            if (bytes.length != recording.getSize()) throw new ApiFailure(400, "INVALID_AUDIO");
            return bytes;
        } catch (IOException failure) {
            throw new ApiFailure(400, "INVALID_AUDIO");
        }
    }

    private static ApiFailure notFound() {
        return new ApiFailure(404, "BROADCAST_ATTEMPT_NOT_FOUND");
    }

    private static String uuid() {
        return UUID.randomUUID().toString();
    }
}
