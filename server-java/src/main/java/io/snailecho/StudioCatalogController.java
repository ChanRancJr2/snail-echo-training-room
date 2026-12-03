package io.snailecho;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/studio")
class StudioCatalogController {
    record Phrase(String id, String text, String category, String mood, String hint) {}
    record NewPhrase(@NotBlank @Size(max = 300) String text,
                     @NotBlank @Size(max = 32) String category, @NotBlank @Size(max = 12) String mood) {}
    record Lesson(String id, String title, String description, String exercise) {}
    record Progress(String id, Instant completedAt) {}
    record Learning(List<Lesson> lessons, List<Progress> completed) {}

    private static final List<Phrase> PHRASES = List.of(
            new Phrase("p1", "当我听到这句话时，我有一点难过。我想先确认，你真正想表达的是什么？", "缓和冲突", "难过", "把猜测变成确认"),
            new Phrase("p2", "我现在有些着急，但不是在催你。我们可以一起看看最重要的事情是什么。", "说明情绪", "焦虑", "减少语气误解"),
            new Phrase("p3", "我听到你说的是……我理解得对吗？还有什么是我漏掉的？", "确认理解", "平静", "练习准确复述"),
            new Phrase("p4", "这件事对我很重要，我希望你先听我说完，再告诉我你的想法。", "表达需要", "认真", "建立对话边界"),
            new Phrase("p5", "我不是不同意你，只是还需要一点时间理解。我们晚一点再继续聊，好吗？", "暂停对话", "疲惫", "避免情绪升级"),
            new Phrase("p6", "谢谢你愿意告诉我这些。我可能还没有完全懂，但我想继续听。", "表达支持", "关心", "给予安全感"));
    private static final List<Lesson> LESSONS = List.of(
            new Lesson("01", "先复述，不评价", "把回应的冲动放一放，先还原对方说了什么", "请搭档讲一件今天发生的事。先用自己的话复述这件事，再请对方指出遗漏。"),
            new Lesson("02", "事实、感受与推测", "识别一句话里哪些是事实，哪些是自己的解释", "复述时分别用「发生的是」「你感觉」开头，把自己的推测留到最后核对。"),
            new Lesson("03", "用确认代替猜测", "三个句式，帮助你温和地确认真实意图", "从「我听到的是」「我理解得对吗」「还有什么遗漏」中选一句练习。"),
            new Lesson("04", "说清楚具体需求", "从“你总是”走向可理解、可回应的请求", "说出一个具体场景、你的需要和一个可执行的请求，再请搭档复述。"));

    private final JdbcTemplate db;
    private final SessionService sessions;
    private final ObjectProvider<TextVault> vaults;
    private final com.fasterxml.jackson.databind.ObjectMapper json;
    private final String origin;

    StudioCatalogController(JdbcTemplate db, SessionService sessions, ObjectProvider<TextVault> vaults,
                            com.fasterxml.jackson.databind.ObjectMapper json, @Value("${echo.origin}") String origin) {
        this.db = db;
        this.sessions = sessions;
        this.vaults = vaults;
        this.json = json;
        this.origin = origin;
    }

    @GetMapping("/phrases")
    ResponseEntity<List<Phrase>> phrases() {
        return privateResponse(PHRASES);
    }

    @GetMapping("/phrases/private")
    ResponseEntity<List<Phrase>> privatePhrases(@CookieValue(value = "echo_session", required = false) String token) {
        String actor = sessions.require(token).id();
        return privateResponse(db.query("""
                SELECT id, body, created_at FROM studio_private_phrases
                WHERE session_id = ? ORDER BY created_at DESC, id LIMIT 100
                """, (rs, n) -> {
            String id = rs.getString("id");
            var content = decode(vault().open("studio-phrase:" + id, rs.getBytes("body")));
            return new Phrase(id, content.text(), content.category(), content.mood(), "已保存");
        }, actor));
    }

    @PostMapping("/phrases/private")
    ResponseEntity<Phrase> savePhrase(@CookieValue(value = "echo_session", required = false) String token,
                                      @RequestHeader(value = "Origin", required = false) String from,
                                      @Valid @RequestBody NewPhrase request) {
        String actor = writer(token, from);
        String id = UUID.randomUUID().toString();
        var content = new NewPhrase(request.text().strip(), request.category().strip(), request.mood().strip());
        db.update("INSERT INTO studio_private_phrases (id, session_id, body) VALUES (?, ?, ?)",
                id, actor, vault().seal("studio-phrase:" + id, encode(content)));
        return privateResponse(new Phrase(id, content.text(), content.category(), content.mood(), "已保存"));
    }

    @GetMapping("/learning")
    ResponseEntity<Learning> learning(@CookieValue(value = "echo_session", required = false) String token) {
        var session = sessions.find(token);
        return privateResponse(new Learning(LESSONS, session == null ? List.of() : db.query("""
                SELECT lesson_id, completed_at FROM studio_lesson_progress WHERE session_id = ?
                """, (rs, n) -> new Progress(rs.getString("lesson_id"), rs.getTimestamp("completed_at").toInstant()), session.id())));
    }

    @PostMapping("/learning/{id}/complete")
    ResponseEntity<Void> complete(@CookieValue(value = "echo_session", required = false) String token,
                                  @RequestHeader(value = "Origin", required = false) String from,
                                  @PathVariable String id) {
        String actor = writer(token, from);
        if (LESSONS.stream().noneMatch(lesson -> lesson.id().equals(id))) throw new ApiFailure(404, "LESSON_NOT_FOUND");
        db.update("""
                INSERT INTO studio_lesson_progress (session_id, lesson_id) VALUES (?, ?)
                ON DUPLICATE KEY UPDATE completed_at = completed_at
                """, actor, id);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private TextVault vault() {
        var vault = vaults.getIfAvailable();
        if (vault == null) throw new ApiFailure(503, "PRIVATE_PHRASES_UNAVAILABLE");
        return vault;
    }

    private String writer(String token, String from) {
        if (!origin.equals(from)) throw new ApiFailure(403, "ORIGIN_DENIED");
        return sessions.require(token).id();
    }

    private String encode(NewPhrase phrase) {
        try { return json.writeValueAsString(phrase); }
        catch (com.fasterxml.jackson.core.JsonProcessingException error) { throw new IllegalStateException(error); }
    }

    private NewPhrase decode(String payload) {
        try { return json.readValue(payload, NewPhrase.class); }
        catch (com.fasterxml.jackson.core.JsonProcessingException error) { throw new IllegalStateException(error); }
    }

    private static <T> ResponseEntity<T> privateResponse(T data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(data);
    }
}
