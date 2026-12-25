package io.snailecho;

import org.junit.jupiter.api.Test;
import jakarta.validation.Validation;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class WholeRoundFeedbackTest {
    @Test
    void requestValidationAllowsSelectingEveryOfferedLabel() {
        var retell = List.of("表达清晰", "表达完整", "进步显著", "很自信", "遗漏重要信息", "理解不到位",
                "理解偏了", "杜撰信息", "强加信息", "重点被误解", "语意被误解");
        var self = List.of("我表达清晰", "我表达完整", "我进步显著", "我很自信", "我表达不清",
                "我言不达意", "我记不清", "我有点紧张");
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var validator = factory.getValidator();
            assertThat(validator.validate(new ComparisonController.WholeLabels(1L, retell, List.of(), List.of())))
                    .isEmpty();
            assertThat(validator.validate(new ComparisonController.WholeNote(1L, "", self))).isEmpty();
            assertThat(validator.validate(new SoloPracticeAnalysisController.WholeReview(retell, List.of(), "", self, List.of())))
                    .isEmpty();
        }
    }

    @Test
    void positiveLabelsRemainWithTheFeedbackAndAccuratePoints() {
        var retell = List.of("表达清晰", "表达完整", "进步显著", "很自信", "遗漏重要信息");
        var self = List.of("我表达清晰", "我表达完整", "我进步显著", "我很自信", "我有点紧张");
        var feedback = WholeRoundFeedback.create(retell, List.of(), "").withListenerSelfTags(self)
                .withAccuratePoints(List.of("point-1"), Set.of("point-1"));

        assertThat(feedback.retellTags()).containsExactlyElementsOf(retell);
        assertThat(feedback.listenerSelfTags()).containsExactlyElementsOf(self);
        assertThat(feedback.accuratePointIds()).containsExactly("point-1");
    }

    @Test
    void positiveLabelsDoNotAllowUnknownDuplicateOrWrongRoleLabels() {
        assertThatThrownBy(() -> WholeRoundFeedback.create(List.of("表达清晰", "表达清晰"), List.of(), ""))
                .isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> WholeRoundFeedback.create(List.of("未知标签"), List.of(), ""))
                .isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> WholeRoundFeedback.create(List.of("我表达清晰"), List.of(), ""))
                .isInstanceOf(ApiFailure.class);
        assertThatThrownBy(() -> WholeRoundFeedback.create(List.of(), List.of(), "")
                .withListenerSelfTags(List.of("表达清晰")))
                .isInstanceOf(ApiFailure.class);
    }
}
