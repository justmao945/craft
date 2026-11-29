# Craft

Craft 是一个 Android 端的「自生长」宿主应用：不产出独立 APK，而是根据用户需求为自己增加功能模块——**Gift**（工具、效率模块、小游戏均可）。每个 Gift 有独立的多文件 TSX 源码（git 仓库）、单一项目会话、专属 agent、Draft/Release 构建与版本历史。

界面语言与深浅色主题都跟随系统，应用内没有单独开关：系统语言是中文时显示中文，其余语言一律显示英文；中文界面中的 Gift/Gifts 译为「作品」，代码与存储契约保留 `Gift` 命名。

## 已实现

- 首页即 AI：打开就是和 Craft 的通用对话，没有底部 Tab。标题栏 ☰ 打开侧边抽屉（新作品、聊天、作品列表 + 搜索、广场、模型设置），作品不再各占一页
- 每个作品只有一个项目会话；通用会话有独立固定工作目录，用于问答、草稿和普通文件
- 通用会话的聊天记录、完整模型上下文、文件和未发送草稿均持久化，可在后续版本叠加记忆功能
- 聊天式工作区：回复按 Markdown 渲染，新消息自动吸底，上滑阅读时出现「回到底部」
- 作品：抽屉里点一行即运行（优先 Release，没有构建则进入会话）；长按进入删除确认，再点一次确认删除。顺序固定：已发布的按发布日期、开发中的按创建日期，新的在前，点击不打乱；已发布的状态带发布日期
- 输入即匹配：首页输入作品名时，本地在输入框上方列出可打开的作品和未安装的广场作品，点一下直接打开，不经过模型；没命中才作为消息发送
- 快捷访问：输入框左边的图标展开面板，「快捷访问」是用户加的作品（顺序即添加顺序），「最近访问」按首次打开排序、之后不再变动
- 作品运行界面有原生顶栏：✕ 关闭、作品名、⋮ 菜单（进入开发、加到快捷访问 / 移除）；菜单动作通过 `CraftRuntime.previewAction` 事件交给 App，原生 Toast 反馈
- 广场：随包内置 6 个做好的作品（专注计时器、轻量记账、习惯打卡、旅行手帐、单词卡片、喝水记录）。「运行」不安装直接打开；「开发」首次安装成一个 Gift 并进入会话，可在此基础上继续开发
- 会话与 agent 解耦：离开会话、打开抽屉或切到其他页面都不中断任务，抽屉里的作品行实时显示各 agent 状态；预览只在其会话位于前台且 App 在前时打开，否则 agent 等待回到会话
- 模型上下文每轮落盘、新作品绑定后立即保存会话：进程被杀最多丢失进行中的一轮
- 系统返回手势 / 返回键在所有页面与弹层生效，由上到下逐层关闭（确认弹层 → 版本记录 → 菜单 → 设置页 / 广场页 → 抽屉 → 作品会话回到首页），首页再返回则回到桌面
- 自研 AgentRuntime：响应 Schema 校验、18 个工具、循环无固定轮数上限（模型自然停 / 手动停止 / 请求失败）、发布需用户确认
- 首页对话调度作品：通用 agent 有 `list_gifts` / `open_gift` / `start_gift`——说「打开记账」直接运行并在对话里留下作品卡片；说「做一个 X」或「把 X 改成 Y」则把需求交给对应作品的会话（没有则新建）去构建，首页不重复执行
- 一个 Gift 绑定一个主 agent，可 `delegate_task` 委派独立上下文的子 agent
- `edit_file` 精确字符串替换（多处匹配需 `replace_all`）、`read_file` 按 `offset/limit` 行分片
- 完整模型上下文 JSONL 持久化 + snapcompact 式图片压缩（见下）
- esbuild-wasm + Web Worker 本地编译，独立 Android Preview WebView
- 真实截图、语义树、点击、输入和日志工具
- JGit 版本管理：快照 = git commit（id 即 commit hash），回滚 = checkout + clean + 新 commit，历史线性
- 会话状态恢复：冷启动回到上次会话（没有则首页对话），恢复未发送草稿；恢复完成前停留在启动画面，不闪默认屏
- Android Keystore 加密保存模型 API Key

## 持久化设计

