# BiliAdBlock — version.dll 注入去除哔哩哔哩 PC 客户端首页广告

目标安装：`C:\Program Files\bilibili`（哔哩哔哩 PC 客户端 v1.11.0 / Electron 21.3.3 / Chromium 106，x64）

状态：已在本机安装（`C:\Program Files\bilibili\version.dll`，80703 字节，
sha256 `9815ccadffcaea8c2a2d33000f699b2b96a16357638c2b5734ab860fbb62c853`），
安装/卸载已做往返验证。运行日志显示 `redirect armed`，首页 feed 由 30 条（含 2 个
`goto:"ad"`）变为 28 条、0 条广告，见 `docs/home-installed.png`。原始
`resources\app.asar` 未被修改
（sha256 `44756b189fb7e56177c8c674488aaf20307ebe63b889241ea1e12f5d13f3d1fb`）。

## 结果

- 应用目录里多一个 `version.dll`，接管 `resources\app.asar` 的打开请求，把加载重定向到
  `%LOCALAPPDATA%\BiliAdBlock\app.patch.asar`（`%LOCALAPPDATA%` 即
  `C:\Users\<用户>\AppData\Local`）
- 补丁 asar 里 `main` 进程启动时挂上 DevTools 协议，在**文档开始**注入过滤脚本
- 首页推荐流里的广告（`goto:"ad"`、`business_info`、`business_card`、`card_goto:ad_*`）
  在页面拿到 JSON 之前就被剔除，不再出现广告卡/空白占位
- 原安装目录的 `app.asar`、`main` 代码一个字节都不改；卸载删掉 DLL 即恢复

## 为什么不能只改 app.asar

这个版本的主界面不是本地页面：主窗口实际加载
`https://bilipc.bilibili.com/index.html#/page/home/recommends`（客户端内置
`--host-rules="MAP bilipc.bilibili.com localhost:1601"` 的本地服务）。本地 `app.asar`
里的 `render/biliapp.html` 只是外壳，真正的首页 JS 由远端下发。

所以广告过滤必须发生在 renderer 里。做法是在 main 进程（`/main/index.js` 被 `require` 时）
注册 `web-contents-created`，对每个 webContents 执行：

1. `wc.debugger.attach("1.3")`
2. `Page.addScriptToEvaluateOnNewDocument({source})` → 每次导航在页面脚本之前注入
3. 兜底 `wc.executeJavaScript(source)`（已有其它 debugger 占用时）

注入脚本重写 `fetch` 与 `XMLHttpRequest` 的 `responseText`/`response`，只处理
`/web-interface/`、`/top/feed`、`/index/top` 等 B 站接口，按字段剔除广告条目，同时把
`business_card` 置空；另外保留 DOM 兜底（隐藏带 `--ad`/`business` 标记的卡片）。

## 目录

```
src/dll/version_proxy.cpp     version.dll 代理 + CreateFileW/CreateFile2 IAT 重定向
src/dll/version.def           17 个 version.dll 导出别名
src/main-hook/adblock-boot.js main 进程钩子（CDP document-start 注入）
src/main-hook/adblock-inject.js 页面过滤脚本（fetch/XHR/JSON/DOM）
tools/asar-patch.js           重建 app.asar（加两个 hook 文件 + 两行 require）
tools/cdp-eval.js             验证用：在页面里执行 JS
tools/cdp-screenshot.js       验证用：截主窗口
test/verapi_test.cpp          version.dll 转发自测（GetFileVersionInfo/VerQueryValue）
build.ps1                     编译 DLL / 可选重建 asar
install.ps1                   一键安装（自动 UAC 提权）
uninstall.ps1                 卸载
dist/                         构建产物（version.dll / app.patch.asar / stamp）
docs/home-installed.png       安装后首页截图
```

## 构建

需要 x64 MinGW g++（脚本会自动找 `D:\DevTools\msys64\mingw64\bin\g++.exe` 或 PATH）
和 Node.js（重建 asar 用）。

```powershell
pwsh -File build.ps1
# 或者顺带为本机 asar 生成 dist\app.patch.asar：
pwsh -File build.ps1 -Asar "C:\Program Files\bilibili\resources\app.asar"
```

`install.ps1` 会自己用 Node 从**当前安装的** `app.asar` 重新生成补丁，所以不依赖
`dist\app.patch.asar` 是否与版本匹配（没有 Node 时才回退到 dist 预构建）。

## 安装 / 卸载

```powershell
pwsh -File install.ps1
# 自定义目录：
pwsh -File install.ps1 -InstallDir "D:\apps\bilibili"

pwsh -File uninstall.ps1
```

