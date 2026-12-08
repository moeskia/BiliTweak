# BiliAdBlock — version.dll 注入增强哔哩哔哩 PC 客户端

目标安装：`C:\Program Files\bilibili`（哔哩哔哩 PC 客户端 v1.11.0 / Electron 21.3.3 / Chromium 106，x64）

状态：已在本机安装并逐项验证。

- 加载器 `C:\Program Files\bilibili\version.dll`（80703 字节，
  sha256 `9815ccadffcaea8c2a2d33000f699b2b96a16357638c2b5734ab860fbb62c853`）
- 原始 `resources\app.asar` 未被修改
  （sha256 `44756b189fb7e56177c8c674488aaf20307ebe63b889241ea1e12f5d13f3d1fb`）
- 安装/卸载做过往返验证；日志里可见 `redirect armed` 与 `document-start injection armed`

## 已实现的功能

1. **侧栏**：移除头像下方的「游戏」项；头像下移到它原来的位置
   （`li[data-fold-key="game"]` 删除，`li[data-fold-key="space"]` 插到 upload 之前）
2. **播放页右侧广告**：`.ad-area` / `.picture-ad-card` 等广告位被 CSS 隐藏且不占高度；
   接口返回里的 `goto:"ad"` / `business_info` 条目仍在 JSON 层被剔除
3. **设置 → 增强设置**（位于个人信息下面，导航第一项）
   - 字体选择：列出全部 Windows 已安装字体（GDI+ `InstalledFontCollection` 枚举真实字体族，含中文字体），
     选中即写入配置并全局生效；常规设置里原有的字体设置已移除，只保留增强设置里的这一处
   - 禁止自动更新：拦截 `update/checkForUpdate`、`update/updatePatchNow`，
     并包住 `electron-updater` 的 `checkForUpdates` / `downloadUpdate` / `quitAndInstall`
   - 伪装版本号：留空用真实版本；填写后 `app/version`、`app/getAppInfo.version`、`install_version`、
     关于页“当前版本”都显示伪装的版本；同时覆盖 `app.getVersion()` 和 electron-updater 的 `currentVersion`，更新检测会按伪装版本比较（例如 9.9.9 时日志为 `Update for version 9.9.9 is not available`）
   - 过滤与界面：逐项开关接口层广告过滤、页面广告 CSS、侧栏游戏入口、推荐流直播/番剧/课程卡片过滤、播放器片尾推荐/充电/关注浮层隐藏、评论区商品推广去除、埋点上报拦截
   - 推荐屏蔽：按标题关键字（支持正则）、UP 主 mid、最短时长过滤推荐流
   - 自定义 CSS：任意样式文本，保存后立即注入所有页面
   - 版本自检：未经验证的客户端版本会在增强设置顶部显示警告
4. **安全模式**：勾选「下次启动临时禁用全部增强（仅一次）」后，下一次启动会跳过所有 hook
   （不注入页面脚本、不改版本号、不接管 IPC），并在日志写入 `safe mode: skipped all hooks for this launch`，
   标志位自动复位，第三次启动恢复正常

截图：`docs/home-installed.png`（首页无广告）、`docs/settings-enhance-v2.png`
（增强设置的实际样式，截图为测试值：Times New Roman；下拉展开样式见 `docs/settings-enhance-dropdown.png`；
默认是 HarmonyOS Sans / 不勾选 / 留空）、`docs/player-right-adblock.png`
（播放页右栏无广告）。

## 为什么不是简单改 app.asar

主界面不是本地页面：主窗口加载 `https://bilipc.bilibili.com/index.html`
（客户端把该域映射到自己的本地服务）。本地 `app.asar` 里的 `render/biliapp.html`
只是外壳，真正的 UI JS 由这个页面提供。

所以逻辑分成两层：

