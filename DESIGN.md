# 《樱都侠影 Sakura Drift》设计与实现规格文档

> 动漫风网页 GTA · Three.js/WebGL · 主线 30 分钟 · 全部素材已下载至 `public/assets/`
> 本文档是编码实现的唯一蓝图（single source of truth），实现时不得偏离。

---

## 1. 项目概述

《樱都侠影》是一款运行在浏览器里的单机迷你 GTA：玩家扮演 16 岁跑腿少年「隼人」，在一座紧凑的日系小城「樱丘市」里步行、抢车、开车、躲警察，完成一条 6 章主线（总时长约 30 分钟）。视觉上是「2D 日本动漫风」：3D 场景全部做卡通渲染（cel-shading）+ 描边，配 2D 动漫立绘对话、漫画分镜过场、动漫海报广告牌，让玩家感觉「走进了一部 90 年代日本动画」。

核心体验三句话：画面紧凑干净像动画截图；开车手感轻快带漂移；任务节奏 5 分钟一个爽点，30 分钟讲完一个完整故事。

## 2. 技术栈与工程结构

- Vite 5 + vanilla TypeScript（不用 React 等框架，游戏单页全屏 Canvas）
- three（npm 安装，0.160+ 即可），GLTFLoader 加载全部模型
- 无后端、无构建期资源处理，全部静态资源放 `public/assets/` 按 URL 加载
- 目录约定：
  - `index.html`：全屏 canvas 容器 + UI 层 DOM（HUD/对话/标题屏全部用 DOM+CSS 实现，不用 canvas 画 UI）
  - `src/main.ts`：入口，游戏状态机（TITLE → PLAYING → CUTSCENE → ENDING）
  - `src/world/`：城市搭建、天空、光照、樱花粒子
  - `src/systems/`：player.ts（步行）、car.ts（驾驶）、traffic.ts（车流）、pedestrians.ts（路人）、police.ts（通缉）、missions.ts（任务链）、audio.ts
  - `src/ui/`：hud.ts、dialogue.ts、cutscene.ts、minimap.ts
- 操作：WASD 移动/开车，Shift 跑/手刹漂移，F 上下车/互动，E 对话推进，M 静音；点击画面锁定鼠标自由视角（360° 环绕 + 俯仰，滚轮缩放，Esc 解锁）。仅支持桌面键盘。

## 3. 动漫风视觉规范（本项目的灵魂，必须严格执行）

1. **卡通渲染**：所有 GLB 加载后 traverse，把材质替换为 `MeshToonMaterial`（保留原 map 贴图与颜色），gradientMap 用 3 阶灰阶 DataTexture（NEAREST 过滤），得到清晰的色阶分块。
2. **描边**：角色、载具、自贩机、鸟居、樱花树等「主体物」用反壳法描边（复制 mesh，BackSide、黑色、沿法线外扩 0.015~0.03）；建筑不描边以保性能。
3. **天空**：`scene.background` 直接用 AI 图 `assets/ai/sky.png`（动漫积雨云），加浅桃色雾 `Fog(0xffe8d6, 120, 420)` 让远景融进天空。
4. **光照**：一盏暖白 DirectionalLight（强度 2.2，色 0xfff2e0，45° 斜射，2048 阴影图，阴影相机范围跟随玩家 60m）+ 半球光 HemisphereLight（天蓝 0xbfd9ff / 地粉 0xffd9c9，0.9）。整体高调、低饱和、粉蓝对比。
5. **樱花粒子**：全场景 600 个粉色花瓣 PointSprite（CanvasTexture 画一片花瓣），随风缓慢飘落+左右摆动，动漫感的关键氛围件。
6. **画面紧凑**：第三人称相机默认距离 6.5m、高度 3.2m、FOV 55；开车时距离 9m、FOV 60。城市建筑贴路摆放、街道宽 12m（含人行道 16m），视线内始终有建筑/招牌/树，杜绝空旷。
7. **色调纪律**：地面沥青 #3d3f4a、人行道 #cfc8bd、草地 #a8d5a2、屋顶红蓝灰交替；霓虹招牌夜间也保持 pastel 底色 + 高饱和点缀色（粉/青/橙），禁止蓝紫渐变背景。

## 4. 城市设计（紧凑 400×400m）

