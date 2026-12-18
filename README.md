# the-adventures-of-bibilab

A game about the growth and adventure of Banana Cat.

## 小石灵 v0.5（Cocos Creator 3.8 LTS）

本分支是微信小游戏《小石灵》v0.5 的 Cocos 工程与核心手感基线。产品交付的 **L001–L020 共 20 关已接入** `formal.json` 和 manifest；`samples.json` 中原有三关继续保留为规则回归样例，均明确标记为 `mechanism-sample`，**不是原关复刻**。产品原始 JSON/说明保存在 `tools/product-data/`，导入脚本可重复生成正式关卡数据。当前产品数据为 **v0.5.2**：L004 与 L013 已在禁止同排叠石的 WEB_DEMO 规则档下重新验证，L013 的 par 为 9，20 关 par 总和为 **189**。

### 运行

1. 使用 **Cocos Creator 3.8.8**（或兼容的 3.8 LTS）打开仓库根目录。
2. 等待首次资源导入，打开 `assets/scenes/main.scene`。
3. 点击编辑器预览。入口组件、相机、Canvas 已在场景中配置；棋盘和按钮由 `GameMain` 在运行时创建。
4. 微信构建选择 **WeChat Mini Game / 微信小游戏**，方向 `landscape`，启动场景为 `main`。`touristappid` 只是占位，发布前替换为正式 AppID。
5. 首次在微信开发者工具中打开实际构建输出后，进行真机触屏、安全区、性能与包体验收。

调试键：`A/D` 或左右方向键移动/按住推石，`Space/W/↑` 跳，`Z` 撤销，`R` 重来，`N` 下一关。触屏支持左右键与跳跃键同时按下。

### 触控、节奏与切关（2026-12-18 手感修订）

