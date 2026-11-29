# Craft — 项目工作备忘

面向 agent 的项目关键信息。产品说明见 README.md。

## 构建 / 工具链

- 本机工具链在 `$HOME/.local/share/craft-toolchain/`,构建前必须导出:
  ```bash
  export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
  export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
  ```
- APK 输出:`android/app/build/outputs/apk/{debug/app-debug.apk,release/app-release.apk}`。
- Git remote 用 SSH(`git@github.com:justmao945/craft.git`);HTTPS 无凭据,不要用。

## 启动动画架构(冷启动三段)

1. **系统启动窗口**:`windowSplashScreenAnimatedIcon` = `@drawable/boot_mark_anim`(AnimatedVectorDrawable,600ms 生长动画,见 `android/app/src/main/res/animator/boot_mark_grow.xml`;矢量本体 `boot_mark_splash.xml`,group 命名 `splash_mark`)。
2. **窗口背景**:`boot_background`(纯色 + 96dp 静态图标),只在 HTML 渲染前的极短窗口可见。
3. **HTML splash**:WebView 内静态图标 + 三点动画,接管到 settle。

校准事实:
- `boot_mark_splash.xml` 的 scale **0.35** = 实测 96dp(视口约 275dp);窗口背景 icon item 也是 96dp,两段必须同尺寸。
- `MainActivity` 里 splash 退出逻辑:**挂住 splash 视图直到 decor 画出第一帧**(2s watchdog 兜底),否则 WebView 预热期会露出空白窗口。
- 约束:`removeOnDrawListener` 不能在 `onDraw` 回调内同步调用(抛 `IllegalStateException`,进程死),必须 `decor.post` 延迟移除。
- 残余:Chromium 首合成帧在 HTML 解析完成前有约 2 帧(60ms)白底过渡,属固有行为。

## 动画类改动必须逐帧验证

间隔截图会漏 1–3 帧瞬态,用户对此不满。标准流程:

```bash
adb shell am force-stop app.craft.android && sleep 1
adb shell screenrecord --time-limit 8 /sdcard/boot.mp4 &   # 先起录制,~1.5s 后 am start
adb shell am start -n app.craft.android/.MainActivity
adb pull /sdcard/boot.mp4 /tmp/boot.mp4
ffmpeg -i /tmp/boot.mp4 -vf fps=31 /tmp/frames/f%03d.png   # 全帧率抽帧
# 逐帧量化(图标 bbox 尺寸/中心)找跳变帧;no-icon 帧即空白帧
```

注意:`adb shell screenrecord ... &` 后必须保证 `am start` 与录制并行且录制进程有 `timeout` 保护,adb 管道挂起会让 `wait` 永不返回;录制成功与否先查设备上文件大小。

## 广场作品(Square)

- 源码在 `square/<id>/workspace/src/`,契约见 `square/CONTRACT.md`(文件、运行时限制、双语言、深浅色、验收)。新增作品:写源码 → 在 `src/square/catalog.ts` 登记图标/色调/分类 → 补 `square.<id>.name|description` 中英文案;缺 bundle 或缺文案都会在类型检查时报错。
- `scripts/squarePlugin.ts` 用 `src/compiler/project.ts` 生成 `src/square/works/<id>.json` + `bundles.ts`(已 gitignore):`npm run square:build`,已包含在 `npm run build` 的 buildStart 里,编译失败直接让构建失败。不再生成 `square/<id>/dist/`。
- 单个作品验证:模拟器 → 广场 → 点选作品 → 运行。

## 界面验证(只用安卓模拟器)

- **不要在浏览器里验证界面或功能。** 浏览器 harness(dev.html、preview.html、`src/dev/` 内存桥)已删除,`npm run dev` / `npm run preview` 也不再有。所有布局、深浅色、中英文、交互验证都在下面的安卓模拟器上做。
- 截图:`adb exec-out screencap -p > /tmp/x.png`;操作:`adb shell input tap|text|keyevent`(坐标用原始像素);列表 / 状态用 `adb shell dumpsys activity` 或读 `/storage/emulated/0/Documents/Craft/*.json` 交叉确认。

## 模拟器验证