坐标系：原点为城市中心，X 东西、Z 南北，单位米。道路网格：X、Z 方向各有 5 条主路，位于 -160, -80, 0, 80, 160，路面宽 8m + 两侧各 4m 人行道，围出 4×4=16 个街区（每块约 64×64m）。城市外围一圈草地 + 远景低模楼剪影。东侧 x=205 有一条南北向下沉混凝土河道（水面 y=-1.0，堤岸墙顶高出街面 0.8m），z=-80/0/80 三座桥把三条东西向路延长到东岸（x≤233），东岸为河畔住宅街（民居、小神社、鸟居、樱花道）；西岸 x≈185 为河边步道（樱花、长椅、祭典灯）。建筑密度：buildStreetWalls 沿街连排（立面贴人行道边，转角留空，Blender 程序化町屋 machiya_a/b/c 为主——平入大屋根、下屋、格子、暖帘，见 tools_machiya.py）+ buildInfill 内院填充 + 口袋公园；道路两侧行道树/圆头灌木（代码生成，不用贴图树）、路灯、红绿灯、电线杆与悬链电线（buildWires）。

分区与地标（实现时按下表精确摆放）：

| 区域 | 位置 | 内容 |
|---|---|---|
| 商店街（繁华） | z=-80 路沿线，x∈[-160,160] | kenney_commercial 商铺 building-a~n 沿路两侧密排，悬挂灯笼、霓虹招牌、AI 海报广告牌、自贩机、公交站、寿司车 |
| 住宅区 | x=-160 路以西 4 块 | kenney_suburban building-type-a~u 随机轮换，樱花树行道树，隼人家（起点）在 (-120, 40) 街区 |
| 商业中心 | 中心 4 块 (x,z ∈ {-80,0}) | kenney_commercial skyscraper-a~e 高楼 + town_center.glb |
| 神社山 | 东南高地区块 (160,-160) | 地形抬高 8m 的圆形山丘，石阶路，鸟居×2，shrine_big.glb，石灯笼，樱花树环绕——主线终点 |
| 东京塔 | (160, 160) 区块 | tokyo_tower.glb 地标，周围草地+长椅 |
| 工业区 | z=160 以南 2 块 | kenney 工业风或 urban 仓库、电线杆、护栏 |
| 便利店「健三商店」 | (40, -40) 路口角 | corner_store.glb——剧情核心地点，门口放自贩机×2、红灯笼 |

道路实现：不用道路 GLB 拼接（碎件多难对齐），用代码生成——每段路面为深色 PlaneGeometry，白色车道虚线/斑马线用 CanvasTexture 画，人行道为稍高的 BoxGeometry 条带。护栏、路灯、路障用 kenney_roads 包里的 GLB 点缀路口。这是允许的"非主体代码实现"项。

## 5. 素材清单与映射（全部已就位，禁止再联网下载）

角色（`assets/chars/`，KayKit 系共享骨架，动画名统一）：
- `Rogue_Hooded.glb` → 主角隼人（动画用：`Idle`、`Walking_A`、`Running_A`、`Jump`、`Sit_Chair_Idle`（坐车时））
- `Knight.glb` → 警察（材质整体调深蓝+白，反壳描边）；`Barbarian.glb`、`Mage.glb`、`Rogue.glb` → 路人 NPC（可复制多份换色相）
- `sophia.glb` → 美咲（剧情 NPC，站在网吧门口，触发对话）
- `RobotExpressive.glb` → 彩蛋机器人 NPC（神社山角落）
- `UAL1_Standard.glb` 仅备用，不必使用

载具（`assets/packs/kenney_cars/Models/GLB format/` 与 `assets/props/`）：
- 街上行驶/停放：`sedan.glb`、`hatchback-sports.glb`、`taxi.glb`、`suv.glb`、`delivery.glb`
- 警车：`police.glb`（Kenney 包内），备用 `props/police_car.glb`
- 隼人隐藏座驾（M3 解锁）：`props/ae86.glb`
- 全部车：反壳描边 + toon；车轮不转（低模整体感可接受），用车体倾斜+烟尘粒子表达速度

建筑/道具：`assets/packs/kenney_commercial|suburban|roads/Models/GLB format/`（注意路径含空格，URL 需 encodeURI）；`assets/props/` 下 torii、shrine_big、shrine_small、temple、pagoda、tokyo_tower、corner_store、little_shop、vending_machine、sakura_tree、lantern_hanging、red_lantern、stone_lamp、telephone_pole、electric_post、neon_signs、neon_ad1/2、festival_lamp1/2、bus_stop、sushi_truck、town_center。KayKit `packs/kaykit_city/` 备用。

AI 美术（`assets/ai/`）：`title.png`（标题屏全屏背景）；`portrait_hayato|kenji|misaki.png`（对话框立绘，透明底）；`cutscene_open|chase|final.png`（漫画过场全屏图）；`sky.png`（天空）；`billboard_drink|ramen|idol.png`（贴到商店街 3 块广告牌——广告牌框用代码做简单深色立柱+发光平面即可，海报是主体）。

