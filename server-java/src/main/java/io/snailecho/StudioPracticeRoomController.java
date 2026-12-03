package io.snailecho;

import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/studio/practice-rooms")
class StudioPracticeRoomController {
    record Create(@NotBlank @Size(min = 8, max = 100) String createKey,
                  @NotBlank @Size(max = 16) String materialId, @NotNull Integer durationSeconds) {}
    record Start(@NotBlank @Size(min = 8, max = 100) String attemptKey) {}

    private final StudioPracticeRoomService rooms;
    private final SessionService sessions;
    private final String origin;

    StudioPracticeRoomController(StudioPracticeRoomService rooms, SessionService sessions, @Value("${echo.origin}") String origin) {
        this.rooms = rooms;
        this.sessions = sessions;
        this.origin = origin;
    }

    @PostMapping
    ResponseEntity<StudioPracticeRoomService.RoomView> create(@Valid @RequestBody Create request,
            @RequestHeader(value = "Origin", required = false) String from,
            @CookieValue(value = "echo_session", required = false) String cookie) {
        return privateResponse(rooms.create(writer(from, cookie), request.createKey(), request.materialId(), request.durationSeconds()));
    }

    @GetMapping("/{id}")
    ResponseEntity<StudioPracticeRoomService.RoomView> view(@PathVariable UUID id,
            @CookieValue(value = "echo_session", required = false) String cookie) {
        return privateResponse(rooms.view(id.toString(), sessions.require(cookie).id()));
    }

    @PostMapping("/{id}/attempts")
    ResponseEntity<StudioPracticeRoomService.Attempt> attempt(@PathVariable UUID id, @Valid @RequestBody Start request,
            @RequestHeader(value = "Origin", required = false) String from,
            @CookieValue(value = "echo_session", required = false) String cookie) {
        return privateResponse(rooms.start(id.toString(), writer(from, cookie), request.attemptKey()));
    }

    @GetMapping("/reports/{analysisId}")
    ResponseEntity<StudioPracticeRoomService.Report> report(@PathVariable UUID analysisId,
            @CookieValue(value = "echo_session", required = false) String cookie) {
        return privateResponse(rooms.report(analysisId.toString(), sessions.require(cookie).id()));
    }

    private String writer(String from, String cookie) {
        if (!origin.equals(from)) throw new ApiFailure(403, "ORIGIN_DENIED");
        return sessions.require(cookie).id();
    }

    private static <T> ResponseEntity<T> privateResponse(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
