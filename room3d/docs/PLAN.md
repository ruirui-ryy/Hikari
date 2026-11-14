# 3D 房间：计划与验收（v2，待确认）

状态：计划稿。等你确认 `docs/BRIEF.md` 里 7 个未定项后开始 P0。本阶段不写实现代码。

修订 2：画幅改为**手机竖屏铺满**，取消 1:1 正方形约束；户型尺寸按 `docs/BRIEF.md` 定稿。

## 1. 已定需求

| 项 | 结论 |
| --- | --- |
| 风格 | 轻科幻 · 二次元 · 暖木金 |
| 户型 | 一室一厅 + 厨餐 + 卫 + 玄关 + 阳台 + 走廊，套内约 44㎡，6 个生活区 |
| 角色 | 单角色 Hikari，话唠傲娇；VRM 最多一周到位，占位体只做最简骨架 + 替换接口 |
| 交互 | 环绕/缩放/平移相机 + 点击移动 + 拖拽角色 + 聊天（本地规则，预留接 Hikari 聊天接口）；不做第一视角、不做看电视/种菜 |
| 性能 | 手机中端 45–60fps 优先 |
| QQ | 不需要；只做网页内聊天框 |
| 画幅 | 手机竖屏铺满宽度，不锁正方形；桌面端自适应；家具按真实米制 1:1 建模 |

## 2. 三个关键决定

1. **独立目录 `room3d/`**，不碰 `web/`、`hikari/`、`docs/`。
   理由：`web/` 是 Python 应用（127.0.0.1:18765）的离线资源，还带 Service Worker 缓存；新页面放进 `web/` 会和应用路由、SW 版本搅在一起。`room3d/` 可以单独用 `python -m http.server` 打开，互不影响。
2. **Three.js 用官方 addon 里的 OrbitControls 做相机底座**，外面包一层 `camera-rig.js` 做角度/距离钳制、点击聚焦、竖屏铺满构图（按容器宽高比反算相机距离，竖屏不裁左右）。
   理由：自己写轨道相机容易在触摸手势、惯性和穿地这三点上出错；官方实现成熟，vendor 到本地就满足"无 CDN"。
3. **角色寻路用 waypoint 图 + A\***，不用 navmesh。
   理由：矩形户型里 waypoint 图是几十个点，可读、可写单元测试、能严格证明"路径不与墙相交"。navmesh 需要额外的几何库和调试成本。

## 3. 文件结构

```
room3d/
├── index.html                 # 唯一入口；import map 指向本地 vendor
├── styles.css                 # 布局、竖屏铺满、手机左右滑动、聊天框
├── README.md                  # 启动命令、操作说明、验收步骤
├── server.mjs                 # 可选零依赖静态服务器（node:http + node:fs）
├── vendor/three/
│   ├── build/three.module.js  # 锁定 r0.187.0，连同 core 分片一起拷
│   └── examples/jsm/…         # 只拷用到的：OrbitControls、GLTFLoader(给 VRM 留)
├── src/
│   ├── main.js                # 启动、主循环、全局错误捕获、模块装配
│   ├── config.js              # 户型/家具尺寸/阶段常量的唯一来源
│   ├── core/
│   │   ├── renderer.js        # 渲染器、色彩空间、色调映射、像素比上限
│   │   ├── camera-rig.js      # 相机钳制、聚焦动画、竖屏铺满构图
│   │   ├── gestures.js        # 指针/滚轮/双指手势，区分点选与拖拽
│   │   └── assets.js          # 程序化 canvas 纹理（木纹/布纹/瓷砖/地毯）
│   ├── world/
│   │   ├── layout.js          # 纯数据：区域矩形、墙段、门洞、窗洞（不 import three）
│   │   ├── walls.js           # 带门窗洞的墙体几何、踢脚线、门套
│   │   ├── floors.js          # 分区地面材质、地板拼缝
│   │   ├── furniture/         # 参数化家具：bed / sofa / desk / dining / kitchen / bath / entry
│   │   ├── props.js           # 书本、绿植、台灯、地毯、杯子等小件
│   │   └── skybox.js          # 窗外：渐变天空球 + 远景几何塔
│   ├── light/
│   │   ├── daylight.js        # 太阳方位/色温/强度随时间
│   │   ├── room-lights.js     # 各房间灯具、开关、夜间补光
│   │   └── daynight.js        # 时间控制器、四个预设、循环
│   ├── character/
│   │   ├── character.js       # 占位角色：躯干/头/四肢 + idle/walk/sit 程序动画
│   │   ├── proxy.js           # VRM 替换接口（现在加载占位，将来换 VRM）
│   │   ├── nav.js             # waypoint 图、A*、路径平滑（不 import three）
│   │   └── behavior.js        # 空闲/漫游/停留/坐下/靠近玩家 状态机
│   ├── chat/
│   │   ├── chat-ui.js         # 消息列表、输入、发送、手机切屏
│   │   ├── chat-brain.js      # 本地规则回复（话唠傲娇 + 时段 + 所在房间）
│   │   └── transport.js       # ChatTransport 接口：LocalTransport 已实现，HttpTransport 留空
│   ├── persist.js             # localStorage 存档/读档 + 版本迁移
│   └── ui/hud.js              # 时间滑块、灯开关、视角复位、FPS
├── docs/
│   ├── BRIEF.md               # 设计 brief（风格/户型/角色/交互/性能）
│   ├── PLAN.md                # 本文件
│   ├── ACCEPTANCE.md          # 逐条验收步骤（P6 写）
│   ├── CHAT_INTEGRATION.md    # 接 Hikari 聊天的适配说明（P6 写）
│   └── VRM_SWAP.md            # VRM 接入说明（P6 写）
└── tests/                     # node --test，纯逻辑，不依赖 three
    ├── layout.test.mjs
    ├── nav.test.mjs
    ├── furniture.test.mjs
    └── persist.test.mjs
```