音频（`assets/audio/`）：`bgm_title.mp3`（标题屏）、`bgm_city.mp3`（平时循环）、`bgm_chase.mp3`（通缉≥2★或追逐任务）；`engine_low/high.wav`（按车速 crossfade 循环）、`drift.wav`（漂移）、`door_open/close.wav`、`siren.mp3`（警车循环）、`footstep1/2.ogg`、`pickup.ogg`（拾取/检查点）、`mission_complete.wav`、`positive.ogg`、`ui_click.wav`、`ui_hover.wav`、`crash.ogg`。

## 6. 核心玩法系统

**步行**：第三人称，WASD 相对相机方向移动，Shift 跑（走 2.2m/s、跑 6m/s），动画状态机 Idle/Walking_A/Running_A/Jump 平滑 crossfade；与建筑/道具用简单 AABB 碰撞（城市物件少，维护一个静态碰撞盒数组即可，不用物理引擎）。

**驾驶**：街机手感。油门加速度 14m/s²，极速 28m/s（跑车 34），倒车 8m/s；转向角随速度衰减；按住 Shift 手刹漂移（ lateral friction 骤降，播 drift.wav，车轮处冒烟粒子）；车身随转向倾斜。撞静态物：速度损失 50% + crash.ogg + 轻微镜头震动。撞路人：路人播 Hit 倒地 3 秒后爬起离开 + 通缉 +1★。

**上下车**：靠近任何停靠/路边车 2.5m 内出现提示「F 上车」，按 F：播 door_open，主角瞬移到驾驶位并播 Sit_Chair_Idle（车体可见，人坐在里头），控制权切到车辆；行驶中按 F 下车（车速 <5m/s）：人放回车侧，播 door_close。抢 NPC 正在开的车：同样按 F，NPC 下车逃跑，通缉 +1★。

**交通 AI**：道路网格即路网。每辆 NPC 车沿路网随机巡游：直走、路口随机转向、限速 10m/s；前车/行人 3m 内有障碍物则刹车（向正前方做一次短射线检测即可）。数量常驻 8-10 辆。

**路人 AI**：人行道上随机漫步 14-18 个，走-停-走循环；玩家开车撞飞/靠近按喇叭？（不做喇叭）——被撞则倒地+通缉。

**通缉系统（GTA 灵魂）**：0~3 ★。罪行：抢车 +1、撞路人 +1、撞警车 +2。≥1★ 时刷 1~★数 辆警车从最近路口出发追击（简单追踪转向 AI，车速恒比玩家极速低 10%）；玩家 20 秒未犯新罪且与最近警车距离 >60m，则 ★ 清零（星星闪烁渐隐）。被警车贴住且车速 <2m/s 持续 3 秒 → 被捕：画面闪白，任务从当前检查点重开，★清零。HUD 右上角显示星星。

**摄像机**：步行/驾车均为背后跟随 + 位置弹簧臂平滑；点击画面锁定鼠标后 360° 环绕 + 俯仰（可抬头看天）+ 滚轮缩放，未锁定时退回鼠标 X 轴 ±60° 偏航。不做遮挡处理（街道宽，可接受）。

**渲染管线**：EffectComposer = RenderPass(带深度) → InkPass（深度差水墨描边 + 水彩去饱和/纸色染，Messenger 风三渲二，见 src/core/inkpass.ts）→ UnrealBloom → OutputPass(ACES)。深度纹理按 composer 双缓冲各一份（共享会成反馈环）。反壳描边材质走 normal 属性（MeshBasic 顶点无 objectNormal）。

**小地图**：左上 180×180 canvas，俯视图：画道路网格（静态预渲染一次）、玩家箭头（随朝向旋转）、任务目标黄点、警车红点、隼人家绿点。不旋转地图，只转箭头。

## 7. 主线任务链（总计 ≈30 分钟）

任务驱动为线性状态机；每个任务 = 触发对话 → 路径点（发光金色光柱 + 小地图黄点）→ 达成 → 结算（mission_complete.wav + 「任务完成」大字卡）。失败（被捕/超时）→ 从本任务开头重来。章节间插漫画过场。

