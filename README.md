# BiliTweak

增强哔哩哔哩 Windows PC 客户端：去广告、评论图片缩放/旋转/移动及右键保存、调整侧栏、字体替换、禁止更新、伪装版本号、推荐流屏蔽、空降助手（跳过 BilibiliSponsorBlock 片段）、自定义 CSS。

工作方式是在客户端目录放一个 `version.dll`，运行时加载补丁，不修改客户端的任何原始文件。

## 环境要求

- 哔哩哔哩 PC 客户端 v1.21.0（x64）
- PowerShell 5.1 或更高版本（Windows 自带的 `powershell` 或 PowerShell 7 的 `pwsh`）
- Node.js（安装时用它按本机客户端生成补丁；未安装时仅在原始 asar 指纹与预构建补丁匹配时允许安装，不匹配需安装 Node.js 后重试）

## 安装

双击 `install.cmd`，或执行：

```powershell
powershell -File install.ps1    # 会自动请求管理员权限并关闭客户端
```

客户端不在默认目录 `C:\Program Files\bilibili` 时，加上 `-InstallDir "<安装目录>"`。

安装后正常启动客户端，在「设置」页「个人信息」下方的「增强设置」中调整各项功能。

点击评论区图片打开客户端原生预览。底部工具栏随原生控件一起显隐，多图时位于缩略图上方。

- 滚轮缩放。图片可纵向滚动时，滚轮上下浏览，按住 `Ctrl` 再滚动可缩放。
- 按住左键拖动平移，`Shift` + 滚轮横向平移，`Alt` + 滚轮旋转。
- `+` / `-` 缩放，`R` 顺时针旋转 90°，`0` 重置。方向键切图，点击遮罩、关闭按钮或按 `Esc` 退出。

评论区图片和图片预览界面均可右键选择「保存图片」。先通过客户端网络会话下载原图，再弹出另存为窗口。文件扩展名按实际响应类型确定，不保存缩略图、不重新编码。

## 客户端更新后

客户端更新会替换原文件，BiliTweak 检测到后自动停用，客户端以原版运行。重新执行 `pwsh -File install.ps1` 即可恢复。

## 卸载

双击 `uninstall.cmd`，或执行：

```powershell
powershell -File uninstall.ps1
```

卸载保留其他工具的 `version.dll`；重复卸载不会删除已恢复的第三方 DLL。若安装时发现当前第三方 DLL 与已有 `.bak` 内容不同，会停止安装并保留两者。

## 出问题时

- 在「增强设置」的高级分组中勾选「下次启动临时禁用全部增强（仅一次）」，下次启动会跳过全部修改，之后自动复位。
- 配置与日志位于 `%LOCALAPPDATA%\BiliTweak\`：`settings.json`、`dll.log`、`hook.log`。
- 若提权后切换成了另一个管理员账户，安装和卸载时需加 `-DataDir "<原账户的 %LOCALAPPDATA%>\BiliTweak"`。

## 致谢

- [BilibiliSponsorBlockPC](https://github.com/liumingye/BilibiliSponsorBlockPC)：参考了部分代码。
- [BiliLoader](https://github.com/JoinChang/BiliLoader)：参考了部分功能。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。

## 免责声明

本项目仅供学习与技术研究参考，请在下载或获取后 24 小时内删除，不保证适用于任何特定用途。使用本项目即表示你已了解并自愿承担相关风险；因使用本项目产生的任何直接或间接损失，项目作者不承担责任。

使用者应自行遵守哔哩哔哩相关用户协议、服务条款及适用的法律法规。请勿将本项目用于任何违法违规或侵害他人合法权益的用途。