所有数据位于系统共享目录 `/storage/emulated/0/Documents/Craft/`，全部原生实现，无浏览器适配层。卸载 App 不会删除该目录；只有用户手动删除文件，或在 App 内明确删除某个作品时才会移除对应数据。Android 11 及以上需要用户在系统设置中授予「所有文件访问」，Android 10 及以下使用存储运行时权限。旧版本的应用私有 `<filesDir>/craft/` 数据会在授权后自动复制到共享目录，不覆盖已有文件，也不自动删除旧副本。重装后原 API Key 密文无法由新 Keystore 密钥解密，需要在模型设置中重新填写。

```text
Documents/Craft/gifts.json                        Gift 注册表（id、name、squareId?、createdAt、publishedAt?、releaseSnapshotId?、updatedAt）
Documents/Craft/<giftId>/workspace/**             源码（git 仓库，.git 对 agent 不可见）
Documents/Craft/<giftId>/snapshots/<commit>/meta.json  { id, message, createdAt, buildId? }
Documents/Craft/<giftId>/builds/<id>/{app.js,app.css}  不可变构建产物
Documents/Craft/<giftId>/draft.json / release.json     Draft / Release 指针
Documents/Craft/<giftId>/conversation.json        UI 会话（user/assistant 展示记录）
Documents/Craft/<giftId>/context.jsonl            完整模型上下文（含 tool 调用与 reasoning）
Documents/Craft/<giftId>/context-archive-<ts>.jsonl    每次压缩新建一份原始归档
Documents/Craft/.general/workspace/**                通用会话固定工作目录（草稿与普通文件）
Documents/Craft/.general/conversation.json           通用会话聊天记录
Documents/Craft/.general/context.jsonl               通用会话完整模型上下文
Documents/Craft/.general/context-archive-<ts>.jsonl   通用会话压缩归档
Documents/Craft/session.json                      { conversation, drafts, opened, pinned }（conversation 为 Gift id 或 __general__；opened 记录每个作品首次打开的时间，pinned 是用户加到快捷访问的作品 id 或 square-<id>）
Documents/Craft/agent-config.json                 模型配置（apiKey 加密）
```

仅内存保存：运行中状态、确认弹窗、Preview 前台状态（可由 draft/release 指针重建）。通用会话与作品均持久化；删除作品只级联删除该作品的产物，不影响通用会话。

## 上下文管理（snapcompact 式图片压缩）

- 主上下文为完整 `ModelMessage[]`，每轮全量发送；截图只保留最新一张，上一轮截图替换为占位文本
- 触发基于**模型上报的 `usage.prompt_tokens`**（参考 omp）：达到「上下文窗口 × 触发比例」即压缩，两项均可在侧边栏「模型设置」配置，默认 1M 窗口 × 30% = 300k tokens
- 压缩保留最近约 20k 字符原文，较早消息先**原样归档为新 JSONL 文件**，再渲染成分页 PNG（1536px 宽、等宽字体、中英混排自动换行）；归档体积过小（< 20k 字符）时跳过，避免无效重复压缩
- 渲染前先减量：tool 结果截头尾（2000 字符，0.6 头部比）、tool 参数值 500 / 整调用 2000 字符上限
- 页数预算 8 页，**超出丢弃最旧页**；被丢弃细节仍可通过 `list_context_archives` / `read_context_archive` 工具按需找回
- 切点绝不落在 tool 结果上，保持 tool_call/tool 配对
- **恢复**（参考 omp overflow recovery）：请求报上下文超限错误、或 `finish_reason=length` 截断时，先强制本地压缩再重试一次；压缩无进展（无可归档内容）则保留原状
- 压缩说明附**累计文件操作清单**（`(Read)`/`(Write)`/`(RW)` 标记，超 20 个折叠），模型可据此恢复工作状态
- 循环与 omp 对齐：主/子 agent 均无固定轮数上限，终止条件为模型自然停、用户点停止按钮或请求失败；每轮做相同的压缩检查与恢复
- 冷启动从 `context.jsonl` 无损恢复；无该文件的旧会话退化为 user/assistant 文本回放
- 主 agent 每轮结束就把完整上下文写盘（子 agent 不写主上下文），新作品在 `create_gift` 绑定时立即保存已有会话记录

## Agent 工具（18 个）

通用会话开放 `list_files` / `read_file` / `write_file` / `edit_file`、两个历史归档工具，以及调度作品的 `list_gifts` / `open_gift` / `start_gift`；文件目标固定为 `.general/workspace/`，不能直接读写作品源码，也不能构建、预览、发布或委派子 agent——要做这些，`start_gift` 把需求交给作品自己的会话。