1. `version.dll` 把 `resources\app.asar` 重定向到 `%LOCALAPPDATA%\BiliAdBlock\app.patch.asar`
2. 补丁 asar 在 main 进程启动时挂 DevTools 协议，用
   `Page.addScriptToEvaluateOnNewDocument` 在**文档开始**注入页面脚本；
   页面脚本负责 DOM/接口过滤、侧栏调整、增强设置面板
3. main 进程同时接管 IPC：字体列表/字体设置、版本号、更新检查、设置持久化

## 目录

```
src/dll/version_proxy.cpp        version.dll 代理 + CreateFileW/CreateFile2 IAT 重定向
src/dll/version.def              17 个 version.dll 导出别名
src/main-hook/adblock-boot.js    main 进程：注入、字体、更新、版本、IPC 包装
src/main-hook/adblock-inject.js  页面：广告过滤、侧栏、增强设置、字体应用
tools/asar-patch.js              重建 app.asar（加两个 hook 文件 + 两行 require）
tools/cdp.js                     cdp-*.js 共用的连接与 send
tools/cdp-eval.js                验证用：在页面里执行 JS（MATCH 选择窗口）
tools/cdp-screenshot.js          验证用：截指定窗口
tools/cdp-console.js             验证用：抓页面异常
tools/cdp-dump-scripts.js        分析用：导出页面已加载脚本
tools/cdp-run-file.js            验证用：把脚本文件注入当前页面
test/verapi_test.cpp             version.dll 转发自测
build.ps1                        编译 DLL / 可选重建 asar
install.ps1                      一键安装（自动 UAC 提权）
uninstall.ps1                    卸载
dist/                            version.dll / app.patch.asar / stamp.bin
docs/                            验证截图
```

## 增强设置的持久化

`%LOCALAPPDATA%\BiliAdBlock\settings.json`：

```json
{
  "disableUpdate": false,
  "fakeVersion": "",
  "systemFont": null,
  "filterFeedAds": true,
  "hidePageAds": true,
  "hideGameEntry": true,
  "hideLivePgcCards": false,
  "hidePlayerOverlays": true,
  "hideCommentAds": true,
  "blockTelemetry": false,
  "blockKeywords": [],
  "blockMids": [],
  "minDuration": 0,
  "customCss": "",
  "safeModeOnce": false
}
```

页面通过白名单通道读写同一份配置：

- `store/getData("biliadblock.settings")` → 当前配置（含只读 `compat: { app, electron, verified }`）
- `store/setData("biliadblock.settings", { ... })` → 保存并立即生效，未传的键保持不变
- 字体选择走 `config/setSystemFont`；`sysfont_<hex>` 条目由 main 钩子生成并接管，
  其余（系统默认 / HarmonyOS）仍交给客户端原逻辑

字体条目的 `dataFont` 形如 `sysfont_417269616c`（UTF-8 十六进制），页面脚本据此设置
`html[data-font]` 与 CSS 变量 `--bila-sysfont`，样式规则见 `adblock-inject.js` 的 `CSS`。
常规设置里原有的字体设置已经隐藏，字体选择只在「增强设置」中出现。

> 伪装版本号只影响客户端展示与 `app/getAppInfo.version`（请求头/统计里使用的版本字段），
> 不会改安装包、`package.json` 或文件名。

## 构建

需要 x64 MinGW g++（脚本自动找 `D:\DevTools\msys64\mingw64\bin\g++.exe` 或 PATH）
和 Node.js。

```powershell
pwsh -File build.ps1
pwsh -File build.ps1 -Asar "C:\Program Files\bilibili\resources\app.asar"
```

`install.ps1` 会用 Node 从**当前安装的** `app.asar` 重新生成补丁，因此
`dist\app.patch.asar` 只是离线回退。

## 安装 / 卸载

```powershell
pwsh -File install.ps1
pwsh -File install.ps1 -InstallDir "D:\apps\bilibili"
pwsh -File uninstall.ps1
```