| # | 章节名 | 时长 | 内容 |
|---|---|---|---|
| M1 | 新人跑腿 | ~3min | 教学。隼人从家出发，跟随指引步行到「健三商店」。到店触发对话，店长健三委托送一个「不能问内容」的包裹 |
| M2 | 第一单 | ~4min | 健三借出他的旧 sedan（教学上车/开车），把包裹送到商店街尽头的美咲处（网吧门口 sophia）。美咲验货后神色不对：「这东西被盯上了」 |
| M3 | 夺回包裹 | ~6min | 过场后包裹被" rival 车"拉走（脚本演出：一辆 hatchback-sports 开走）。玩家抢任意街上车（教学抢车，必然 +1★），追上并撞停目标车（目标车耐久 3 次碰撞），捡回包裹，解锁 ae86 停在便利店门口 |
| M4 | 三连急送 | ~6min | 美咲协助洗白包裹。开 ae86 限时 210 秒依次送 3 个点：神社山脚 → 东京塔 → 工业区仓库。教学漂移过弯 |
| M5 | 甩掉尾巴 | ~6min | 出发即 2★（被黑警盯上），bgm 切 chase。需在 150 秒内消星并抵达商店街安全屋（计时从消星后停）。警车追击强度拉满 |
| M6 | 樱丘日落 | ~5min | 开/步行上神社山（最终目的地光柱），把包裹交给巫女装扮的美咲——里面是一枚旧怀表（健三亡妻遗物，今日忌日）。漫画结局图 + 字幕 + staff roll |

对话（视觉小说式：左立绘右文本，打字机效果，E 键推进）示例基调——
- 健三：「隼人，这单老规矩：不看、不问、不迟到。」
- 美咲：「……包裹上的追踪器信号，三秒前刚被激活。你惹上麻烦了哦？」
- 隼人：「我只是个跑腿的，可跑腿也有跑腿的规矩。」

过场图插入点：游戏开始（cutscene_open）→ M3 完成后（cutscene_chase）→ M6 完成后（cutscene_final）。全屏显示 + 「点击继续」。

## 8. UI/UX 规范

- **标题屏**：title.png 全屏，中央大字「樱都侠影 SAKURA DRIFT」（CSS 描边白字），下方「点击开始」呼吸按钮 + BGM 起 + 「WASD移动 / F上车 / Shift漂移」操作说明条
- **HUD**：左上小地图；右上 ★★★ 通缉星 + 金额（完成任务 +¥5000）；右下速度表（仅驾驶，数字+km/h 大字）；顶部中央任务目标横幅（黄底黑字动漫对话框样式）；底部中央情境提示（如「F 上车」白字黑边）
- **对话框**：底部 1/4 高圆角白底黑边卡片，左侧 1:1 立绘（透明底 png），名字标签彩色块，文本打字机 30ms/字
- **任务完成卡**：屏幕中央弹「任务完成 +¥5000」漫画拟声字风格（大字+倾斜+厚描边），1.8 秒
- **被捕**：红蓝闪屏 + 「逮捕」黑字 → 2 秒后任务重开
- **字幕/旁白**：过场图底部黑色半透条白字
- 字体：系统圆体优先（"Hiragino Maru Gothic ProN","Yu Gothic",sans-serif），标题用 900 粗重 + text-shadow 描边

## 9. 音频实现

WebAudio：BGM 用循环 AudioBufferSourceNode 按场景切换（crossfade 1s）；引擎声 engine_low/high 双循环按车速 crossfade + playbackRate 0.8~1.6；警笛仅通缉≥1★ 时由最近警车挂接（PannerNode 可省略，直接按距离调 gain）；UI 音绑 DOM 事件。全部需首次用户交互后解锁 AudioContext（标题屏点击开始即解锁）。

## 10. 性能预算

- `renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))`；阴影 2048；静态建筑全部 `matrixAutoUpdate=false`
- 同屏 GLB 实例：建筑 ~80、道具 ~120、车 ≤14、人 ≤20，drawcall 目标 <350
- 粒子：樱花 600 points + 烟尘池 200，单 Points 系统复用
- 目标：M 系 Mac / 中端 PC 稳定 60fps；总加载资源 <60MB，标题屏先显示「加载中」进度条，预载全部 GLB 后进入

## 11. 验收清单（QA 逐条过）

1. `npm run build` 零错误；浏览器控制台零报错
2. 标题屏 → 点击进入 → 漫画开场 → M1 开始，全流程无卡死
3. 卡通渲染生效（色阶分明）、主体有描边、天空是动漫云图、樱花瓣在飘
4. 步行/跑步动画正确切换；能上车、开车、漂移、下车
5. 街上 ≥8 辆 NPC 车在巡游，人行道 ≥14 个路人在走
6. 抢车/撞人加星、警车追击、消星、被捕重开均生效
7. 6 个任务按序触发，M4/M5 计时器工作，结局漫画+staff roll 出现
8. 小地图、星星、速度表、对话框立绘、任务横幅全部显示正常
9. BGM 三首按场景切换，引擎/漂移/警笛/UI 音可闻
10. 主线实测 25~35 分钟可通关
