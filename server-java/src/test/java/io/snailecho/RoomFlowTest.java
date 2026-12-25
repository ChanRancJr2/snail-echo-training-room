package io.snailecho;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.lifecycle.Startables;
import org.testcontainers.utility.DockerImageName;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "echo.round-sweep-delay-ms=3600000")
class RoomFlowTest {
    private static final String ORIGIN = "http://localhost:3100";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final MySQLContainer<?> DATABASE = new MySQLContainer<>("mysql:8.4");
    private static final GenericContainer<?> STORAGE = new GenericContainer<>(DockerImageName.parse(
            "chrislusf/seaweedfs@sha256:c2658820e763294a9e9de7b36c81e59b879e3459148351aee4e31a126ca64860"))
            .withCommand("mini", "-dir=/data")
            .withEnv("AWS_ACCESS_KEY_ID", "dev_echo_access")
            .withEnv("AWS_SECRET_ACCESS_KEY", "dev_echo_secret_only")
            .withEnv("S3_BUCKET", "echo-private")
            .withExposedPorts(8333)
            .waitingFor(Wait.forListeningPort());
    @LocalServerPort int port;
    @Autowired JdbcTemplate database;
    @Autowired RoundExpiry expiry;
    @Autowired TranscriptionWorker worker;
    @Autowired StudioBroadcastWorker broadcastWorker;
    @Autowired TranscriptionQueue queue;
    @Autowired TranscriptionMapper transcriptionJobs;
    @Autowired RoomMapper roomMapper;
    @Autowired S3AudioStorage objectStorage;
    @Autowired AsrArtifactCleanup cleanup;
    @Autowired ComparisonMapper comparisonMapper;
    @Autowired ComparisonService comparisonService;
    @Autowired ComparisonWorker comparisonWorker;
    @Autowired SoloPracticeScoring soloScoring;
    @Autowired StudioPracticeRoomService studioPracticeRooms;
    @Autowired CoachingAdvice coaching;
    @Autowired TextVault textVault;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactions;

    @BeforeAll static void dependencies() { Startables.deepStart(DATABASE, STORAGE).join(); }

    @Test void publishedBroadcastRemainsAvailableAndIsolatesIndependentListenerAttempts() throws Exception {
        String owner = session(), first = session(), second = session();
        String catalog = "/api/studio/broadcasts";
        var created = post("/api/rooms", Map.of("mode", "async", "createKey", UUID.randomUUID(),
                "topic", "广播练习", "visibility", "public", "broadcast", true), owner);
        assertThat(created.statusCode()).isEqualTo(201);
        var author = body(created);
        String roomId = author.at("/state/id").asText();
        String room = "/api/rooms/" + roomId;
        String publish = catalog + "/" + roomId + "/publish";
        assertThat(author.at("/state/broadcast").asBoolean()).isTrue();
        assertThat(author.at("/state/visibility").asText()).isEqualTo("public");
        assertThat(roomMapper.room(roomId).visibility()).isEqualTo("private");
        assertThat(author.path("inviteToken").isNull()).isTrue();
        assertThat(get(catalog, "").statusCode()).isEqualTo(401);
        assertThat(get("/api/studio/lobby?scope=public", first).body()).doesNotContain(roomId);
        assertThat(post(room + "/join-public", Map.of(), first).statusCode()).isEqualTo(404);
        assertThat(post(room + "/invitations", Map.of("role", "listener", "minutes", 0, "maxUses", 1), owner)
                .statusCode()).isEqualTo(403);
        assertThat(post(publish, Map.of(), owner).statusCode()).isEqualTo(409);
        assertThat(post(room + "/replay-publication", Map.of(), owner).statusCode()).isEqualTo(409);

        var started = body(post(room + "/start", Map.of(), owner));
        String round = started.path("roundId").asText();
        String roundPath = "/api/rounds/" + round;
        var recording = body(post(roundPath + "/task",
                Map.of("expectedVersion", started.path("roundVersion").asLong()), owner));
        var fixture = new RecordingFixture(room, round, owner, first, recording.path("version").asLong());
        var committed = uploadForProcessing(fixture, "speaker", owner, fixture.version(), true);
        awaitTranscript(roundPath + "/speaker-transcript", owner);
        long version = committed.at("/round/version").asLong();
        assertThat(post(publish, Map.of(), owner).statusCode()).isEqualTo(409);
        assertThat(post(roundPath + "/points/confirm", Map.of("expectedVersion", version, "points", List.of()), owner)
                .statusCode()).isEqualTo(400);
        assertThat(post(roundPath + "/points/confirm", Map.of("expectedVersion", version, "points", List.of(
                Map.of("category", "事件", "text", "周六和家人见面"),
                Map.of("category", "时间", "text", "周日早上出门"))), owner).statusCode()).isEqualTo(200);
        assertThat(post(publish, Map.of(), first).statusCode()).isEqualTo(404);
        String publication = body(post(publish, Map.of(), owner)).path("id").asText();
        assertThat(body(post(publish, Map.of(), owner)).path("id").asText()).isEqualTo(publication);
        assertThat(body(get(room, owner)).path("broadcastPublished").asBoolean()).isTrue();
        assertThat(post(room + "/leave", Map.of(), owner).statusCode()).isEqualTo(409);
        assertThat(get(catalog, first).body()).contains(publication, "广播练习").doesNotContain(round);

        String authorReplay = room + "/replay-publication";
        assertThat(post(authorReplay, Map.of(), first).statusCode()).isEqualTo(403);
        var firstDraft = post(authorReplay, Map.of(), owner);
        assertThat(firstDraft.statusCode()).isEqualTo(201);
        String firstDraftId = body(firstDraft).at("/state/id").asText();
        assertThat(body(post(authorReplay, Map.of(), owner)).at("/state/id").asText()).isEqualTo(firstDraftId);
        assertThat(post("/api/rooms/" + firstDraftId + "/leave", Map.of(), owner).statusCode()).isEqualTo(200);
        String replacementId;
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(() -> post(authorReplay, Map.of(), owner));
            var b = executor.submit(() -> post(authorReplay, Map.of(), owner));
            var next = a.get(10, TimeUnit.SECONDS);
            var duplicate = b.get(10, TimeUnit.SECONDS);
            assertThat(new Integer[]{next.statusCode(), duplicate.statusCode()}).containsExactlyInAnyOrder(201, 200);
            replacementId = body(next).at("/state/id").asText();
            assertThat(body(duplicate).at("/state/id").asText()).isEqualTo(replacementId);
            assertThat(replacementId).isNotEqualTo(firstDraftId);
            assertThat(body(next).at("/state/topic").asText()).isEqualTo("广播练习");
            assertThat(body(next).at("/state/broadcast").asBoolean()).isTrue();
            assertThat(body(next).at("/state/visibility").asText()).isEqualTo("public");
            assertThat(body(next).path("inviteToken").isNull()).isTrue();
        }
        assertThat(body(post(authorReplay, Map.of(), owner)).at("/state/id").asText()).isEqualTo(replacementId);
        assertThat(body(get(room, owner)).path("broadcastPublished").asBoolean()).isTrue();
        assertThat(get(catalog, first).body()).contains(publication);

