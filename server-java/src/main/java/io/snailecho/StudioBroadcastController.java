package io.snailecho;

import java.util.List;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/studio")
@ConditionalOnProperty(name = {"echo.processing.enabled", "echo.storage.enabled"}, havingValue = "true")
class StudioBroadcastController {
    private static final String SESSION = "echo_session";
    private final StudioBroadcastService broadcasts;
    private final SessionService sessions;
    private final String origin;

    StudioBroadcastController(StudioBroadcastService broadcasts, SessionService sessions,
                              @Value("${echo.origin}") String origin) {
        this.broadcasts = broadcasts;
        this.sessions = sessions;
        this.origin = origin;
    }

    record Catalog(List<StudioBroadcastMapper.Listing> items) {}

    @GetMapping("/broadcasts")
    ResponseEntity<Catalog> list(@CookieValue(value = SESSION, required = false) String token) {
        return noStore(new Catalog(broadcasts.list(sessions.require(token).id())));
    }

    @PostMapping("/broadcasts/{roomId}/publish")
    ResponseEntity<StudioBroadcastService.Reference> publish(@PathVariable UUID roomId,
            @RequestHeader(value = "Origin", required = false) String from,
            @CookieValue(value = SESSION, required = false) String token) {
        return noStore(broadcasts.publish(roomId.toString(), actor(from, token)));
    }

    @PostMapping("/broadcasts/{id}/attempts")
    ResponseEntity<StudioBroadcastService.Reference> createAttempt(@PathVariable UUID id,
            @RequestHeader(value = "Origin", required = false) String from,
            @CookieValue(value = SESSION, required = false) String token) {
        return noStore(broadcasts.createAttempt(id.toString(), actor(from, token)));
    }

    @GetMapping("/broadcast-attempts/{id}")
    ResponseEntity<StudioBroadcastService.AttemptView> attempt(@PathVariable UUID id,
            @CookieValue(value = SESSION, required = false) String token) {
        return noStore(broadcasts.get(id.toString(), sessions.require(token).id()));
    }

    @PostMapping("/broadcast-attempts/{id}/replay")
    ResponseEntity<StudioBroadcastService.Reference> replay(@PathVariable UUID id,
            @RequestHeader(value = "Origin", required = false) String from,
            @CookieValue(value = SESSION, required = false) String token) {
        return noStore(broadcasts.replay(id.toString(), actor(from, token)));
    }

    @PostMapping(value = "/broadcast-attempts/{id}/audio", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ResponseEntity<Void> audio(@PathVariable UUID id, @RequestParam("recording") MultipartFile recording,
            @RequestHeader(value = "Origin", required = false) String from,
            @CookieValue(value = SESSION, required = false) String token) {
        broadcasts.submit(id.toString(), actor(from, token), recording);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).build();
    }

    private String actor(String from, String token) {
        if (!origin.equals(from)) throw new ApiFailure(403, "ORIGIN_DENIED");
        return sessions.require(token).id();
    }

    private static <T> ResponseEntity<T> noStore(T value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }
}
