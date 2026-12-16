# the-adventures-of-bibilab

A game about the growth and adventure of Banana Cat.

## 小石灵 v0.5（Cocos Creator 3.8 LTS）

本分支是微信小游戏《小石灵》v0.5 的 Cocos 工程与核心手感基线。当前仓库没有旧版源码或原始三关数据，因此 `samples.json` 中三关均明确标记为 `mechanism-sample`，是按机制描述制作的**可通关验收样例，不是原关复刻**。正式 20 关仍等待产品提供，工程没有自行生成或补完。

### 运行

1. 使用 **Cocos Creator 3.8.8**（或兼容的 3.8 LTS）打开仓库根目录。
2. 等待首次资源导入，打开 `assets/scenes/main.scene`。
3. 点击编辑器预览。入口组件、相机、Canvas 已在场景中配置；棋盘和按钮由 `GameMain` 在运行时创建。
4. 微信构建选择 **WeChat Mini Game / 微信小游戏**，方向 `landscape`，启动场景为 `main`。`touristappid` 只是占位，发布前替换为正式 AppID。
5. 首次在微信开发者工具中打开实际构建输出后，进行真机触屏、安全区、性能与包体验收。

调试键：`A/D` 或左右方向键移动/按住推石，`Space/W/↑` 跳，`Z` 撤销，`R` 重来，`N` 下一关。触屏支持左右键与跳跃键同时按下。

### 已实现的规则

- 横屏 20×12 格，固定 60Hz 逻辑步长；低画质渲染目标 30fps，不改变推石计时。
- 贴住同高度石块并持续按住方向 **150ms** 才能推动；未贴住时先正常走近，轻碰/短按不推。持续按住可连续推。
- 蓄力值连续取 `holdMs / 150`；45/105/150/170ms 分段，提前松手以 60ms 倒放，推石成功后 70ms 释放反馈。
- 角色显示节点以脚底为轴，蓄力只缩放视觉节点；逻辑坐标和碰撞尺寸不变。
- 普通跳可上一格并跨越最多两格；弹石高跳最多三格高、四格远。
- 从石块下方起跳顶击，材质按 普通→冰→弹→普通 循环，每次起跳最多一次。
- 冰石推动后继续滑行，重力叠石/落石、弹石高跳、落石挤压反馈。落石反弹目前是视觉反馈，不是独立刚体动力学。
- 无限撤销（完整世界快照）、重来、循环切关。一次推石及其后续滑动/下落作为一个撤销记录；持续步行按格记录。
- JSON 加载校验、稀疏 `tiles` 或 12 行 `rows`、坑位填平与出口胜利条件。
- 安全区布局、多点触控、切后台清空输入；低画质使用较小按钮与装饰开关。当前美术为程序绘制的占位图形，低画质以 32px 为资源基准，**尚未提供/压缩正式 PNG 图集**。

### 关卡数据与正式 20 关

- Schema：[`assets/resources/levels/level.schema.json`](assets/resources/levels/level.schema.json)
- 三关机制样例：[`assets/resources/levels/samples.json`](assets/resources/levels/samples.json)
- 正式数据：[`assets/resources/levels/formal.json`](assets/resources/levels/formal.json)，当前保持 `{ "levels": [] }`。
- 接入清单：[`assets/resources/levels/manifest.json`](assets/resources/levels/manifest.json)，含 **20 个正式关卡等待槽位 + 1 个磁石预览槽位**；磁石本版只预留 `metadata.magneticPreview`，尚未实现玩法。

坐标：`x` 向右、`y` 向上，范围分别为 0–19、0–11。`rows` 从上到下排列（第一行 `y=11`）。字符：`.` 空、`#` 地面、`V` 坑、`X` 墙、`E` 出口、`P` 角色、`S/I/B` 普通/冰/弹石。产品数据也可使用显式 `player`、`exit`、`stones` 和稀疏 `tiles`（推荐，避免数行）。

`source` 必须如实填写：

- `original-port`：旧版原关移植，必须提供 `metadata.originalLevelId`。
- `mechanism-sample`：工程自制机制验收样例。
- `product-data`：产品提供的正式数据。

当前样例胜利规则是“填平所有坑后到达出口”；无坑关使用 `objective.type = "exit-only"`。该规则以及“未扰动悬空石保持休眠、受击/推动/支撑变化后下落”是为样例明确的实现假设，需产品对照旧版确认。

### 命令行验证

```bash
npm ci
npm run verify
npm run typecheck:cocos
```

`verify` 包含 JSON Schema 校验、20×12 与出生点检查、场景引用/脚本 UUID 检查、严格 TypeScript 检查，以及固定时序和三关通关回放测试。

真实微信构建完成后：

```bash
npm run check:wechat-budget -- build/wechatgame
```

该脚本统计构建目录中的主包与各分包未压缩文件，阈值为主包 4MiB、每个分包 20MiB。没有实际构建时会返回 `NO_BUILD`，不会伪造包体通过结论。

### 当前阻塞 / 未验证

1. 当前环境没有 Cocos Creator 编辑器和微信开发者工具，**未实际导入 Creator、未构建 Web/微信包、未在微信开发者工具或真机运行**。场景文件与 API 类型已做静态检查，但首次编辑器导入仍可能需要升级 `.meta` 或重新保存场景。
2. 缺少旧版源码和原始三关地图，无法确认“移植还原”、旧版胜利规则、原始尺寸/数值和隐藏机制。需要产品提供原始 JSON/CSV/截图或旧版工程。
3. 正式 20 关数据未提供；S1/S2 的具体关卡分配、磁石预览规则待产品确认。
4. 安全区、多点触控、30fps 低端机表现、微信包体与 AppID 尚未实测；当前无正式美术/音频和分包资源，不能据此宣称 4MB/20MB 已达标。
