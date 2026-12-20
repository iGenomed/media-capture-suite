# 视频捕获 Media Capture Suite

**一键把网页视频保存为单个可播放的 MP4：在浏览器内完成合并，不需要 ffmpeg，不需要命令行，也不会得到一堆 `.ts` 文件。**

[English](README.md) | 简体中文

![弹窗：一个视频，一个按钮](docs/screenshots/popup-zh.png)
![保存：合并为一个 MP4](docs/screenshots/saver-done-zh.png)

支持 Edge / Chrome（Manifest V3）与 Firefox（Manifest V2，临时加载）。

---

## 为什么有 v2

v1 把看到的所有媒体地址都列出来，并排提供六个同等权重的按钮（复制直链、复制 ffmpeg 命令、下载单文件、下载播放列表、新标签打开……）。在 HLS 站点上，这意味着列表里会有数百条 `.ts` 分片链接，而没有任何一个按钮能直接给出"能播的视频"。用户只能随手点：点"下载播放列表"得到的是一个 `.m3u8` 文本文件，点下载分片得到的是一堆 `.ts`，都播不了。

v2 的做法不是把选择讲清楚，而是把选择去掉：

| | v1.0.1 | v2.0.0 |
|---|---|---|
| 列表内容 | 播放列表 + 每个 `.ts` 请求 | 只列播放列表；`.ts` 在捕获层丢弃 |
| 可用操作 | 6 个并列按钮 | 1 个主按钮：**保存为 MP4** |
| 产物 | `.m3u8` / 一堆 `.ts` / 依赖 ffmpeg | 一个成品 `.mp4` |
| 是否需要 ffmpeg | 需要 | 不需要（内置合并引擎） |
| 进度与取消 | 无 | 进度条 + 取消 |
| 界面语言 | 仅中文 | 中文 + English |
| 技术工具 | 摆在最显眼处 | 折叠进「高级选项」 |

## 功能

