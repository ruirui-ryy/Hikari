# Hikari · 个人 Agent-Native 知识库与研究助手

> [!NOTE]
> **声明**：本项目为**纯个人展示与实验作品**，仅面向个人自托管与工程方法探索，**不面向其他用户提供部署支持或公共服务**。

**Hikari** 是一个运行在个人 Windows 主机上的本地优先 AI 助手，通过私网 HTTPS（Tailscale Serve）向电脑与手机提供响应式 PWA 网页体验。它不使用 LangChain 等重型 Agent 框架，也不引入前端构建链，而是用约 5,500 行原生 Python 与 2,000 行原生前端，从零探索 **Agent-Native** 软件的完整形态。

核心设计思想、研究树实验与工程实践主要参考 **[Yanyan's Wiki · 南京大学生成式软件工程（GSE 2026）](https://jyywiki.cn/GSE/2026/)**。

<table>
  <tr>
    <td width="72%">
      <img src="docs/images/desktop-demo.png" alt="Hikari 桌面端对话与公式引用演示" />
    </td>
    <td width="28%">
      <img src="docs/images/android-width-demo.png" alt="Hikari 移动端适配演示" />
    </td>
  </tr>
  <tr>
    <td align="center"><sub>桌面端：多对话、LaTeX 公式与带行号的原文引用</sub></td>
    <td align="center"><sub>移动端：响应式 PWA 布局</sub></td>
  </tr>
</table>

---

## 一、Agent-Native 的软件开发智慧

在传统软件里，确定性逻辑统治一切；在早期 AI 套壳应用里，一切又被粗暴地丢给提示词。Hikari 尝试在两者之间划出一条清晰的工程边界——**把语义理解、搜索策略、归纳与批判交给模型，把权限、版本、持久化、冲突检测与不可逆动作锁在确定性代码里**：

1. **原生 ReAct 循环，拒绝黑盒框架**
   - 直接以原生 Python 实现 `感知组装 → 模型决策 → 受控工具执行 → 观察反馈` 的单 Agent 循环，所有 Prompt、工具预算、超时与错误处理完全透明可控。
2. **先读后引，以程序护栏对抗幻觉**
   - 检索命中（Search Hit）本身不能作为证据。模型必须显式调用 `read` 读取原文片段，最终回答在发布前由程序逐条核验引用快照与文件版本；原件更新后，系统提示版本变化，绝不用新版内容冒充旧依据。
3. **人与 AI 共读同一份 Markdown（Markdown-First）**
   - 长期记忆、邮件个人资料与排除规则全部以人类可读的 Markdown + YAML 落盘，SQLite 索引与本地向量随时可从文件重建。手工编辑永远优先，AI 写入前必须通过内容哈希乐观锁校验，冲突不静默覆盖。
4. **让“推理深度”成为可度量、可复盘的工程预算**
   - 借鉴 [GSE 2026 实验二](https://jyywiki.cn/GSE/2026/lab2.md)，将单次问答升级为可配置的搜索树（`direct / low / high`），引入独立 Reviewer 与退步早停机制；并用固定样本盲评与 Token 成本账本验证“追加计算是否真的带来质量提升”，而非凭感觉调参。
5. **面向真实故障与不可逆操作设计状态机**
   - 单 Agent 全局串行队列 + SQLite WAL 持久化，网页断线不影响主机执行，重启后中断任务明确标记而不盲目重放不确定写入；对邮件发送这类不可逆外部副作用，强制“版本冻结 + 线程指纹核对 + 不确定结果转人工核实”。

---

## 二、核心功能一览

### 1. 可核验的个人资料库与多模态阅读
- **文档检索**：原生支持 PDF、PPTX、Markdown、DOCX，结合 `jieba` 中文分词与 SQLite FTS5 全文索引；模型自主扩词、多轮检索并限定课程/目录范围。
- **逐页定位与安全渲染**：PDF/PPTX 定位到具体页码与幻灯片，Markdown/DOCX 定位到段落；前端本地打包 `marked`、`KaTeX`、`DOMPurify`、`pdf.js`，离线可用且隔离原件只读权限。
- **本地图片库**：按月收纳照片，主机闲置时由本地视觉模型识别画面与文字；详情页严格区分**拍摄信息、模型观察、OCR、推测与用户说明**，并与情景记忆双向关联，支持范围可预览的遗忘与删除。

### 2. 工作模式：Deeper Research 与 `idea` 求解空间
- **Deeper Research（搜索树工作模式）**：独立于普通聊天的任务视图，支持 `direct`（1 节点）、`low`（3 节点广搜 + 评审）、`high`（广搜 + 沿最佳方向最多 2 轮深挖，通过验收早停、退步自动回退历史最佳）。完成后默认呈现最终答复，可一键切换至可点击的搜索树节点图，逐节点检查探索方向、已读来源与评审理由。

```mermaid
flowchart LR
    Q[任务与验收标准] --> R[Root 节点求解]
    R -->|direct| OUT[交付最终答复]
    R -->|low / high| B1[分支 1：反例与边界]
    R -->|low / high| B2[分支 2：替代组织与试做]
    B1 --> REV[独立 Reviewer 回读核验]
    B2 --> REV
    R --> REV
    REV -->|low / 已达标| OUT
    REV -->|high 深挖| D[沿优选方向修订 ≤ 2 轮]
    D -->|对照全树历史最佳 / 退步即停| OUT
```

- **`idea` 第一性原理工作区**：把复杂难题拆解为三步串行闭环——**拆解核心问题**（子问题 / 跨领域类比 / 简化模型）→ **搜索原理**（支持 Brave Search 网页回读或本地资料库检索，无原文依据明确标为“待验证假设”，也可添加自填方法）→ **组合求解**（自由拖拽/点选问题与方法，在全新独立上下文中产出可证伪的验证步骤，并支持历史组合对照）。

### 3. 分层长期记忆（Markdown-First）
长期记忆被拆分为**情景、语义、程序性、核心**四层，由主 AI 按需调用 `memory_read`（显式选择关键词 / 本地语义 / 混合模式）与 `memory_add`，并在主机闲置时对近期对话进行批量整理与增量归纳。新旧结论各自成文、以双向关系区分“取代”与“纠正”，并配备固定题集与盲评归因流程。

![Hikari 长期记忆架构](docs/images/memory-architecture.png)

### 4. 受控的邮件辅助工作流
邮件模块拥有独立上下文（不继承学习记忆），在主机端按约两分钟周期以 IMAP 只读/PEEK 同步，并使用 Windows DPAPI 保护本地凭证。AI 仅在空闲时分类与拟稿；发信前必须经过完整编辑页与**逐封版本确认**，提交时冻结收件人、正文与附件字节，网络异常或结果不明时绝不自动重发。

<p align="center">
  <img src="docs/images/email-desktop-demo.jpg" alt="Hikari 邮件拟稿与版本确认界面" width="82%" />
</p>

### 5. 实验支线：Hikari 角色与 3D 星辉书房
除了生产力主线，项目还包含一个零 npm 运行时依赖的 3D 房间实验（[room3d/](room3d/README.md)）：用纯原生 Three.js 搭建了客厅、卧室、书房等六区域室内空间，内置 0.2m 格点 A* 寻路、家具碰撞、角色状态机与实时昼夜光照系统。

<p align="center">
  <img src="docs/art/hikari-room-reference.png" alt="Hikari 角色与星辉书房概念参考图" width="76%" />
</p>

---

## 三、系统架构与工程克制

```mermaid
flowchart LR
    Client["Android / 电脑浏览器<br/>(原生 JS + PWA)"]
    Net["Tailscale Serve<br/>私网 HTTPS"]
    API["FastAPI 单服务<br/>(同源页面 + API)"]
    Queue["SQLite WAL<br/>持久化串行队列"]
    Worker["单 Agent 执行器<br/>(ReAct / Research / Idea / 记忆 / 邮件)"]
    Store["本地数据目录<br/>只读原件 · Markdown 记忆 · 工作区树 · DPAPI 凭证"]
    Model["DeepSeek API / 本地视觉与向量模型"]

    Client -->|HTTPS + 会话 Cookie| Net --> API
    API --> Queue --> Worker
    Worker <--> Store
    Worker <--> Model
```

| 维度 | 选型与特征 |
| --- | --- |
| **后端** | Python 3.13 + FastAPI + SQLite (WAL / FTS5) + `httpx` + `jieba` + `fastembed`（约 5,500 行，单文件最大约 650 行） |
| **前端** | 原生 HTML / CSS / JS + 本地打包 `marked` / `KaTeX` / `DOMPurify` / `pdf.js`（约 2,000 行，运行时无需 Node） |
| **测试与评测** | 34 个测试文件（Python `pytest` + Node `node --test`），覆盖异步竞态、版本冲突、XSS、缓存淘汰、3D 寻路；附真实模型盲评与成本记录 |
| **安全边界** | 单账户 `scrypt` 哈希、同源写检查、路径穿越校验、原件目录严格只读、敏感凭证不入 Git 与日志 |

---

## 四、设计文档索引

如果你对某个子系统的设计取舍、实证盲评或验收边界感兴趣，可直接查阅：

- **总体设计**：[系统架构设计](docs/ARCHITECTURE.md) · [第一版需求](docs/REQUIREMENTS.md) · [技术核查与验收记录](docs/VALIDATION.md)
- **工作与研究模式**：[Deeper Research 设计与盲评记录](docs/RESEARCH.md) · [idea 第一性原理工作区](docs/IDEA.md)
- **记忆与知识库**：[长期记忆分层架构](docs/MEMORY_ARCHITECTURE.md) · [图片资料库](docs/IMAGE_LIBRARY.md) · [PPTX 逐页阅读](docs/PPTX_READING.md)
- **邮件与视觉支线**：[邮件回复需求](docs/EMAIL_REQUIREMENTS.md) · [星辉书房预览](docs/ROOM_PREVIEW.md) · [3D 房间实现](room3d/README.md)

<details>
<summary>本地运行速览（仅作个人环境备忘）</summary>

```powershell
# 启动服务（首次运行会在终端引导创建本地账户）
.\scripts\start.ps1

# 或直接运行
.\local\venv\Scripts\python.exe -m hikari setup
.\local\venv\Scripts\python.exe -m hikari
```

详细环境准备、Tailscale 私网入口配置与恢复流程见 [运行说明](docs/RUNNING.md)。

</details>
