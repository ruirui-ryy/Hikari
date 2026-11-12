# Hikari 低面数角色原型

依据 `docs/art/hikari-character-reference.png` 和 `hikari-character-turnaround.png` 制作，原图只读。独立页面不替换书房或主界面。Three.js 固定为 0.180.0，运行库和 MIT 许可证在 `web/vendor/three/`，运行时无需外网或模型调用。

## 打开与验收

运行 `local/venv/Scripts/python.exe scripts/preview_character.py`，打开 <http://127.0.0.1:8774/character.html>。正式应用运行时也可访问 `/static/character.html`。

- 观察角色：金色长发、红眼、太阳发饰、白金裙装和宝石应可见。
- 依次选择六个动作：选中按钮变深，角色切换姿势。
- 点击暂停和继续：动作停止和恢复；拖动旋转，滚轮缩放，正面视角恢复相机。
- 手机检查双指缩放与按钮可用性。

## 范围

本版是程序生成的分段关节角色，不是蒙皮骨骼资产，也未导出 GLB。肩、肘、手、髋、膝、头可单独旋转；手指没有独立动画。行走原地循环，坐姿无椅子、脚底定位或碰撞；衣发只有整体摆动，复杂动作会穿插。外观是简化卡通原型，脸部、衣装纹样和发束需要继续美术调整。

若目标是贴近设定图并支持丰富自然动作，下一步使用 Blender 制作拓扑、蒙皮权重和表情，导出 glTF/GLB，Three.js 加载并播放动画。官方动画说明：<https://threejs.org/manual/pages/animation-system.html>。

2026-11-12 验证：JavaScript 语法、差异空白检查通过；实际内置 Chromium 确认角色渲染、六个按钮选中切换、挥手姿势和暂停/继续。未做逐动作穿插验收、手机真机和长期性能测试。截图 `local/character-preview/character.png`。无新增模型调用或费用。