| 工具 | 作用 | 未绑定 | 主 agent | 子 agent |
|---|---|---|---|---|
| `create_gift` | 创建并绑定 Gift（仅一次；绑定后同一任务的后续轮次自动解锁作品工具） | ✅ | — | — |
| `list_files` / `read_file` / `write_file` / `edit_file` | 源码读写、分片读取、精确编辑 | — | ✅ | ✅ |
| `build_gift` | 编译 → Draft → 打开真实 Preview | — | ✅ | ✅ |
| `inspect_preview` / `screenshot_preview` | 语义树 / 截图 | — | ✅ | ✅ |
| `click_preview` / `input_preview` / `preview_logs` | 预览交互与日志 | — | ✅ | ✅ |
| `list_context_archives` / `read_context_archive` | 压缩归档回读 | — | ✅ | ✅ |
| `delegate_task` | 委派子 agent（禁止嵌套） | — | ✅ | ❌ |
| `publish_gift` | git commit + 发布，需用户确认 | — | ✅ | ❌ |
| `list_gifts` / `open_gift` / `start_gift` | 通用会话调度作品：列出、直接运行、把需求交给作品会话（新建或已有） | — | — | — |

## 技术栈

React · TypeScript · Vite · Capacitor 7 · Java Android（JGit）· esbuild-wasm · Zod

模型接口默认 DeepSeek Chat Completions（`deepseek-flash`），思考档位为官方 `none / low / high / max`（默认 high；旧别名 minimal→low、medium/xhigh→high 在读取配置时归一化）。工具轮次间保留 `reasoning_content`，Android 网络请求走 CapacitorHttp。

广场作品在构建时由 `scripts/squarePlugin.ts` 用与应用内相同的编译核心打包成 `src/square/works/<id>.json`（源码 + 产物，按需加载）。首次使用时安装成一个 Gift：写入源码、保存 Release 构建、发布首个快照；此后它与 agent 开发的作品没有区别，可以运行、继续开发、回滚和删除。

## 构建

需要 JDK 21 和 Android SDK（minSdk 26）。可复用本机已有工具链：

```bash
npm install
npm run build        # runtime 资源 + 广场作品打包 + tsc + vite
npm run lint
npm run cap:sync
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
cd android && ./gradlew assembleDebug
```

APK 输出：`android/app/build/outputs/apk/debug/app-debug.apk`

```bash
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
$ANDROID_SDK_ROOT/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

## 模拟器验证界面

没有浏览器 harness：界面、主题、语言和交互一律在安卓模拟器上验证，方法见 `AGENTS.md`（AVD `craft`、截图、输入、切主题 / 语言）。构建 debug 包后 `adb install -r` 即可，API Key 与数据在重装后保留。

## 关键边界

- Gift 是 Craft 内部模块，不导出独立 APK
- 通用会话固定使用 `.general/`，与所有作品目录隔离；会话和草稿不是一次性数据
- Gift 间无相互数据权限；`@craft/sdk` storage 按 `giftId + environment` 命名空间隔离
- Draft 与 Release 数据命名空间分离，Release 不包含测试控制 Bridge
- 回滚只回滚代码，不回滚模块 storage 数据或外部副作用
- 仅支持内置 React、React DOM 和 `@craft/sdk`，不支持任意 npm 包

## 源码结构

```text
src/agent/AgentRuntime.ts   主/子 agent 循环、工具执行、压缩触发、逐轮上下文落盘
src/agent/context.ts        纯函数：JSONL 编解码、行分片、精确编辑、压缩切点
src/agent/contextImage.ts   归档序列化 + 分页 PNG 渲染（帧预算、丢最旧页）
src/conversations.ts        会话/agent 宿主：后台运行、预览前台门控、会话持久化
src/foreground.ts           App 前后台状态（Capacitor App 插件）
src/components/             PageHeader（返回 + 居中标题）、Markdown 渲染、系统返回手势 useBackGesture
src/compiler/               本地 TSX Worker 编译器；project.ts 是与打包脚本共用的编译核心
src/native/craft.ts         Capacitor 原生契约（giftStore / runtime）
src/runtime/                Gift 的 React/SDK Runtime
src/i18n.ts                 中英文字典与系统语言检测
src/square/catalog.ts       广场作品目录；works/ 是生成的产物，不入库
square/<id>/workspace/      广场作品源码，契约见 square/CONTRACT.md
android/                    原生 Gift 存储（JGit）、Preview WebView、插件桥接
scripts/                    Runtime、WASM 资源与广场作品打包
```
