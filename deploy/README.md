# 蜗牛回声训练室 V2.1.1 发布入口

发布使用 [Vue 与 Spring Boot 部署说明](../server-java/README.md) 中的同源 Docker 镜像、MySQL 和私有对象存储。构建、预发布、真机验收和切换条件见 [整机验证清单](../server-java/PRE-DEVICE-VERIFICATION.md)。

当前线上版本的镜像、迁移与恢复信息见 [V2.1.1 发布记录](V2.1.1-RELEASE.md)。

正式地址为 [蜗牛回声训练室](https://47.239.63.61.sslip.io/)，发布沿用 `Caddyfile.v1.2.1` 中的 HTTPS 入口。首次 VPS 切换、恢复及清理见 [V1.2.1 执行记录](V1.2.1-CUTOVER-REVIEW.md)。

V1.2.3 提供四种练法。报告和 TXT 导出采用人工审核的准确度，只列出未勾选要点及对应的复述原句。Flyway V19 为单人练习增加加密的整轮标注字段。已有报告和录音保留。

V1.2.4 将自我评价移到复述者澄清页，复述者已保存的标签随本轮报告保留。

CI 的镜像构建通过 BuildKit 命名上下文复用前一阶段 Maven 测试已解析的依赖，并在 Maven 阶段使用离线模式。仅传入 `.m2/repository`，不包含 Maven 凭据配置；依赖缓存不会进入最终运行镜像。普通本地构建保持可联网解析依赖。相关机制见 [Docker 命名上下文](https://docs.docker.com/build/ci/github-actions/named-contexts/) 与 [缓存挂载](https://docs.docker.com/reference/dockerfile/#run---mounttypecache)。

主机测试和镜像打包都显式使用 `server-java/maven-settings.xml` 中相同的 Maven Central 仓库标识，避免不同 Maven 版本对缓存来源的判定不一致。该文件只有公共仓库地址，没有凭据；不删除缓存来源元数据或关闭校验。Ubuntu 运行镜像也通过官方 HTTPS 软件源安装依赖。

CI 的 Maven 从与构建器相同的官方 `maven:3.9.16-eclipse-temurin-21` 镜像提取，并记录实际版本；不使用 runner 上会随更新变化的默认 Maven。版本和仓库标识都相同后，离线构建才复用对应缓存。

## 四种玩法真实服务联调

### React 外壳入口

同源镜像在 `/studio/` 提供附件外壳的「创建」和「训练」入口。双人练习的立即开始与稍后开始分别建 `sync`、`async` 房间。双座位自练与机器练习各使用自己的入口。两个前端共用 Java 会话、录音、分析与报告 API。预发布中可从旧入口和新入口分别加入同一测试房间。

新建双人房默认公开，可在创建页选私密。要演练切换根入口，在候选实例设置 `STUDIO_ROOT_ENABLED=true` 并重启，再验证旧邀请和房间链接。恢复旧首页时将该变量设为 `false` 并重启。`STUDIO_PUBLIC_LOBBY_ENABLED=false` 同时关闭公开列表和公开加入，已加入的成员和私密邀请仍可继续训练。`/studio/` 可继续打开个人练习房和报告。

开发时以 `npm run dev:studio` 启动外壳。在 `product/` 设置 `ECHO_DEV_API_TARGET` 指向 Java 实例，并把该实例的 `JAVA_PUBLIC_ORIGIN` 设为 `http://127.0.0.1:3184`。素材 URL 也由开发代理转给 Java。建议从发布镜像或同源静态构建验证麦克风、签名上传和旧邀请。

本地浏览器回归运行以下脚本。设置 `ECHO_PRODUCT_ORIGIN` 为服务源地址。`studio-*` 直接访问 `/studio/`，覆盖广场、房间训练和个人房恢复。Java 房间浏览器回归使用本地数据库和私有对象存储、模拟转写与规则对照。旧入口机器练习的浏览器契约使用受控分析响应；Java 集成测试另验证私人练习房、FFmpeg、转写协议及临时分析清理后的归档。

```sh
node tests/studio-shell.browser.mjs
node tests/studio-lobby.browser.mjs
node tests/studio-rounds.browser.mjs
node tests/java-modes.browser.mjs
node tests/solo-practice.browser.mjs
```

供应商验收在配置好火山与方舟的测试环境执行。由服务端注入 `SPEECH_API_KEY`、`SPEECH_RESOURCE_ID`、`ARK_API_KEY` 和 `ARK_MODEL_ID`，并设置 `JAVA_TRANSCRIPTION_MODE=volc`、`JAVA_COMPARISON_MODE=ark`。火山需要可达的对象存储 HTTPS 签名入口及 FFmpeg。先运行下列真实服务脚本，再从 `/studio/` 走一轮合成音频，检查页面显示的方舟对照、建议来源和报告。降级结果分别标注为规则或演示，按供应商验收失败记录。

V1.2.4 的 Windows 本机联调沿用 `http://localhost:33128/studio/`。旧联调工具在 Git 忽略的 `server-java/target/` 保留 `five-mode-local.env` 和 `ai-local.env`，分别提供隔离的本机库和供应商配置。33128 的精确来源需要已有测试对象存储跨域规则支持。执行者通过环境加载配置，并使用合成样本。

在独立的预发布环境启用火山文件转写与方舟，使用 HTTPS 签名入口传递临时音频。应用验收可在 HTTPS 预发布域名或通过 SSH 转发的本机入口执行。准备一段 30 秒以内、包含可核对短语且刻意遗漏至少一项家庭示例信息的合成中文复述录音。从仓库根目录运行：

```sh
node deploy/solo-live-smoke.mjs https://staging.example.com /path/to/retell.wav '录音中的可核对短语'
node deploy/solo-live-smoke.mjs https://staging.example.com /path/to/silence.wav --no-speech
node deploy/room-live-smoke.mjs https://staging.example.com product/apps/web/public/practice-audio/family.mp3 /path/to/retell.mp3
```

脚本使用正式音频接口验证火山转写、方舟对照、整轮标注、按角色展示的方舟建议、报告和访问隔离。房间脚本使用家庭原录音和省略“早点回来”的 MP3 复述，检查三个房间玩法及复述者提前保存澄清。任何方舟对照或建议回退都视为联调未通过。静音检查要求分析失败且归档被拒绝。脚本输出只包含检查结果，结束后撤销测试会话。

本机浏览器从 `product/` 运行以下用例。机器练习的 WAV 使用省略末句的家庭素材，房间训练的 WAV 使用完整的家庭素材。浏览器从 WAV 获取麦克风流，录制、签名上传、转写、对照、建议和归档使用候选环境的实际接口。

```powershell
node tests/studio-practice-live.browser.mjs http://localhost:33128 '<合成复述 WAV 的绝对路径>'
$env:ECHO_PRODUCT_ORIGIN = 'http://localhost:33128'
$env:ECHO_STUDIO_LIVE_WAV = '<完整合成家庭素材 WAV 的绝对路径>'
node tests/studio-rounds.browser.mjs
Remove-Item Env:ECHO_STUDIO_LIVE_WAV
```

旧版 Node 联调脚本 `fullstack-smoke.mjs` 保留供历史回查。V2.1.1 的发布构建使用 `server-java/Dockerfile`。
