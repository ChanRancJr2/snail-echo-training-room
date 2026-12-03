package io.snailecho;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class StudioLobbyController {
    private final SessionService sessions;
    private final StudioLobbyService lobby;

    StudioLobbyController(SessionService sessions, StudioLobbyService lobby) {
        this.sessions = sessions;
        this.lobby = lobby;
    }

    @GetMapping("/api/studio/lobby")
    ResponseEntity<StudioLobbyService.LobbyPage> list(
            @CookieValue(value = "echo_session", required = false) String token,
            @RequestParam(defaultValue = "public") String scope,
            @RequestParam(required = false) String cursor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(lobby.list(sessions.require(token).id(), scope, cursor));
    }
}