- 方向键、跳键、撤销/重来/上下关均有 normal / pressed / disabled 三态；第五轮把按下反馈加强为方向键美术层 **0.88**、跳键 **0.90**、工具键 **0.97** 的缩放，同时提亮填充、加粗亮边、增加外圈光晕并压缩底部投影，形成明确的“按下/抬起”行程。缩放只作用于按钮美术子节点，不缩小父节点触摸热区；松开、取消或滑出后恢复。跳键在 `TOUCH_START` 立即触发，工具键在手指仍位于热区内的 `TOUCH_END` 触发。
- 左右方向键可见圆心间距加大（正常尺寸下可见圆间隙约 **39px**、热区间隙 **22px**），缓解两键过于紧凑。跳键触摸盒在保持 **1.18** 纵向外扩的同时使用 **1.32** 横向外扩，为右手拇指和“右移 + 跳跃”两指和弦提供更大的横向容差；所有热区至少 **44×44**。多点状态由 `TouchChordState` 按 `touchId` 分别跟踪方向手指与跳跃手指，第二根手指按跳不会覆盖/清除第一根手指的右移，松开跳也不会误停右移。布局测试同时检查安全区、方向键间距、跳键宽热区和右方向/跳跃热区不重叠。滑动判定使用按钮自身未缩放的 `UITransform.hitTest`；`TOUCH_MOVE` 滑出会解除方向按住并取消工具键 pressed，`TOUCH_CANCEL`、切后台、胜利锁定都会清空 pointer/方向状态。
- 实机 `WEB_DEMO_RULES_PROFILE` 的走路节奏经多轮试玩调慢：210ms/格（4.76 格/秒）→ 240ms/格（4.17 格/秒）→ 最新 **267ms/格（3.75 格/秒，在 240ms 基础上速度再 ×0.9、约 -10%）**。新方向按下立即走 1 格，按住后按 267ms 节拍续走；同帧 down/up 保留一次性按下边沿，轻点不会丢，也不会一次走多格。左右同时按时确定停止。
- 推石节奏与走路分离（第六轮试玩修正）：即使按下时已与石头相邻，也先进入 **150ms 发力停顿**，人物扎稳并前倾蓄力，停顿结束才提交第一格推动；若按住方向是在行走后刚进入贴石格，则先等普通走路 glide 到位并完成发力停顿，再进入推石节拍，避免“人物视觉上还差一格多，石头先动”。连续推石为 **801ms/格（约 1.25 格/秒）**，正好是 **267ms 走路节拍的三分之一速度（267×3）**；玩家与石头的渲染 glide 同步使用该慢速。角色松手或停止输入的同一渲染帧会冻结玩家与石头当前的推石 glide，石头不会再凭已提交的目标格自行滑走；重新按住同方向才从当前视觉位置继续。持续贴石发力超过 150ms 后，人物脑后会循环冒出两滴蓝色汗滴（720ms 循环、错位半周期、下滑淡出）；松手、离开石头、起跳或撤销后发力计时与汗滴立即清零。Product 审计档仍保持 150ms 蓄力与 150ms 推石节拍，不受实机手感参数影响。
- 推石角色帧动画替换旧的“碰一下后摆 260ms 单帧姿势”：`ViewMotion.pushEffortPose()` 以连续的 `pushStrainMs` 驱动，前 **150ms** 完成双脚加宽扎稳、身体前倾、双手伸向石面的发力起手；之后按 **801ms** 推石节拍循环交替抬脚/踏步，身体随发力轻微起伏，双臂持续前伸并配合金色发力描边和紧凑嘴型，形成可读的“顶住重石并缓慢迈步”循环，而不是打一下就把手收回。
- 石边/高台边缘下落（第四轮反馈、第五轮修正节奏与转跳落点）：WEB_DEMO 档从石块或高台边缘继续按方向时，不再于同一逻辑 tick 把玩家瞬间落到下一格（旧的即时 step-down 会让 Y 直接吸附、看起来“还没走到边缘就掉下去且没有过渡”），而是先把水平步提交到边缘空气格，进入持续 **300ms** 的显式 `falling` 状态：前 **140ms** 保持石台高度，让 X glide 先走过 0.5 格的视觉边缘，之后 **160ms** 按二次加速曲线（`t²`）从石台 Y 落到低一格地面，结束才提交低格坐标并发 `land`；阴影提前投影在下方落点。下落过程中按跳可把本次下坠无缝转为跳跃，起跳基线保留当前屏幕上的分数脚底 Y，不会弹回石台高度；辅助落点搜索允许从边缘空气格下降一格，并在无方向/无可行落点时强制回退到 `beginEdgeFall` 已验证的低格支撑，杜绝转跳后停在无地砖、无石块的上层空气格（L001 截图反馈的“隐形平台”）。Product 审计档保留原一键即时 `step_down` 与事件流，formal/par 双档回放不变。
- 石上起跳垂直基线与重力感曲线统一：渲染层不再使用“chord 基线 + 完整抛物线”之外的第二套 Y 写入，`ViewMotion.playerRenderFootY` 统一给出地面/跳跃/边缘下落三种状态下的唯一脚底 Y，节点直接放置到该值（不再额外叠加 `jumpHeight`），阴影 Y 由 `playerShadowFootY` 单独投影。第六轮把跳跃高度包络改为端点感知的重力感曲线：弧顶位于约 **42%** 滞空进度，上升段用 ease-out 表现“起跳快、接近顶点减速”，下落段用 ease-in 表现“顶点短暂减速后加速下坠”；包络在起跳/落地两端精确为 0，因此普通跳、高跳和跳上/跳下石面仍在最终 tick 精确落到目标格。从石顶起跳时 `jumpStartY` 就是脚下石顶格（如 y=2 而非地面 y=1），杜绝“先出现在地上、再把跳跃高度和石头高度叠加”的错位观感。
- 落到石块顶/出口高台后的站立与渲染：逻辑层落地即把玩家提交到落点格并保持 grounded（product-data 关无被动重力，机制样例由支撑检查托底）；渲染层水平 X 继续按节拍 glide，**纵向脚底基线改为随跳跃进度插值并在落地时立即对齐落点 Y，不再对 Y 做平滑 glide**，修复“看着没站住、过一会像走斜坡一样自己滑上台阶”的延迟上滑观感。该契约由 `ViewMotion.ts` 纯函数承载并由规则测试锁定。
- 跳跃输入保留 **90ms** 预输入缓冲和 **90ms** 离地宽容窗口；起跳后继续使用当前左右输入。普通低跳/高跳的距离、高度、产品关井口起跳与 par 路径均未改动。
- 到达出口且目标条件满足后立即锁定移动/跳跃，显示约 **500ms** 的完成过渡，然后调用与手动“下一关”相同的加载入口进入下一关；回调只触发一次。最后一关进入“全部 20 关完成”卡片，**不循环回 L001**，下一关按钮禁用；上一关、撤销和重来仍可用。自动换关回调发生在 `GameMain.update()` 内时，会在渲染前重新取新关 snapshot，且 `GridRenderer.load()` 直接把玩家/石头吸附到新关出生坐标，杜绝把上一关出口坐标插值回新起点的“幽灵飘回”。
- 画面改为无外部素材的代码矢量：深蓝洞窟底板、圆角石砖/阴影/裂纹与苔点、暖沙色右上缺口小石灵（苔点、大眼、短脚）、绿色出口和圆角按钮。只改视觉，不改格子坐标、脚底锚点、出口 AABB/格子胜利判定或关卡数据。

### 已实现的规则

