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
- 工程目前额外实现了“目标格有石、石下无支撑时，从石侧斜下入井”的 `enter-well` 分支。产品复核发现该分支会抢先截获 L013 的推石/叠石，并允许从封口石下方顶击，因此它与产品 `v0.5-grid-v1` 的边界尚不一致，属于**待修复差异**，不是已确认的产品规则。
- 无限撤销（完整世界快照）、重来、循环切关。一次推石及其后续滑动/下落作为一个撤销记录；持续步行按格记录。
- JSON 加载校验、稀疏 `tiles` 或 12 行 `rows`、坑位填平与出口胜利条件。产品 `exit-only` 关到达出口坐标即完成，即使出口是无支撑的 air；出口初始与石块同格也允许，玩家出生点仍不得与石块重叠。
- 安全区布局、多点触控、切后台清空输入；低画质使用较小按钮与装饰开关。当前美术为程序绘制的占位图形，低画质以 32px 为资源基准，**尚未提供/压缩正式 PNG 图集**。

### 关卡数据与正式 20 关

- Schema：[`assets/resources/levels/level.schema.json`](assets/resources/levels/level.schema.json)
- 三关机制样例：[`assets/resources/levels/samples.json`](assets/resources/levels/samples.json)，不进入正式 20 关循环，但继续由规则测试加载。
- 正式数据：[`assets/resources/levels/formal.json`](assets/resources/levels/formal.json)，包含 **L001–L020**，进入游戏后的正式关卡循环。
- 接入清单：[`assets/resources/levels/manifest.json`](assets/resources/levels/manifest.json)，含 **20 个 ready 正式槽位 + 1 个 L010 背景预览引用槽位**。
- 产品原件：[`tools/product-data/levels-v0.5.json`](tools/product-data/levels-v0.5.json)、[`tools/product-data/v0.5-levels.md`](tools/product-data/v0.5-levels.md) 与 [`tools/product-data/solutions-5.json`](tools/product-data/solutions-5.json)。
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
2. 20 关加载、相邻切关、restart、undo，以及固定输入序列的确定性到达路径回放。该回放只证明本引擎内可达；**不再把侧入井口后的顶击当作 L011/L014/L016/L017 的机制覆盖**。
3. 5 关产品最短解逐动作重放、坐标/石块断言、`final_ops == par_ops` 核对、`step_down` 输入计数和独立的引擎侧入探针。L013 的已知第 9 步分叉会被明确报告，不会伪装成全部按序通关。
4. 场景引用/脚本 UUID 静态检查、严格 TypeScript 检查（含 Cocos 类型声明）和固定时序规则测试；原三关机制样例全部保留并通过。

#### 5 关产品最短解复核（2026-12-16）

运行 `npm run verify:solutions` 可复现下表；详细逐动作结果写入未跟踪的 `.tmp/product-solution-replay.json`。工程没有独立的 `ops` 计数器，本次按“一个被接受的产品动作 = 1 op”核算，并用 `moves/pushes/hits` 与 `player-fall` 事件检查实际执行方式。产品序列、地图、目标和 par 均未修改。

| 关卡 | 产品 `final_ops` / `par_ops` | 产品序列在 Cocos 中的结果 | `step_down` op 核查 |
|---|---:|---|---|
| L011 | 6 / 6 | 6 个动作后到达出口并胜利 | 1 次；方向输入触发，`moves +1`，无被动 `player-fall`，差值 0 |
| L013 | 10 / 10 | 前 8 步一致；第 9 步 `push_stack_right` 被 `enter-well` 截获，玩家到 `(11, 产品 y=10)`，未推石/叠石，序列未完成 | 本关没有 `step_down`，不适用 |
| L014 | 10 / 10 | 10 个动作后到达出口并胜利 | 1 次；同上，差值 0 |
| L016 | 12 / 12 | 12 个动作后到达出口并胜利 | 1 次；同上，差值 0 |
| L017 | 13 / 13 | 13 个动作后到达出口并胜利 | 1 次；同上，差值 0 |

