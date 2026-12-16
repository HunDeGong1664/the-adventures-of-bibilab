# the-adventures-of-bibilab

A game about the growth and adventure of Banana Cat.

## 小石灵 v0.5（Cocos Creator 3.8 LTS）

本分支是微信小游戏《小石灵》v0.5 的 Cocos 工程与核心手感基线。产品交付的 **L001–L020 共 20 关已接入** `formal.json` 和 manifest；`samples.json` 中原有三关继续保留为规则回归样例，均明确标记为 `mechanism-sample`，**不是原关复刻**。产品原始 JSON/说明保存在 `tools/product-data/`，导入脚本可重复生成正式关卡数据。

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
- 产品正式关的普通低跳为“前进 1 格、最高上 1 格”；原机制样例保留此前的两格辅助跳。弹石高跳最多三格高、四格远。
- 从石块下方起跳顶击，材质按 普通→冰→弹→普通 循环，每次起跳最多一次。产品关顶击只改变材质，不在同一次起跳中自动高跳；落到下方弹石上仍可高跳。原机制样例保留“顶成弹石后同次高跳”的旧验收行为。
- 冰石推动后继续滑行，重力叠石/落石、弹石高跳、落石挤压反馈。落石反弹目前是视觉反馈，不是独立刚体动力学。
- 产品 S2 允许从井口下入顶击站位；进入条件要求目标石下方无支撑、目标格可进入且井底有支撑，不是普通地面穿石。
- 无限撤销（完整世界快照）、重来、循环切关。一次推石及其后续滑动/下落作为一个撤销记录；持续步行按格记录。
- JSON 加载校验、稀疏 `tiles` 或 12 行 `rows`、坑位填平与出口胜利条件。产品 `exit-only` 关到达出口坐标即完成，即使出口是无支撑的 air；出口初始与石块同格也允许，玩家出生点仍不得与石块重叠。
- 安全区布局、多点触控、切后台清空输入；低画质使用较小按钮与装饰开关。当前美术为程序绘制的占位图形，低画质以 32px 为资源基准，**尚未提供/压缩正式 PNG 图集**。

### 关卡数据与正式 20 关

- Schema：[`assets/resources/levels/level.schema.json`](assets/resources/levels/level.schema.json)
- 三关机制样例：[`assets/resources/levels/samples.json`](assets/resources/levels/samples.json)，不进入正式 20 关循环，但继续由规则测试加载。
- 正式数据：[`assets/resources/levels/formal.json`](assets/resources/levels/formal.json)，包含 **L001–L020**，进入游戏后的正式关卡循环。
- 接入清单：[`assets/resources/levels/manifest.json`](assets/resources/levels/manifest.json)，含 **20 个 ready 正式槽位 + 1 个 L010 背景预览引用槽位**。
- 产品原件：[`tools/product-data/levels-v0.5.json`](tools/product-data/levels-v0.5.json) 与 [`tools/product-data/v0.5-levels.md`](tools/product-data/v0.5-levels.md)。
- 可复现映射：`node tools/import-product-levels.mjs`。该命令会重生成 `formal.json` 与 manifest，不应手工改映射后的关卡数值。

坐标：运行时 `x` 向右、`y` 向上，范围分别为 0–19、0–11；`rows` 从上到下排列（第一行 `y=11`）。字符：`.` 空、`#` 地面、`V` 坑、`X` 墙、`E` 出口、`P` 角色、`S/I/B` 普通/冰/弹石。产品数据也可使用显式 `player`、`exit`、`stones` 和稀疏 `tiles`（推荐，避免数行）。

#### 产品 schema 最小映射

产品坐标为 **x 向右、y 向下，行 0 为顶部**。导入时保留 12 行的 top-to-bottom 顺序，只做以下转换；`LevelLoader` 在解析行时执行唯一一次 `runtimeY = 11 - productY`，显式出生点、出口和石块也按同一公式转换：

- `F → #`、`W → X`、`P → V`、`.` 保持为空；v0.5 实际 20 关没有 `P`。
- `start → player`，`par_ops → parOps`，`limit_steps → limitSteps`，`target_type → targetType`。
- `stage → metadata.world`，`magnet_preview → metadata.magneticPreview`；`chapter/mechanisms/teaching/goal/solver` 与产品坐标说明保留在 `metadata`。
- 增加工程内部的稳定石块 ID、`schemaVersion/source/width/height/objective/hints`；所有石块显式设为 `awake:false`，保持产品设计位置，避免 S2 井口石在加载时自行下落。
- 正式关统一使用 `objective.type = "exit-only"`。这是对“T1 到达、无坑、出口可为 air”的规则映射，不改变目标、出生点、出口、地形、石块位置/材质、`par_ops`、`limit_steps` 或 solver 原值。