- 横屏 20×12 格，固定 60Hz 逻辑步长；低画质渲染目标 30fps，不改变推石计时。
- Product 审计规则档中，贴住同高度石块并持续按住方向 **150ms** 才能推动；未贴住时先正常走近，轻碰/短按不推。持续按住可连续推。实机 `WEB_DEMO` 档同样先经历 **150ms** 贴石发力停顿，之后连续推 **801ms/格（走路 267ms 的三分之一速度）**，并禁止同排叠石；两套参数分别服务产品 par 审计和试玩手感。
- Product 档蓄力值连续取 `holdMs / 150`；45/105/150/170ms 分段，提前松手以 60ms 倒放，推石成功后 70ms 释放反馈。WEB_DEMO 档不显示蓄力环。
- 角色显示节点以脚底为轴，蓄力只缩放视觉节点；逻辑坐标和碰撞尺寸不变。
- 产品正式关的普通低跳为“前进 1 格、最高上 1 格”；原机制样例保留此前的两格辅助跳。弹石高跳最多三格高、四格远。
- 从石块下方起跳顶击，材质按 普通→冰→弹→普通 循环，每次起跳最多一次。产品关顶击只改变材质，不在同一次起跳中自动高跳；落到下方弹石上仍可高跳。原机制样例保留“顶成弹石后同次高跳”的旧验收行为。
- 冰石推动后继续滑行，重力叠石/落石、弹石高跳、落石挤压反馈。落石反弹目前是视觉反馈，不是独立刚体动力学。
- 工程保留“目标格有石、石下无支撑且无法推/叠时，从石侧斜下入井”的额外 `enter-well` 分支；product 规则档中**当相邻石块的推石或叠石目标格成立时，推/叠优先**，仍需原有 150ms 蓄力。WEB_DEMO 档设置 `allowStoneStack:false`，同排叠石不作为可用解法；v0.5.2 的 L004/L013 已按该约束重做。
- 产品关不执行无输入的玩家被动掉落：下 1 格由方向操作（普通下阶或 `step_down`）显式触发。推石入坑后，玩家可踩在填平的坑格上继续操作；旧版 L013 第 9→10 步曾使用推空井口后的站位，v0.5.2 新 L013 改为“推石填 P 坑→踩填坑石前进→推第二块石并登台”；三机制样例仍保留原有被动玩家重力。石块重力与冰石滑行不变。
- 无限撤销（完整世界快照）、重来、循环切关。一次推石及其后续滑动/下落作为一个撤销记录；持续步行按格记录。
- JSON 加载校验、稀疏 `tiles` 或 12 行 `rows`、坑位填平与出口胜利条件。产品 `exit-only` 关到达出口坐标即完成，即使出口是无支撑的 air；出口初始与石块同格也允许，玩家出生点仍不得与石块重叠。
- 安全区布局、多点触控、切后台清空输入；低画质使用较小按钮与装饰开关。当前美术为程序绘制的占位图形，低画质以 32px 为资源基准，**尚未提供/压缩正式 PNG 图集**。

### 关卡数据与正式 20 关

- Schema：[`tools/level.schema.json`](tools/level.schema.json)，仅用于 Node/CI 校验，不进入构建资源。
- 三关机制样例：[`tools/test-data/samples.json`](tools/test-data/samples.json)，在 `assets` 之外，不进入正式包，但继续由规则测试加载。
- 正式数据：[`assets/level-data/formal.json`](assets/level-data/formal.json)，包含 **L001–L020**。
- 接入清单：[`assets/level-data/manifest.json`](assets/level-data/manifest.json)，含 **20 个 ready 正式槽位 + 1 个 L010 背景预览引用槽位**。
- `assets/level-data.meta` 将目录配置为名为 `level-data` 的 Asset Bundle，压缩类型为 **小游戏分包**、非远程。运行时通过 `assetManager.loadBundle('level-data')` 加载，再读取 `formal`/`manifest`；路径不再带 `levels/` 前缀。
- 产品原件：[`tools/product-data/levels-v0.5.json`](tools/product-data/levels-v0.5.json)、[`tools/product-data/v0.5-levels.md`](tools/product-data/v0.5-levels.md) 与 [`tools/product-data/solutions-5.json`](tools/product-data/solutions-5.json)。
- 可复现映射：`node tools/import-product-levels.mjs`。该命令会重生成 `formal.json` 与 manifest，不应手工改映射后的关卡数值。

坐标：运行时 `x` 向右、`y` 向上，范围分别为 0–19、0–11；`rows` 从上到下排列（第一行 `y=11`）。字符：`.` 空、`#` 地面、`V` 坑、`X` 墙、`E` 出口、`P` 角色、`S/I/B` 普通/冰/弹石。产品数据也可使用显式 `player`、`exit`、`stones` 和稀疏 `tiles`（推荐，避免数行）。

#### 产品 schema 最小映射

产品坐标为 **x 向右、y 向下，行 0 为顶部**。导入时保留 12 行的 top-to-bottom 顺序，只做以下转换；`LevelLoader` 在解析行时执行唯一一次 `runtimeY = 11 - productY`，显式出生点、出口和石块也按同一公式转换：

