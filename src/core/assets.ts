import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';

const KC = 'assets/packs/kenney_cars/Models/GLB format/';
const KCOM = 'assets/packs/kenney_commercial/Models/GLB format/';
const KSUB = 'assets/packs/kenney_suburban/Models/GLB format/';
const KRD = 'assets/packs/kenney_roads/Models/GLB format/';
const KUB = 'assets/packs/kenney_urban/Models/GLB format/';

/** 全部 GLB 清单（从原路径加载，Kenney 内部相对引用同目录 Textures） */
const GLBS: Record<string, string> = {
  // 角色
  rogueHooded: 'assets/chars/Rogue_Hooded.glb',
  knight: 'assets/chars/Knight.glb',
  barbarian: 'assets/chars/Barbarian.glb',
  mage: 'assets/chars/Mage.glb',
  rogue: 'assets/chars/Rogue.glb',
  sophia: 'assets/chars/sophia.glb',
  robot: 'assets/chars/RobotExpressive.glb',
  // 可选主角（VRM 动漫模型，MToon 原生卡通渲染 + 弹簧骨）
  jkRin: 'assets/chars/jk_rin.vrm',      // 凛：白 T 少女（VRM1 官方示例）
  jkYayoi: 'assets/chars/jk_yayoi.vrm',  // 弥生：紫双马尾（VRoid AvatarSample_B）
  jkKoyuki: 'assets/chars/jk_koyuki.vrm', // 小雪：开衫少女（VRoid AvatarSample_A）
  dkBoy: 'assets/chars/dk_boy.glb',      // 翔：连帽衫少年（Sketchfab，CC 骨架）
  ual1: 'assets/chars/UAL1_Standard.glb', // 动画库骨架（重定向源）
  // 车
  sedan: 'assets/props/integra.glb',        // 本田 Integra（原 kenney 太方）
  hatchbackSports: 'assets/props/silvia.glb', // 日产 Silvia 黑武士（雷帝涂装）
  taxi: 'assets/props/taxi_pushilin.glb',   // PUSHILIN 出租车（CC-BY）
  suv: 'assets/props/x5.glb',               // BMW X5（城市 SUV）
  delivery: KC + 'delivery.glb',
  policeCarK: KC + 'police.glb',
  ae86: 'assets/props/ae86.glb',
  rx7: 'assets/props/rx7_veilside.glb',     // Veilside RX-7（东京漂移橙黑）
  // 道具
  torii: 'assets/props/torii.glb',
  shrineBig: 'assets/props/shrine_big.glb',
  shrineSmall: 'assets/props/shrine_small.glb',
  temple: 'assets/props/temple.glb',
  pagoda: 'assets/props/pagoda.glb',
  tokyoTower: 'assets/props/tokyo_tower.glb',
  cornerStore: 'assets/props/corner_store.glb',
  littleShop: 'assets/props/little_shop.glb',
  vendingMachine: 'assets/props/vending_machine.glb',
  sakuraTree: 'assets/props/sakura_tree.glb',
  lanternHanging: 'assets/props/lantern_hanging.glb',
  redLantern: 'assets/props/red_lantern.glb',
  stoneLamp: 'assets/props/stone_lamp.glb',
  telephonePole: 'assets/props/telephone_pole.glb',
  electricPost: 'assets/props/electric_post.glb',
  neonSigns: 'assets/props/neon_signs.glb',
  neonAd1: 'assets/props/neon_ad1.glb',
  neonAd2: 'assets/props/neon_ad2.glb',
  festivalLamp1: 'assets/props/festival_lamp1.glb',
  festivalLamp2: 'assets/props/festival_lamp2.glb',
  busStop: 'assets/props/bus_stop.glb',
  sushiTruck: 'assets/props/sushi_truck.glb',
  townCenter: 'assets/props/town_center.glb',
  neonRamen: 'assets/props/neon_ramen.glb', // ラーメンスープ 霓虹竖招牌
  jpHouse: 'assets/props/jp_house.glb',     // 现代日式二层住宅（阳台+瓦屋顶）
  jpHome: 'assets/props/jp_home.glb',       // 白墙日式住宅（瓦屋顶+门廊+石垣）
  jpMailbox: 'assets/props/tokyo_mailbox.glb', // 红色邮筒
  kyotoDojo: 'assets/props/kyoto_dojo.glb',   // 道场（kyoto_japan 场景拆出重组）
  kyotoTeashop: 'assets/props/kyoto_teashop.glb', // 茶屋
  kyotoSakura: 'assets/props/kyoto_sakura1.glb',  // 写实樱花树
  kyotoTorii: 'assets/props/kyoto_torii.glb',     // 鸟居
  fireHydrant: 'assets/packs/kaykit_city/Assets/gltf/firehydrant.gltf', // 消火栓
  // Blender 程序化生成：京都町屋（tools_machiya.py）
  machiyaA: 'assets/props/machiya_a.glb',
  machiyaB: 'assets/props/machiya_b.glb',
  machiyaC: 'assets/props/machiya_c.glb',
  // 商业街店铺 building-a~n
  shopA: KCOM + 'building-a.glb',
  shopB: KCOM + 'building-b.glb',
  shopC: KCOM + 'building-c.glb',
  shopD: KCOM + 'building-d.glb',
  shopE: KCOM + 'building-e.glb',
  shopF: KCOM + 'building-f.glb',
  shopG: KCOM + 'building-g.glb',
  shopH: KCOM + 'building-h.glb',
  shopI: KCOM + 'building-i.glb',
  shopJ: KCOM + 'building-j.glb',
  shopK: KCOM + 'building-k.glb',
  shopL: KCOM + 'building-l.glb',
  shopM: KCOM + 'building-m.glb',
  shopN: KCOM + 'building-n.glb',
  // 摩天楼
  skyA: KCOM + 'building-skyscraper-a.glb',
  skyB: KCOM + 'building-skyscraper-b.glb',
  skyC: KCOM + 'building-skyscraper-c.glb',
  skyD: KCOM + 'building-skyscraper-d.glb',
  skyE: KCOM + 'building-skyscraper-e.glb',
  // 低模楼（工业区/远景剪影）
  lowA: KCOM + 'low-detail-building-a.glb',
  lowB: KCOM + 'low-detail-building-b.glb',
  lowC: KCOM + 'low-detail-building-c.glb',
  lowD: KCOM + 'low-detail-building-d.glb',
  lowE: KCOM + 'low-detail-building-e.glb',
  lowF: KCOM + 'low-detail-building-f.glb',
  lowG: KCOM + 'low-detail-building-g.glb',
  lowH: KCOM + 'low-detail-building-h.glb',
  wideA: KCOM + 'low-detail-building-wide-a.glb',
  wideB: KCOM + 'low-detail-building-wide-b.glb',
  // 住宅
  houseA: KSUB + 'building-type-a.glb',
  houseB: KSUB + 'building-type-b.glb',
  houseC: KSUB + 'building-type-c.glb',
  houseD: KSUB + 'building-type-d.glb',
  houseE: KSUB + 'building-type-e.glb',
  houseF: KSUB + 'building-type-f.glb',
  houseG: KSUB + 'building-type-g.glb',
  houseH: KSUB + 'building-type-h.glb',
  houseI: KSUB + 'building-type-i.glb',
  houseJ: KSUB + 'building-type-j.glb',
  houseK: KSUB + 'building-type-k.glb',
  // 道路点缀
  barrier: KRD + 'construction-barrier.glb',
  cone: KRD + 'construction-cone.glb',
  streetLight: KRD + 'light-square-double.glb',
  bridgePillar: KRD + 'bridge-pillar.glb',
  bridgePillarWide: KRD + 'bridge-pillar-wide.glb',
  // 城市细节
  bench: KUB + 'detail-bench.glb',
  dumpster: KUB + 'detail-dumpster-closed.glb',
  trafficLight: KUB + 'detail-light-traffic.glb',
  wallFence: KUB + 'wall-fence.glb',
};