## 4. 户型与场景规格

外轮廓 7.0 × 7.0 m，套内净面积约 44㎡，层高 2.75 m。坐标以套内左下角为原点，x 向右、z 向下（南）。

```
        x=0       3.30           6.64
z=0     ┌──────────┬──────────────┐
        │  阳台     │  厨房 / 餐厅  │
z=1.55  ├──────────┤              │
        │          │              │
        │  客厅     ├──────────────┤
        │          │              │
z=4.35  ├────┬─────┤    卧室       │
        │ 卫  │ 玄关 │              │
        │    │     ├──────────────┤
z=5.64  │    │     │    走廊       │
z=6.64  └────┴─────┴──────────────┘
```

| 区域 | 范围 (x, z) | 尺寸 | 面积 | 关键家具 |
| --- | --- | --- | --- | --- |
| 阳台 | 0–3.30, 0–1.55 | 3.30 × 1.55 | 5.1㎡ | 洗衣柜、晾衣杆、折叠椅、三盆绿植 |
| 客厅 | 0–3.30, 1.55–4.35 | 3.30 × 2.80 | 9.2㎡ | 三人沙发、茶几、电视柜、落地灯、地毯 |
| 卫生间 | 0–1.90, 4.35–6.64 | 1.90 × 2.29 | 4.3㎡ | 马桶、洗手台 + 镜、淋浴隔断 |
| 玄关 | 1.90–3.30, 4.35–6.64 | 1.40 × 2.29 | 3.2㎡ | 鞋柜、挂钩、穿衣镜、入户门 |
| 厨房/餐厅 | 3.30–6.64, 0–2.70 | 3.34 × 2.70 | 9.0㎡ | L 形橱柜、水槽、灶台、冰箱、餐桌 + 两椅、备餐台 |
| 卧室 | 3.30–6.64, 2.70–5.64 | 3.34 × 2.94 | 9.8㎡ | 双人床、两床头柜、衣柜、书桌椅、圆形星图地毯、球形台灯 |
| 走廊 | 3.30–6.64, 5.64–6.64 | 3.34 × 1.00 | 3.3㎡ | 挂画、壁灯 |

连通：入户门（玄关，南外墙）→ 玄关 → 客厅 / 卫生间 / 走廊；走廊 → 卧室；客厅 → 厨房为 1.15m 宽无门洞口；客厅 → 阳台推拉门。
采光：阳台北面整幅落地窗、厨房北窗、卧室东墙大窗、卫生间南面小高窗。窗外统一为远景塔楼 + 天空渐变。

配色取自参考图**观感**（原木 `#b5794f`、金饰 `#e8c48a`、玫红 `#b4506e`、暖白墙 `#f6e8dc`），用程序化材质还原，不把那张 PNG 作为贴图放进产物。

## 5. 分阶段实现

每阶段结束：可运行检查点 + 一条本地 commit（不 push）+ 一段"这阶段能验证什么"。每阶段改动不超过 8 个文件。

**P0 骨架（6 文件）**
`index.html`、`styles.css`、`src/main.js`、`src/core/renderer.js`、`src/core/camera-rig.js`、vendor/three。
检查点：地板 + 四面墙的"盒子房间"，鼠标可旋转/滚轮缩放/右键平移，手机竖屏铺满宽度，窗口缩放与横竖屏切换不错位，FPS 显示。
验证：`python -m http.server` 打开，控制台零报错。

**P1 户型（6 文件）**
`src/config.js`、`world/layout.js`、`world/walls.js`、`world/floors.js`、`tests/layout.test.mjs`。
检查点：7 个划分由带门洞/窗洞的墙分开，分区地面材质不同，门套与踢脚线到位。
验证：俯视能认出房间划分；`node --test` 通过（无重叠、门在共享墙上、BFS 全区域连通）。

**P2 家具（8 文件）**
`world/furniture/*`、`world/props.js`、`tests/furniture.test.mjs`。
检查点：7 个划分的家具齐备，按真实米制建模。
验证：测试断言每件家具 AABB 在房间内、底面贴地（y 偏移 0）、彼此不重叠；目视比例正常、不穿墙、不悬空。

