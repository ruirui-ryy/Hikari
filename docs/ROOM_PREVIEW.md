# 星辉书房预览

网页默认静音循环播放 `web/art/animation/bed-reading-960-30-silent.mp4`，支持暂停和恢复播放；自动播放受限时可点击「播放动画」。沿用原生手机横滑和「回到星盘」。1254×1254 的空书房底图 `web/art/hikari-room.png` 作为加载封面保留。播放和本地转码不调用模型，不产生模型调用费用。

## 手机播放版（2026-11-10）

- 原片 `web/art/animation/bed-reading.mp4` 保留不改：1440×1440、60 fps、含 AAC 音轨，21,040,409 字节。SHA-256 为 `106fe9edf068df3a5430afc1eff0822e015e022478de8b2816daa97ada15e64c`。
- 网页版：960×960、30 fps、H.264 Main / Level 3.1、yuv420p，无音轨，151 帧、5.033 秒，818,038 字节（约 0.82 MB），较原片减少 96.11%，平均码率约 1.30 Mbps。
- 使用 FFmpeg libx264、CRF 23、最高码率 4 Mbps、缓冲 8 Mbps；启用 faststart，将 moov 放在 mdat 前，便于开始播放。画幅和浏览器横滑逻辑未改。

可复现转码（先输出到 `local/`，核验后复制到网页素材目录；`-n` 避免覆盖已有文件）：

```powershell
ffmpeg -hide_banner -loglevel warning -n -i web/art/animation/bed-reading.mp4 -map 0:v:0 -vf "scale=960:960:flags=lanczos,fps=30" -c:v libx264 -preset medium -crf 23 -maxrate 4M -bufsize 8M -profile:v main -level:v 3.1 -pix_fmt yuv420p -an -sn -dn -map_metadata -1 -movflags +faststart local/room-preview/bed-reading-960-30-silent.mp4
```

本轮核验：ffprobe 确认上述编码参数和无音轨；FFmpeg 完整解码无错误；原片哈希未变；faststart 原子顺序检查、本机 HTTP 返回的网页引用与视频哈希检查通过。JavaScript 语法、8 项既有网页缓存检查、`git diff --check` 通过。

实际内置浏览器已确认 currentSrc 指向精简版、videoWidth/videoHeight 为 960、readyState 为 4、muted 为 true、播放时间变化；暂停和恢复按钮有效。390×844 视口下场景为 600×600，滚动窗口约 375px（有桌面滚动条），无页面横向溢出；原生横滚到左端 0、右端约 225px，「回到星盘」恢复约 110px。已恢复默认浏览器窗口并保留预览标签。上述验证不代表 Android/iOS 真机、手机远程网络或长期性能验收；需要在手机刷新后体验流畅度。本轮模型调用费用为 0。

## reading-bed 独立放大版（2026-11-10）

新增 `web/art/animation/reading-bed-960-30-silent.mp4`，由用户提供的 `reading-bed.mp4`（640×640、60 fps、含 AAC）通过 Lanczos 高质量插值放大到 960×960、30 fps，并移除音轨。属于传统插值放大，不是 AI 超分，不保证恢复低分辨率原片缺失的细节。本次仅导出独立素材，网页默认视频仍为上面的 bed-reading 播放版。

输出采用 H.264 Main / Level 3.1、yuv420p、CRF 21、最大码率 4 Mbps、faststart；共 152 帧、5.066 秒、1,212,284 字节（约 1.21 MB）。ffprobe 参数和单视频流检查、完整解码、发布文件与 local 转码输出一致性、faststart 检查通过；未做此独立素材的浏览器播放和手机真机验收。原片 SHA-256 保持 `68e39e1d10ad057066b2ebfd5e51029a80710b15414fb41558db26e2a57e8323`，未修改。无模型调用或模型费用。

```powershell
ffmpeg -hide_banner -loglevel warning -n -i web/art/animation/reading-bed.mp4 -map 0:v:0 -vf "fps=30,scale=960:960:flags=lanczos" -c:v libx264 -preset medium -crf 21 -maxrate 4M -bufsize 8M -profile:v main -level:v 3.1 -pix_fmt yuv420p -an -sn -dn -map_metadata -1 -movflags +faststart local/room-preview/reading-bed-960-30-silent.mp4
```

## 打开

正式 Hikari 启动后，在「设置 → 实验室 → 房间预览」打开，也可直接打开 `/static/room.html`。入口已从登录页与主导航移入设置，避免挤占手机底部导航。资源通过已有静态文件挂载提供，不需要登录，不包含个人数据。

2026-11-10 入口调整验证：隔离浏览器在 390×844 下，设置页新增独立「实验室」卡片，底部五个导航按钮完整显示，导航内容保持在原有 68px 底栏内；点击新入口可打开星辉书房。38 项网页检查及差异空白检查通过。截图保存在 `local/laboratory-preview/mobile-settings.png`，未做手机真机验收；无模型调用。

仅体验房间时运行：

```powershell
.\local\venv\Scripts\python.exe scripts/preview_room.py
```

打开 <http://127.0.0.1:8769/static/room.html>。预览服务只监听本机，不启动 Agent，不读取正式运行数据。也可直接用浏览器打开 `web/room.html`，图片、样式和脚本使用相对地址；左上 Hikari 链接用于返回正式网站。

## 画幅

- 桌面和横屏按可用高度缩放，完整显示方形原图。
- 700px 及以下竖屏采用横向原生滚动，390×844 下场景为 600×600 CSS 像素，窗口显示其中 390px 宽。短屏随视口缩小，最高 720px。
- 初始横向对齐星盘中心（原图 x≈622），滑动到左端可看床，右端可看书桌和书架，图片纵向不裁剪。
- 方向键可在聚焦场景后滚动；「回到星盘」恢复初始位置。窗口尺寸改变时重新居中，平常滑动不强制拉回。
- 不拦截触摸事件，不使用拖拽模拟或滚动吸附，保留浏览器惯性滑动、纵向页面滚动和缩放。

## 静态版本验证记录（历史）

2026-11-10 在实际内置 Chromium 浏览器验证：

- 1440×1000：原图显示为 780×780，完整全景，无页面横向溢出。
- 390×844：原图显示为 600×600，场景窗口 390px，初始滚动约 102px，星盘横向居中；页面无横向溢出。
- 原生浏览器横向滚动到左端 0 和右端约 225px（首次验证时 Windows 滚动条占宽，场景窗口约 375px），分别确认床和书桌书架可见，复位按钮恢复星盘。未新增触摸拦截逻辑。
- 360×640：场景自适应为 396×396；844×390 横屏为 170×170 完整方图，两种视口均无页面横向溢出。
- 浏览器控制台无警告或错误。JavaScript 语法、既有网页缓存回归检查、差异空白检查通过；原图与发布资源 SHA-256 一致。

截图保存在忽略目录 `local/room-preview/`，预览日志也在该目录。浏览器尺寸与滚动验证不能替代 Android/iOS 真机触摸惯性、浏览器地址栏收放、私网远程连接和长期性能验收。本轮没有调用模型，费用为 0。未运行与静态画幅无关的全部后端或真实模型验收。