安装需要管理员权限（只是往 `C:\Program Files\bilibili` 写一个 `version.dll`）。
补丁 asar 和 `stamp.bin` 写在当前用户的
`%LOCALAPPDATA%\BiliAdBlock`；如果提权后是另一个管理员账户，请显式传
`-DataDir "C:\Users\<你的用户名>\AppData\Local\BiliAdBlock"`。
DLL 固定读取运行客户端那个用户的 `%LOCALAPPDATA%\BiliAdBlock`，`-DataDir` 必须指向那里。

安装前若目录里已经存在一个**非本工具**的 `version.dll`，会先备份成 `version.dll.bak`；
重复安装不会覆盖自己的备份，卸载时也不会把旧备份误恢复成 mod。DLL 内嵌 ASCII 标记
`BiliAdBlock/version.dll`，脚本以此识别“这是自己的 DLL”（跨版本也有效），不依赖哈希。

## 验证

1. 启动客户端，首页不应再出现带「广告」角标的卡片，也不出现广告留下的空白卡片。
2. 日志：
   - `%LOCALAPPDATA%\BiliAdBlock\dll.log` — `redirect armed (pid ...)` 表示 DLL 已把
     `app.asar` 重定向到补丁；`stamp mismatch` 表示客户端更新过，需要重装。
   - `%LOCALAPPDATA%\BiliAdBlock\hook.log` — `document-start injection armed:`
     表示 main 钩子已经给窗口挂上注入。
3. 需要抓包/调试时用 `--remote-debugging-port=9333` 启动，页面里执行：

```powershell
node tools/cdp-eval.js "JSON.stringify({flag:!!window.__BILI_ADBLOCK_V1__})"
node tools/cdp-eval.js "(async()=>{const u=performance.getEntriesByType('resource').map(e=>e.name).find(n=>n.includes('top/feed/rcmd'));const j=await (await fetch(u,{credentials:'include'})).json();return JSON.stringify({n:j.data.item.length,ads:j.data.item.filter(x=>x.goto==='ad').length})})()"
node tools/cdp-screenshot.js docs/home-installed.png
```

返回 `ads:0` 即过滤生效；`flag:true` 表示注入脚本已在页面里。

## 更新 / 失效处理

客户端自动更新会替换 `resources\app.asar`，`stamp.bin` 里的大小 + FILETIME 不再匹配，
DLL 自动放弃重定向（客户端正常运行，广告回来）。重新执行 `install.ps1` 即可。
也可以删掉 `%LOCALAPPDATA%\BiliAdBlock` 强制重装。

## 实现细节

- **导出代理**：`version.dll` 的 17 个导出全部转到 `%SystemRoot%\System32\version.dll`，
  内部函数用 `version.def` 别名导出（避免和 `winver.h` 原型冲突）。应用启动时静态导入
  `VERSION.dll`，安装目录优先于 System32，所以本地 DLL 会被加载。
- **重定向**：`DllMain` 里先解析 `kernel32!CreateFileW`，解析 PE 导入表，把主模块
  IAT 里的 `CreateFileW`/`CreateFile2` 换成 detour（loader 可能在 DllMain 之后回填
  IAT，Worker 线程启动时再连续补几次，并每 4 秒给 app 目录下后来加载的 DLL 补 IAT）。
  detour 只对 `<exe目录>\resources\app.asar` 生效，打开补丁文件；失败回退原文件。
- **指纹**：`stamp.bin` = `uint64 size` + `uint64 FILETIME(UTC)`，由
  `install.ps1`（`LastWriteTimeUtc.ToFileTimeUtc()`）或 `asar-patch.js`
  （`statSync({bigint:true}).mtimeNs`）写入，DLL 用 `GetFileAttributesExW` 比对。
- **asar 重建**：`tools/asar-patch.js` 按 asar 头（4/8/4/JSON长度 + 4 字节对齐）
  重新分配 offset，保留 `unpacked`/`executable` 标记，丢弃原有的 `integrity` 字段
  （本版本 `EnableEmbeddedAsarIntegrityValidation` 未启用，实测可直接加载）。
- **注入时机**：`Page.addScriptToEvaluateOnNewDocument` 是文档开始执行，早于页面
  自己的模块脚本，所以首页第一次 `x/feed/rcmd` 请求就已经被接管。

## 已知范围

- 只处理首页推荐流和首页运营位（`business_card`、`business_info`、`goto:ad`）。
  播放页/直播页/动态页的推广位不在过滤规则里；在 `adblock-inject.js` 的
  `isApiUrl` / `isAdItem` 里加规则即可扩展。
- 广告条目的判定是字段级（`goto`、`card_goto`、`card_type`、`is_ad`、`business_info`、
  `business_mark`），不会按标题关键字误杀正常视频。
- `hook.log` 每次启动可能有一条
  `addScriptToEvaluateOnNewDocument failed: target closed while handling command`，
  来自启动时一闪而过、随后被销毁的窗口（splash），主窗口与播放器窗口各自都显示
  `document-start injection armed`，不影响过滤。
- 正常启动不会开放调试端口；`--remote-debugging-port=9333` 只用于本地验证。