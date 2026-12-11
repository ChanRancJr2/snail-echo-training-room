package io.snailecho;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@ConditionalOnProperty(name = {"echo.processing.enabled", "echo.storage.enabled"}, havingValue = "true")
class StudioBroadcastWorker {
    private static final Logger LOG = LoggerFactory.getLogger(StudioBroadcastWorker.class);
    private static final String MOCK_TRANSCRIPT = "演示转写：周六和家人见面，再讨论聚餐安排。";
    private final StudioBroadcastMapper db;
    private final StudioBroadcastService broadcasts;
    private final S3AudioStorage storage;
    private final Optional<FfmpegAudio> ffmpeg;
    private final Optional<VolcFileAsr> volc;
    private final Optional<ArkComparison> ark;
    private final TransactionTemplate transaction;
    private final boolean mock;

    StudioBroadcastWorker(StudioBroadcastMapper db, StudioBroadcastService broadcasts, S3AudioStorage storage,
                          Optional<FfmpegAudio> ffmpeg, Optional<VolcFileAsr> volc, Optional<ArkComparison> ark,
                          PlatformTransactionManager manager,
                          @Value("${echo.processing.mode:}") String mode) {
        this.db = db;
        this.broadcasts = broadcasts;
        this.storage = storage;
        this.ffmpeg = ffmpeg;
        this.volc = volc;
        this.ark = ark;
        this.mock = "mock".equals(mode);
        this.transaction = new TransactionTemplate(manager);
        this.transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    @Scheduled(fixedDelayString = "${echo.processing.worker-delay-ms:1000}",
               initialDelayString = "${echo.processing.worker-delay-ms:1000}")
    public void runOne() {
        if (!mock && (volc.isEmpty() || ark.isEmpty())) return;
        String lease = UUID.randomUUID().toString();
        var job = transaction.execute(tx -> {
            String id = db.due();
            if (id == null) return null;
            db.claim(id, lease);
            return db.job(id);
        });
        if (job == null) return;
        try {
            if (mock) finish(job, lease, MOCK_TRANSCRIPT);
            else transcribe(job, lease);
        } catch (AsrFailure failure) {
            handleFailure(job, lease, failure.getMessage(), failure.retryable());
        } catch (ArkComparison.Failure failure) {
            handleFailure(job, lease, failure.getMessage(), failure.retryable());
        } catch (RuntimeException failure) {
            handleFailure(job, lease, failure.getClass().getSimpleName(), true);
        }
    }

    private void transcribe(StudioBroadcastMapper.Job job, String lease) {
        if (job.expired()) throw new AsrFailure("VOLC_POLL_DEADLINE", false);
        var asr = volc.orElseThrow();
        if (!job.started()) {
            byte[] source = storage.readPrivateAudio(job.recordingKey(), job.mimeType(), job.byteSize());
            byte[] mp3 = ffmpeg.orElseThrow().mp3(source, job.mimeType(), job.durationSeconds());
            String url = storage.stageForAsr(job.asrKey(), mp3);
            if (db.startProvider(job.id(), lease) == 1) {
                db.defer(job.id(), lease, asr.submit(job.id(), url));
            }
            return;
        }
        // The request UUID is used to reconcile if the submit response was lost.
        String task = job.providerTaskId() == null ? job.id() : job.providerTaskId();
        var result = asr.query(task);
        if (result.pending()) db.defer(job.id(), lease, task);
        else if (result.text().isBlank()) throw new AsrFailure("ASR_NO_SPEECH", false);
        else finish(job, lease, result.text());
    }

    private void finish(StudioBroadcastMapper.Job job, String lease, String transcript) {
        var points = broadcasts.confirmedPoints(job.sourceRoundId());
        Map<String, ArkComparison.Judgment> judgments;
        if (mock) {
            judgments = points.stream().filter(point -> transcript.contains(point.text())).collect(
                    Collectors.toMap(ArkComparison.Point::id,
                            point -> new ArkComparison.Judgment(true, true, point.text(), null, null)));
        } else {
            judgments = ark.orElseThrow().compare(points, transcript);
        }
        var report = report(points, judgments, transcript);
        db.complete(job.id(), lease, broadcasts.sealReport(job.attemptId(), report));
    }

    private static StudioBroadcastService.Report report(List<ArkComparison.Point> points,
                                                        Map<String, ArkComparison.Judgment> judgments, String transcript) {
        var covered = new ArrayList<String>();
        var missing = new ArrayList<String>();
        for (var point : points) {
            var judgment = judgments.get(point.id());
            (judgment != null && judgment.complete() && judgment.accurate() ? covered : missing).add(point.text());
        }
        int level = points.isEmpty() ? 1 : 1 + Math.round(4f * covered.size() / points.size());
        String suggestion = missing.isEmpty() ? "这次复述保留了已确认的信息点。下次可以按原话的先后顺序连贯地复述。"
                : "再听一次，留意「" + missing.getFirst() + "」，试着把这条信息放回复述里。";
        return new StudioBroadcastService.Report(level, covered, missing, suggestion, transcript);
    }

    private void handleFailure(StudioBroadcastMapper.Job job, String lease, String code, boolean retryable) {
        LOG.warn("Studio broadcast recording {} could not be processed ({})", job.id(), code);
        if (retryable) db.retry(job.id(), lease);
        else db.fail(job.id(), lease);
    }

    @Scheduled(fixedDelayString = "${echo.processing.artifact-sweep-delay-ms:15000}",
               initialDelayString = "${echo.processing.artifact-sweep-delay-ms:15000}")
    public void sweep() {
        for (var item : db.cleanupDue()) {
            boolean originalClean = !item.discardOriginal() || storage.discard(StudioBroadcastMapper.Job.recordingKey(item.id()));
            boolean normalizedClean = mock || storage.discard(S3AudioStorage.asrKey(item.id()));
            if (originalClean && normalizedClean) db.cleaned(item.id());
            else db.retryCleanup(item.id());
        }
    }
}