**P3 光照与昼夜（6 文件）**
`light/daylight.js`、`light/room-lights.js`、`light/daynight.js`、`world/skybox.js`、`core/assets.js`。
检查点：时间滑块 0–24h；晨/午/暮/夜四预设；日落色温变化；夜间室内灯亮、窗口透出柔光；窗外有远景塔和天空渐变。
验证：切到 22:00 房间仍然看得清；60fps 不掉。

**P4 角色与行走（6 文件）**
`character/character.js`、`proxy.js`、`nav.js`、`behavior.js`、`tests/nav.test.mjs`。
检查点：最简占位体（胶囊躯干 + 球头 + 四段肢体）站立/行走/坐下动画；点击地面走过去；点击家具走到旁边做对应动作；按住拖拽、松手落回合法位置；无操作时自己在房间漫游并停留。
验证：卧室 → 客厅 → 阳台往返不穿墙；`node --test` 断言采样路径与墙 AABB 无交（含 0.35m 半径）。

**P5 聊天 / 手机 / 存档（7 文件）**
`chat/chat-ui.js`、`chat/chat-brain.js`、`chat/transport.js`、`persist.js`、`ui/hud.js`、`styles.css` 增补、`main.js` 接线。
检查点：聊天框可对话（话唠傲娇语气：话多、嘴硬、按所在房间提事物）；她闲着 60 秒会主动开口；手机左右滑动在"房间 / 聊天"间切换（切到聊天时房间降到 20fps 继续渲染）；刷新后时间、灯、角色位置、聊天记录恢复。
验证：真机或 DevTools 移动视口滑动；刷新两次后状态一致；`LocalTransport` 与 `HttpTransport` 同签名，切换只改一处配置。

**P6 文档与收尾（5 文件）**
`README.md`、`docs/ACCEPTANCE.md`、`docs/VRM_SWAP.md`、`docs/CHAT_INTEGRATION.md`、`server.mjs`。
检查点：一条命令启动；验收文档按条可勾；VRM 替换说明写清"改哪一处、需要什么依赖"；聊天接入说明写清跨源与登录态的处理方式。

## 6. 验收标准

| # | 标准 | 怎么验 |
| --- | --- | --- |
| 1 | 手机竖屏铺满宽度，不锁正方形；家具真实米制 | 手机竖屏与横屏各截一张；用 1.6m 床宽对照 2.75m 层高 |
| 2 | 手机可左右滑动切换房间/聊天 | 移动视口 + 触摸滑动，scroll-snap 对齐无卡顿 |
| 3 | 无未捕获 JS 异常 | 浏览器控制台零 error；页面内置 `onerror`/`unhandledrejection` 红条，正常时始终不出现 |
| 4 | 家具比例正确、不穿墙、不悬空 | `tests/furniture.test.mjs` 全绿 + 目视检查每个房间 |
| 5 | 角色沿路线走、不穿墙 | `tests/nav.test.mjs` 全绿 + 手动点选跨房间往返 |
| 6 | 刷新后状态恢复 | 改时间/开关灯/移动角色/发消息 → 刷新 → 逐项一致 |
| 7 | 有 README 与启动命令 | 按 README 从零跑通一次 |
| 8 | 无真实姓名/QQ/群号/Key/Cookie/私人素材 | 提交前全文检索；vendor 只有 Three.js，贴图全程序化 |
| 9 | 手机中端 45–60fps | 目标 drawcall ≤ 120、三角面 ≤ 150k、像素比 ≤ 2；只 1 个投影灯（1024 阴影），可一键关阴影 |
| 10 | 少依赖、可静态托管 | 前端零 npm 依赖；后端 `server.mjs` 只用 `node:` 内置模块 |

## 7. 风险与备选

- **VRM 一周内到位**：占位体只投入最简骨架，把精力放在 `proxy.js`。替换时才会新增 `@pixiv/three-vrm` 依赖（vendor 到本地，仍无 CDN）。
- **r187 的 build 文件可能是多分片**：vendor 时以实际包内文件清单为准，import map 会同时映射 `three` 和 `three/addons/`。
- **中端手机帧率**：如果 P2 后掉到 40fps 以下，先做几何合并与共享材质，再考虑砍阴影；不引入后处理。
- **9.8㎡ 卧室放双人床偏紧**：床贴东墙、书桌靠窗、衣柜用推拉门，留 0.6m 过道；P2 用测试确认不重叠。
- **接 Hikari 聊天要跨源**：独立端口打开时调 18765 需要 CORS 与登录态。推荐将来把 `room3d/` 挂到 Hikari 应用自己的静态路由下同源访问；在拿到接口路径和字段前，`HttpTransport` 只留空实现。

## 8. 需要你确认的一点

参考图只取配色与氛围，不把 `docs/art/hikari-room-background.png` 复制进 `room3d/`。要当窗外景或挂画的话，需要你明确同意。

设计已无其它未定项：A–G 全部定稿（见 `docs/BRIEF.md`）。唯一待补的是 Hikari 聊天接口的路径与字段，拿到前 `HttpTransport` 保持空实现，不影响 P0–P5。