const TEXTURES: Record<string, string> = {
  title: 'assets/ai/title.png',
  sky: 'assets/ai/sky.png',
  cutsceneOpen: 'assets/ai/cutscene_open.png',
  cutsceneChase: 'assets/ai/cutscene_chase.png',
  cutsceneFinal: 'assets/ai/cutscene_final.png',
  portraitHayato: 'assets/ai/portrait_hayato.png',
  portraitKenji: 'assets/ai/portrait_kenji.png',
  portraitMisaki: 'assets/ai/portrait_misaki.png',
  billboardDrink: 'assets/ai/billboard_drink.png',
  billboardRamen: 'assets/ai/billboard_ramen.png',
  billboardIdol: 'assets/ai/billboard_idol.png',
};

const AUDIOS: Record<string, string> = {
  bgmTitle: 'assets/audio/bgm_title.mp3',
  bgmCity: 'assets/audio/bgm_city.mp3',
  bgmChase: 'assets/audio/bgm_chase.mp3',
  engineLow: 'assets/audio/engine_low.wav',
  engineHigh: 'assets/audio/engine_high.wav',
  drift: 'assets/audio/drift.wav',
  doorOpen: 'assets/audio/door_open.wav',
  doorClose: 'assets/audio/door_close.wav',
  siren: 'assets/audio/siren.mp3',
  footstep1: 'assets/audio/footstep1.ogg',
  footstep2: 'assets/audio/footstep2.ogg',
  pickup: 'assets/audio/pickup.ogg',
  missionComplete: 'assets/audio/mission_complete.wav',
  positive: 'assets/audio/positive.ogg',
  uiClick: 'assets/audio/ui_click.wav',
  uiHover: 'assets/audio/ui_hover.wav',
  crash: 'assets/audio/crash.ogg',
};