L010 的 `magnet_preview: true` 只是背景标记。数据中没有额外磁石实体，核心规则也没有磁石碰撞、吸附或交互；当前程序绘制同样没有制作磁石美术，因此“只做背景”的美术部分仍待正式资源与编辑器画面验收。

`source` 必须如实填写：

- `original-port`：旧版原关移植，必须提供 `metadata.originalLevelId`。
- `mechanism-sample`：工程自制机制验收样例。
- `product-data`：产品提供的正式数据。

机制样例的胜利规则是“填平所有坑后到达出口”；无坑样例使用 `objective.type = "exit-only"`。“未扰动悬空石保持休眠、推动/支撑变化后下落”等属于工程实现假设；产品关的顶击与入井差异已在上文单列，仍需实机手感复核。

### 命令行验证

```bash
npm ci
npm run verify
npm run typecheck:cocos
```

`verify` 依次执行：

1. JSON Schema 严格校验，以及产品原件逐格/逐对象保真对照：20×12、出生点、出口、地形、石块位置与材质、目标、par、limit、solver metadata、manifest 顺序和 L010 无额外实体。
2. 20 关加载、相邻切关、restart、undo，以及固定输入序列的确定性到达路径回放；同时覆盖 L011/L013/L016/L017 顶击和 L014 连续三次 `normal→ice→bounce→normal` 循环中的前三态。
3. 场景引用/脚本 UUID 静态检查、严格 TypeScript 检查（含 Cocos 类型声明）和固定时序规则测试；原三关机制样例全部保留并通过。

固定回放的动作数只表示脚本输入长度，不等同于产品 BFS 的 op。当前 **15 关的回放动作数等于 par**；L011（8/6）、L013（16/10）、L014（13/10）、L016（14/12）、L017（15/13）多于 par。部分脚本采用了不同于产品求解器的路线，且实时移动/跳跃/蓄力时序与“一个操作=1 op”的 BFS 模型并不完全等价。因此这些结果证明的是**本引擎内的加载与可达性证据，不是 20 关最短解、par 等价或产品 BFS 规则完全一致的证明**。后续仍需逐关对照产品最优解，重点复核冰石滑行、叠石、井内顶击和出口跳的操作语义。

真实微信构建完成后：

```bash
npm run check:wechat-budget -- build/wechatgame
```

该脚本统计构建目录中的主包与各分包未压缩文件，阈值为主包 4MiB、每个分包 20MiB。没有实际构建时会返回 `NO_BUILD`，不会伪造包体通过结论。

### v0.5 状态、阻塞 / 未验证

**已完成并验证**：20 关产品数据及 manifest 接入；schema 与产品原值保真检查；L010 无磁石实体；20 关加载、切换、重开、撤销与固定路径到达；三机制样例回归；命令行 `verify` 全通过（以当次命令输出为准）。

**仍阻塞或未证明**：

1. 当前环境没有 Cocos Creator 编辑器和微信开发者工具，**未实际导入 Creator、未构建 Web/微信包、未在微信开发者工具或真机运行**。场景文件与 API 类型只做了静态检查，首次编辑器导入仍可能需要升级 `.meta` 或重新保存场景；也尚未肉眼核对 20 关布局、空气出口、井口和 L010 背景。
2. 尚未复现产品 BFS 的 20 条 par 最优解；5 关现有回放长于 par，不能把“能到达”视为规则与求解器完全一致。需要产品提供/确认最优操作序列，或继续对齐逐 op 语义后做最短解回归。
3. 缺少旧版源码和原始三关地图，无法确认“移植还原”、旧版胜利规则、原始尺寸/数值和隐藏机制。需要产品提供原始 JSON/CSV/截图或旧版工程。
4. L010 只完成数据层“无磁石实体/交互”和 preview 标记；磁石背景美术尚未制作。冰石滑行距离、叠石与井内顶击的实际手感需要在 Creator/真机复核。
5. 安全区、多点触控、30fps 低端机表现、微信包体与 AppID 尚未实测；当前无正式美术/音频和分包资源，不能据此宣称 4MB/20MB 已达标。