因此，产品文件自身的 5 关 `final_ops` 与 par **全部相等**。在当前 Cocos 中，4 关按产品序列完成且动作数等于 par；**不存在“下落实质免费、这 5 关实际最短各少 1”的情况，par 不应扣减，差值均为 0**。L013 的阻塞是推石/入井优先级和规则语义差异，不是 `step_down` 少计 1 op。

这四关最后一步 `step_down_right` 是从石顶/高台向右侧出口下一步，不是进入被封的井格；它在工程里同样是方向输入产生的一步。真正的封井几何是：石块位于产品 `y=9`，其所在列 `y=10` 为井格、`y=11` 为井底。按产品提供的说明与 BFS 路径，L011/L014/L016/L017 的 par 路线均**不含顶击**，现有地图下“下井到顶击位”和“井口无石可下”互斥，不能声称顶击机制已在这 4 关验证。

当前 Cocos 的额外 `enter-well` 条件允许从封口石一侧斜下到井格，再原地起跳顶到石块；探针在这 4 关均复现了 1 次顶击。这只能证明**工程存在与产品不一致的侧入路径**，不能证明产品地图中的顶击物理可达，也不能作为三态循环或教学目标已验收的证据。L014 原有的“三次顶击”验证结论已撤回。需要产品/策划确认井口与石块位置或提供新的合法序列后，才能修复并验收 L013 的推叠顺序及四关顶击教学；本次按要求不改地图、par 或产品解。

20 关通用到达回放的动作数仍不等于产品 BFS 最短解证明。更新后，L011/L014/L016/L017 的固定到达脚本分别为 6/10/12/13 个动作，与 par 相等；L013 的旧替代路线仍为 16 个动作对 par 10，且不是产品最短序列。其他关卡的相等计数也只是当前脚本长度，不能替代逐 op 等价验证。

真实微信构建完成后：

```bash
npm run check:wechat-budget -- build/wechatgame
```

该脚本统计构建目录中的主包与各分包未压缩文件，阈值为主包 4MiB、每个分包 20MiB。没有实际构建时会返回 `NO_BUILD`，不会伪造包体通过结论。

### v0.5 状态、阻塞 / 未验证

**已完成并验证**：20 关产品数据及 manifest 接入；schema 与产品原值保真检查；L010 无磁石实体；20 关加载、切换、重开、撤销与固定路径到达；三机制样例回归；5 关产品解的 par 与 `step_down` 计 op 审计（其中 4 关按序列完成，L013 的引擎分叉已定位）；命令行 `verify` 全通过（以当次命令输出为准）。

**仍阻塞或未证明**：

1. **L013 产品最短解第 9 步在 Cocos 中失败**：`push_stack_right` 被 `enter-well` 抢先处理，未发生推石/叠石。需要产品确认入井与推石的优先级/几何条件后修复；不得通过移动石头或修改 par 绕过。
2. **L011/L014/L016/L017 顶击教学在产品地图中不可达**，产品 par 路径也不使用顶击。当前引擎的侧入顶击是额外分支造成的假象，不能验收“敲一下”“三态”“站位”“双石”的机制目标。等待产品/策划确认数据修正或新序列。
3. 尚未复现全部 20 条产品 BFS 最优解；本次只取得并核对 5 条。通用到达路径不能证明最短性或逐 op 规则等价，其余关卡仍需最优序列与规则对照。
4. 当前环境没有 Cocos Creator 编辑器和微信开发者工具，**未实际导入 Creator、未构建 Web/微信包、未在微信开发者工具或真机运行**。场景文件与 API 类型只做了静态检查，首次编辑器导入仍可能需要升级 `.meta` 或重新保存场景；也尚未肉眼核对 20 关布局、空气出口、井口和 L010 背景。
5. 缺少旧版源码和原始三关地图，无法确认“移植还原”、旧版胜利规则、原始尺寸/数值和隐藏机制。需要产品提供原始 JSON/CSV/截图或旧版工程。
6. L010 只完成数据层“无磁石实体/交互”和 preview 标记；磁石背景美术尚未制作。冰石滑行距离、叠石与井内顶击的实际手感需要在 Creator/真机复核。
7. 安全区、多点触控、30fps 低端机表现、微信包体与 AppID 尚未实测；当前无正式美术/音频和分包资源，不能据此宣称 4MB/20MB 已达标。
