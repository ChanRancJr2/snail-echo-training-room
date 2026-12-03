package io.snailecho;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
class StudioPageController {
    private final boolean studioHome;

    StudioPageController(@Value("${echo.studio.root:false}") boolean studioHome) {
        this.studioHome = studioHome;
    }

    @GetMapping("/")
    String root() {
        return studioHome ? studio() : "forward:/index.html";
    }

    @GetMapping({"/studio", "/studio/"})
    String studio() {
        return "forward:/studio/index.html";
    }
}

@Controller
@ConditionalOnProperty(name = "echo.studio.root", havingValue = "true")
class StudioIndexController {
    @GetMapping("/index.html")
    String index() {
        return "forward:/studio/index.html";
    }
}