- **单一动作**：选中检测到的视频，点「保存为 MP4」，选保存位置，完成。
- **浏览器内合并**（不重编码、不依赖 ffmpeg）：
  - MPEG-TS 转 fMP4：使用 [mux.js](https://github.com/videojs/mux.js) 7.0.3（Apache-2.0）；
  - fMP4（带 `#EXT-X-MAP`）：初始化分片 + 媒体分片直接拼接；
  - AES-128 加密流：先用 WebCrypto 解密再封装。
- **边下边写盘**：Chromium 通过 File System Access API 直接写入所选文件，1 GB 以上的视频无需全部驻留内存；无文件选择器时（Firefox 或接口被禁用）流式写入浏览器托管存储（OPFS）后自动下载，内存缓冲仅作最后兜底。
- **自动解析主播放列表**（master playlist），选最高码率清晰度。
- **独立标签页执行**，关闭弹窗不会中断合并；带进度条与取消按钮。
- **明确的回退**：DRM / SAMPLE-AES、直播流、网络错误、未知格式不会静默失败，而是给出可直接复制的 `ffmpeg` 命令。
- **中英双语界面**：按浏览器语言自动切换。
- **通用捕获**：三层通用通道（`webRequest`、页面世界 `fetch`/`XHR` 返回的 JSON 扫描、DOM `<video>/<source>`），不含任何针对特定域名、路径或文件名的规则。
- **高级选项**（默认折叠）：复制直链、复制 ffmpeg 命令、新标签打开、保存播放列表文件。

## 安装

安装包见 [Releases](../../releases) 页面。

### Edge / Chrome（Manifest V3）

1. 下载 `media-capture-suite-v2.0.1-chromium.zip` 并解压到一个文件夹。
2. 打开 `edge://extensions`（Chrome 为 `chrome://extensions`），开启「开发人员模式」。
3. 点「加载已解压的扩展程序」，选择包含 `manifest.json` 的文件夹。
4. 将扩展固定到工具栏。

### Firefox（Manifest V2）

1. 下载 `media-capture-suite-v2.0.1-firefox.xpi` 并解压。
2. 打开 `about:debugging#/runtime/this-firefox` → 「临时载入附加组件…」→ 选择 `manifest.json`。

Firefox 的临时附加组件在浏览器重启后失效；正式版 Firefox 需要 Mozilla 签名才能永久安装。Firefox 版通过了静态校验，但未在浏览器中实际运行，见[状态](#状态)。

## 使用

1. 先在页面上播放一次视频，让播放器去请求播放列表。
2. 点击工具栏图标。若检测到多个视频，选中要保存的那一个（播放列表排在最前）。
3. 点「保存为 MP4」，选择保存位置。进度条随写入文件增长，完成后双击即可播放。

默认文件名取自页面标题，可在保存对话框中修改。

## 支持范围

| 输入 | 处理方式 |
|---|---|
| HLS，MPEG-TS 分片 | 转封装为 fMP4，输出单个 `.mp4` |
| HLS，fMP4 分片（`#EXT-X-MAP`） | 初始化分片 + 媒体分片直接拼接 |
| AES-128 加密 HLS（TS 或 fMP4） | 浏览器内解密（支持显式 IV 与媒体序列号） |
| 主播放列表（`#EXT-X-STREAM-INF`） | 自动选择最高码率档位 |
| 单文件（`mp4` / `mp3` / `webm` / `mov` / `m4a` / `aac` / `flv`） | 交给浏览器下载管理器 |
| SAMPLE-AES / DRM、直播流、独立音轨（`EXT-X-MEDIA`） | 不合并；给出可直接粘贴的 `ffmpeg` 命令 |

## 状态

| 平台 | 状态 |
|---|---|
| Edge 159.0.4402.55，Windows x64 | 端到端实测通过：捕获、弹窗、合并、ffprobe 产物校验、中英文界面 |
| Chrome | 使用相同的 Chromium MV3 API，预期可用，未单独实测 |
| Firefox | 清单、JS 语法、词表校验通过；未在浏览器中运行（测试机未安装 Firefox） |
| macOS / Linux | 未测试 |

自动化实测记录保存在 [`tests/reports/`](tests/reports)，可用 `tests/e2e.js` 复现（见[开发](#开发)）。

## 工作原理

```
捕获层 (background.js)         弹窗 (popup.js)              保存页 (saver.js)
─────────────────────────      ────────────────────         ───────────────────────────
webRequest onBeforeRequest  →  只列播放列表（不含 .ts） →   saver.html?url=…
content.js 拦截 fetch/XHR      显示时长 / 分片 / 加密       解析播放列表并预检元数据
扫描 DOM <video>               唯一主按钮：保存为 MP4        选择文件 → HlsMerge.save
                                                              TS：mux.js 转封装 ｜ fMP4：直拼
                                                              AES-128：WebCrypto 解密
                                                              落盘：磁盘直写 或 Blob 下载
```

细节、错误码与设计约束见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 目录结构

```
src/                  共享源码（analyzer、merge、sink、popup、saver、background）
src/vendor/           mux.js 7.0.3（Apache-2.0）及许可证
src/_locales/         en、zh_CN 词表
chromium/             构建产物：Manifest V3 已解压扩展
firefox/              构建产物：Manifest V2 已解压扩展
dist/                 发布压缩包（不入库，作为 Release 附件）
tests/                夹具生成脚本、Playwright 端到端测试、实测报告
docs/                 架构说明、截图
```

## 开发

依赖：Python 3.9+（Pillow 可选，用于生成图标）、Node 18+、带 `msedge` 通道的 Playwright、ffmpeg/ffprobe（生成夹具与校验产物）。

```bash
# 1. 构建两套扩展（重写 chromium/、firefox/、dist/）
python src/build.py

# 2. 生成三个小型 HLS 夹具（TS、AES-128、fMP4，合计约 1 MB）
python tests/make_fixtures.py

# 3. 在真实 Edge 中运行端到端测试
NODE_PATH=<playwright node_modules> node tests/e2e.js
E2E_LOCALE=en-US NODE_PATH=<playwright node_modules> node tests/e2e.js
```

`tests/e2e.js` 会启动本地 HTTP 服务托管夹具，把 `chromium/` 载入真实 Edge，检查只捕获到播放列表（不含 `.ts`）、弹窗能解析元数据，然后对每个夹具执行 `saver.html`，并用 `ffprobe` 校验产物（h264 + aac 双流、时长误差 ±1.5 s 内、存在 `ftyp` 盒）。

## 限制

- 只合并已结束（VOD）的播放列表；直播流会被拒绝并给出 ffmpeg 回退命令。
- 不绕过 DRM（SAMPLE-AES、Widevine、FairPlay）。
- 不支持独立音轨（`#EXT-X-MEDIA:TYPE=AUDIO`），只拉取视频档位。
- Chromium 直接写入所选文件；没有文件选择器时先写入浏览器托管存储（OPFS）再自动下载（Firefox 同样支持）。两种能力都没有的浏览器才会把整个 MP4 放在内存里。
- 若站点对媒体请求校验 `Referer` 或 Cookie：扩展会带上浏览器自身的 Cookie，但无法伪造请求头；ffmpeg 回退命令已带上页面 origin 作为 `-referer`。
- 默认文件名取自页面标题，可在保存对话框中修改。
- 下载无授权的内容可能违反站点条款或著作权法。本扩展不绕过付费墙或登录校验，请合规使用。

## 许可证

项目代码：[MIT](LICENSE)。
内置的 [mux.js](https://github.com/videojs/mux.js) 7.0.3：Apache-2.0（见 `src/vendor/mux.LICENSE`）。
