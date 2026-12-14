# AGENTS.md

BiliTweak 通过 `version.dll` 代理注入增强哔哩哔哩 Windows PC 客户端：去广告、调整侧栏、字体替换、禁止更新、伪装版本号、推荐流屏蔽、空降助手（跳过 BilibiliSponsorBlock 片段）、自定义 CSS。客户端安装目录下的原始文件一律不改，只新增一个 `version.dll`。

- 目标：哔哩哔哩 PC 客户端 v1.21.0，Electron 21.3.3，x64，默认安装于 `C:\Program Files\bilibili`

## 工作约定

- 修改 `src/main-hook/` 下任何文件后运行 `node tools/build-hooks.js`，它同时做打包和语法检查。
- 修改 `src/dll/` 后运行 `pwsh -File build.ps1` 确认能编译。
- 需要在真实客户端验证的改动，按下文「构建 / 安装 / 验证」通过 CDP 9333 检查；无法实测时在回复中说明。
- 新增或修改配置项、IPC 通道、运行时文件、已知范围时，同步更新本文件对应章节。
- `dist/` 是随仓库提交的预构建产物，README 的安装流程直接使用。改动源码后依次运行 `node tools/build-hooks.js`（写出 `dist/tweak-*.js`）和 `pwsh -File build.ps1 -Asar "<安装目录>\resources\app.asar"`（写出 `version.dll`、`app.patch.asar`），与源码一起提交。
- `analysis/` 是临时分析目录，已被 `.gitignore` 忽略，不要提交。
- 提交信息使用 Conventional Commits，scope 取模块名，描述用中文，例如 `fix(settings-panel): 修复字体下拉选项字号为 0`。

## 架构

三层，每层只依赖上一层的产物：

```text
[1] version.dll（原生，安装目录）
     转发系统 version.dll 导出；hook CreateFileW/CreateFile2
     把 resources\app.asar 重定向到 %LOCALAPPDATA%\BiliTweak\app.patch.asar
        │
        ▼
[2] tweak-boot.js（Electron main 进程，位于补丁 asar 内）
     - 通过 CDP 的 Page.addScriptToEvaluateOnNewDocument 给每个 webContents 注入 [3]
     - 包装 ipcMain.handle / ipcMain.on，拦截或改写指定 IPC 通道
     - 持有并持久化 settings.json，修改后广播给页面
        │
        ▼
[3] tweak-inject.js（页面，文档开始时执行）
     - 包装 fetch/XHR：在 JSON 层剔除广告、按规则屏蔽、拦截埋点
     - 注入 CSS、修改 DOM（侧栏、播放器浮层）
     - 在设置页构建「增强设置」面板，通过 IPC 读写配置
```

架构图中的 `tweak-boot.js` / `tweak-inject.js` 是 asar 内的运行时文件名；boot 与 inject 源码分别是 `src/main-hook/boot/` 和 `src/main-hook/inject/` 下的 CommonJS 模块，均由 `tools/build-hooks.js` 生成。

不能只改 `app.asar` 的原因：主窗口加载的是远程页面 `https://bilipc.bilibili.com/index.html`（客户端把它映射到本地服务）。本地 `render/biliapp.html` 只是外壳，所以页面逻辑必须在运行时注入。

## 代码地图

