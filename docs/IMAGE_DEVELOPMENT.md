# 图片库开发记录

## 架构约定

- 复制导入原件到 `data/media/`，图片资料保存在 `data/images/<UUID>.md`。来源文件只读，图库纳入备份。
- 图片独立存在、独立可搜。具体经历有充分依据且值得独立回顾时，才进入现有 `memory/notes/` 情景记忆；一次旅行可以关联多张照片。
- 拍摄信息、画面描述、识别文字、用户说明和推测分别保存。用户说明与手工修订优先，情景与语义归纳分开关联。
- 后续统一搜索范围为 memory / image / all。已确认属于旅行的照片优先展示，其余列为可能相关。
- 自动关联保存理由，明确排除长期有效。新证据触发重新判断与修订。
- 稳定 ID 独立于文件名。原件缺失保留文字历史；内容变化后显式重新导入。
- 删除原件与彻底忘掉分开；彻底清除先展示影响，再处理相关资料、索引、派生内容和历史快照。
- 模型在 `D:\Models\ollama`；环境、缓存、测试和预览在 `local/`；个人资料排除在 Git 外。

## 第一阶段实现

导入支持 JPEG、PNG、静态 WebP，单张上限沿用上传配置，解码上限 4000 万像素。按内容指纹去重，保存多个导入文件名。标题、画面描述、图片文字、推测、用户说明从 Markdown 正文读取。编辑核对当前字节 hash，恢复历史新增修订。直接手改识图文字后暂停自动覆盖；自定义章节结构交给用户整理。

关键词搜索使用中文分词，检索当前资料；繁简转换与同义词扩展留后续。图片原件在 `media/` 内移动、改名时按内容指纹找回。缩略图在 `local/images/<数据目录hash>/` 重建。备份包括 `images/`、`media/` 及现有运行数据库。

后续模块：统一检索、主 AI 图片工具、图片与事件关联、自动整理及删除影响预览。

## 本地识图

便携 Ollama **0.40.16**，官方 Windows 包 SHA-256：

`50fcf5ad54277f2fa5d173ebfc93bcb017adbc0c9ef2314daabc96ca9e6aa64e`

模型 `qwen3-vl:8b-instruct-q4_K_M`，下载大小 **6,190,971,795 字节**，本次 manifest digest：

`70e58e37beb15464e19aa903dedb2cba828b89c0fb186f75ff2738c7347b96eb`

运行包在 `local/ollama-v0.40.16/`，服务状态在 `local/image-model/`，接口为 `127.0.0.1:11434`，云端模型和请求正文日志关闭。识图保存实际模型 digest、输入 SHA-256 和提示版本 `image-description-v1`。输入为最大边 1536 像素、去 EXIF 的 JPEG。

```powershell
# 初次准备运行包和模型
.\local\venv\Scripts\python.exe scripts/prepare_image_model.py --prepare --pull

# 常规启动，自动启动已准备的模型服务
.\scripts\start.ps1
```

后台沿用现有 Agent 串行闲置循环，聊天、记忆整理和邮件任务优先。聊天更新后等待 `memory_idle_seconds`，默认 120 秒，每次识别一张。服务离线时保留队列，单张识别失败可手工重试。新聊天排队后等当前同步识图请求返回，再处理聊天；请求超时为 180 秒。被抢占或版本变化的结果丢弃。

默认每张一次本地识图请求，重试会增加请求。费用是本机计算、内存、磁盘和电力；后续主 AI 按需读取文字，沿用原服务计费。

## 开发验证记录

2026-11-11 第一阶段提交前，219 项 Python 测试、42 项网页脚本测试、脚本语法及差异检查通过。浏览器操作覆盖登录、关键词搜索、详情分类和用户说明保存。真实识图使用一张 Qwen 官方公开海滩照片和一张生成繁体文字卡，私人照片及手机真机由用户验收。

在 U7 265K / RTX 5070 Ti / 64 GB RAM 上，首次照片 54.875 秒、随后文字卡 1.289 秒；复测照片 1.892 秒、文字卡 4.320 秒。整卡显存采样峰值 8519 MiB，Ollama 报告模型驻留约 5.45 GiB。4 次本地调用合计输入 5796 tokens、输出 300 tokens，付费调用 0 次。报告保存在 `local/image-validation/`。

隔离预览运行 `scripts/preview_images.py`，地址 `http://127.0.0.1:8768`，演示账户 `preview` / `local-preview-only`。

选型来源：[Qwen 官方模型卡](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct)、[Ollama 模型版本](https://ollama.com/library/qwen3-vl:8b-instruct-q4_K_M)、[Windows 运行说明](https://docs.ollama.com/windows)、[GPU 支持](https://docs.ollama.com/gpu)。公开测试照片来自模型卡示例，SHA-256 为 `9eeaa87013b4e800930e8a411b58ff9e2fd5383906b1a022f4a712720af34cc2`。
