# PPTX 逐页阅读

2026-11-10：资料库中的 PPTX 现在与 PDF 一样进入 Hikari 阅读器，可翻页、输入页码、适宽和缩放。当前版本的 PPTX 来源引用直接打开对应幻灯片；原件变化时仍保留历史摘录，不拿新文件代替旧依据。

## 实际入口与实现

- 原有 PDF 入口：`web/app.js` 的 `openDoc`（资料库“查看”）和 `openSource`（回答中的来源链接），进入 `/static/pdf.html?doc=…&version=…&page=…`，使用本地 PDF.js 显示受登录保护的 `/api/documents/{doc}/file`。
- 原有 PPTX 行为：`python-pptx` 仅按幻灯片提取文字和表格；资料库显示文字弹窗，“打开原件”下载文件，来源弹窗也无法显示实际版面。
- 现在 PPTX 沿用同一阅读器。`POST /api/documents/{doc}/preview?version=…` 按需准备预览；返回 `processing` / `busy` 时网页稍后再查。准备好后 `GET` 同一路径读取 PDF。两者均要求登录；POST 还执行既有同源检查。
- 后端只复制原件到 `local/slide-previews/<数据目录摘要>/build-*/slides.pptx`，让 PowerPoint 以只读、无窗口方式打开副本，并导出整张幻灯片 PDF。只在内存中取消副本的隐藏页标记，保证隐藏页也占据原来的页号；原件不打开、不保存、不覆盖。
- 转换前核对副本 SHA256，发布前再次核对原件与来源版本，并确认 PDF 页数等于索引幻灯片数。不匹配则拒绝发布；缓存命中和下载前仍核验原件。
- 搜索与 AI 读取仍使用既有文字索引。能在阅读器看到图片，不代表 AI 已识别图像内容或公式。

## 本机依赖与运行

需要 Windows、Windows PowerShell 5.1 和已安装、激活且可正常打开文件的桌面版 Microsoft PowerPoint。手机无需 Office。没有新增 Python、Node 或模型依赖；不使用在线转换服务，不增加模型调用与费用。此机已用真实 PowerPoint 完成导出。

重启 Hikari 后刷新网页即可。正式服务仍用现有账户和资料库，不需要重新上传已有 PPTX。首次打开会准备版面，最多等待约两分钟；完成后按文档 ID、原件 SHA256 和转换器版本复用缓存。

主机每个实例只运行一个转换任务，其他文件在网页等待，不在后台全库预生成。完成的预览缓存目标上限为 512 MB，生成时优先清理最旧缓存；Windows 正在下载的占用文件可能暂时无法清理。单份预览上限 150 MB。临时文件完成或失败后清理，已完成缓存保留供下次阅读，不进入 Git、资料索引或学习空间备份。停服后可手工清理 `local/slide-previews/`，再次打开会重建。

浏览器沿用 PDF 阅读器的单画布和位图像素上限，按页绘制；无需把全部幻灯片变成浏览器图片。预览 API 禁止浏览器持久缓存，PWA 不缓存资料响应。

## 限制与故障

- 这是静态版面阅读，动画、逐步出现的内容、视频、音频和交互不播放；完整效果使用“下载原件”。
- 字体依赖主机安装情况。缺字、替代字体、特殊图表、外链图片、受保护或损坏的课件可能失真或转换失败，不能承诺所有文件与作者电脑完全一致。
- Office 自动化面向当前 Windows 用户桌面会话；未登录的系统服务、首次启动/激活提示、受保护视图或 Office 弹窗可能导致失败。未验收无人登录的长期服务模式。
- 转换失败会保留下载原件入口并显示提示。转换子进程 120 秒超时，网页总等待上限 150 秒；刷新可重试。为保护用户自己正在编辑的文件，不退出或强杀共享的 PowerPoint 应用。超时不等于已强制终止 Office 内部工作；先检查主机 Office 状态再重试。
- 目前只支持桌面 PowerPoint 转换，没有 LibreOffice 后备路径。没有安装或激活 Office 时，既有 PPTX 文字索引、历史来源摘录和原件下载仍可用，但图文阅读器无法准备预览。

实现使用 PowerPoint `SaveAs` 的 PDF 格式。2026-11-10 实际读取并核对微软文档：[SaveAs](https://learn.microsoft.com/en-us/office/vba/api/powerpoint.presentation.saveas)（页面标注更新于 2022-08-13）和 [PpSaveAsFileType](https://learn.microsoft.com/en-us/office/vba/api/powerpoint.ppsaveasfiletype)（2021-09-21，`ppSaveAsPDF = 32`）。

## 验证记录与复现

运行隔离样例：

```powershell
.\local\venv\Scripts\python.exe scripts/preview_slides.py
```

仅监听 `http://127.0.0.1:8773`，账户 `preview`，密码 `local-preview-only`。独立数据位于 `local/slides-acceptance/data/`，后台 Agent 与邮件同步关闭。样例用仓库现有角色参考图和中文文字生成三张宽屏幻灯片，第 2 张隐藏；引用经真实 `library.read` 和 `agent.finalize` 核验生成，无模型请求。不要将此账户用于正式服务。

2026-11-10 已完成：

1. 本机真实 PowerPoint 将三页图文样例导出三页 PDF，中文、图片与宽屏布局显示正常；包含隐藏第 2 页。
2. 隔离浏览器从正常登录、资料库“查看”进入阅读器，依次翻页，末页禁用下一页；从聊天来源链接直达隐藏第 2 张。
3. 390 × 844 手机宽度下核对图文布局，实际点击放大、适宽、输入第 3 页和上一页。截图在 `local/slides-acceptance/mobile.png`、`desktop.png`，不提交 Git。
4. 样例最终原件 SHA256 为 `0c2547149ab65a1358c61ed1cea490ea28ef855d7ea9af115e9cc0cea192759a`；转换与浏览后再次计算保持一致。
5. Python 全量 202 项通过；最终生命周期调整后相关 7 项再次通过。网页 38 项通过；JavaScript、Windows PowerShell 5.1 编码与语法、`git diff --check` 通过。保留既有 Starlette/httpx 弃用警告。
6. 新增检查覆盖缓存仅转换一次、版本变更拒绝读取、失效来源保留历史摘录、未登录及跨站拒绝、并发串行、转换失败/页数不符不发布、临时副本清理、PPTX 准备轮询与失败提示、原件下载分离，以及 PDF 原路径回归。

自动化测试的转换器使用合成 PDF，不能代表 Office 排版质量；上面的真实 Office 导出与浏览器检查另行补足基本图文样例。未调用真实模型，未访问个人资料，未重启正式服务，未验收 Android 真机、真实复杂课程、大文件耗时、低功耗机内存/功耗或长期稳定性。