| 路径 | 层 | 职责 |
| --- | --- | --- |
| [src/dll/version_proxy.cpp](src/dll/version_proxy.cpp) | 1 | 导出转发、IAT hook、指纹校验、写 `dll.log` |
| [src/dll/version.def](src/dll/version.def) | 1 | 17 个导出别名（避免与 `winver.h` 原型冲突） |
| [src/main-hook/boot/](src/main-hook/boot/) | 2 | 主进程模块：`index.js`（启动顺序）、`log.js`、`settings.js`、`fonts.js`、`version.js`、`updater.js`、`sb-servers.js`（空降助手服务器列表）、`comment-image.js`（评论图片下载）、`ipc.js`、`inject.js`、`quit.js`（退出诊断） |
| [src/main-hook/inject/](src/main-hook/inject/) | 3 | 页面模块：`index.js`（初始化顺序）、`config.js`、`feed.js`、`comments.js`、`comment-images.js`（评论图片查看器与右键菜单）、`api.js`、`live.js`、`hooks.js`、`share.js`、`styles.js`、`page.js`、`sponsorblock.js`、`settings-panel.js`、`driver.js` |
| [src/main-hook/shared/](src/main-hook/shared/) | 共享 | 纯 JS 共享模块：`settings-schema.js` 统一配置默认值、校验、对外可见性与面板控件描述 |
| [tools/build-hooks.js](tools/build-hooks.js) | 构建 | CommonJS 小打包器 + 语法检查 |
| [tools/asar-patch.js](tools/asar-patch.js) | 构建 | 读取原 asar，加入两个 hook 文件，在入口前插入 `require`，生成补丁 asar 与 `stamp.bin` |
| [tools/cdp*.js](tools/) | 调试 | 连接 `--remote-debugging-port=9333`：执行 JS、截图、抓异常、导出脚本、注入文件 |
| [test/verapi_test.cpp](test/verapi_test.cpp) | 测试 | 验证 version.dll 导出转发 |
| [test/*-test.js](test/) / [test/install-regression.ps1](test/install-regression.ps1) / [test/redirect_test.cpp](test/redirect_test.cpp) | 测试 | 页面、配置持久化、CDP 失败恢复、安装保护与原生指纹回归 |
| [build.ps1](build.ps1) / [install.ps1](install.ps1) / [uninstall.ps1](uninstall.ps1) | 部署 | 编译、安装（自动 UAC 提权）、卸载 |

### tweak-boot.js 关键函数

- `settings.js` / `ipc.js`：`cfg` / `publicCfg()` / `applySettingsPayload()` / `saveCfg()`：配置的默认值、对外视图、校验写入、持久化
- `ipc.js`：`interceptCall(channel, args)`：不调用原监听器、直接返回结果的通道
- `ipc.js`：`resultTransform(channel)`：调用原监听器后改写返回值的通道
- `ipc.js`：`wrapAsyncHandler` / `wrapSyncHandler`：分别包装 `ipcMain.handle` 和 `ipcMain.on`
- `version.js`：`applyUpdaterVersion()`：同步 electron-updater 的 `currentVersion`
- `fonts.js`：`warmFonts()` / `systemFonts()` / `augmentFonts()` / `isSysFont()`：字体枚举（启动时异步预热，未就绪时同步兜底）与虚拟字体条目
- `inject.js`：`ensure(wc)` / `evalNow(wc)`：对 webContents 注册文档开始注入，并对已加载的页面立即执行一次
- `comment-image.js`：`showCommentImageMenu()` / `originalImageUrl()` / `saveCommentImage()`：显示原生右键菜单，去除图片 CDN 缩略图变换并限长下载

### tweak-inject.js 关键函数

- `config.js`：`readCfg()`：通过 `biliBridgePc.callNativeSync("store/getData", ...)` 同步拉取配置；`onChange()` 注册配置变更回调
- `api.js` / `feed.js` / `comments.js`：接口过滤：`isApiUrl` → `rewrite` → `scrubFeed`（`isAdItem` / `isBlocked` / `isLivePgcItem`）、`scrubComments`
- `api.js`：埋点：`isTelemetryUrl`
- `live.js` / `hooks.js`：隐身直播的 WebSocket 认证改写；fetch / XHR / sendBeacon 包装
- `styles.js` / `page.js`：页面：`applyStyles()`（各开关对应的 CSS 与 customCss）、`sweepAds()`、`fixSidebar()`、`applyVersion()`
- `page.js`：字体：`applyConfiguredFont()`、`applyFontVar()`
- `settings-panel.js`：设置面板：`ensureSettings()` → `buildEnhanceSection()`（按 schema 由 `groupHtml()` / `controlHtml()` 生成）/ `syncEnhanceSection()`、`dropdown()`（字体、CDN、SponsorBlock 服务器共用的下拉框）、`removeNativeFontBlock()`、`enforceSettingsActive()`
- `driver.js`：主循环：`start()` → `schedule()` → `tick()`

## 契约

### 配置

文件为 `%LOCALAPPDATA%\BiliTweak\settings.json`，读取时类型不符的键会被忽略。以下是默认值，默认值与校验规则以 [settings-schema.js](src/main-hook/shared/settings-schema.js) 为准：

```jsonc
{
  "disableUpdate": false,       // 拦截更新 IPC、electron-updater 与热补丁下载
  "fakeVersion": "",            // 非空时伪装版本号
  "cdnHost": "",                // 在线视频 CDN 主机，留空使用默认线路
  "systemFont": null,           // 选中的 sysfont_* 字体对象
  "filterFeedAds": true,        // 接口层剔除推荐流硬广 / 运营位
  "filterPromotedVideos": true, // 推荐流隐藏带稿件的商业推广视频
  "hidePageAds": true,          // CSS 隐藏页面广告位
  "hideGameEntry": true,        // 移除侧栏「游戏」，头像上移
  "hideLivePgcCards": false,    // 推荐流过滤直播/番剧/课程卡片
  "hidePlayerOverlays": true,   // 隐藏片尾推荐/充电/关注浮层
  "hideCommentAds": true,       // 评论区剔除商品推广（JSON 层）
  "cleanShareLinks": true,      // 复制分享链接时去除跟踪参数
  "showAvId": true,             // 播放页显示 AV 号，点击复制
  "blockTelemetry": false,      // 拦截 fetch/XHR/sendBeacon 埋点
  "stealthLive": false,         // 隐身进入直播间，弹幕以游客身份连接
  "sponsorBlock": true,         // 空降助手：自动跳过 BilibiliSponsorBlock 片段
  "sbCategories": ["sponsor", "selfpromo", "exclusive_access", "interaction", "intro", "outro", "preview", "filler", "music_offtopic"], // 勾选的类别执行 skip/mute
  "sbServer": "",               // BilibiliSponsorBlock 数据服务器，留空或不在列表中时使用列表首项
  "blockKeywords": [],          // 标题关键字，"/re/flags" 形式为正则；≤500 条，每条 ≤100 字符
  "blockUpNames": [],           // UP 主名匹配规则，格式同 blockKeywords
  "blockReasons": [],           // 推荐理由匹配规则，格式同 blockKeywords
  "blockMids": [],              // UP 主 mid（正整数），≤2000 个
  "hideSidebarKeys": [],        // 隐藏侧栏单项，可选：selected/dynamic/mine/upload/message/theme
  "hideHomeTabs": [],           // 隐藏首页顶部标签，可选：live/hot/bangumi/cinema
  "minDuration": 0,             // 推荐流最短时长（秒）
  "minViews": 0,                // 推荐流最低播放量（0 关闭，未知播放量保留）
  "maxAgeDays": 0,              // 推荐流最长发布天数（0 关闭，未知发布时间保留）
  "customCss": "",              // ≤64KB，注入所有页面
  "safeModeOnce": false         // 下次启动跳过全部 hook，随后自动复位
}
```

### IPC 通道（由 boot 拦截）

| 通道 | 行为 |
| --- | --- |
| `store/getData("bilitweak.settings")` | 返回 `publicCfg()` |
| `store/getData("bilitweak.sbServers")` | 返回 `{servers:[{label,url}], source}`（远程 → 缓存 → 内置）；`source` 为 `GitHub 主源` / `nkbe.top 镜像` / `本地缓存` / `内置列表` |
| `store/setData("bilitweak.settings", partial)` | 原子持久化成功后合并生效并广播 `bilitweak/settingsChange`；失败保留原配置，异步调用拒绝，同步调用返回 `false` |
| `bilitweak/sbServersChange`（广播） | 远程服务器列表更新成功后发送 `{servers:[{label,url}], source}`，页面刷新缓存及下拉选项 |
| `system/getFontsInfo` | 在原列表后追加系统字体族（`dataFont = "sysfont_" + UTF-8 hex`） |
| `config/getSystemFont` / `config/setSystemFont` | `sysfont_*` 由 hook 处理，并广播 `config/systemFontChange`；其他字体交还原逻辑 |
| `app/version` / `app/getAppInfo` | 设置了 `fakeVersion` 时改写 `version` / `install_version` |
| `update/checkForUpdate` / `update/updatePatchNow` / `update/downloadUpdate` / `update/quitAndInstall` / `update/updatePatchLater` | 开启 `disableUpdate` 时直接返回 `true` |
| `config/getIsAutoUpdate` / `config/setIsAutoUpdate` / `config/setIsForceUpdate` | 开启 `disableUpdate` 时依次返回 `false` / `true` / `true`，不执行原逻辑，客户端无法重新开启自动更新 |
| `bilitweak/showCommentImageMenu(url)` | 打开原生右键菜单；选择“保存图片”后先下载原图并确认响应类型，再显示附属于客户端窗口的另存为对话框 |

页面通过 `html[data-font]` 和 CSS 变量 `--bila-sysfont` 应用字体。

### 运行时文件（`%LOCALAPPDATA%\BiliTweak\`）

| 文件 | 说明 |
| --- | --- |
| `app.patch.asar` | 补丁 asar |
| `stamp.bin` | 原 asar 指纹：`uint64 size` + `uint64 FILETIME(UTC)` |
| `settings.json` | 配置 |
| `settings.json.<pid>.tmp` | 按进程隔离的原子保存临时文件；写完并同步磁盘后替换 `settings.json`，遇到 EPERM/EBUSY/EACCES 时短暂退避重试（最多 5 次尝试），最终失败删除临时文件 |
| `sb-servers.json` | 上游服务器列表原始 JSON 缓存 |
| `dll.log` | 第 1 层日志：`redirect armed` / `stamp mismatch` / `redirect disarmed: <原因>`（原因为 `stamp mismatch` 或 `app.asar not found`；`stamp.bin` 暂时不可读时保持当前状态） |
| `hook.log` | 第 2 层日志：`document-start injection armed`、`update IPC blocked`、`hot patch request blocked`、`settings changed`、`settings write failed:`、`ipc intercept failed:`、`sb servers updated`、`sb servers fetch failed`、`comment image save failed:`、`safe mode: skipped all hooks for this launch`、退出诊断 `quit: ...` |

## 不变量与易错点

- **模块构建**：boot 与 inject 均使用 CommonJS 模块，由小打包器封装，模块副作用只由各自的 `index.js` 按顺序初始化；模块之间不得有循环依赖。inject 的共享可变值放在 `config.js` 的 `state` 对象中，配置变更通过 `onChange()` 通知。运行 `node tools/build-hooks.js` 进行语法检查。
- **原 asar 只读**：第 1 层只重定向，不写入原文件。客户端更新替换 asar 后指纹不再匹配，DLL 自动停止重定向，客户端以原版运行，重新执行 `install.ps1` 即可恢复。
- **DLL 自识别**：DLL 内嵌 ASCII 标记 `BiliTweak/version.dll`。安装时会把非本工具的 `version.dll` 备份为 `.bak`；已有不同内容的第三方备份时停止安装。卸载只删除本工具 DLL，不覆盖后来放入的第三方 DLL，重复卸载保留已恢复文件；数据目录含重解析点时拒绝递归删除。
- **重定向范围**：只匹配 `<exe目录>\resources\app.asar`。补丁文件打不开时回退到原文件。Worker 线程每 4 秒给后来加载的 DLL 补 IAT。
- **同步 IPC**：`ipcMain.on` 对应 `sendSync`，必须在监听器设置 `event.returnValue` 时同步完成改写（`wrapSyncHandler` 用 Proxy 的 set 陷阱实现），否则会丢失回复或死锁。
- **伪装版本**：需要同时覆盖 `app.getVersion()`，并把 updater 的 `currentVersion` 设为**字符串**（传 SemVer 对象会报 `Invalid version. Must be a string`）。不合法的 semver 只用于界面显示，不参与更新比较。
- **字体枚举**：优先用 PowerShell 的 `System.Drawing.Text.InstalledFontCollection` 枚举字体族，失败才回退注册表。注册表值名含 `Arial Bold` 这类样式变体，不能直接作为 `font-family` 使用。
- **设置导航高亮**：「增强设置」不在 Vue 的 catalog 列表中，因此按滚动位置自行判断当前区块，并通过 `nav.settings_catalog.bila-ours-active` 抑制原生高亮。
- **asar 重建**：重算 offset（4 字节对齐），保留 `unpacked` / `executable` 标记，丢弃 `integrity`（该客户端版本未启用完整性校验）。
- **广告判定只看字段**（`goto`、`card_goto`、`card_type`、`is_ad`、`business_info`、`business_mark`），不按标题判定，以免误伤正常视频；其中带 `business_info.archive.aid` 的广告项属于商业推广视频，由 `filterPromotedVideos` 独立控制，其他广告仍由 `filterFeedAds` 控制。
- **广告卡片占位**：DOM 清理先定位 `.bili-video-card`，仅在直接父级为搜索页 `.video-list-item` 或首页 `.app_home--video-item` 且只包含该卡片时隐藏外层，否则隐藏卡片本身；通过 `bila-ad-hidden` class 管理隐藏状态，每轮清理移除已复用为普通结果的标记，关闭 `hidePageAds` 时清除全部标记。搜索页 CSS 只折叠直接包含 `.picture-ad-card` 的网格项，避免广告子元素造成普通视频误隐藏。
- **热补丁**：客户端自带的 `UpdateService` 在启动时拉取补丁列表（`main.log` 中的 `Patch info`），命中分桶后从 `https://dl.hdslb.com/mobile/pack/bili_win/<jobId>/` 下载 zip，解压到 `%APPDATA%\bilibili\resource\<hash>.asar`，界面版本随之变化（`resource\.version`）。这条链路不经过 electron-updater 和更新 IPC，因此 `updater.js` 在 Node `http`/`https` 与 Electron `net` 层按 URL 拦截。已下载的补丁不会被删除，开启 `disableUpdate` 只阻止之后的补丁。
- **已知无害日志**：`addScriptToEvaluateOnNewDocument failed: target closed`，来自一闪而过的 splash 窗口。
- **空降助手服务器列表**：启动时（开窗口的主进程、`sponsorBlock` 开启时）依次尝试两个源（GitHub 主源、国内镜像备源），用 `electron.net` 拉取，成功后缓存原始 JSON 到 `sb-servers.json` 并广播 `bilitweak/sbServersChange`；失败且无缓存时回退内置列表。服务器列表和匿名弹幕响应体各限制 256KB。`sbServer` 只做 https origin 格式校验，列表归属由 inject 的 `currentServer()` 判断（不在列表中按首项处理）。设置面板在服务器下拉框下方显示列表来源与节点数。
- **空降助手失败恢复**：同一视频的片段请求失败后最多请求 3 次，重试间隔为 2 秒、4 秒；旧视频或旧节点的响应不会覆盖当前片段。类别变更立即重算当前动作并恢复已取消的静音。
- **设置草稿**：文本控件按字段保留未保存输入，其他开关或窗口广播不会覆盖草稿；保存成功后只清除本次提交且提交期间未继续编辑的字段。
- **字体同步**：每个注入页面都订阅 `config/systemFontChange`，清除缓存后重新应用当前字体，无需打开设置面板。

## 扩展方法

- **新增配置项**：在 `src/main-hook/shared/settings-schema.js` 中添加一项，填写 `type`、`def`、`group` 与 `ui`，面板控件按 schema 自动生成，不需要改 `settings-panel.js`。`ui: "toggle"` 进入分组顶部的开关网格（`label` / `hint` 写在配置项上）；其他控件写成 `ui: { kind, el, label, placeholder }`，`kind` 可选 `check`、`text`、`textarea`、`lines`、`intLines`、`number`、`group`（再加 `attr` 与 `options`）、`combo`（输入框加预设下拉，再加 `options`），在分组内按 SETTINGS 中的顺序排列，相邻的 `lines`/`intLines`、`number`、`text`/`combo` 各自共用一行布局。分组内只要有 `text`/`textarea`/`lines`/`intLines`/`number`/`combo`，就会自动出现保存按钮，默认在标题栏，`GROUPS` 中写 `save: "inline"` 时放在最后一个 `text` 后面（没有 `text` 时仍放标题栏）；这些控件的值点保存（或在单行输入框按 Enter）才提交。`combo` 例外：选中预设项会立即保存该项，手动输入的内容仍等保存按钮。`check`、`group` 与开关改动即保存。`font`（`systemFont`）和 `server`（`sbServer`，带测速）是 `settings-panel.js` 里的单用途控件，不要复用到其他配置项。然后在实际使用该配置的功能模块中实现功能。
- **覆盖新的广告接口**：`isApiUrl` 加 URL，`isAdItem` 或专用的 scrub 函数加字段规则。
- **覆盖新的广告位**：在 `applyStyles()` 对应开关的 CSS 中加选择器。
- **拦截新的 IPC**：不需要原结果的放进 `interceptCall`，需要改写原结果的放进 `resultTransform`。
- **适配新客户端版本**：验证功能后更新本文件与 README 中的目标版本。侧栏结构变化时修改 `fixSidebar()` 中的 `data-fold-key`。

## 构建 / 安装 / 验证

依赖 x64 MinGW g++（自动查找 `D:\DevTools\msys64\mingw64\bin\g++.exe` 或 PATH，也可用 `-Gpp` 指定）和 Node.js。

```powershell
node tools/build-hooks.js                       # 构建 hook 并语法检查
node --test test/*-test.js                      # 隔离 Node 回归，无需客户端
pwsh -File test/install-regression.ps1          # 临时目录中的安装/卸载保护回归
node tools/cdp-selftest.js                      # 黑盒回归（需要客户端开放 CDP 9333）
pwsh -File build.ps1                                  # 编译 dist\version.dll
pwsh -File build.ps1 -Asar "<安装目录>\resources\app.asar"   # 同时重建 dist\app.patch.asar
pwsh -File install.ps1 [-InstallDir <dir>] [-DataDir <dir>]
pwsh -File uninstall.ps1 [-InstallDir <dir>] [-DataDir <dir>]
```

- `install.ps1` 会用 Node 从**当前安装的** asar 重新生成补丁；无 Node 时，只有安装的 asar 大小与 FILETIME 均匹配 `dist\stamp.bin` 才使用预构建补丁，否则停止安装。
- `tools/cdp.js` 的列表请求、握手、命令均有超时，断线拒绝待处理命令。自测超时后停止该项后续操作并等待在途 CDP 命令结束；无法证明空闲时终止测试并报告恢复失败，不与晚到命令交叉写入。自测恢复原始配置及原始 hash。
- 原生回归可用 x64 g++ 编译：`g++ -O2 -static-libgcc -static-libstdc++ -o analysis/verapi_test.exe test/verapi_test.cpp -lshell32`，再执行 `analysis/verapi_test.exe "<仓库绝对路径>\dist\version.dll"`；`test/redirect_test.cpp` 以相同参数编译（不需要 `-lshell32`）后直接运行。
- 提权后若变成另一个管理员账户，`%LOCALAPPDATA%` 会指向那个账户，此时需要显式传入 `-DataDir`。
- 从改名前的 BiliEnhance 升级：重新执行 `install.ps1`。若 `%LOCALAPPDATA%\BiliTweak` 不存在，会把旧的 `%LOCALAPPDATA%\BiliEnhance` 整体移过来（设置保留）；旧版 `version.dll` 会被识别为本工具并直接覆盖，不会备份成 `.bak`。`uninstall.ps1` 会同时清理新旧两个目录。

验证方法：给客户端加启动参数 `--remote-debugging-port=9333`（正常启动不开放端口），然后执行：

```powershell
node tools/cdp-eval.js "JSON.stringify({v2:!!window.__BILI_TWEAK__,font:document.documentElement.getAttribute('data-font')})"
node tools/cdp-screenshot.js docs/out.png
```

预期结果：首页无广告卡、无空白占位，侧栏没有「游戏」；播放页 `.ad-area` 为 `display:none`；设置页「个人信息」下方出现「增强设置」；`dll.log` 含 `redirect armed`。

## 已知范围

- 已覆盖：首页推荐流、首页运营位、搜索结果中已识别的广告卡片及其占位（DOM/CSS 层）、播放页右栏、播放器浮层、评论区推广（JSON 层）和评论图片缩放 / 旋转 / 平移查看及图片预览右键保存。
- 未覆盖：直播页、动态页的推广位。
- 未实测：评论区推广的数据形状（未登录时评论组件不发请求）；推荐流中直播/番剧卡片的形状（该版本 feed 中未观察到）。
- 评论区是 Shadow DOM（`<bili-comments>`），普通 CSS 无法穿透，只能在 JSON 层过滤。
- 评论图片由 Shadow DOM 事件路径识别（含独立回复详情 / 对话面板）。单击打开原生 `.v_gallery` 预览，支持滚轮缩放、拖动平移、Shift+滚轮横向平移、Alt+滚轮旋转及 `+` / `-` 缩放、`R` 顺时针旋转 90°、`0` 重置。客户端在 `document` 捕获阶段阻止滚轮事件传播，因此在 `window` 捕获阶段只处理当前画廊内的手势。`.v_gallery--screen` 可纵向滚动时保留原生滚轮浏览，Ctrl+滚轮仍可缩放。原生遮罩、关闭按钮、`Esc` 关闭和方向键切图不被拦截。
- 底部工具栏继承客户端字体，随原生控件显隐，缩略图可见时位于其上方。Vue 切图时保留工具栏，主图缺失期间禁用按钮，新图加载后重绑并重置。画廊关闭或祖先容器卸载时清理监听。
- 评论图片右键保存直接读取 `.v_gallery .v_gallery--screen--pic` 当前 CSS 背景地址，不依赖之前点击过哪张缩略图，切图后仍有效。页面优先使用自身的原生桥，缺失或不可调用时尝试同源父页面，均不可用时不拦截原右键事件。下载前剥除 `@` 缩略图后缀及常见查询变换参数，移除图片 CDN 主机的 `pre-` 前缀，不重新编码。接受图片响应类型与 URL 扩展名不一致的原图，按响应类型建议文件扩展名（兼容 JPEG / BMP MIME 别名，原图本身为 AVIF 时仍保存 AVIF，无类型时沿用已知图片扩展名，否则使用 `.img`）。主进程使用 Electron 原生菜单，通过 `electron.net.request` 及所属窗口的网络会话下载以沿用代理设置，仅接受 `bilibili.com` / `hdslb.com` HTTPS 主机及其子域的 `/bfs/` 图片，逐次校验重定向（最多 4 次）。单次请求超时 15 秒，单张图片下载上限 20 MiB。下载完成后才显示附属于客户端窗口的另存为对话框，取消不写文件，保存时先写同目录内独立短文件名的临时文件再替换目标文件。
- `cdnHost` 仅改写在线播放请求的 playurl JSON（UGC、番剧 `pgc/player/web(/v2)`、`pgc/player/api`、课程 `pugv`、`ogv/player/playview`；DASH 与 `durl`），保留原地址作备用线路；下载功能不在覆盖范围内。番剧与课程接口只做了字段级适配，未经实测。
- `blockTelemetry` 只拦截 fetch/XHR/sendBeacon 发往 `data.bilibili.com/v2/log/` 与 `polaris_web_conf/` 的请求，不拦截 `<script>` 加载的 SDK，也不拦截观看历史心跳 `/x/click-interface/web/heartbeat`。
- `stealthLive` 仅作用于直播窗口，拦截 `roomEntryAction` 与 `x25Kn/X` 并匿名连接弹幕；不拦截 `x25Kn/E` 和 `getInfoByUser` 入场效果，发送弹幕或礼物仍会暴露身份。
- 该客户端版本没有开屏广告和热搜接口，所以没有对应功能。