- `F → #`、`W → X`、`P → V`、`.` 保持为空；v0.5.2 的 L013 使用一个 `P` 坑格，推石落入后填平，坑下保留 `F` 承托。
- `start → player`，`par_ops → parOps`，`limit_steps → limitSteps`，`target_type → targetType`。
- `stage → metadata.world`，`magnet_preview → metadata.magneticPreview`；`chapter/mechanisms/teaching/goal/solver` 与产品坐标说明保留在 `metadata`。
- 增加工程内部的稳定石块 ID、`schemaVersion/source/width/height/objective/hints`；所有石块显式设为 `awake:false`，保持产品设计位置，避免 S2 井口石在加载时自行下落。
- 正式关统一使用 `objective.type = "exit-only"`。这是对“T1 到达、无坑、出口可为 air”的规则映射；除 v0.5.2 明确重做的 L004/L013 外，不改变目标、出生点、出口、地形、石块位置/材质、`par_ops`、`limit_steps` 或 solver 原值。L013 的 `par_ops` 同步为 9，L004 仍为 8。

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
3. 5 关产品最短解逐动作重放、坐标/石块断言、`final_ops == par_ops` 核对、`step_down` 输入计数，以及 L011/L014/L016/L017 的 par 外可选顶击探针。L013 另有独立的完整 9 步规则回归，覆盖第 3 步推石填坑、填坑石站位、第 6 步垫脚推和后 3 次跳跃登台到出口。
4. 场景引用/脚本 UUID 静态检查、包体优化配置守护、严格 TypeScript 检查（含 Cocos 类型声明）和固定时序规则测试；当前 **45 个规则/布局测试**全部通过，包含全部 20 条正式关回放路径在 product 与 WEB_DEMO 双档下胜利且无叠石事件的锁定断言，以及 WEB_DEMO 267ms 走路、**150ms 推石发力停顿 + 801ms 推石节拍（走路的 1/3 速度）**、“行走进入贴石后不得提前推”的时序回归，“落在石块顶后保持站立、脚底纵向位置不随渲染插值漂移”的站立/插值回归，第四轮新增的“石边离开必须经历多 tick 显式下落、product 档保留即时 step_down”双档对照、“石上起跳 `jumpStartY` 取石顶且统一弧光不叠加第二高度”、“边缘下落可转跳跃且基线无跳变”，第五轮新增的 **L001 截图坐标地砖/支撑一致性、平台内向左走不提前掉落、边缘转左跳必须落到可见地面** 与 **按 touchId 隔离的右移+跳跃多点和弦** 回归，第六轮新增的 **重力感跳跃曲线端点精确落地、推石发力姿势循环、松手冻结推石 glide** 回归，以及推石发力计时/汗滴相位与边缘下落“先横移到边、再加速下落”曲线的纯函数契约测试；原三关机制样例全部保留并通过。

#### 5 关产品最短解复核（2026-12-16，数据更新至 v0.5.2）

运行 `npm run verify:solutions` 可复现下表；详细逐动作结果写入未跟踪的 `.tmp/product-solution-replay.json`。工程没有独立的 `ops` 计数器，本次按“一个被接受的产品动作 = 1 op”核算，并用 `moves/pushes/hits`、`fillPit` 与 `player-fall` 事件检查实际执行方式。v0.5.2 按 WEB_DEMO 禁叠石规则重做 L004/L013，并同步产品源、导入产物、录制路径和审计解；其余关卡保持原值。

| 关卡 | 产品 `final_ops` / `par_ops` | 产品序列在 Cocos 中的结果 | `step_down` op 核查 |
|---|---:|---|---|
| L011 | 6 / 6 | 6 个动作后到达出口并胜利 | 1 次；方向输入触发，`moves +1`，无被动 `player-fall`，差值 0 |
| L013 | 9 / 9 | **v0.5.2 重做并完整重放 9 步**：2 次走、推石填 P 坑、2 次走、垫脚推，再用 3 次 `jump-right` 经石面和柱顶到出口；独立双档回归通过 | 本关没有 `step_down`，不适用 |
| L014 | 10 / 10 | 10 个动作后到达出口并胜利 | 1 次；同上，差值 0 |
| L016 | 12 / 12 | 12 个动作后到达出口并胜利 | 1 次；同上，差值 0 |
| L017 | 13 / 13 | 13 个动作后到达出口并胜利 | 1 次；同上，差值 0 |

因此，产品文件自身的 5 关 `final_ops` 与 par **全部相等**。优先级与站位修复后，**5 关均已在当前 Cocos 中按审计序列完成，动作数分别为 6/9/10/12/13，等于当前 par**；**不存在“下落实质免费、这 5 关实际最短各少 1”的情况，par 不应因 `step_down` 扣减，差值均为 0**。L013 的 9 步来自 v0.5.2 禁叠石规则下的关卡重做，不是 `step_down` 计 op 变化；推石填坑、填坑石站位和垫脚推均由确定性规则回归锁定。