        String attempts = catalog + "/" + publication + "/attempts";
        String firstId = body(post(attempts, Map.of(), first)).path("id").asText();
        String secondId = body(post(attempts, Map.of(), second)).path("id").asText();
        assertThat(firstId).isNotBlank().isNotEqualTo(secondId);
        assertThat(body(post(attempts, Map.of(), first)).path("id").asText()).isEqualTo(firstId);
        String firstPath = "/api/studio/broadcast-attempts/" + firstId;
        String secondPath = "/api/studio/broadcast-attempts/" + secondId;
        var listening = body(get(firstPath, first));
        assertThat(listening.path("status").asText()).isEqualTo("listening");
        assertThat(listening.path("report").isNull()).isTrue();
        assertThat(listening.has("sourceTranscript")).isFalse();
        assertThat(listening.has("keywordHints")).isFalse();
        var playback = HTTP.send(HttpRequest.newBuilder(URI.create(listening.path("sourceAudioUrl").asText())).GET().build(),
                HttpResponse.BodyHandlers.discarding());
        assertThat(playback.statusCode()).isEqualTo(200);
        assertThat(get(firstPath, second).statusCode()).isEqualTo(404);
        assertThat(postBroadcastAudio(firstPath, second)).isEqualTo(404);
        assertThat(postBroadcastAudio(firstPath, first)).isEqualTo(202);
        assertThat(postBroadcastAudio(firstPath, first)).isEqualTo(202);
        assertThat(body(get(firstPath, first)).path("status").asText()).isEqualTo("pending");
        broadcastWorker.runOne();
        var report = body(get(firstPath, first));
        assertThat(report.path("status").asText()).isEqualTo("ready");
        assertThat(report.at("/report/level").asInt()).isEqualTo(3);
        assertThat(report.at("/report/covered/0").asText()).isEqualTo("周六和家人见面");
        assertThat(report.at("/report/missing/0").asText()).isEqualTo("周日早上出门");
        assertThat(report.path("sourceTranscript").asText()).isEqualTo("演示转写：周六先看望家人，再决定是否聚餐。");
        assertThat(report.at("/report/retellTranscript").asText()).isEqualTo("演示转写：周六和家人见面，再讨论聚餐安排。");
        assertThat(body(get(secondPath, second)).path("status").asText()).isEqualTo("listening");
        assertThat(get(firstPath, second).statusCode()).isEqualTo(404);
        assertThat(postBroadcastAudio(secondPath, second)).isEqualTo(202);
        broadcastWorker.runOne();
        assertThat(body(get(secondPath, second)).path("status").asText()).isEqualTo("ready");
        assertThat(post(firstPath + "/replay", Map.of(), second).statusCode()).isEqualTo(404);
        String replayId;
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(() -> post(firstPath + "/replay", Map.of(), first));
            var b = executor.submit(() -> post(firstPath + "/replay", Map.of(), first));
            var next = a.get(10, TimeUnit.SECONDS);
            var duplicate = b.get(10, TimeUnit.SECONDS);
            assertThat(next.statusCode()).isEqualTo(200);
            assertThat(duplicate.statusCode()).isEqualTo(200);
            replayId = body(next).path("id").asText();
            assertThat(body(duplicate).path("id").asText()).isEqualTo(replayId);
        }
        assertThat(replayId).isNotEqualTo(firstId);
        String replayPath = "/api/studio/broadcast-attempts/" + replayId;
        assertThat(body(get(replayPath, first)).path("status").asText()).isEqualTo("listening");
        assertThat(body(get(firstPath, first)).path("report")).isEqualTo(report.path("report"));
        assertThat(body(post(attempts, Map.of(), first)).path("id").asText()).isEqualTo(replayId);
        assertThat(post(replayPath + "/replay", Map.of(), first).statusCode()).isEqualTo(409);
        assertThat(postBroadcastAudio(replayPath, first)).isEqualTo(202);
        broadcastWorker.runOne();
        assertThat(body(get(replayPath, first)).path("status").asText()).isEqualTo("ready");
        assertThat(body(get(firstPath, first)).path("report")).isEqualTo(report.path("report"));
    }

    @Test void lobbyDiscoveryDoesNotGrantAccessAndConcurrentJoinsShareOneSeat() throws Exception {
        String host = session(), guest = session(), other = session();
        var fields = new java.util.HashMap<String, Object>(Map.of("mode", "sync", "createKey", UUID.randomUUID().toString(),
                "topic", "私密标题用于大厅测试", "visibility", "public"));
        var created = post("/api/rooms", fields, host);
        assertThat(created.statusCode()).isEqualTo(201);
        var room = JSON.readTree(created.body()).path("state");
        String id = room.path("id").asText();
        String path = "/api/rooms/" + id;
        var publicLobby = get("/api/studio/lobby?scope=public", guest);
        assertThat(publicLobby.statusCode()).isEqualTo(200);
        assertThat(publicLobby.body()).contains(id).doesNotContain("私密标题用于大厅测试");
        assertThat(get(path, guest).statusCode()).isEqualTo(403);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> post(path + "/join-public", Map.of(), guest).statusCode());
            var second = executor.submit(() -> post(path + "/join-public", Map.of(), other).statusCode());
            assertThat(List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        }
        assertThat(get("/api/studio/lobby?scope=public", session()).body()).doesNotContain(id);
        var snapshot = JSON.readTree(get(path, host).body());
        assertThat(post(path + "/visibility", Map.of("visibility", "private", "expectedVersion", snapshot.path("version").asLong()), host)
                .statusCode()).isEqualTo(200);
        assertThat(post(path + "/join-public", Map.of(), session()).statusCode()).isEqualTo(404);
        assertThat(post("/api/rooms", fields, host).statusCode()).isEqualTo(200);
        fields.put("visibility", "private");
        assertThat(post("/api/rooms", fields, host).statusCode()).isEqualTo(409);
    }

    @DynamicPropertySource static void settings(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
        registry.add("echo.storage.enabled", () -> true);
        registry.add("echo.storage.endpoint", () -> "http://" + STORAGE.getHost() + ":" + STORAGE.getMappedPort(8333));
        registry.add("echo.storage.bucket", () -> "echo-private");
        registry.add("echo.storage.access-key", () -> "dev_echo_access");
        registry.add("echo.storage.secret-key", () -> "dev_echo_secret_only");
        registry.add("echo.processing.enabled", () -> true);
        registry.add("echo.processing.mode", () -> "mock");
        registry.add("echo.processing.master-key", () -> java.util.Base64.getEncoder().encodeToString(new byte[32]));
        registry.add("echo.processing.worker-delay-ms", () -> 3600000);
        registry.add("echo.processing.comparison-delay-ms", () -> 3600000);
        registry.add("echo.processing.solo-delay-ms", () -> 3600000);
        registry.add("echo.processing.advice-delay-ms", () -> 3600000);
    }

    @Test void asyncAdviceRequestsTheMissingRoleAndStoresOnlyEncryptedResults() throws Exception {
        String scope = "solo:" + UUID.randomUUID();
        var endpoint = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var requests = new AtomicInteger();
        endpoint.createContext("/rewrite", exchange -> {
            int attempt = requests.incrementAndGet();
            var payload = JSON.readTree(exchange.getRequestBody());
            var roles = JSON.readTree(payload.at("/messages/1/content").asText()).path("roles");
            if (attempt == 2 && !roles.equals(JSON.valueToTree(List.of("speaker")))) {
                replyAsr(exchange, 400, "", "{}");
                return;
            }
            String role = attempt == 1 ? "listener" : "speaker";
            String content = JSON.writeValueAsString(Map.of("suggestions", List.of(Map.of(
                    "role", role, "evidenceId", "point-a", "text", "把周六发报价的时间说清楚。"))));
            String response = JSON.writeValueAsString(Map.of("choices", List.of(
                    Map.of("finish_reason", "stop", "message", Map.of("content", content)))));
            replyAsr(exchange, 200, "20000000", response);
        });
        endpoint.start();
        try (var model = new ArkComparison(HttpClient.newHttpClient(), JSON, URI.create("http://127.0.0.1:" + endpoint.getAddress().getPort() + "/rewrite"),
                "test-key", "test-model", Duration.ofSeconds(4))) {
            var service = new CoachingAdvice(database, transactions, textVault, JSON, Optional.of(model));
            var evidence = List.of(new ArkComparison.CoachingEvidence("point-a", "周六发报价。", "发报价。", "misunderstanding"));
            service.enqueue(scope, evidence, List.of("speaker", "listener"));
            assertThat(service.view(scope).status()).isEqualTo("pending");
            service.run();
            var result = service.view(scope);
            assertThat(result.status()).isEqualTo("ready");
            assertThat(result.suggestions().get("listener").provider()).isEqualTo("ark");
            assertThat(result.suggestions().get("speaker").provider()).isEqualTo("ark");
            assertThat(database.queryForObject("SELECT input_data IS NULL FROM rewrite_advice WHERE scope_id=?", Boolean.class, scope)).isTrue();
            var ciphertext = database.queryForObject("SELECT result_data FROM rewrite_advice WHERE scope_id=?", byte[].class, scope);
            assertThat(new String(ciphertext, StandardCharsets.UTF_8)).doesNotContain("周六发报价");
            service.enqueue(scope, evidence, List.of("listener"));
            service.run();
            assertThat(service.view(scope)).isEqualTo(result);
            assertThat(requests.get()).isEqualTo(2);
            database.update("UPDATE rewrite_advice SET created_at=TIMESTAMPADD(HOUR,-25,CURRENT_TIMESTAMP(6)) WHERE scope_id=?", scope);
            service.cleanup();
            assertThat(service.view(scope)).isNull();
        } finally {
            endpoint.stop(0);
        }
    }

    @Test void soloPracticeRejectsFabricatedReportsAndTextSubmissions() throws Exception {
        String owner = session();
        String path = "/api/practice/analysis/" + UUID.randomUUID();
        assertThat(post(path + "/text", Map.of("materialId", "family", "duration", 30,
                "transcript", "我没有录音"), owner).statusCode()).isIn(404, 405);
        assertThat(post("/api/practice/reports", Map.of("id", UUID.randomUUID(), "materialId", "family",
                "duration", 30, "transcriptSource", "demo", "complete", 3, "accurate", 3,
                "total", 3, "accepted", false), owner).statusCode()).isEqualTo(405);
        assertThat(body(get("/api/practice/reports", owner)).size()).isZero();
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "ECHO_TEST_FFMPEG", matches = ".+")
    void soloAudioNormalizesThenUsesReturnedTranscriptAndRemovesTemporaryObject() throws Exception {
        String cookie = session();
        String owner = body(get("/api/me", cookie)).path("id").asText();
        var practiceFields = Map.of("createKey", UUID.randomUUID(), "materialId", "family", "durationSeconds", 30);
        String studioPath = "/api/studio/practice-rooms";
        var created = body(post(studioPath, practiceFields, cookie));
        String practiceId = created.path("id").asText();
        assertThat(created.path("status").asText()).isEqualTo("created");
        assertThat(body(post(studioPath, practiceFields, cookie)).path("id").asText()).isEqualTo(practiceId);
        assertThat(get(studioPath + "/" + practiceId, session()).statusCode()).isEqualTo(404);
        var attempt = Map.of("attemptKey", UUID.randomUUID());
        String attemptPath = studioPath + "/" + practiceId + "/attempts";
        String id = body(post(attemptPath, attempt, cookie)).path("analysisId").asText();
        assertThat(body(post(attemptPath, attempt, cookie)).path("analysisId").asText()).isEqualTo(id);
        String path = "/api/practice/analysis/" + id;
        var submittedUrl = new AtomicReference<URI>();
        var endpoint = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        endpoint.createContext("/submit", exchange -> {
            var payload = JSON.readTree(exchange.getRequestBody());
            submittedUrl.set(URI.create(payload.at("/audio/url").asText()));
            replyAsr(exchange, 200, "20000000", "{\"task_id\":\"solo-test-job\"}");
        });
        endpoint.createContext("/query", exchange -> replyAsr(exchange, 200, "20000000",
                "{\"result\":{\"text\":\"如果外婆身体允许，再一起吃午饭。\"}}"));
        endpoint.start();
        try {
            var provider = new VolcFileAsr(HTTP, JSON, URI.create("http://127.0.0.1:" + endpoint.getAddress().getPort() + "/"),
                    "test-key", "test-resource", Duration.ofSeconds(4));
            var voice = new SoloPracticeAnalysis(database, transactions, textVault, JSON, soloScoring, coaching,
                    studioPracticeRooms, Optional.of(objectStorage),
                    Optional.of(new FfmpegAudio(System.getenv("ECHO_TEST_FFMPEG"), Duration.ofSeconds(10))), Optional.of(provider));
            var recording = new org.springframework.mock.web.MockMultipartFile("recording", "sample.wav", "audio/wav", sampleWave((short) 40));
            voice.submitAudio(id, owner, "family", 30, recording);
            voice.run();
            var signed = HTTP.send(HttpRequest.newBuilder(submittedUrl.get()).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
            assertThat(signed.statusCode()).isEqualTo(200);
            assertThat(AudioFormat.detect(signed.body())).isEqualTo("audio/mpeg");
            database.update("UPDATE solo_analysis SET next_at=CURRENT_TIMESTAMP(6) WHERE id=?", id);
            voice.run();
            var answer = body(get(path, cookie));
            assertThat(answer.path("status").asText()).isEqualTo("ready");
            assertThat(answer.path("source").asText()).isEqualTo("asr");
            assertThat(answer.path("transcript").asText()).contains("身体允许");
            assertThat(answer.at("/comparison/accurate").asInt()).isEqualTo(1);
            assertThat(get(path, session()).statusCode()).isEqualTo(404);
            assertThat(get(path, "").statusCode()).isEqualTo(401);
            var choices = new java.util.ArrayList<Map<String, String>>();
            answer.at("/comparison/issues").forEach(issue -> choices.add(Map.of(
                    "issueId", issue.path("id").asText(), "resolution", "misunderstanding")));
            assertThat(choices).isNotEmpty();
            assertThat(post(path + "/advice", Map.of("choices", List.of()), cookie).statusCode()).isEqualTo(400);
            assertThat(post(path + "/advice", Map.of("choices", choices), session()).statusCode()).isEqualTo(404);
            var pointId = answer.at("/comparison/rows/0/id").asText();
            var feedback = Map.of("retellTags", List.of("遗漏重要信息", "理解不到位", "语意被误解"),
                    "listenerSelfTags", List.of("我记不清", "我有点紧张"), "note", "我想再核对午饭时间",
                    "accuratePointIds", List.of(pointId));
            assertThat(post(path + "/round-feedback", feedback, session()).statusCode()).isEqualTo(404);
            assertThat(post(path + "/round-feedback", Map.of("retellTags", List.of("我表达不清"),
                    "expressionTags", List.of()), cookie).statusCode()).isEqualTo(400);
            var submitted = post(path + "/round-feedback", feedback, cookie);
            assertThat(submitted.statusCode()).isEqualTo(200);
            var suggestion = body(submitted);
            assertThat(suggestion.path("status").asText()).isEqualTo("ready");
            assertThat(suggestion.at("/suggestions/speaker").isMissingNode()).isTrue();
            assertThat(suggestion.at("/suggestions/listener/provider").asText()).isEqualTo("rules");
            assertThat(suggestion.at("/suggestions/listener/evidenceId").asText()).isEqualTo(choices.get(0).get("issueId"));
            byte[] encrypted = database.queryForObject("SELECT input_data FROM rewrite_advice WHERE scope_id=?",
                    byte[].class, "solo:" + id);
            assertThat(new String(encrypted, StandardCharsets.UTF_8)).doesNotContain("我想再核对午饭时间");
            assertThat(JSON.readTree(textVault.open("rewrite:solo:" + id + ":input", encrypted))
                    .at("/feedback/note").asText()).isEqualTo("我想再核对午饭时间");
            assertThat(get(path + "/advice", session()).statusCode()).isEqualTo(404);
            assertThat(post(path + "/archive", Map.of("accepted", false), session())
                    .statusCode()).isEqualTo(404);
            assertThat(post(path + "/archive", Map.of("accepted", false), cookie)
                    .statusCode()).isEqualTo(204);
            var archived = body(get("/api/practice/reports", cookie)).get(0);
            assertThat(archived.path("accurate").asInt()).isEqualTo(1);
            assertThat(archived.path("transcriptSource").asText()).isEqualTo("asr");
            byte[] stored = database.queryForObject("SELECT whole_round_feedback FROM single_practice_reports WHERE id=?", byte[].class, id);
            var storedFeedback = JSON.readTree(textVault.open("solo-feedback:" + id, stored));
            assertThat(storedFeedback.at("/accuratePointIds/0").asText()).isEqualTo(pointId);
            assertThat(storedFeedback.at("/listenerSelfTags/0").asText()).isEqualTo("我记不清");
            assertThat(storedFeedback.path("note").asText()).isEmpty();
            database.update("UPDATE solo_analysis SET created_at=TIMESTAMPADD(HOUR,-25,CURRENT_TIMESTAMP(6)) WHERE id=?", id);
            voice.cleanup();
            var discarded = HTTP.send(HttpRequest.newBuilder(submittedUrl.get()).GET().build(), HttpResponse.BodyHandlers.discarding());
            assertThat(discarded.statusCode()).isEqualTo(404);
            assertThat(get(path, cookie).statusCode()).isEqualTo(404);
            var report = body(get(studioPath + "/reports/" + id, cookie));
            assertThat(report.path("analysisId").asText()).isEqualTo(id);
            assertThat(report.at("/accuratePointIds/0").asText()).isEqualTo(pointId);
            assertThat(get(studioPath + "/reports/" + id, session()).statusCode()).isEqualTo(404);
            assertThat(body(get(studioPath + "/" + practiceId, cookie)).path("status").asText()).isEqualTo("archived");
        } finally {
            endpoint.stop(0);
        }
    }

    @Test void onlyOneRoundStartsAfterBothParticipantsAreReady() throws Exception {
        String host = session();
        String guest = session();
        var created = post("/api/rooms", Map.of("mode", "sync", "createKey", UUID.randomUUID()), host);
        assertThat(created.statusCode()).isEqualTo(201);
        var data = body(created);
        String room = "/api/rooms/" + data.at("/state/id").asText();
        assertThat(post(room + "/start", Map.of(), host).statusCode()).isEqualTo(409);
        var join = post("/api/rooms/join", Map.of("token", data.get("inviteToken").asText()), guest);
        assertThat(body(join).at("/you/role").asText()).isEqualTo("listener");
        assertThat(post(room + "/ready", Map.of("ready", true), host).statusCode()).isEqualTo(200);
        assertThat(post(room + "/start", Map.of(), host).statusCode()).isEqualTo(409);
        assertThat(post(room + "/ready", Map.of("ready", true), guest).statusCode()).isEqualTo(200);
        assertThat(post(room + "/start", Map.of(), guest).statusCode()).isEqualTo(403);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(() -> post(room + "/start", Map.of(), host));
            var b = executor.submit(() -> post(room + "/start", Map.of(), host));
            var first = a.get();
            var second = b.get();
            assertThat(first.statusCode()).isEqualTo(200);
            assertThat(second.statusCode()).isEqualTo(200);
            var state = body(first);
            assertThat(state.get("roundId").asText()).isNotBlank();
            assertThat(body(second).get("roundId")).isEqualTo(state.get("roundId"));
            assertThat(state.get("stage").asText()).isEqualTo("TASK");
            assertThat(state.get("deadlineAt").isNull()).isTrue();
            assertThat(database.queryForObject("SELECT COUNT(*) FROM rounds WHERE room_id = ?", Integer.class,
                    data.at("/state/id").asText())).isEqualTo(1);
        }
    }

    @Test void expiredInvitesAndUnrelatedSessionsCannotMutateTheRoom() throws Exception {
        String host = session();
        String guest = session();
        var created = body(post("/api/rooms", Map.of("mode", "sync", "createKey", UUID.randomUUID()), host));
        String id = created.at("/state/id").asText();
        String room = "/api/rooms/" + id;
        assertThat(post(room + "/ready", Map.of("ready", true), guest).statusCode()).isEqualTo(403);
        assertThat(post(room + "/ready", Map.of("ready", true), "").statusCode()).isEqualTo(401);
        var foreign = HttpRequest.newBuilder(URI.create("http://localhost:" + port + room + "/ready"))
                .timeout(Duration.ofSeconds(10)).header("Origin", "https://example.invalid")
                .header("Cookie", host).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString("{\"ready\":true}")).build();
        assertThat(HTTP.send(foreign, HttpResponse.BodyHandlers.ofString()).statusCode()).isEqualTo(403);
        database.update("UPDATE invitations SET expires_at = CURRENT_TIMESTAMP(6) WHERE room_id = ?", id);
        assertThat(post("/api/rooms/join", Map.of("token", created.get("inviteToken").asText()), guest).statusCode()).isEqualTo(410);
    }

    @Test void invitationIsRoleBoundAndAClosedRoomCannotBeRejoined() throws Exception {
        String host = session();
        String observer = session();
        String outsider = session();
        var request = Map.of("mode", "sync", "createKey", UUID.randomUUID());
        var created = body(post("/api/rooms", request, host));
        String room = "/api/rooms/" + created.at("/state/id").asText();
        assertThat(body(post("/api/rooms", request, host)).at("/state/id")).isEqualTo(created.at("/state/id"));
        var invitation = post(room + "/invitations",
                Map.of("role", "observer", "minutes", 60, "maxUses", 1, "password", "test-password"), host);
        assertThat(invitation.statusCode()).isEqualTo(201);
        String token = body(invitation).get("token").asText();
        assertThat(post("/api/rooms/join", Map.of("token", token), observer).statusCode()).isEqualTo(403);
        var join = post("/api/rooms/join", Map.of("token", token, "password", "test-password"), observer);
        assertThat(body(join).at("/you/role").asText()).isEqualTo("observer");
        assertThat(post("/api/rooms/join", Map.of("token", token), observer).statusCode()).isEqualTo(200);
        assertThat(post("/api/rooms/join", Map.of("token", token, "password", "test-password"), outsider).statusCode()).isEqualTo(410);
        assertThat(post(room + "/ready", Map.of("ready", true), observer).statusCode()).isEqualTo(200);
        assertThat(post(room + "/leave", Map.of(), host).statusCode()).isEqualTo(200);
        assertThat(post("/api/rooms/join", Map.of("token", created.get("inviteToken").asText()), outsider).statusCode()).isEqualTo(410);
    }

    @Test void onlyAsyncListenersCanReceivePermanentLinksAndJoinedRoomsArePrivate() throws Exception {
        String host = session();
        String guest = session();
        String outsider = session();
        var sync = body(post("/api/rooms", Map.of("mode", "sync", "createKey", UUID.randomUUID()), host));
        String syncInvites = "/api/rooms/" + sync.at("/state/id").asText() + "/invitations";
        for (String role : List.of("listener", "observer")) {
            assertThat(post(syncInvites, Map.of("role", role, "minutes", 0, "maxUses", 1), host).statusCode()).isEqualTo(400);
        }
        var ids = new java.util.ArrayList<String>();
        for (String topic : List.of("家庭日常", "校园生活")) {
            var created = body(post("/api/rooms", Map.of("mode", "async", "createKey", UUID.randomUUID(), "topic", topic), host));
            String id = created.at("/state/id").asText();
            ids.add(id);
            assertThat(database.queryForObject("SELECT COUNT(*) FROM invitations WHERE room_id=? AND expires_at IS NULL",
                    Integer.class, id)).isEqualTo(1);
            String token = created.path("inviteToken").asText();
            if (ids.size() == 2) {
                var regenerated = post("/api/rooms/" + id + "/invitations",
                        Map.of("role", "listener", "minutes", 0, "maxUses", 1), host);
                assertThat(regenerated.statusCode()).isEqualTo(201);
                assertThat(post("/api/rooms/join", Map.of("token", token), outsider).statusCode()).isEqualTo(410);
                token = body(regenerated).path("token").asText();
            }
            assertThat(post("/api/rooms/join", Map.of("token", token), guest).statusCode()).isEqualTo(200);
            assertThat(post("/api/rooms/join", Map.of("token", token), outsider).statusCode()).isEqualTo(410);
        }
        String list = "/api/rooms/async-messages";
        assertThat(get(list, "").statusCode()).isEqualTo(401);
        assertThat(body(get(list, outsider)).size()).isZero();
        var inbox = body(get(list, guest));
        assertThat(inbox.findValuesAsText("id")).containsExactlyInAnyOrderElementsOf(ids);
        assertThat(inbox.findValues("token")).isEmpty();
        assertThat(post("/api/rooms/" + ids.getFirst() + "/leave", Map.of(), host).statusCode()).isEqualTo(200);
        assertThat(body(get(list, guest)).findValuesAsText("id")).containsExactly(ids.getLast());
    }

    @Test void openingTheAppAgainPreservesTheCurrentSession() throws Exception {
        var first = post("/api/sessions/anonymous", Map.of(), "");
        String cookie = first.headers().firstValue("set-cookie").orElseThrow().split(";", 2)[0];
        var reopened = post("/api/sessions/anonymous", Map.of(), cookie);
        assertThat(reopened.statusCode()).isEqualTo(200);
        assertThat(body(reopened)).isEqualTo(body(first));
        assertThat(reopened.headers().firstValue("set-cookie")).isEmpty();
    }

    @Test void signedOutNicknameSessionCannotBeReused() throws Exception {
        var opened = post("/api/sessions/anonymous", Map.of("nickname", "复盘用户"), "");
        String cookie = opened.headers().firstValue("Set-Cookie").orElseThrow().split(";", 2)[0];
        String previous = body(opened).path("id").asText();
        var logout = post("/api/sessions/logout", Map.of(), cookie);
        assertThat(logout.statusCode()).isEqualTo(204);
        assertThat(logout.headers().firstValue("Set-Cookie").orElseThrow()).contains("Max-Age=0", "HttpOnly");
        assertThat(get("/api/me", cookie).statusCode()).isEqualTo(401);
        assertThat(get("/api/practice/reports", cookie).statusCode()).isEqualTo(401);
        assertThat(post("/api/sessions/logout", Map.of(), cookie).statusCode()).isEqualTo(204);
        var reopened = post("/api/sessions/anonymous", Map.of("nickname", "复盘用户"), cookie);
        assertThat(body(reopened).path("id").asText()).isNotEqualTo(previous);
    }

    @Test void nicknameLoginPreservesTheCookieIdentityAndAllowsSharedNicknames() throws Exception {
        String endpoint = "/api/sessions/anonymous";
        var guest = post(endpoint, Map.of(), "");
        String cookie = guest.headers().firstValue("set-cookie").orElseThrow().split(";", 2)[0];
        assertThat(body(guest).path("named").isBoolean()).isTrue();
        assertThat(body(guest).path("named").asBoolean()).isFalse();
        for (Object nickname : new Object[]{"　 ", "字".repeat(21), "小\0禾", 123}) {
            assertThat(post(endpoint, Map.of("nickname", nickname), cookie).statusCode()).isEqualTo(400);
        }
        var named = post(endpoint, Map.of("nickname", "  访客  "), cookie);
        assertThat(named.statusCode()).isEqualTo(200);
        assertThat(named.headers().firstValue("set-cookie").orElseThrow()).startsWith(cookie + ";").contains("HttpOnly");
        assertThat(body(named).get("id")).isEqualTo(body(guest).get("id"));
        assertThat(Instant.parse(body(named).get("expiresAt").asText())).isAfter(Instant.now().plus(Duration.ofDays(29)));
        assertThat(body(named).path("nickname").asText()).isEqualTo("访客");
        assertThat(body(named).path("named").asBoolean()).isTrue();
        assertThat(body(get("/api/me", cookie))).isEqualTo(body(named));
        assertThat(body(post(endpoint, Map.of("nickname", "访客"), cookie))).isEqualTo(body(named));
        var other = body(post(endpoint, Map.of("nickname", "访客"), ""));
        assertThat(other.path("named").asBoolean()).isTrue();
        assertThat(other.get("id")).isNotEqualTo(body(named).get("id"));
    }

    @Test void concurrentClaimsOfOneInviteDoNotConsumeItTwice() throws Exception {
        String host = session();
        String guestA = session();
        String guestB = session();
        var request = Map.of("mode", "sync", "createKey", UUID.randomUUID());
        var created = body(post("/api/rooms", request, host));
        var retried = body(post("/api/rooms", request, host));
        String id = created.at("/state/id").asText();
        assertThat(retried.at("/state/id").asText()).isEqualTo(id);
        var invite = post("/api/rooms/" + id + "/invitations",
                Map.of("role", "listener", "minutes", 60, "maxUses", 1), host);
        assertThat(invite.statusCode()).isEqualTo(201);
        var join = Map.of("token", body(invite).get("token").asText());
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(() -> post("/api/rooms/join", join, guestA));
            var b = executor.submit(() -> post("/api/rooms/join", join, guestB));
            assertThat(new Integer[]{a.get().statusCode(), b.get().statusCode()}).containsExactlyInAnyOrder(200, 410);
        }
        assertThat(database.queryForObject("SELECT COUNT(*) FROM room_members WHERE room_id = ? AND role = 'listener'",
                Integer.class, id)).isEqualTo(1);
    }

    @Test void anotherRoundInTheSameRoomResetsReadinessAndRecordingClock() throws Exception {
        String host = session();
        String guest = session();
        var created = body(post("/api/rooms", Map.of("mode", "sync", "createKey", UUID.randomUUID()), host));
        String room = "/api/rooms/" + created.at("/state/id").asText();
        assertThat(post("/api/rooms/join", Map.of("token", created.get("inviteToken").asText()), guest).statusCode()).isEqualTo(200);
        post(room + "/ready", Map.of("ready", true), host);
        post(room + "/ready", Map.of("ready", true), guest);
        var first = body(post(room + "/start", Map.of(), host));
        String round = first.get("roundId").asText();
        String task = "/api/rounds/" + round + "/task";
        var command = Map.of("expectedVersion", first.get("roundVersion").asLong(), "focus", "关键条件");
        assertThat(post(task, command, guest).statusCode()).isEqualTo(403);
        Instant before = Instant.now();
        var recording = post(task, command, host);
        assertThat(recording.statusCode()).isEqualTo(200);
        var recordingState = body(recording);
        assertThat(recordingState.get("stage").asText()).isEqualTo("SPEAKER_RECORDING");
        assertThat(Instant.parse(recordingState.get("deadlineAt").asText())).isBetween(before.plusSeconds(29), Instant.now().plusSeconds(31));
        assertThat(post(task, command, host).statusCode()).isEqualTo(409);

        // Media and review are separate slices. Simulate arrival at the final advice step.
        database.update("UPDATE rounds SET stage = 'ADVICE', deadline_at = NULL, version = version + 1 WHERE id = ?", round);
        var nextCommand = Map.of("roundId", round, "expectedVersion", recordingState.get("version").asLong() + 1);
        var prepared = post(room + "/next-round", nextCommand, host);
        assertThat(prepared.statusCode()).isEqualTo(200);
        assertThat(body(prepared).get("status").asText()).isEqualTo("WAITING");
        assertThat(body(prepared).at("/you/ready").asBoolean()).isFalse();
        assertThat(body(prepared).at("/you/role").asText()).isEqualTo("listener");
        assertThat(body(prepared).at("/reportRole").asText()).isEqualTo("speaker");
        assertThat(post(room + "/start", Map.of(), host).statusCode()).isEqualTo(403);
        assertThat(post(room + "/next-round", nextCommand, host).statusCode()).isEqualTo(200);
        var swap = Map.of("expectedVersion", body(prepared).get("version").asLong());
        assertThat(post(room + "/swap-seats", swap, guest).statusCode()).isEqualTo(403);
        assertThat(body(prepared).at("/you/owner").asBoolean()).isTrue();
        assertThat(post(room + "/swap-seats", swap, host).statusCode()).isEqualTo(409);
        post(room + "/ready", Map.of("ready", true), host);
        post(room + "/ready", Map.of("ready", true), guest);
        assertThat(post(room + "/start", Map.of(), host).statusCode()).isEqualTo(403);
        var second = body(post(room + "/start", Map.of(), guest));
        assertThat(second.get("roundId").asText()).isNotBlank().isNotEqualTo(round);
        assertThat(second.get("deadlineAt").isNull()).isTrue();
        assertThat(post(room + "/next-round", nextCommand, guest).statusCode()).isEqualTo(409);
        assertThat(post(task, command, host).statusCode()).isEqualTo(409);
        assertThat(post(room + "/leave", Map.of(), host).statusCode()).isEqualTo(200);
        assertThat(database.queryForObject("SELECT stage FROM rounds WHERE id = ?", String.class,
                second.get("roundId").asText())).isEqualTo("CANCELLED");
    }

    @Test void archivedParticipantsReplayDirectlyWithoutRejoiningAndConcurrentRequestsShareOneRound() throws Exception {
        for (String mode : List.of("sync", "async", "solo")) {
            String host = session(), guest = "solo".equals(mode) ? host : session(), outsider = session();
            var created = body(post("/api/rooms", Map.of("mode", mode, "createKey", UUID.randomUUID(),
                    "visibility", "private", "topic", "续练任务", "durationSeconds", 60, "retellStyle", "keywords"), host));
            String id = created.at("/state/id").asText(), room = "/api/rooms/" + id;
            if (!"solo".equals(mode)) {
                assertThat(post("/api/rooms/join", Map.of("token", created.get("inviteToken").asText()), guest).statusCode()).isEqualTo(200);
            }
            post(room + "/ready", Map.of("ready", true), host);
            if ("sync".equals(mode)) post(room + "/ready", Map.of("ready", true), guest);
            var first = body(post(room + "/start", Map.of(), host));
            String firstId = first.get("roundId").asText();
            if ("async".equals(mode)) {
                database.update("UPDATE rounds SET stage = 'ASYNC_PENDING' WHERE id = ?", firstId);
                assertThat(post("/api/rounds/" + firstId + "/open-message",
                        Map.of("expectedVersion", first.get("roundVersion").asLong()), guest).statusCode()).isEqualTo(200);
            }
            database.update("UPDATE rounds SET stage = 'ADVICE', deadline_at = NULL WHERE id = ?", firstId);
            var beforeArchive = body(get(room, host));
            assertThat(post(room + "/replay", Map.of("roundId", firstId,
                    "expectedVersion", beforeArchive.get("roundVersion").asLong()), host).statusCode()).isEqualTo(409);
            var archived = body(post(room + "/next-round", Map.of("roundId", firstId,
                    "expectedVersion", beforeArchive.get("roundVersion").asLong()), host));
            var replay = Map.of("roundId", firstId, "expectedVersion", archived.get("roundVersion").asLong());
            assertThat(post(room + "/replay", replay, outsider).statusCode()).isEqualTo(403);
            assertThat(post(room + "/replay", Map.of("roundId", firstId,
                    "expectedVersion", archived.get("roundVersion").asLong() - 1), host).statusCode()).isEqualTo(409);
            JsonNode second;
            try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
                var a = executor.submit(() -> post(room + "/replay", replay, guest));
                var b = executor.submit(() -> post(room + "/replay", replay, host));
                var firstResponse = a.get();
                var secondResponse = b.get();
                assertThat(firstResponse.statusCode()).isEqualTo(200);
                assertThat(secondResponse.statusCode()).isEqualTo(200);
                second = body(firstResponse);
                assertThat(body(secondResponse).get("roundId")).isEqualTo(second.get("roundId"));
            }
            assertThat(second.get("roundId").asText()).isNotEqualTo(firstId);
            assertThat(second.get("stage").asText()).isEqualTo("TASK");
            assertThat(second.get("status").asText()).isEqualTo("ACTIVE");
            assertThat(second.get("deadlineAt").isNull()).isTrue();
            assertThat(second.get("topic").asText()).isEqualTo("续练任务");
            assertThat(second.get("durationSeconds").asInt()).isEqualTo(60);
            assertThat(second.get("retellStyle").asText()).isEqualTo("keywords");
            assertThat(second.get("visibility").asText()).isEqualTo("private");
            assertThat(second.get("members").size()).isEqualTo("solo".equals(mode) ? 1 : 2);
            assertThat(body(get(room, host)).get("roundId")).isEqualTo(second.get("roundId"));
            assertThat(body(get(room, guest)).get("roundId")).isEqualTo(second.get("roundId"));
            assertThat(database.queryForObject("SELECT COUNT(*) FROM rounds WHERE room_id = ?", Integer.class, id)).isEqualTo(2);
            assertThat(database.queryForObject("SELECT stage FROM rounds WHERE id = ?", String.class, firstId)).isEqualTo("ARCHIVED");
            assertThat(post(room + "/replay", replay, guest).statusCode()).isEqualTo(200);
            post(room + "/leave", Map.of(), host);
        }
    }

    @Test void recordingMayBeRestartedAndTheSweeperRespectsTheUploadGracePeriod() throws Exception {
        String host = session();
        String guest = session();
        var created = body(post("/api/rooms", Map.of("mode", "sync", "createKey", UUID.randomUUID()), host));
        String id = created.at("/state/id").asText();
        String room = "/api/rooms/" + id;
        assertThat(post("/api/rooms/join", Map.of("token", created.get("inviteToken").asText()), guest).statusCode()).isEqualTo(200);
        post(room + "/ready", Map.of("ready", true), host);
        post(room + "/ready", Map.of("ready", true), guest);
        var started = body(post(room + "/start", Map.of(), host));
        String round = started.get("roundId").asText();
        String path = "/api/rounds/" + round;
        var recorded = body(post(path + "/task", Map.of("expectedVersion", 1, "focus", "重点"), host));
        long version = recorded.get("version").asLong();
        database.update("UPDATE rounds SET deadline_at = TIMESTAMPADD(SECOND, -10, CURRENT_TIMESTAMP(6)) WHERE id = ?", round);
        expiry.sweep();
        assertThat(database.queryForObject("SELECT stage FROM rounds WHERE id = ?", String.class, round)).isEqualTo("SPEAKER_RECORDING");
        var command = Map.of("expectedVersion", version, "kind", "speaker");
        assertThat(post(path + "/restart-recording", command, guest).statusCode()).isEqualTo(403);
        var restart = post(path + "/restart-recording", command, host);
        assertThat(restart.statusCode()).isEqualTo(200);
        var restarted = body(restart);
        assertThat(restarted.get("version").asLong()).isEqualTo(version + 1);
        assertThat(Instant.parse(restarted.get("deadlineAt").asText())).isAfter(Instant.now().plusSeconds(25));
        assertThat(post(path + "/restart-recording", command, host).statusCode()).isEqualTo(409);
        assertThat(database.queryForObject("SELECT focus FROM rounds WHERE id = ?", String.class, round)).isEqualTo("重点");

        database.update("UPDATE rounds SET deadline_at = TIMESTAMPADD(SECOND, -40, CURRENT_TIMESTAMP(6)) WHERE id = ?", round);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = executor.submit(expiry::sweep);
            var b = executor.submit(expiry::sweep);
            a.get();
            b.get();
        }
        assertThat(database.queryForObject("SELECT stage FROM rounds WHERE id = ?", String.class, round)).isEqualTo("CANCELLED");
        assertThat(database.queryForObject("SELECT version FROM rounds WHERE id = ?", Long.class, round)).isEqualTo(version + 2);
        assertThat(database.queryForObject("SELECT status FROM rooms WHERE id = ?", String.class, id)).isEqualTo("WAITING");
        assertThat(post(room + "/start", Map.of(), host).statusCode()).isEqualTo(409);
    }

    @Test void signedUploadSurvivesRetriesAndStagingOverwrite() throws Exception {
        var fixture = recordingRoom();
        byte[] original = sampleWave((short) 100);
        byte[] replacement = sampleWave((short) 200);
        String route = fixture.path() + "/uploads";
        String key = UUID.randomUUID().toString();
        var request = Map.of("kind", "speaker", "mimeType", "audio/wav", "byteSize", original.length, "idempotencyKey", key);
        assertThat(post(route, request, fixture.listener()).statusCode()).isEqualTo(403);
        var response = post(route, request, fixture.speaker());
        assertThat(response.statusCode()).isEqualTo(200);
        var requested = body(response);
        String id = requested.get("audioId").asText();
        assertThat(body(post(route, request, fixture.speaker())).get("audioId").asText()).isEqualTo(id);
        assertThat(post(route, Map.of("kind", "speaker", "mimeType", "audio/wav", "byteSize", original.length + 1,
                "idempotencyKey", key), fixture.speaker()).statusCode()).isEqualTo(409);
        String putUrl = requested.get("uploadUrl").asText();
        String confirm = route + "/" + id + "/commit";
        var commit = Map.of("expectedVersion", fixture.version(), "transcribe", true);
        assertThat(post(confirm, commit, fixture.listener()).statusCode()).isEqualTo(403);
        assertThat(post(confirm, commit, fixture.speaker()).statusCode()).isEqualTo(409);
        assertThat(putAudio(putUrl, "audio/wav", new byte[original.length])).isBetween(200, 299);
        var badAudio = post(confirm, commit, fixture.speaker());
        assertThat(badAudio.statusCode()).isEqualTo(400);
        assertThat(body(badAudio).get("error").asText()).isEqualTo("UNSUPPORTED_AUDIO");
        assertThat(putAudio(putUrl, "audio/wav", original)).isBetween(200, 299);
        var second = body(post(route, Map.of("kind", "speaker", "mimeType", "audio/wav", "byteSize", original.length,
                "idempotencyKey", UUID.randomUUID()), fixture.speaker()));
        String secondId = second.get("audioId").asText();
        assertThat(putAudio(second.get("uploadUrl").asText(), "audio/wav", original)).isBetween(200, 299);

        String winner;
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = threads.submit(() -> post(confirm, commit, fixture.speaker()));
            var other = threads.submit(() -> post(route + "/" + secondId + "/commit", commit, fixture.speaker()));
            assertThat(first.get().statusCode()).isEqualTo(200);
            assertThat(other.get().statusCode()).isEqualTo(200);
            winner = body(first.get()).get("audioId").asText();
            assertThat(body(other.get()).get("audioId").asText()).isEqualTo(winner);
            assertThat(body(first.get()).at("/round/stage").asText()).isEqualTo("KEYPOINT_CONFIRM");
        }
        assertThat(putAudio(putUrl, "audio/wav", replacement)).isBetween(200, 299);
        assertThat(putAudio(second.get("uploadUrl").asText(), "audio/wav", replacement)).isBetween(200, 299);
        String access = fixture.path() + "/audio/" + winner + "/access";
        assertThat(get(access, fixture.listener()).statusCode()).isEqualTo(403);
        assertThat(get(access, session()).statusCode()).isEqualTo(403);
        var allowed = get(access, fixture.speaker());
        assertThat(allowed.statusCode()).isEqualTo(200);
        assertThat(allowed.headers().firstValue("cache-control")).contains("no-store");
        var recordedAudio = HTTP.send(HttpRequest.newBuilder(URI.create(body(allowed).get("url").asText()))
                .timeout(Duration.ofSeconds(10)).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(recordedAudio.statusCode()).isEqualTo(200);
        assertThat(recordedAudio.body()).isEqualTo(original);
        assertThat(body(get(fixture.room(), fixture.speaker())).get("speakerAudioId").asText()).isEqualTo(winner);
        assertThat(database.queryForObject("SELECT COUNT(*) FROM audio_assets WHERE round_id = ? AND object_key IS NOT NULL",
                Integer.class, fixture.roundId())).isEqualTo(1);
        database.update("UPDATE rounds SET stage = 'LISTENER_RETELL', deadline_at = NULL WHERE id = ?", fixture.roundId());
        assertThat(get(access, fixture.listener()).statusCode()).isEqualTo(200);
    }

    @Test void listenerUploadRequiresConsentAndOldSpeakerDraftIsRejectedAfterRestart() throws Exception {
        var fixture = recordingRoom();
        byte[] audio = sampleWave((short) 100);
        String route = fixture.path() + "/uploads";
        var draft = body(post(route, Map.of("kind", "speaker", "mimeType", "audio/wav", "byteSize", audio.length,
                "idempotencyKey", UUID.randomUUID()), fixture.speaker()));
        assertThat(putAudio(draft.get("uploadUrl").asText(), "audio/wav", audio)).isBetween(200, 299);
        assertThat(post(fixture.path() + "/restart-recording", Map.of("expectedVersion", fixture.version(), "kind", "speaker"),
                fixture.speaker()).statusCode()).isEqualTo(200);
        var stale = post(route + "/" + draft.get("audioId").asText() + "/commit", Map.of("expectedVersion", fixture.version()), fixture.speaker());
        assertThat(stale.statusCode()).isEqualTo(409);
        assertThat(body(stale).get("error").asText()).isEqualTo("STALE_AUDIO");

        // Points confirmation is a later slice. Establish the state at its boundary.
        database.update("UPDATE rounds SET stage = 'LISTENER_RETELL', deadline_at = NULL, version = version + 1 WHERE id = ?",
                fixture.roundId());
        var listenerUpload = Map.of("kind", "listener", "mimeType", "audio/wav", "byteSize", audio.length,
                "idempotencyKey", UUID.randomUUID());
        assertThat(body(post(route, listenerUpload, fixture.listener())).get("error").asText())
                .isEqualTo("RECORDING_WINDOW_CLOSED");
        var listenerStart = post(fixture.path() + "/restart-recording",
                Map.of("expectedVersion", fixture.version() + 2, "kind", "listener"), fixture.listener());
        assertThat(listenerStart.statusCode()).isEqualTo(200);
        var recording = body(listenerStart);
        assertThat(recording.get("stage").asText()).isEqualTo("LISTENER_RETELL");
        assertThat(Instant.parse(recording.get("deadlineAt").asText())).isAfter(Instant.now().plusSeconds(25));
        long version = recording.get("version").asLong();
        var requested = post(route, listenerUpload, fixture.listener());
        assertThat(requested.statusCode()).isEqualTo(200);
        var listener = body(requested);
        assertThat(putAudio(listener.get("uploadUrl").asText(), "audio/wav", audio)).isBetween(200, 299);
        String confirm = route + "/" + listener.get("audioId").asText() + "/commit";
        assertThat(body(post(confirm, Map.of("expectedVersion", version), fixture.listener())).get("error").asText())
                .isEqualTo("CONSENT_REQUIRED");
        var result = post(confirm, Map.of("expectedVersion", version, "consentToTranscribe", true), fixture.listener());
        assertThat(result.statusCode()).isEqualTo(200);
        assertThat(body(result).at("/round/stage").asText()).isEqualTo("COMPARING");
    }

    @Test void committedRecordingsAreTranscribedAndConfirmedPointsOpenListenerSeat() throws Exception {
        var fixture = recordingRoom();
        String path = fixture.path();
        var speaker = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true);
        String speakerId = speaker.get("audioId").asText();
        assertThat(database.queryForObject("SELECT COUNT(*) FROM transcription_jobs WHERE audio_id = ?", Integer.class,
                speakerId)).isEqualTo(1);
        var forbidden = get(path + "/speaker-transcript", fixture.listener());
        assertThat(forbidden.statusCode()).isEqualTo(403);
        var ready = awaitTranscript(path + "/speaker-transcript", fixture.speaker());
        assertThat(ready.get("text").asText()).contains("演示转写");
        byte[] sealed = database.queryForObject("SELECT result_ciphertext FROM transcription_jobs WHERE audio_id = ?",
                byte[].class, speakerId);
        assertThat(sealed).isNotNull();
        assertThat(new String(sealed, StandardCharsets.UTF_8)).doesNotContain("演示转写");

        long version = speaker.at("/round/version").asLong();
        var points = Map.of("expectedVersion", version, "points", java.util.List.of(
                Map.of("category", "需求", "text", "周六先看望家人，再决定是否聚餐")));
        assertThat(post(path + "/points/confirm", points, fixture.listener()).statusCode()).isEqualTo(403);
        var confirmed = post(path + "/points/confirm", points, fixture.speaker());
        assertThat(confirmed.statusCode()).isEqualTo(200);
        assertThat(body(confirmed).at("/round/stage").asText()).isEqualTo("LISTENER_RETELL");
        assertThat(body(confirmed).at("/round/deadlineAt").isNull()).isTrue();
        String engagementPath = path + "/listener-engagement";
        String visitId = UUID.randomUUID().toString();
        var engagement = Map.of("visitId", visitId, "playbackMs", 1700, "recordingAttempts", 2, "dwellMs", 4100);
        assertThat(post(engagementPath, engagement, fixture.speaker()).statusCode()).isEqualTo(403);
        assertThat(post(engagementPath, engagement, session()).statusCode()).isEqualTo(403);
        assertThat(post(engagementPath, engagement, fixture.listener()).statusCode()).isEqualTo(204);
        assertThat(post(engagementPath, Map.of("visitId", visitId, "playbackMs", 10, "recordingAttempts", 1, "dwellMs", 50),
                fixture.listener()).statusCode()).isEqualTo(204);
        assertThat(database.queryForMap("""
                SELECT playback_ms, recording_attempts, dwell_ms FROM listener_engagement
                WHERE round_id = ? AND visit_id = ?
                """, fixture.roundId(), visitId)).containsEntry("playback_ms", 1700)
                .containsEntry("recording_attempts", 2).containsEntry("dwell_ms", 4100);
        assertThat(get(engagementPath, fixture.listener()).statusCode()).isEqualTo(405);
        assertThat(body(post(path + "/points/confirm", points, fixture.speaker())).at("/points/0/id"))
                .isEqualTo(body(confirmed).at("/points/0/id"));
        assertThat(post(path + "/points/confirm", Map.of("expectedVersion", version, "points", java.util.List.of(
                Map.of("category", "事情", "text", "不在允许的分类中"))), fixture.speaker()).statusCode()).isEqualTo(400);
        assertThat(get(path + "/points", fixture.listener()).statusCode()).isEqualTo(403);
        assertThat(get(path + "/audio/" + speakerId + "/access", fixture.listener()).statusCode()).isEqualTo(200);
        assertThat(post(path + "/listening-aid", Map.of("kind", "replay"), fixture.listener()).statusCode()).isEqualTo(200);
        var begun = body(post(path + "/restart-recording", Map.of("expectedVersion", version + 1, "kind", "listener"),
                fixture.listener()));
        var listener = uploadForProcessing(fixture, "listener", fixture.listener(), begun.get("version").asLong(), true);
        String listenerId = listener.get("audioId").asText();
        assertThat(listener.at("/round/stage").asText()).isEqualTo("COMPARING");
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(10)).until(() -> {
            worker.runOne();
            return "DONE".equals(database.queryForObject("SELECT status FROM transcription_jobs WHERE audio_id = ?", String.class, listenerId));
        });
        comparisonWorker.sweep();
        assertThat(get(path + "/comparison", fixture.speaker()).statusCode()).isEqualTo(200);
        var comparison = body(get(path + "/comparison", fixture.speaker()));
        assertThat(comparison.at("/total").asInt()).isEqualTo(1);
        assertThat(comparison.at("/complete").asInt()).isZero();
        assertThat(comparison.at("/issues/0/speakerQuote").asText()).contains("先看望家人");
        assertThat(comparison.at("/issues/0/listenerQuote").asText()).contains("讨论聚餐安排");
        String issue = comparison.at("/issues/0/id").asText();
        long reviewVersion = listener.at("/round/version").asLong() + 1;
        assertThat(comparison.at("/version").asLong()).isEqualTo(reviewVersion);
        var label = Map.of("expectedVersion", reviewVersion, "labels", java.util.List.of(
                Map.of("issueId", issue, "tag", "理解偏了", "resolution", "misunderstanding")));
        String review = path + "/review/";
        assertThat(get(path + "/comparison", session()).statusCode()).isEqualTo(403);
        assertThat(post(review + "label", label, fixture.listener()).statusCode()).isEqualTo(403);
        assertThat(body(post(review + "label", label, fixture.speaker())).path("error").asText()).isEqualTo("WHOLE_ROUND_REQUIRED");
        // Simulate a comparison persisted before the whole-round workflow was introduced.
        String scope = "comparison:" + fixture.roundId();
        var stored = comparisonMapper.load(fixture.roundId());
        var previousReview = (com.fasterxml.jackson.databind.node.ObjectNode) JSON.readTree(textVault.open(scope, stored.ciphertext()));
        previousReview.remove(List.of("wholeRoundRequired", "wholeRoundFeedback"));
        comparisonMapper.save(fixture.roundId(), textVault.seal(scope, JSON.writeValueAsString(previousReview)));
        assertThat(post(review + "label", label, fixture.speaker()).statusCode()).isEqualTo(200);
        assertThat(post(review + "submit", Map.of("expectedVersion", reviewVersion + 1),
                fixture.speaker()).statusCode()).isEqualTo(409);
        assertThat(post(review + "confirm", Map.of("expectedVersion", ++reviewVersion, "issueId", issue),
                fixture.speaker()).statusCode()).isEqualTo(200);
        ++reviewVersion;
        assertThat(post(review + "confirm", Map.of("expectedVersion", reviewVersion - 1, "issueId", issue),
                fixture.listener()).statusCode()).isEqualTo(409);
        assertThat(post(review + "clarify", Map.of("expectedVersion", reviewVersion, "issueId", issue,
                "note", "没有说清聚餐的前提"), fixture.listener()).statusCode()).isEqualTo(200);
        var clarified = body(get(path + "/comparison", fixture.speaker()));
        assertThat(clarified.at("/version").asLong()).isEqualTo(reviewVersion + 1);
        assertThat(clarified.at("/issues/0/speakerConfirmed").asBoolean()).isFalse();
        assertThat(clarified.at("/issues/0/listenerNote").asText()).isEqualTo("没有说清聚餐的前提");
        assertThat(post(review + "clarify", Map.of("expectedVersion", ++reviewVersion, "issueId", issue,
                "note", "仍想核对原话"), fixture.listener()).statusCode()).isEqualTo(200);
        assertThat(body(get(path + "/comparison", fixture.speaker())).at("/issues/0/listenerNotes").size()).isEqualTo(2);
        assertThat(post(review + "confirm", Map.of("expectedVersion", ++reviewVersion, "issueId", issue),
                fixture.speaker()).statusCode()).isEqualTo(200);
        ++reviewVersion;
        assertThat(post(review + "submit", Map.of("expectedVersion", reviewVersion),
                fixture.listener()).statusCode()).isEqualTo(403);
        assertThat(post(review + "submit", Map.of("expectedVersion", reviewVersion),
                fixture.speaker()).statusCode()).isEqualTo(200);
        var archived = post(fixture.room() + "/next-round",
                Map.of("roundId", fixture.roundId(), "expectedVersion", ++reviewVersion), fixture.speaker());
        assertThat(archived.statusCode()).isEqualTo(200);
        var report = body(get(path + "/comparison", fixture.listener()));
        assertThat(report.at("/report/listenerAudioId").asText()).isEqualTo(listenerId);
        assertThat(report.at("/issues/0/listenerConfirmed").asBoolean()).isFalse();
        assertThat(report.at("/excluded").asInt()).isEqualTo(1);
        assertThat(report.at("/total").asInt()).isZero();
        assertThat(database.queryForObject("SELECT COUNT(*) FROM round_comparisons WHERE round_id = ?",
                Integer.class, fixture.roundId())).isEqualTo(1);
    }

    @Test void emptyKeyPointsAllowRetellingAndReviewWithoutScores() throws Exception {
        var fixture = recordingRoom();
        var speaker = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true);
        String path = fixture.path();
        long version = speaker.at("/round/version").asLong();
        var request = Map.of("expectedVersion", version, "points", List.of());
        var confirmed = post(path + "/points/confirm", request, fixture.speaker());
        assertThat(confirmed.statusCode()).isEqualTo(200);
        assertThat(body(confirmed).at("/round/stage").asText()).isEqualTo("LISTENER_RETELL");
        assertThat(body(confirmed).at("/points").size()).isZero();
        assertThat(body(post(path + "/points/confirm", request, fixture.speaker()))).isEqualTo(body(confirmed));

        var begun = body(post(path + "/restart-recording", Map.of("expectedVersion", version + 1, "kind", "listener"),
                fixture.listener()));
        uploadForProcessing(fixture, "listener", fixture.listener(), begun.get("version").asLong(), true);
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(10)).untilAsserted(() -> {
            worker.runOne();
            comparisonWorker.sweep();
            var response = get(path + "/comparison", fixture.speaker());
            assertThat(response.statusCode()).isEqualTo(200);
            var review = body(response);
            assertThat(review.path("total").asInt()).isZero();
            assertThat(review.path("provider").asText()).isEqualTo("no_points");
        });
        var reviewed = body(get(fixture.room(), fixture.speaker()));
        var opened = body(post(path + "/review/open-round-review",
                Map.of("expectedVersion", reviewed.path("roundVersion").asLong()), fixture.speaker()));
        var clarification = Map.of("expectedVersion", opened.path("version").asLong(), "note", "",
                "listenerSelfTags", List.of("我有点紧张"));
        assertThat(post(path + "/review/round-clarification", clarification, fixture.speaker()).statusCode()).isEqualTo(403);
        var saved = body(post(path + "/review/round-clarification", clarification, fixture.listener()));
        assertThat(saved.path("version")).isEqualTo(opened.path("version"));
        var advice = body(post(path + "/review/round-labels", Map.of("expectedVersion", opened.path("version").asLong(),
                "retellTags", List.of(), "expressionTags", List.of("我记不清")), fixture.speaker()));
        assertThat(advice.path("stage").asText()).isEqualTo("ADVICE");
        var feedback = body(get(path + "/comparison", fixture.listener())).path("wholeRoundFeedback");
        assertThat(feedback.at("/listenerSelfTags/0").asText()).isEqualTo("我有点紧张");
        assertThat(feedback.path("expressionTags").size()).isZero();
        var archived = post(fixture.room() + "/next-round", Map.of("roundId", fixture.roundId(),
                "expectedVersion", advice.path("version").asLong()), fixture.speaker());
        assertThat(archived.statusCode()).isEqualTo(200);
        assertThat(body(archived).path("stage").asText()).isEqualTo("ARCHIVED");
    }

    @Test void expiredComparisonReturnsRoomToWaitingWithoutProducingAReport() throws Exception {
        var fixture = recordingRoom();
        var speaker = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true);
        String path = fixture.path();
        long version = speaker.at("/round/version").asLong();
        assertThat(post(path + "/points/confirm", Map.of("expectedVersion", version, "points", java.util.List.of(
                Map.of("category", "重点", "text", "周六先看望家人"))), fixture.speaker()).statusCode()).isEqualTo(200);
        var begun = body(post(path + "/restart-recording", Map.of("expectedVersion", version + 1, "kind", "listener"),
                fixture.listener()));
        var listener = uploadForProcessing(fixture, "listener", fixture.listener(), begun.get("version").asLong(), true);
        assertThat(get(path + "/comparison", fixture.speaker()).statusCode()).isEqualTo(409);
        String listenerId = listener.get("audioId").asText();
        makeJobDue(listenerId);
        var late = queue.claim("mock");
        assertThat(late.audioId()).isEqualTo(listenerId);
        database.update("UPDATE rounds SET deadline_at = TIMESTAMPADD(SECOND, -1, CURRENT_TIMESTAMP(6)) WHERE id = ?",
                fixture.roundId());
        assertThat(queue.startProvider(late)).isFalse();
        assertThat(queue.complete(late, "到期后返回的复述转写")).isFalse();
        comparisonWorker.sweep();
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(8)).untilAsserted(() -> {
            var snapshot = body(get(fixture.room(), fixture.speaker()));
            assertThat(snapshot.get("status").asText()).isEqualTo("WAITING");
            assertThat(snapshot.get("terminalReason").asText()).isEqualTo("COMPARISON_FAILED");
            assertThat(snapshot.get("deadlineAt").isNull()).isTrue();
            assertThat(snapshot.at("/you/ready").asBoolean()).isFalse();
        });
        assertThat(database.queryForObject("SELECT COUNT(*) FROM round_comparisons WHERE round_id = ?",
                Integer.class, fixture.roundId())).isZero();
        assertThat(database.queryForObject("SELECT COUNT(*) FROM transcription_jobs WHERE round_id = ? AND status = 'CANCELLED'",
                Integer.class, fixture.roundId())).isEqualTo(2);
    }

    @Test void comparisonLeaseFencesLateWorkersAndWritesIndependentTotals() throws Exception {
        var fixture = readyForSemanticComparison();
        var candidate = comparisonMapper.due(ComparisonService.PROVIDER_BUDGET_SECONDS).stream().filter(round -> round.id().equals(fixture.roundId()))
                .findFirst().orElseThrow();
        var stale = comparisonService.prepare(candidate, true, true);
        assertThat(stale).isNotNull();
        assertThat(comparisonService.prepare(candidate, true, true)).isNull();
        database.update("UPDATE rounds SET comparison_available_at = TIMESTAMPADD(SECOND, -1, CURRENT_TIMESTAMP(6)) WHERE id = ?",
                fixture.roundId());
        var current = comparisonService.prepare(candidate, true, true);
        assertThat(current).isNotNull();
        assertThat(current.token()).isNotEqualTo(stale.token());
        String id = current.points().getFirst().id();
        var judgment = Map.of(id, new ArkComparison.Judgment(false, true, "周六和家人见面", "理解不到位", null));
        comparisonService.finish(stale, judgment);
        assertThat(get(fixture.path() + "/comparison", fixture.speaker()).statusCode()).isEqualTo(409);
        comparisonService.finish(current, judgment);
        var saved = body(get(fixture.path() + "/comparison", fixture.speaker()));
        assertThat(saved.get("provider").asText()).isEqualTo("ark_partial");
        assertThat(saved.get("total").asInt()).isEqualTo(2);
        assertThat(saved.get("complete").asInt()).isZero();
        assertThat(saved.get("accurate").asInt()).isEqualTo(1);
        assertThat(saved.at("/issues/0/listenerQuote").asText()).isEqualTo("周六和家人见面");
    }

    @Test void twoTransientArkFailuresFallBackAndLeaveReviewAvailable() throws Exception {
        var fixture = readyForSemanticComparison();
        var calls = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/compare", exchange -> {
            calls.incrementAndGet();
            replyAsr(exchange, 503, "unavailable", "{}");
        });
        server.start();
        try {
            var ark = new ArkComparison(HTTP, JSON, URI.create("http://127.0.0.1:"
                    + server.getAddress().getPort() + "/compare"), "test-only", "fake-ep", Duration.ofSeconds(2));
            var semantic = new ComparisonWorker(comparisonMapper, comparisonService, Optional.of(ark), Runnable::run);
            semantic.sweep();
            assertThat(calls).hasValue(1);
            assertThat(get(fixture.path() + "/comparison", fixture.speaker()).statusCode()).isEqualTo(409);
            database.update("UPDATE rounds SET comparison_available_at = TIMESTAMPADD(SECOND, -1, CURRENT_TIMESTAMP(6)) WHERE id = ?",
                    fixture.roundId());
            semantic.sweep();
            semantic.sweep();
            assertThat(calls).hasValue(2);
            var saved = body(get(fixture.path() + "/comparison", fixture.speaker()));
            assertThat(saved.get("provider").asText()).isEqualTo("rules_fallback");
            assertThat(saved.at("/issues/0/listenerQuote").asText()).contains("周六和家人见面");
            var snapshot = body(get(fixture.room(), fixture.speaker()));
            assertThat(snapshot.get("stage").asText()).isEqualTo("SPEAKER_LABELING");
        } finally {
            server.stop(0);
        }
    }

    @Test void elapsedComparisonFallsBackEvenIfItsProviderLeaseStillExists() throws Exception {
        var fixture = readyForSemanticComparison();
        var candidate = comparisonMapper.due(ComparisonService.PROVIDER_BUDGET_SECONDS).stream()
                .filter(round -> round.id().equals(fixture.roundId())).findFirst().orElseThrow();
        var inFlight = comparisonService.prepare(candidate, true, true);
        assertThat(inFlight).isNotNull();
        database.update("UPDATE rounds SET deadline_at = TIMESTAMPADD(SECOND, -1, CURRENT_TIMESTAMP(6)) WHERE id = ?",
                fixture.roundId());
        assertThat(comparisonMapper.due(ComparisonService.PROVIDER_BUDGET_SECONDS)).contains(candidate);
        assertThat(comparisonService.prepare(candidate, true, false)).isNull();
        String id = inFlight.points().getFirst().id();
        comparisonService.finish(inFlight, Map.of(id,
                new ArkComparison.Judgment(true, true, "周六和家人见面", null, null)));
        var saved = body(get(fixture.path() + "/comparison", fixture.speaker()));
        assertThat(saved.get("provider").asText()).isEqualTo("rules_fallback");
        assertThat(saved.get("complete").asInt()).isZero();
    }

    @Test void healthyProviderPublishesAllGroundedPointsAndFullTranscripts() throws Exception {
        var fixture = readyForSemanticComparison();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/compare", exchange -> {
            var request = JSON.readTree(exchange.getRequestBody());
            var data = JSON.readTree(request.at("/messages/1/content").asText());
            var items = JSON.createArrayNode();
            for (var point : data.path("points")) {
                String quote = "时间".equals(point.path("category").asText()) ? "下午四点就回家" : "周六和家人见面，再讨论聚餐安排";
                items.addObject().put("id", point.path("id").asText()).put("complete", true).put("accurate", true)
                        .put("listenerQuote", quote).putNull("tag").putNull("clarification");
            }
            String content = JSON.writeValueAsString(Map.of("items", items));
            replyAsr(exchange, 200, "ok", JSON.writeValueAsString(Map.of("choices", java.util.List.of(
                    Map.of("finish_reason", "stop", "message", Map.of("content", content))))));
        });
        server.start();
        try {
            var ark = new ArkComparison(HTTP, JSON, URI.create("http://127.0.0.1:"
                    + server.getAddress().getPort() + "/compare"), "test-only", "fake-ep", Duration.ofSeconds(2));
            new ComparisonWorker(comparisonMapper, comparisonService, Optional.of(ark), Runnable::run).sweep();
            var saved = body(get(fixture.path() + "/comparison", fixture.speaker()));
            assertThat(saved.get("provider").asText()).isEqualTo("ark");
            assertThat(saved.get("total").asInt()).isEqualTo(2);
            assertThat(saved.get("complete").asInt()).isEqualTo(2);
            assertThat(saved.get("accurate").asInt()).isEqualTo(2);
            assertThat(saved.at("/transcripts/speaker").asText()).contains("周六先看望家人");
            assertThat(saved.at("/transcripts/listener").asText()).contains("周六和家人见面");
        } finally {
            server.stop(0);
        }
    }

    @Test void closingRoomDuringProviderCallDoesNotBlockOrPersistTheResponse() throws Exception {
        var fixture = readyForSemanticComparison();
        var reachedProvider = new CountDownLatch(1);
        var releaseResponse = new CountDownLatch(1);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/compare", exchange -> {
            reachedProvider.countDown();
            try {
                if (!releaseResponse.await(8, TimeUnit.SECONDS)) return;
                replyAsr(exchange, 200, "ok", JSON.writeValueAsString(Map.of("choices", java.util.List.of(
                        Map.of("finish_reason", "stop", "message", Map.of("content", "{\"items\":[]}"))))));
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } finally {
                exchange.close();
            }
        });
        server.start();
        try (var clients = Executors.newVirtualThreadPerTaskExecutor()) {
            var ark = new ArkComparison(HTTP, JSON, URI.create("http://127.0.0.1:"
                    + server.getAddress().getPort() + "/compare"), "test-only", "fake-ep", Duration.ofSeconds(10));
            var semantic = new ComparisonWorker(comparisonMapper, comparisonService, Optional.of(ark), clients);
            var pending = clients.submit(semantic::sweep);
            try {
                assertThat(reachedProvider.await(5, TimeUnit.SECONDS)).isTrue();
                var local = readyForSemanticComparison();
                database.update("""
                    UPDATE transcription_jobs j JOIN rounds r ON r.listener_audio_id=j.audio_id
                    SET j.provider = 'mock' WHERE r.id = ?
                    """, local.roundId());
                clients.submit(semantic::sweep).get(3, TimeUnit.SECONDS);
                assertThat(get(local.path() + "/comparison", local.speaker()).statusCode()).isEqualTo(200);
                var closing = clients.submit(() -> post(fixture.room() + "/leave", Map.of(), fixture.speaker()));
                assertThat(closing.get(3, TimeUnit.SECONDS).statusCode()).isEqualTo(200);
            } finally {
                releaseResponse.countDown();
            }
            pending.get(5, TimeUnit.SECONDS);
        } finally {
            server.stop(0);
        }
        assertThat(database.queryForObject("SELECT COUNT(*) FROM round_comparisons WHERE round_id = ?",
                Integer.class, fixture.roundId())).isZero();
    }

    private RecordingFixture readyForSemanticComparison() throws Exception {
        var fixture = recordingRoom();
        var speaker = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true);
        awaitTranscript(fixture.path() + "/speaker-transcript", fixture.speaker());
        long version = speaker.at("/round/version").asLong();
        var points = java.util.List.of(Map.of("category", "需求", "text", "周六先看望家人，再决定是否聚餐"),
                Map.of("category", "时间", "text", "下午四点回家"));
        assertThat(post(fixture.path() + "/points/confirm", Map.of("expectedVersion", version, "points", points),
                fixture.speaker()).statusCode()).isEqualTo(200);
        var recording = body(post(fixture.path() + "/restart-recording",
                Map.of("expectedVersion", version + 1, "kind", "listener"), fixture.listener()));
        String listener = uploadForProcessing(fixture, "listener", fixture.listener(), recording.get("version").asLong(), true)
                .get("audioId").asText();
        makeJobDue(listener);
        var lease = queue.claim("mock");
        assertThat(lease.audioId()).isEqualTo(listener);
        assertThat(queue.complete(lease, "周六和家人见面，再讨论聚餐安排。下午四点就回家。")).isTrue();
        assertThat(transcriptionJobs.byId(listener).status()).isEqualTo("DONE");
        database.update("UPDATE transcription_jobs SET provider = 'volc' WHERE audio_id = ?", listener);
        return fixture;
    }

    @Test void reclaimedJobDiscardsExpiredWorkerResultAndClosedRoomResult() throws Exception {
        var fixture = recordingRoom();
        String id = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true).get("audioId").asText();
        makeJobDue(id);
        var stale = queue.claim("mock");
        assertThat(stale.audioId()).isEqualTo(id);
        makeJobDue(id);
        var current = queue.claim("mock");
        assertThat(current.audioId()).isEqualTo(id);
        assertThat(current.token()).isNotEqualTo(stale.token());
        assertThat(queue.complete(stale, "过期结果", List.of(new PointService.Point("重点", "过期结果")))).isFalse();
        assertThat(queue.complete(current, "新结果", List.of(new PointService.Point("事件", "新结果")))).isTrue();
        var transcriptPath = fixture.path() + "/speaker-transcript";
        var transcript = body(get(transcriptPath, fixture.speaker()));
        assertThat(transcript.get("text").asText()).isEqualTo("新结果");
        assertThat(transcript.get("candidates").get(0).get("text").asText()).isEqualTo("新结果");
        assertThat(transcript.get("candidates").get(0).get("category").asText()).isEqualTo("事件");
        var encrypted = transcriptionJobs.byId(id).candidatesCiphertext();
        assertThat(encrypted).isNotEmpty();
        assertThat(new String(encrypted, StandardCharsets.UTF_8)).doesNotContain("新结果");
        assertThat(get(transcriptPath, fixture.listener()).statusCode()).isEqualTo(403);

        var closing = recordingRoom();
        String closingId = uploadForProcessing(closing, "speaker", closing.speaker(), closing.version(), true).get("audioId").asText();
        makeJobDue(closingId);
        var closingLease = queue.claim("mock");
        assertThat(closingLease.audioId()).isEqualTo(closingId);
        assertThat(post(closing.room() + "/leave", Map.of(), closing.speaker()).statusCode()).isEqualTo(200);
        assertThat(queue.complete(closingLease, "关闭后才返回的结果")).isFalse();
        assertThat(database.queryForObject("SELECT status FROM transcription_jobs WHERE audio_id = ?", String.class, closingId))
                .isEqualTo("CANCELLED");
    }

    @Test void retriesAreBoundedAndManualPointsRemainAvailable() throws Exception {
        var fixture = recordingRoom();
        String id = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true).get("audioId").asText();
        for (int attempt = 1; attempt <= 3; attempt++) {
            makeJobDue(id);
            var lease = queue.claim("mock");
            assertThat(lease.audioId()).isEqualTo(id);
            assertThat(queue.retry(lease)).isTrue();
            assertThat(database.queryForObject("SELECT attempts FROM transcription_jobs WHERE audio_id = ?", Integer.class, id))
                    .isEqualTo(attempt);
        }
        var transcript = body(get(fixture.path() + "/speaker-transcript", fixture.speaker()));
        assertThat(transcript.get("status").asText()).isEqualTo("failed");
        var points = Map.of("expectedVersion", fixture.version() + 1, "points", java.util.List.of(
                Map.of("category", "事件", "text", "手动确认的要点")));
        assertThat(post(fixture.path() + "/points/confirm", points, fixture.speaker()).statusCode()).isEqualTo(200);
    }

    @Test void listenerGetsOnlyShortHintsAfterExplicitlyRevealingThem() throws Exception {
        var fixture = recordingRoom("keywords");
        uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true);
        String path = fixture.path();
        var points = Map.of("expectedVersion", fixture.version() + 1, "points", java.util.List.of(
                Map.of("category", "需求", "text", "周六先看望家人，再决定是否聚餐")));
        assertThat(post(path + "/points/confirm", points, fixture.speaker()).statusCode()).isEqualTo(200);
        assertThat(get(path + "/points", fixture.listener()).statusCode()).isEqualTo(403);
        assertThat(post(path + "/listening-aid", Map.of("kind", "keywords"), fixture.listener()).statusCode()).isEqualTo(200);
        assertThat(body(get(path + "/points", fixture.listener())).at("/0/text").asText()).isEqualTo("周六先看望家…");
        assertThat(body(get(path + "/points", fixture.speaker())).at("/0/text").asText()).isEqualTo("周六先看望家人，再决定是否聚餐");
        assertThat(get(path + "/points", session()).statusCode()).isEqualTo(403);
    }

    private void makeJobDue(String audioId) {
        database.update("UPDATE transcription_jobs SET available_at = TIMESTAMPADD(HOUR, -1, CURRENT_TIMESTAMP(6)) WHERE audio_id = ?", audioId);
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "ECHO_TEST_FFMPEG", matches = ".+")
    void fileAsrResumesWithPersistedTaskAndCleansOnlyItsNormalizedObject() throws Exception {
        exerciseFileAsr(false);
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "ECHO_TEST_FFMPEG", matches = ".+")
    void uncertainFileAsrSubmissionQueriesClientIdWithoutSubmittingAgain() throws Exception {
        exerciseFileAsr(true);
    }

    private void exerciseFileAsr(boolean uncertain) throws Exception {
        var fixture = recordingRoom();
        var speaker = uploadForProcessing(fixture, "speaker", fixture.speaker(), fixture.version(), true);
        String audioId = speaker.get("audioId").asText();
        String vendorId = UUID.randomUUID().toString();
        var submits = new AtomicInteger();
        var queries = new AtomicInteger();
        var extractions = new AtomicInteger();
        var signedUrl = new AtomicReference<URI>();
        var remote = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        remote.createContext("/submit", exchange -> {
            submits.incrementAndGet();
            var data = JSON.readTree(exchange.getRequestBody());
            signedUrl.set(URI.create(data.at("/audio/url").asText()));
            if (!audioId.equals(exchange.getRequestHeaders().getFirst("X-Api-Request-Id"))) {
                replyAsr(exchange, 403, "45000001", "{}");
            } else if (uncertain) {
                replyAsr(exchange, 503, "55000031", "{}");
            } else {
                replyAsr(exchange, 200, "20000000", "{\"task_id\":\"" + vendorId + "\"}");
            }
        });
        remote.createContext("/query", exchange -> {
            String expected = uncertain ? audioId : vendorId;
            if (!expected.equals(exchange.getRequestHeaders().getFirst("X-Api-Request-Id"))) {
                replyAsr(exchange, 403, "45000001", "{}");
                return;
            }
            if (queries.incrementAndGet() == 1) replyAsr(exchange, 200, "20000002", "{}");
            else replyAsr(exchange, 200, "20000000", "{\"result\":{\"text\":\"真实转码路径测试。\"}}");
        });
        remote.createContext("/ark", exchange -> {
            extractions.incrementAndGet();
            var content = uncertain ? "{\"points\":false}" : """
                    {"points":[{"category":"事件","text":"转码路径测试","sourceQuote":"真实转码路径测试。"}]}
                    """;
            try (exchange) {
                byte[] response = JSON.writeValueAsBytes(Map.of("choices", List.of(
                        Map.of("finish_reason", "stop", "message", Map.of("content", content)))));
                exchange.sendResponseHeaders(200, response.length);
                exchange.getResponseBody().write(response);
            }
        });
        remote.start();
        var endpoint = URI.create("http://127.0.0.1:" + remote.getAddress().getPort() + "/");
        try (var ark = new ArkComparison(HttpClient.newHttpClient(), JSON, endpoint.resolve("ark"),
                "test-ark", "test-model", Duration.ofSeconds(4))) {
            var converter = new FfmpegAudio(System.getenv("ECHO_TEST_FFMPEG"), Duration.ofSeconds(10));
            var firstWorker = new TranscriptionWorker(queue, Optional.of(new VolcTranscription(queue,
                    objectStorage, converter, new VolcFileAsr(HTTP, JSON, endpoint, "test-key", "test-resource",
                    Duration.ofSeconds(4)), Optional.empty())), "volc");
            makeJobDue(audioId);
            assertThat(queue.claim("volc")).isNull();
            database.update("UPDATE transcription_jobs SET provider = 'volc', attempts = ? WHERE audio_id = ?",
                    uncertain ? 2 : 0, audioId);
            firstWorker.runOne();
            assertThat(submits).hasValue(1);
            assertThat(transcriptionJobs.byId(audioId).status()).isEqualTo("PENDING");
            assertThat(transcriptionJobs.byId(audioId).attempts()).isEqualTo(uncertain ? 1 : 0);
            assertThat(database.queryForObject("SELECT provider_task_id FROM transcription_jobs WHERE audio_id = ?",
                    String.class, audioId)).isEqualTo(uncertain ? null : vendorId);
            assertThat(signedUrl.get().getQuery()).contains("X-Amz-Expires=180");
            var received = HTTP.send(HttpRequest.newBuilder(signedUrl.get()).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
            assertThat(received.statusCode()).isEqualTo(200);
            assertThat(AudioFormat.detect(received.body())).isEqualTo("audio/mpeg");

            var resumedWorker = new TranscriptionWorker(queue, Optional.of(new VolcTranscription(queue,
                    objectStorage, converter, new VolcFileAsr(HTTP, JSON, endpoint, "test-key", "test-resource",
                    Duration.ofSeconds(4)), Optional.of(ark))), "volc");
            makeJobDue(audioId);
            resumedWorker.runOne();
            assertThat(transcriptionJobs.byId(audioId).status()).isEqualTo("PENDING");
            makeJobDue(audioId);
            resumedWorker.runOne();
            assertThat(submits).hasValue(1);
            assertThat(queries).hasValue(2);
            var transcript = body(get(fixture.path() + "/speaker-transcript", fixture.speaker()));
            assertThat(transcript.get("text").asText()).isEqualTo("真实转码路径测试。");
            assertThat(extractions).hasValue(1);
            var candidates = transcript.get("candidates");
            assertThat(candidates.size()).isEqualTo(uncertain ? 0 : 1);
            if (!uncertain) {
                assertThat(candidates.get(0).get("text").asText()).isEqualTo("转码路径测试");
            }

            database.update("UPDATE transcription_jobs SET artifact_cleanup_after = CURRENT_TIMESTAMP(6) WHERE audio_id = ?", audioId);
            cleanup.sweep();
            assertThat(HTTP.send(HttpRequest.newBuilder(signedUrl.get()).GET().build(),
                    HttpResponse.BodyHandlers.discarding()).statusCode()).isEqualTo(404);
            assertThat(get(fixture.path() + "/audio/" + audioId + "/access", fixture.speaker()).statusCode()).isEqualTo(200);
        } finally {
            remote.stop(0);
        }
    }

    private static void replyAsr(HttpExchange exchange, int status, String asrStatus, String json) throws IOException {
        try (exchange) {
            exchange.getResponseHeaders().set("X-Api-Status-Code", asrStatus);
            byte[] output = json.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, output.length);
            exchange.getResponseBody().write(output);
        }
    }

    private JsonNode uploadForProcessing(RecordingFixture fixture, String kind, String actor, long version,
                                         boolean consent) throws Exception {
        byte[] wav = sampleWave((short) 200);
        String uploads = fixture.path() + "/uploads";
        var requested = post(uploads, Map.of("kind", kind, "mimeType", "audio/wav", "byteSize", wav.length,
                "idempotencyKey", UUID.randomUUID()), actor);
        assertThat(requested.statusCode()).isEqualTo(200);
        var uploaded = body(requested);
        assertThat(putAudio(uploaded.get("uploadUrl").asText(), "audio/wav", wav)).isBetween(200, 299);
        var committed = post(uploads + "/" + uploaded.get("audioId").asText() + "/commit",
                Map.of("expectedVersion", version, "consentToTranscribe", consent), actor);
        assertThat(committed.statusCode()).isEqualTo(200);
        return body(committed);
    }

    private JsonNode awaitTranscript(String path, String actor) {
        return org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(10)).until(() -> {
            worker.runOne();
            var response = get(path, actor);
            assertThat(response.statusCode()).isEqualTo(200);
            return body(response);
        }, value -> "ready".equals(value.path("status").asText()));
    }

    private record RecordingFixture(String room, String roundId, String speaker, String listener, long version) {
        String path() { return "/api/rounds/" + roundId; }
    }

    private RecordingFixture recordingRoom() throws Exception {
        return recordingRoom("auditory");
    }

    private RecordingFixture recordingRoom(String style) throws Exception {
        String speaker = session();
        String listener = session();
        var created = body(post("/api/rooms", Map.of("mode", "sync", "createKey", UUID.randomUUID(), "retellStyle", style), speaker));
        String room = "/api/rooms/" + created.at("/state/id").asText();
        assertThat(post("/api/rooms/join", Map.of("token", created.get("inviteToken").asText()), listener).statusCode()).isEqualTo(200);
        assertThat(post(room + "/ready", Map.of("ready", true), speaker).statusCode()).isEqualTo(200);
        assertThat(post(room + "/ready", Map.of("ready", true), listener).statusCode()).isEqualTo(200);
        var started = body(post(room + "/start", Map.of(), speaker));
        String roundId = started.get("roundId").asText();
        var recording = post("/api/rounds/" + roundId + "/task", Map.of("expectedVersion", started.get("roundVersion").asLong()), speaker);
        assertThat(recording.statusCode()).isEqualTo(200);
        return new RecordingFixture(room, roundId, speaker, listener, body(recording).get("version").asLong());
    }

    private static byte[] sampleWave(short sample) {
        int size = 320;
        var wave = ByteBuffer.allocate(44 + size).order(ByteOrder.LITTLE_ENDIAN);
        wave.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(size + 36);
        wave.put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1).putShort((short) 1);
        wave.putInt(16000).putInt(32000).putShort((short) 2).putShort((short) 16);
        wave.put("data".getBytes(StandardCharsets.US_ASCII)).putInt(size);
        while (wave.hasRemaining()) wave.putShort(sample);
        return wave.array();
    }

    private int putAudio(String url, String mime, byte[] bytes) throws Exception {
        return HTTP.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(10))
                .header("Content-Type", mime).PUT(HttpRequest.BodyPublishers.ofByteArray(bytes)).build(),
                HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    private int postBroadcastAudio(String attempt, String cookie) throws Exception {
        String boundary = UUID.randomUUID().toString();
        var body = HttpRequest.BodyPublishers.concat(
                HttpRequest.BodyPublishers.ofString("--" + boundary + "\r\n"
                        + "Content-Disposition: form-data; name=\"recording\"; filename=\"retell.wav\"\r\n"
                        + "Content-Type: audio/wav\r\n\r\n"),
                HttpRequest.BodyPublishers.ofByteArray(sampleWave((short) 200)),
                HttpRequest.BodyPublishers.ofString("\r\n--" + boundary + "--\r\n"));
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + attempt + "/audio"))
                .timeout(Duration.ofSeconds(10)).header("Origin", ORIGIN).header("Cookie", cookie)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary).POST(body);
        return HTTP.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    private HttpResponse<String> get(String path, String cookie) throws Exception {
        return HTTP.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(10))
                .header("Cookie", cookie).GET().build(), HttpResponse.BodyHandlers.ofString());
    }

    private String session() throws Exception {
        var response = post("/api/sessions/anonymous", Map.of(), "");
        assertThat(response.statusCode()).isEqualTo(200);
        return response.headers().firstValue("set-cookie").orElseThrow().split(";", 2)[0];
    }

    private HttpResponse<String> post(String path, Map<String, ?> payload, String cookie) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .timeout(Duration.ofSeconds(10)).header("Origin", ORIGIN).header("Cookie", cookie)
                .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(payload)));
        return HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode body(HttpResponse<String> response) throws Exception { return JSON.readTree(response.body()); }
}