安装需要管理员权限（写入安装目录的 `version.dll`）。补丁与配置写在
当前用户的 `%LOCALAPPDATA%\BiliAdBlock`；如果提权后是另一个管理员账户，请显式传
`-DataDir "C:\Users\<你的用户名>\AppData\Local\BiliAdBlock"`。

安装前若已有**非本工具**的 `version.dll`，会备份成 `version.dll.bak`；重复安装不会
覆盖自己的备份，卸载时也不会误恢复。DLL 内嵌 ASCII 标记 `BiliAdBlock/version.dll`
用于识别自身。

## 验证

1. 首页：广告卡消失、无空白占位；侧栏没有「游戏」，头像在它原来的槽位。
2. 播放页：右栏 `.ad-area` 的 `display` 为 `none`、高度 0。
3. 设置：个人信息下面出现「增强设置」，字体下拉 432 项（默认 + HarmonyOS + 430 个真实系统字体族），
   切换字体后 `html[data-font]` 与正文 `font-family` 变化；勾选禁止更新并填
   `9.9.9` 保存后，关于页版本变为 `9.9.9`，点击“检查更新”只会在 `hook.log` 里留下
   `update IPC blocked`。
4. 日志：
   - `%LOCALAPPDATA%\BiliAdBlock\dll.log`：`redirect armed` / `stamp mismatch`
   - `%LOCALAPPDATA%\BiliAdBlock\hook.log`：注入、字体、更新拦截、设置变更
5. 调试启动（正常启动不开放端口）：

```powershell
# 启动参数加 --remote-debugging-port=9333
node tools/cdp-eval.js "JSON.stringify({v2:!!window.__BILI_ADBLOCK_V2__,font:document.documentElement.getAttribute('data-font')})"
node tools/cdp-eval.js "(async()=>{const u=performance.getEntriesByType('resource').map(e=>e.name).find(n=>n.includes('top/feed/rcmd'));const j=await (await fetch(u,{credentials:'include'})).json();return JSON.stringify({n:j.data.item.length,ads:j.data.item.filter(x=>x.goto==='ad').length})})()"
node tools/cdp-screenshot.js docs/settings-enhance-v2.png
```

## 更新 / 失效处理

客户端自动更新会替换 `resources\app.asar`，`stamp.bin` 的大小 + FILETIME 不再匹配，
DLL 自动放弃重定向（客户端正常运行，增强失效）。重新执行 `install.ps1` 即可；
也可以删掉 `%LOCALAPPDATA%\BiliAdBlock` 强制重建。

## 实现细节

- **导出代理**：17 个 `version.dll` 导出全部转到 `%SystemRoot%\System32\version.dll`；
  内部函数用 `version.def` 别名导出，避免与 `winver.h` 原型冲突。
- **重定向**：`DllMain` 解析 `kernel32!CreateFileW`，改主模块 IAT；
  Worker 线程启动时连续补几次并每 4 秒给安装目录下后来加载的 DLL 补 IAT。
  detour 只匹配 `<exe目录>\resources\app.asar`，打开补丁文件，失败回退原文件。
- **指纹**：`stamp.bin` = `uint64 size` + `uint64 FILETIME(UTC)`，由
  `install.ps1`（`LastWriteTimeUtc.ToFileTimeUtc()`）或 `asar-patch.js`
  （`statSync({bigint:true}).mtimeNs`）写入，DLL 用 `GetFileAttributesExW` 比对。
- **asar 重建**：按 asar 头（4/8/4/JSON 长度 + 4 字节对齐）重新分配 offset，
  保留 `unpacked`/`executable` 标记，丢弃原 `integrity` 字段（本版本未启用完整性校验）。
- **同步 IPC 改写**：Electron 的 `ipcMain.on` 处理 `sendSync`，必须在监听器设置
  `event.returnValue` 的瞬间完成转换；这里用 Proxy 在 set 陷阱里直接写入真实 event，
  否则会丢回复或死锁。