**v0.5.1 数据差异（2026-12-17）**：产品将 L011/L014/L016/L017 的石块分别从 `(7,9)/(11,9)/(13,9)/(14,9)` 移到 `(6,8)/(10,8)/(12,8)/(13,8)`；x 与 y 都有变化，不能只按 y 轴移动理解。井口留空，石块位于有地板的列。其余 16 关的石块、地形、出生点和出口未变；当时 20 关 par 数组与总和 190 未变。`formal.json`、manifest 产品规则说明、归档的产品 JSON/MD/5 条解已同步，新增 `metadata.revision` 逐字保留本次修订原因。

**v0.5.2 数据差异（2026-12-21）**：为满足实机 WEB_DEMO 档 `allowStoneStack:false`，L004 删除同排第二块石，保留单石垫脚，par 仍为 8；L013 重做为“填一个 P 坑 + 第二块石垫脚登柱”，石块为 `(5,9)/(8,9)`，坑格为 `(6,10)`，柱顶/出口为 `(10,7)/(11,7)`，par 从 10 改为 9。新 9 步为走 2、填坑推 1、走 2、垫脚推 1、跳 3；product 与 web-demo 双规则档 BFS 最短长度均为 9。20 关 par 总和由 190 改为 189，`formal.json`、`formal.txt`、manifest、录制路径、5 关审计解、产品方案文档和规则测试均已同步。

新版 4 条 par 解的末尾两步均为“`step_down_right` 进井 → `jump_right` 出井到出口”，不再是旧版的“先上石顶 → 再向出口下阶”。每次 `step_down` 仍由方向输入触发、`moves +1`，无被动 `player-fall`，所以 op 差值仍为 0。

新版可选顶击探针均通过：站在产品坐标 `(6,9)/(10,9)/(12,9)/(13,9)` 原地起跳 1 次，可分别顶到上方 `y=8` 的石块，发生 `normal→ice`，石块不移动。4 条 par 路径仍不含顶击，产品元数据均为 `hit_in_par_path=false`。**L016 的顶击仍不是必经步**；本次没有修改规则去制造强制依赖，也没有验证 L014 的完整三态循环。产品说明指出，在“顶击只改材质、冰仅影响推动滑行”的当前规则下，最短解不会因可选顶击而改变。

20 关通用到达回放的动作数仍不等于全部产品 BFS 最短解证明。更新后，L011/L013/L014/L016/L017 的审计脚本分别为 6/9/10/12/13 个动作，均与当前 par 相等；其中 L013 第 3 次 `right` 是填坑推、第 6 次是垫脚推，末尾 3 个动作是 `jump-right`。其他关卡的相等计数也只是当前脚本长度，不能替代逐 op 等价验证；L004/L013 的双档 BFS 结论仅由本次临时 oracle 与固定回放/审计锁定，oracle 脚本不属于交付校验链。

真实微信构建完成后：

```bash
npm run check:wechat-budget -- build/wechatgame
```

该脚本统计构建目录中的主包与各分包未压缩文件，列出引擎 JS、项目代码/主资源、source map、图片、音频等构成及最大文件，并按主包 4MiB、目标 3.6MiB、每个分包 20MiB 输出差值。微信开发者工具的“源码包”统计口径可能与磁盘未压缩字节不同，最终仍以工具的详情/上传体积和预览结果为准。没有实际构建时会返回 `NO_BUILD`，不会伪造包体通过结论。

### 微信主包 4549KB 处理（2026-12-17）

#### 已知构成与估算边界

用户在微信开发者工具 `2.02.2611301 / win32-x64`、AppID `wx0974c1e1c2d81033` 下得到 `source size 4549KB exceed max limit 4MB`。当前 Linux 环境**没有 Creator 编辑器，也没有用户的 `build/wechatgame` 产物或微信工具审计日志**，因此不能实测拆分这 4549KB，也不能断言引擎、项目代码和 source map 各占多少。

可实测的只有源工程：`assets` 全部文件约 276KiB（含 `.meta`），不含 `.meta` 的资源/脚本约 150KiB；没有 PNG、音频、字体、Spine、龙骨、视频或 3D 模型。`formal.json` 40,339 字节、`manifest.json` 5,157 字节、样例 6,113 字节、schema 5,156 字节。由此判断 **4549KB 的主要部分不可能是关卡 JSON 或图片/音频，最可能是未裁剪引擎、调试/source map 与构建产物统计**，但在拿到实际产物前这只是估算，不是分项实测。

本次可精确计算的源文件变化：

- `formal.json + manifest.json`：**45,386 字节（44.3KiB）** 从主包资源移入 `level-data` 本地分包；构建后 JSON 压缩/合并形式可能不同。
- 样例与 schema：**11,269 字节（11.0KiB）** 移出 `assets`，不再具备被构建打包的入口。
- 合计 **56,655 字节（55.3KiB）** 的原始 JSON 不再参与主包；这不等于微信“源码大小”一定减少同样数值。
- 引擎裁剪、release 压缩、关闭 source map 的节省**无法在当前环境给出可靠 KB 数**，必须以本地 release 构建前后的 `cocos-js/`、`src/`、`.map` 和微信统计为准。
- 以报错的 4549KB 粗略计算，达到 3.6MiB（3686.4KB）需净减少约 **862.6KB**；即使把上述 55.3KiB 全部算作主包节省，仍需引擎/调试构建等贡献约 **807KB**。公式为 `新主包 ≈ 4549KB − release/source map 实际节省 − 主包资源迁移与排除量`；其中后两项的构建后数值由 `check:wechat-budget` 实测，不能直接用源文件大小替代。

