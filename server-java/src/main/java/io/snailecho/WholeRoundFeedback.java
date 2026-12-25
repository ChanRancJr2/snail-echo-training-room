package io.snailecho;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

record WholeRoundFeedback(List<String> retellTags, List<String> expressionTags, String note, List<String> accuratePointIds,
                          List<String> listenerSelfTags) {
    private static final Set<String> RETELL = Set.of("表达清晰", "表达完整", "进步显著", "很自信", "遗漏重要信息", "理解不到位", "理解偏了", "杜撰信息", "强加信息", "重点被误解", "语意被误解");
    private static final Set<String> EXPRESSION = Set.of("我表达不清", "我言不达意", "我记不清", "我有点紧张", "语气被误解");
    private static final Set<String> LISTENER_SELF = Set.of("我表达清晰", "我表达完整", "我进步显著", "我很自信", "我表达不清", "我言不达意", "我记不清", "我有点紧张");

    static WholeRoundFeedback create(List<String> retellTags, List<String> expressionTags, String note) {
        return new WholeRoundFeedback(validate(retellTags, RETELL), validate(expressionTags, EXPRESSION),
                note == null ? "" : note.strip(), null, null);
    }

    WholeRoundFeedback withAccuratePoints(List<String> ids, Set<String> available) {
        return new WholeRoundFeedback(retellTags, expressionTags, note, ids == null ? null : validate(ids, available), listenerSelfTags);
    }

    WholeRoundFeedback withListenerSelfTags(List<String> tags) {
        return new WholeRoundFeedback(retellTags, expressionTags, note, accuratePointIds,
                tags == null ? null : validate(tags, LISTENER_SELF));
    }

    private static List<String> validate(List<String> tags, Set<String> allowed) {
        if (tags == null || tags.size() > allowed.size() || new HashSet<>(tags).size() != tags.size()
                || tags.stream().anyMatch(tag -> tag == null || !allowed.contains(tag))) {
            throw new ApiFailure(400, "INVALID_INPUT");
        }
        return List.copyOf(tags);
    }
}