- AVD `craft`(Pixel 6 / API 35),启动:
  `ANDROID_AVD_HOME=$HOME/.config/.android/avd $ANDROID_SDK_ROOT/emulator/emulator -avd craft -no-window -gpu swiftshader_indirect -no-audio -no-snapshot-save`
- WebView 调试:`adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof app.craft.android)`,`http://127.0.0.1:9222/json` 列出页面(PreviewActivity 也占一个,装完 / 重载后要重新 forward)。
- 授权存储:`adb shell appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow`。
- 切主题:`adb shell cmd uimode night yes|no`;切应用语言:`adb shell cmd locale set-app-locales app.craft.android --locales zh-CN`(不带 `--locales` 即恢复跟随系统;`reset-app-locales` 子命令在 API 35 不存在);手势导航:`adb shell cmd overlay enable com.android.internal.systemui.navbar.gestural`。
- **App 在后台时收不到主题 / 语言配置变更**,切完先 `am start` 拉回前台再判断。
- 模型配置可以直接从 WebView 控制台写:`Capacitor.Plugins.CraftGift.setAgentConfig({...})`,每次 run 都会重新读取。
- 真实模型验证 agent:API Key 存在设备 Keystore,`adb install -r` 重装保留。`adb shell input text` 只支持 ASCII(`%s` 代空格,撇号 / 引号会被 shell 吞掉导致整条没发出去),提示词用英文。首页三条调度路径各验一次:「Open <作品名>」(open_gift → PreviewActivity + 作品卡片)、「Make the <作品名> title blue」(start_gift 已有作品 → 切到该作品会话)、「Build a tiny dice roller Gift」(start_gift 新作品)。键盘开着时第一次 BACK 只收键盘。

## Android 资源 / 依赖备忘

- `res/*.xml` 注释里不能出现 `--`(例如 `--bg`),否则 mergeDebugResources 失败。
- `androidx.webkit.WebSettingsCompat` 需要 `androidx.webkit:webkit` 依赖(`variables.gradle` 里有版本号)。

## 真机部署

- 用户的手机:vivo iQOO(via MTP)。**adb 看不到它**(USB 调试未开),不要反复试 adb。
- MTP 挂载:`gio mount 'mtp://[usb:003,021]'`(bus/dev 以 `lsusb` 实时为准),挂载点在
  `/run/user/1000/gvfs/mtp:host=...`,内部存储目录名是 `内部存储设备`。
- 拷贝安装包:`cp android/app/build/outputs/apk/release/app-release.apk "<挂载点>/内部存储设备/Download/craft-release.apk"`,手机端从 Download 手动安装。

## 会话 / 预览 / 发布(实测校准)

- 冷启动:`restored` 置位前渲染 boot 屏,`SplashScreen.hide` 只在 restored / 授权门 / 错误时调用,否则先闪默认屏(逐帧验证过)。
- **WebView 不提供 CSS safe-area-inset**:MainActivity 与 PreviewActivity 都用 `SystemBars.insetContent` 给 WebView 加 status/nav/IME margin,否则作品内容被系统栏遮挡。
- 持久化:主 agent **每轮结束**写 `context.jsonl`(`runLoop` 的 `afterRound`;子 agent 不写主上下文);`create_gift` 绑定时立即写 `conversation.json`。只在 run 结束写会丢整场会话(已踩过)。
- 预览门控:`beforePreview` 等「会话可见 + App 前台」;离开会话 agent 继续在后台跑,列表显示「等你回到会话后打开预览」,回到会话才开 PreviewActivity。
- 发布:`CraftStore.publish` 同时写 release 和 draft 指针(`hasDraft` = 两指针不同),否则发布后仍显示「有未发布的改动」;确认卡出现前先 `closePreview`,否则卡被预览盖住。
- 两段删除的确认窗口只有 **3s**,模拟器上分两次 adb tap 容易超时被重置,要在一条命令里连点。

## 提交

用 eval `commit` 命名空间(`d = await commit.draft(); await d.commit(subject, body)`);它只选中本会话编辑过的行,sed 等非工具写入或 bash `mv` 的新文件会以 `? / ◐` 列在 Review,需要 `git add` 补提交。