#### 已修改的构建配置

- `settings/v2/packages/engine.json`：仅保留 `base`、WebGL1/WebGL2、`2d`、`ui`、`graphics`、`audio`、`tween`。实际代码只用 Label/Graphics/Node/UITransform/Input/JsonAsset 等；Audio/Tween 是按后续版本需要保留的少量模块。显式排除 3D、动画/骨骼、粒子、3D/2D 物理、视频、WebView、TileMap、Spine、DragonBones、profiler。
- `profiles/v2/packages/builder.json` 与 `settings/v2/packages/builder.json`：AppID 改为 `wx0974c1e1c2d81033`，关闭 debug/sourceMaps，开启 md5Cache，主包使用 `merge_dep` 且不远程化，不启用初始场景分包。
- `tools/build-wechatgame.release.json`：可供 Creator CLI `configPath` 使用的 release 构建参数。不同 Creator 小版本对 profile 字段的迁移可能不同，**首次打开构建面板后应核对“调试模式/Source Maps”确实未勾选，并从面板重新导出配置**。
- `assets/level-data.meta`：本地微信小游戏分包；首屏场景、Renderer、Controls 与核心规则仍在 `main`，只有进入关卡时加载 `level-data`。
- `npm run check:package`：检查上述配置、资源位置与精确 JSON 字节数，并已并入 `npm run verify`。

#### 引擎插件评估

