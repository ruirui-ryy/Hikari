# Hikari 的房间 · 3D 房间骨架

浏览器里的一室一厅：客厅、卧室、厨房餐厅、卫生间、玄关、阳台、走廊七个区域，
用 Three.js 几何体搭出墙、门洞、窗和地面。这是**骨架阶段**，还没有家具、角色动画和聊天。

## 启动

需要 Node.js >= 22.13（本机实测 v24.15.0），无任何 npm 依赖。

```bash
cd room3d
node server.mjs 8123
```

然后打开 http://127.0.0.1:8123/ 。

`server.mjs` 是零依赖静态服务器（只用 `node:http` + `node:fs`），
默认只监听 `127.0.0.1`。换端口：`node server.mjs 9000` 或 `PORT=9000 node server.mjs`。

### 为什么不用 `python -m http.server`

可以用，但本机不行：Windows 注册表把 `.js` 的 MIME 注册成了 `text/plain`，
Python 的 `mimetypes` 会照着返回，浏览器拒绝执行 ES module，页面白屏并报

```
Failed to load module script: Expected a JavaScript-or-Wasm module script
but the server responded with a MIME type of "text/plain".
```

遇到这个报错就用 `server.mjs`；它把 MIME 表写死在代码里，不读注册表。
在 MIME 正常的机器上，`python -m http.server 8123 --directory room3d` 同样可用。

## 目录

```
room3d/
├── index.html      页面外壳、import map、HUD
├── style.css       HUD 与画布样式（含触屏 / 窄屏适配）
├── main.js         场景全部逻辑（骨架阶段单文件）
├── server.mjs      零依赖静态服务器
└── vendor/three/   Three.js r187 本地副本（build + OrbitControls），无 CDN
```

`vendor/three/build/` 里必须同时有 `three.module.js` 和 `three.core.js`：
r187 的 `three.module.js` 首行就从 `./three.core.js` 导入，少一个会整页报错。

## 操作

| 操作 | 桌面 | 手机 |
| --- | --- | --- |
| 旋转 | 左键拖动 | 单指拖动 |
| 缩放 | 滚轮 | 双指捏合 |
| 平移 | 右键拖动 | 双指拖动 |
| 视角预设 | `1` 俯视 · `2` 斜视 · `3` 室内 | — |
| 房间标签 | `L` | — |

相机绕到哪一侧，那一侧的外墙就会整组收起——否则 2.75 m 高的外墙会把近处房间的地面挡死。

## 骨架阶段的验收点

1. 打开页面不报错：控制台无 error，也没有红色报错条。
2. 七个区域都能认出来，地面分色正确（木地板 / 浅色瓷砖）：阳台、客厅、卫生间、玄关、
   厨房餐厅、卧室、走廊。
3. 外墙 7.0 × 7.0、层高 2.75、外墙厚 0.18；套内 44.09 ㎡。
4. 门洞和窗都对得上：入户门在南墙，客厅→阳台推拉门，客厅→厨房 1.15 m 无门洞口，
   厨房北窗、卧室东窗、卫生间南高窗、阳台北落地窗；窗有玻璃、有金色框。
5. 相机可旋转 / 缩放 / 平移，不会钻到地面以下；`1` `2` `3` 切换视角正常。
6. 占位角色（胶囊 + 球头 + 四段肢体）站在卧室里，不悬空、不陷地。
7. 缩到手机宽度（如 375 × 812）时整栋房子仍在画面内，HUD 不挡住主要区域。
8. 右上角 fps / draw call 读数正常；桌面 60 fps 以上，draw call 约 161。

## 还没做

家具、角色行走与动画、昼夜变化、聊天框、手机分屏、状态存档 —— 按 docs/PLAN.md 的 P2–P5 推进。
当前内隔墙不会自动收起，所以斜视时近处的内墙仍会挡住后面一小块地面，
想看完整平面用 `1` 俯视。

## 数据与隐私

页面不发任何网络请求，不读 localStorage，不含姓名、账号、Key 或 Cookie。
`vendor/three/` 是 Three.js 官方 MIT 代码（LICENSE 随包附带）。