- **导航高亮**：增强设置按钮是后注入的，不在 Vue 的 settings catalog 列表里。
  这里按滚动位置自行判断当前区块（进入设置页顶部即视为增强设置，滚动到“常规设置”标题后才切回）：命中增强设置时给 `nav.settings_catalog` 加
  `bila-ours-active`，用 CSS 把“常规设置”恢复为未选中样式（`--text2` 灰、字重 400、隐藏左侧竖条）；离开后移除该 class，
  完全交还原生高亮，避免截图里两个导航项同时高亮。- **伪装版本与更新检测**：`electron-updater` 的 `ElectronAppAdapter.version` 每次读
  `app.getVersion()`，而 `AppUpdater` 在构造时把 `currentVersion` 缓存成 `SemVer` 对象。
  这里同时做两件事：覆盖 `app.getVersion()` 返回伪装值；在 updater 实例创建或设置变化时
  把 `currentVersion` 同步为伪装版本字符串（该客户端 UpdateService 要求字符串，
  传 SemVer 对象会报 `Invalid version. Must be a string`）。因此伪装成高于线上的版本
  （如 9.9.9）后，无论启动自动检查还是手动“检查更新”，都只会得到“not available”，
  不再弹新版本提示。非法的 semver 字符串会被更新比较忽略（仍用于界面显示）。
- **字体枚举**：优先 `powershell.exe` + `System.Drawing.Text.InstalledFontCollection`
  枚举真实字体族（中文名正确，含 `Arial Black`、`Times New Roman` 这类带空格的名字），
  失败才回退 `reg.exe`。此前用注册表值名会把 `Arial Bold` 等样式变体当成字体族，
  这类“伪字体名”带空格但 CSS 匹配不到，正是“字体名含空格无法使用”的原因；
  现在只列出可直接用于 `font-family` 的真实字体族，空格名（含中文名）均实测可用。

## 已知范围

- 首页推荐流、首页运营位、播放页右栏广告已处理；直播页/动态页的推广位未覆盖，
  在 `isApiUrl` / `isAdItem` / CSS 选择器里加规则即可扩展。
- 广告判定是字段级（`goto`、`card_goto`、`card_type`、`is_ad`、`business_info`、
  `business_mark`），不会按标题误杀正常视频。
- 侧栏头像下移只处理桌面侧栏；若客户端未来改结构，需要更新
  `fixSidebar()` 里的 `data-fold-key`。
- `hook.log` 每次启动可能有一条
  `addScriptToEvaluateOnNewDocument failed: target closed while handling command`，
  来自一闪而过的 splash 窗口，不影响主窗口/播放器窗口的注入。
- 伪装版本号不会改变更新源比较结果之外的任何文件；禁止更新默认关闭。
- 开屏广告（hideSplash）：此客户端版本未观察到启动 splash 页面或请求，无此功能。
- 热搜隐藏（hideSearchHot）：搜索框占位符为静态文本，无热搜 API，无此功能。
- 评论区是 Shadow DOM 组件（`<bili-comments>`），商品推广通过 JSON 层过滤（`hideCommentAds`），
  普通 CSS 无法穿透 Shadow DOM。未登录时评论组件不发起请求，推广卡片路径未经实测。
- 推荐流直播/番剧/课程卡片（hideLivePgcCards）：此版本 feed 中未观察到 live/pgc 卡片，
  过滤逻辑基于字段匹配（`goto`/`card_goto`/`room_info`），形状未经实测。
- 埋点拦截（blockTelemetry）不覆盖 `<script>` 标签加载的 SDK（如 bili-collect.js），
  仅拦截 fetch/XHR/sendBeacon 发出的 `data.bilibili.com/v2/log/` 和 `polaris_web_conf/` 请求。
  不拦截 `/x/click-interface/web/heartbeat`（观看历史心跳）。