export class Assets {
  private gltfs = new Map<string, GLTF>();
  private textures = new Map<string, THREE.Texture>();
  private audioData = new Map<string, ArrayBuffer>();

  gltf(key: string): GLTF {
    const g = this.gltfs.get(key);
    if (!g) throw new Error('missing glb: ' + key);
    return g;
  }
  /** 模板场景（不要直接加进 scene，先 clone） */
  model(key: string): THREE.Group {
    return this.gltf(key).scene;
  }
  clips(key: string): THREE.AnimationClip[] {
    return this.gltf(key).animations;
  }
  tex(key: string): THREE.Texture {
    const t = this.textures.get(key);
    if (!t) throw new Error('missing tex: ' + key);
    return t;
  }
  audio(key: string): ArrayBuffer {
    const a = this.audioData.get(key);
    if (!a) throw new Error('missing audio: ' + key);
    return a;
  }

  async loadAll(onProgress: (done: number, total: number) => void): Promise<void> {
    const gltfLoader = new GLTFLoader();
    const vrmLoader = new GLTFLoader();
    vrmLoader.register((parser) => new VRMLoaderPlugin(parser));
    const texLoader = new THREE.TextureLoader();
    const entries = [
      ...Object.entries(GLBS).map(([k, url]) => ({ kind: 'glb' as const, k, url })),
      ...Object.entries(TEXTURES).map(([k, url]) => ({ kind: 'tex' as const, k, url })),
      ...Object.entries(AUDIOS).map(([k, url]) => ({ kind: 'audio' as const, k, url })),
    ];
    const total = entries.length;
    let done = 0;
    const tick = () => { done++; onProgress(done, total); };

    const jobs = entries.map(async (e) => {
      const url = encodeURI(e.url);
      // 弱网/CDN 抖动常见（HTTP2 协议错误等），每个素材重试 3 次再认输
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (e.kind === 'glb') {
            const g = await (url.endsWith('.vrm') ? vrmLoader : gltfLoader).loadAsync(url);
            this.gltfs.set(e.k, g);
          } else if (e.kind === 'tex') {
            const t = await texLoader.loadAsync(url);
            t.colorSpace = THREE.SRGBColorSpace;
            this.textures.set(e.k, t);
          } else {
            const res = await fetch(url);
            if (!res.ok) throw new Error('audio fetch failed: ' + e.url);
            this.audioData.set(e.k, await res.arrayBuffer());
          }
          break;
        } catch (err) {
          if (attempt === 2) {
            console.error('素材加载失败(已重试 3 次):', e.url, err);
            // 贴图缺失用 1×1 白图兜底（广告牌变白板，游戏继续）；音频缺失由 AudioSys 解码时跳过
            if (e.kind === 'tex') {
              const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
              fallback.colorSpace = THREE.SRGBColorSpace;
              fallback.needsUpdate = true;
              this.textures.set(e.k, fallback);
            }
          } else {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          }
        }
      }
      tick();
    });
    await Promise.all(jobs);
  }
}