`separateEngine` 暂不启用。Cocos 3.8 官方文档明确：引擎插件只支持内置引擎和非调试构建，需在微信后台/工具中添加 CocosCreator 插件；**按微信现行规则，引擎代码仍会计算在首包包体中**，所以不能把它当作达到 3.6MiB 的确定性手段。它的主要收益是玩家已缓存公共引擎时减少下载和首次启动耗时，同时引入插件授权、基础库版本和首次下载公共插件的依赖；是否启用可在包体达标后单独做启动/审核评估。参考：[引擎插件说明](https://docs.cocos.com/creator/3.8/manual/zh/editor/publish/wechatgame-plugin.html)。

#### 启动停在“关卡加载失败”的修复（2026-12-17）

微信 Console 已确认 `LoadScene main.scene` 成功、`level-data` Bundle 加载成功，异常为 `[level:L001] row 0 must contain exactly 20 characters`，所以不是空场景、相机或分包不存在。静态检查也确认：`main.scene` 是启动场景，Canvas/GameMain 激活，脚本 UUID 与压缩类名匹配，UICamera 的 visibility/clearColor 正常。

当前仓库的 `formal.json` 已逐关检查：**20 关 × 12 行 × 20 字符，共 240 行**；无 BOM、CR、Tab、全角空格或行尾附加字符，并逐字符等于产品 grid 的 `F→# / W→X / P→V` 映射。v0.5.2 重做后 `formal.json` 的 SHA-256 为 `e60e3b666076abb8d6629ca1f33eb58b404b09d467f8bc8b646fb4ee609918e3`，par 总和为 189。L004/L013 的布局是为满足 WEB_DEMO 禁同排叠石规则而有意修改产品源，再由导入器重新生成；不是为绕过校验临时改动生成产物。

为规避 Creator/微信构建缓存中 `JsonAsset` 对大型嵌套字符串数组的反序列化差异，运行时现在从同一 Bundle 读取 **`formal.txt` 原始文本**，`JSON.parse` 后再执行同一套严格校验；`formal.txt` 与 `formal.json` 由导入脚本生成且逐字节一致。manifest 仍按 JsonAsset 读取。`verify` 会同时验证两份数据、实际运行时文本解析、20 关逐行产品映射，以及错误文案中的 ID/行号/实际长度/预览。`check:wechat-budget` 在构建产物中找到 `formal.json/txt` 时也会直接检查 20×12；若 Creator 合并/序列化后没有原文件名，会明确提示，而不是假装已扫描。

`GameMain` 在 `onLoad` 创建标题、状态和操作提示，在 `start` 显示“正在加载关卡数据…”后再加载；`onLoad / start / bundle loaded / formal text loaded / level loaded` 均有 `[Bibilab]` 日志。失败时屏幕会显示“关卡数据错误/加载失败”、关卡 ID、行号（从 0 开始，另附 grid line 从 1 开始）、实际长度、前 40 字符预览和字符码，同时 `console.error` 保留完整异常。

#### 横屏与棋盘裁切修复（2026-12-17）

重新构建后的截图已能显示 HUD、提示、角色和局部地形，说明关卡数据加载成功；剩余问题是方向/视口与坐标适配。静态配置中 `settings/v2/packages/builder.json`、profile、`wechatgame.json` 均为 `landscape`，未发现 `project.config.json` 的标准方向覆盖字段；但没有用户的实际 `build/wechatgame/game.json`，不能确认本地产物是否被旧 profile 或微信模拟器状态覆盖。

本次统一为 **1200×720（5:3）设计分辨率 + `SHOW_ALL`**：

- `main.scene` 的 Canvas 位置改为 `(600,360)`、UITransform 为 1200×720、UICamera `_orthoHeight=360`；项目设置和构建配置同步。
- 新增 `build-templates/wechatgame/game.json`，合并写入 `deviceOrientation: "landscape"`，避免模板缺省退回 portrait。`project.config.json` 不作为方向开关；最终只认构建产物 `game.json` 和模拟器/手机实际方向。
- 修复棋盘和触控重复减去 `480/270` 的左下角/中心原点混用。`ViewportLayout.ts` 统一使用 Canvas 中心坐标，在安全区内预留顶部 HUD 与底部触控区，按 `min(可用宽/20, 可用高/12)` 计算格子，保证 20 列、12 行完整可见；安全区左右留白，不改变关卡网格坐标。
- 启动和 resize 输出 `[Bibilab] viewport diagnostic`：微信 `windowWidth/windowHeight/screenWidth/screenHeight/deviceOrientation`、`view.getVisibleSize()`、`getDesignResolutionSize()`、安全区，以及读取到的 `game.json` orientation；`[Bibilab] board layout` 输出格子尺寸、原点和棋盘实际宽高。
- 若系统方向为 portrait，或实际可见高度明显大于宽度，隐藏棋盘/触控并显示“请横屏游玩”和重建提示；不会再静默显示一条被裁切的棋盘。横屏或窗口尺寸变化后自动重新布局。
- `npm run test:rules` 新增横屏 1200×720、超宽、16:9、小尺寸与刘海安全区的边界断言，共 **20 项规则/布局测试**。`check:scene` 校验启动场景、相机、Canvas 和方向模板；`check:wechat-budget` 对真实产物的非 landscape `game.json` 直接失败。

当前环境仍不能运行 Creator/微信开发者工具，因此**没有实际验证自动旋转、真机刘海或触摸坐标**。本地必须确认 Console 中 `gameJsonOrientation="landscape"`、`system.deviceOrientation` 为 landscape、`designResolution=1200×720`，且 `board layout` 的 `origin/size` 在可见区域内。

#### 本轮触控/切关本地检查点（必须在 Creator 预览和微信真机各做一次）

1. 分别快速点按左、右、跳：每次按下应立即出现方向键 0.88、跳键 0.90 的美术缩放，并伴随提亮填充、亮边/光晕和投影压缩，松开恢复；一次点按最多走 1 格，不应“没反应”或连走多格。按住方向约 1 秒应按 267ms/格连续移动，左右同按应停止。
2. 按住右不松，再用第二根手指点跳：应能向右起跳，无需先松开方向；空中继续按住右应保留水平输入。手指按住方向后滑出按钮，角色应立即停止且按钮恢复，滑回可再次按住；系统中断/切后台后不得持续移动。
3. 撤销、重来、上/下关也应有按下反馈；手指滑出后松开不应触发。最后一关的“下一关”必须为灰色 disabled，其他工具在完成卡片上仍可使用。
4. 进入 L001 出口后，方向/跳跃应立即失效，出现约 0.5 秒完成卡片，随后自动进入 **L002**；Console 应有 `level transition complete: 1 → 2`。手动“下一关”也应进入 L002。反复触碰/等待不得重复加载或跳两关。
5. 用调试入口或关卡进度到 L020，确认最后一关显示“全部 20 关完成”，不会回到 L001。可在完成卡片上测试上一关、撤销和重来。
6. 对照截图检查：顶部文字应显示在按钮子节点中，深蓝洞窟/圆角石砖/暖沙缺口石灵/绿色出口清晰；若 Graphics 路径或 Label 层级在真机有差异，保留截图和机型、微信版本。命令行无法代替这一步肉眼与多点触控验收。

#### Windows 本地重建与验收（必须执行）

1. 用 **Cocos Creator 3.8.8** 打开本工程，等待资源数据库刷新；若提示升级/保存 `.meta`，先检查只涉及 `level-data` 的 Bundle 配置，不要让编辑器改关卡内容。
2. **项目 → 项目设置 → 功能裁剪**：确认只勾选上述模块，尤其取消 3D、物理、粒子、骨骼/Spine/DragonBones、Video、WebView、TiledMap、Profiler。做一次编辑器预览，确认首屏和第 1 关能显示；若报缺少模块，按报错只补必要模块并记录。
3. 打开 **项目 → 构建发布 → 微信小游戏**：AppID 使用 `wx0974c1e1c2d81033`；**取消“调试模式”和“Source Maps”**，启用 MD5 缓存（如面板有）；主包压缩类型为“合并依赖”；不要勾选“分离引擎”；确认 `level-data` 的 Bundle 压缩类型为“小游戏分包”。
4. 删除/备份旧的 `build/wechatgame` 后重新构建，避免微信工具继续读取旧调试产物。若仍出现与源文件不符的 row 长度或旧分辨率，关闭 Creator 后清理本工程 `temp/asset-db` 与 `library`（它们是可重建缓存，不是源文件），再重新打开工程并构建；不要删除 `assets`、`settings` 或 `tools/product-data`。微信开发者工具导入**新生成的 `build/wechatgame` 目录**，不要只刷新旧项目；选择“清缓存 → 全部清除”后重新编译，并在模拟器顶部把设备方向切到**横屏**（不要只依赖自动旋转）。确认 `game.json` 的 `deviceOrientation=landscape`、`subpackages` 含 `level-data`，Console 依次出现 `[Bibilab] bundle loaded`、`formal text loaded`、`level loaded: 20 levels`，以及 `designResolution=1200×720`；首屏应完整显示 20 列、12 行，再切一关验证。
5. 在本仓库 Git Bash/WSL 或有 Node 的终端执行：

   ```bash
   npm run check:wechat-budget -- build/wechatgame
   ```

   若在 Windows 原生 Node 下，也可执行 `npm run check:wechat-budget -- D:\path\to\build\wechatgame`。把输出的主包构成和最大文件保留下来；若仍高于 3.6MiB，优先处理排名第一的引擎/JS/source map 项，而不是继续移动只有几十 KB 的关卡 JSON。
6. 以微信开发者工具 **详情 → 基本信息/本地代码包大小** 和实际“预览”为准。目标是主包 **<3.6MB（约 3686KB，给 4MB 限制留余量）**、总分包 **≤20MB**。若工具仍报 4549KB 或相近数值，先检查是否上传了旧目录、是否仍为 debug/source map 包，以及 `cocos-js` 是否占主要部分；把新的构建目录统计带回后再决定进一步引擎裁剪或远程资源。

当前没有实际构建证据，因此**不能承诺本次修改已经让用户的预览低于 4MB，更不能宣称已达到 3.6MB**。本次能保证的是配置与资源迁移已落地、20 关和 5 解的逻辑验证不回归，以及本地重建后可以量化剩余差距。

### v0.5 状态、阻塞 / 未验证

**已完成并验证**：v0.5.2 的 20 关产品数据及 manifest 接入；schema 与产品原值保真检查；L010 无磁石实体；20 关加载、切换、重开、撤销与固定路径到达；三机制样例回归；5 关产品解逐动作全部完成，`final_ops == par` 且 `step_down` 无免费下落；L013 完整 9 步填坑+垫脚回归通过，且全部 20 条正式关回放路径在 product 与 WEB_DEMO 双档下无叠石事件；新版 4 关可选顶击各完成一次 `normal→ice` 探针；命令行 `verify` 全通过（以当次命令输出为准）。

**仍阻塞或未证明**：

1. **L016（以及另外 3 关）的顶击不是 par 必经步**。数据修订只让顶击可达；当前规则下顶击不移动石块、不改变可站立面，因此不能把“可达”写成“解谜依赖已成立”。L014 的连续三态教学也尚未做完整三次顶击回归。是否采用产品说明中的“顶击落石”或“冰桥”方案，需另行确认与重算 par；本轮不改规则。
2. 尚未复现全部 20 条产品 BFS 最优解；本次只取得并核对 5 条。通用到达路径不能证明最短性或逐 op 规则等价，其余关卡仍需最优序列与规则对照。
3. 产品关取消被动玩家重力已由新版产品规则说明确认，但其余关卡和真机操作仍需回归；不能据此宣称全部 20 关规则已与 BFS 完全一致。
4. 当前环境没有 Cocos Creator 编辑器和微信开发者工具，**未实际导入 Creator、未构建 Web/微信包、未在微信开发者工具或真机运行**。场景文件与 API 类型只做了静态检查，首次编辑器导入仍可能需要升级 `.meta` 或重新保存场景；也尚未肉眼核对 20 关布局、空气出口、井口、顶击站位和 L010 背景。
5. 缺少旧版源码和原始三关地图，无法确认“移植还原”、旧版胜利规则、原始尺寸/数值和隐藏机制。需要产品提供原始 JSON/CSV/截图或旧版工程。
6. L010 只完成数据层“无磁石实体/交互”和 preview 标记；磁石背景美术尚未制作。冰石滑行距离、叠石与井内顶击的实际手感需要在 Creator/真机复核。
7. 安全区、多点触控、30fps 低端机表现、微信包体与 AppID 尚未实测；当前无正式美术/音频和分包资源，不能据此宣称 4MB/20MB 已达标。
