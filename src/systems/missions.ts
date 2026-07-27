import * as THREE from 'three';
import type { Assets } from '../core/assets';
import type { Player } from './player';
import type { CarSystem } from './traffic';
import type { Pedestrians } from './pedestrians';
import type { Police } from './police';
import type { AudioSys } from './audio';
import type { Hud } from '../ui/hud';
import type { Dialogue, DialogueLine } from '../ui/dialogue';
import type { Cutscene, StaffRoll } from '../ui/cutscene';
import type { Minimap } from '../ui/minimap';
import type { FollowCamera } from './camera';
import type { SmokePool } from '../world/particles';
import { makeCharacter, type Character } from './characters';
import { makeVrmPed } from './vrmhero';
import { POIS } from '../world/city';
import { groundHeight, surfaceHeight } from '../world/ground';
import { getGradientMap } from '../core/toon';

const ABORT = Symbol('mission-abort');

interface ReachWaiter {
  id: number;
  x: number; z: number; r: number;
  cond?: () => boolean;
  resolve: () => void;
  reject: (e: unknown) => void;
}

const HAYATO = { name: '隼人', color: '#4aa3ff', portrait: 'assets/ai/portrait_hayato.png' };
const KENJI = { name: '健三', color: '#f0a63a', portrait: 'assets/ai/portrait_kenji.png' };
const MISAKI = { name: '美咲', color: '#ff7eb0', portrait: 'assets/ai/portrait_misaki.png' };

function L(who: typeof HAYATO, text: string): DialogueLine {
  return { ...who, text };
}

export interface MissionDeps {
  assets: Assets;
  scene: THREE.Scene;
  player: Player;
  carSys: CarSystem;
  peds: Pedestrians;
  police: Police;
  audio: AudioSys;
  hud: Hud;
  dialogue: Dialogue;
  cutscene: Cutscene;
  staffroll: StaffRoll;
  minimap: Minimap;
  camera: FollowCamera;
  smoke: SmokePool;
  onEnding: () => void;
}

export class Missions {
  mission = 0; // 当前任务 1..6
  time = 0;
  private now = 0;
  private deps: MissionDeps;
  private runId = 0;
  private waiters: ReachWaiter[] = [];
  private beacon: THREE.Mesh;
  private beaconTgt: { x: number; z: number } | null = null;
  private sophia: Character;
  private robot: Character;
  private misakiShrine: Character | null = null;
  private packageMesh: THREE.Group | null = null;
  private rivalMarker: THREE.Mesh | null = null;
  // M4/M5 计时
  private timerActive = false;
  private timeLeft = 0;
  private m5Escaped = false;
  // 状态
  private busted = false;
  onFootEnterCar: (() => void) | null = null;

  constructor(deps: MissionDeps) {
    this.deps = deps;
    // 金色光柱
    const geo = new THREE.CylinderGeometry(1.3, 1.3, 30, 16, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd23e, transparent: true, opacity: 0.42,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false,
    });
    this.beacon = new THREE.Mesh(geo, mat);
    this.beacon.visible = false;
    deps.scene.add(this.beacon);
    // 美咲（网吧门口，开衫少女） & 彩蛋机器人（神社山角落）
    this.sophia = makeVrmPed(deps.assets, 'jkKoyuki');
    this.sophia.group.position.set(POIS.cafe.x, surfaceHeight(POIS.cafe.x, POIS.cafe.z), POIS.cafe.z);
    this.sophia.group.rotation.y = Math.PI;
    this.sophia.anims.play('Idle');
    deps.scene.add(this.sophia.group);
    this.robot = makeCharacter(deps.assets, 'robot', { height: 1.6, outline: 0.02 });
    this.robot.group.position.set(138, surfaceHeight(138, -140), -140);
    this.robot.group.rotation.y = -Math.PI / 2;
    this.robot.anims.play('Dance');
    deps.scene.add(this.robot.group);
  }

  /** 对话/过场/被捕时锁操作 */
  get uiActive(): boolean {
    return this.busted || this.deps.dialogue.active || this.deps.cutscene.active;
  }

  get chaseMusic(): boolean {
    if (this.mission === 5 && !this.m5Escaped) return true;
    if (this.mission === 3 && this.deps.carSys.rival && !this.deps.carSys.rivalState.stopped) return true;
    return false;
  }

  /** 当前光柱目标（自动测试机器人用） */
  targetPos(): { x: number; z: number } | null {
    return this.beaconTgt;
  }

  // ---------- 基础工具 ----------
  private setTarget(x: number, z: number, banner: string): void {
    this.beaconTgt = { x, z };
    this.beacon.visible = true;
    this.beacon.position.set(x, groundHeight(x, z) + 15, z);
    this.deps.minimap.setBeacon(x, z);
    this.deps.hud.setBanner(banner);
  }

  private clearTarget(banner?: string): void {
    this.beaconTgt = null;
    this.beacon.visible = false;
    this.deps.minimap.clearBeacon();
    this.deps.hud.setBanner(banner ?? null);
  }

  private waitReach(x: number, z: number, r: number, cond?: () => boolean): Promise<void> {
    const id = this.runId;
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ id, x, z, r, cond, resolve, reject });
    });
  }

  private async dlg(lines: DialogueLine[]): Promise<void> {
    this.deps.player.locked = true;
    try {
      await this.deps.dialogue.show(lines);
    } finally {
      this.deps.player.locked = false;
    }
  }

  private checkAlive(id: number): void {
    if (id !== this.runId) throw ABORT;
  }

  private async missionComplete(): Promise<void> {
    this.deps.audio.play('missionComplete', 0.8);
    this.deps.hud.addMoney(5000);
    this.deps.hud.missionComplete(5000);
    await new Promise((r) => setTimeout(r, 900));
  }

  // ---------- 启动 / 重开 ----------
  startStory(): void {
    this.mission = 1;
    void this.runMission(1);
  }

  /** 回归测试：直接跳到任务 m（仅 ?auto=1 用） */
  debugStart(m: number): void {
    this.runId++;
    this.waiters.length = 0;
    this.mission = m;
    this.resetCheckpoint(m);
    if (m === 3) {
      // 给机器人一辆顺手的车
      this.resetCarByTag('m2sedan', 'sedan', POIS.cafe.x - 1.5, POIS.cafe.z - 1, Math.PI);
    }
    void this.runMission(m);
  }

  /** 被捕 / 超时 → 当前任务从检查点重开 */
  onBusted(reason: 'busted' | 'timeout'): void {
    if (this.busted) return;
    this.busted = true;
    this.runId++; // 作废所有等待中的任务协程
    this.waiters.length = 0;
    this.deps.dialogue.forceClose();
    this.deps.cutscene.forceClose();
    this.deps.hud.showBusted(reason === 'busted' ? '逮 捕' : '时间到！');
    this.deps.audio.play('positive', 0.5);
    window.setTimeout(() => {
      this.deps.hud.hideBusted();
      this.resetCheckpoint(this.mission);
      this.busted = false;
      void this.runMission(this.mission);
    }, 2000);
  }

  /** 各任务检查点复位 */
  private resetCheckpoint(m: number): void {
    const d = this.deps;
    d.police.clear();
    d.hud.setTimer(null);
    this.timerActive = false;
    this.m5Escaped = false;
    // 如果玩家在车里，放回步行
    if (d.player.mode === 'drive') d.player.exitCar();
    switch (m) {
      case 1:
        d.player.teleport(POIS.home.x, POIS.home.z, Math.PI / 2);
        break;
      case 2: {
        d.player.teleport(POIS.storeFront.x, POIS.storeFront.z, -Math.PI / 2);
        this.resetCarByTag('m2sedan', 'sedan', POIS.storeSedan.x, POIS.storeSedan.z, Math.PI);
        break;
      }
      case 3: {
        d.player.teleport(POIS.cafe.x - 2, POIS.cafe.z, Math.PI);
        d.carSys.clearRival();
        this.removeRivalMarker();
        this.removePackage();
        break;
      }
      case 4: {
        d.player.teleport(POIS.ae86Spot.x - 2, POIS.ae86Spot.z, Math.PI);
        this.resetCarByTag('ae86', 'ae86', POIS.ae86Spot.x, POIS.ae86Spot.z, Math.PI);
        break;
      }
      case 5: {
        d.player.teleport(POIS.warehouse.x, POIS.warehouse.z - 3, 0);
        this.resetCarByTag('ae86', 'ae86', POIS.warehouse.x + 3, POIS.warehouse.z, 0);
        break;
      }
      case 6:
        d.player.teleport(POIS.safehouse.x, POIS.safehouse.z, 0);
        break;
    }
  }

  private resetCarByTag(tag: string, key: string, x: number, z: number, heading: number): void {
    const d = this.deps;
    const exist = d.carSys.cars.find((c) => c.aiTag === tag);
    if (exist) exist.teleport(x, z, heading);
    else d.carSys.addCar(key, x, z, heading, tag);
  }

  // ---------- 任务协程 ----------
  private async runMission(m: number): Promise<void> {
    const id = this.runId;
    try {
      switch (m) {
        case 1: await this.m1(id); break;
        case 2: await this.m2(id); break;
        case 3: await this.m3(id); break;
        case 4: await this.m4(id); break;
        case 5: await this.m5(id); break;
        case 6: await this.m6(id); break;
      }
    } catch (e) {
      if (e !== ABORT) throw e;
    }
  }

  private async next(id: number, m: number): Promise<void> {
    this.checkAlive(id);
    this.mission = m;
    await this.runMission(m);
  }

  // M1 新人跑腿
  private async m1(id: number): Promise<void> {
    const d = this.deps;
    this.setTarget(POIS.storeFront.x, POIS.storeFront.z, 'M1 新人跑腿：跟着光柱，步行到「健三商店」（Shift 跑步）');
    await this.waitReach(POIS.storeFront.x, POIS.storeFront.z, 3.2);
    this.checkAlive(id);
    this.clearTarget();
    d.audio.play('positive', 0.6);
    await this.dlg([
      L(KENJI, '哟隼人，来得正好。这单老规矩：不看、不问、不迟到。'),
      L(HAYATO, '知道知道，都第几回了。这次的货是什么？'),
      L(KENJI, '说了不问。门口那辆旧 sedan 借你——送到商店街尽头，网吧门口找美咲。'),
      L(HAYATO, '我只是个跑腿的，可跑腿也有跑腿的规矩：一定送达。'),
    ]);
    this.checkAlive(id);
    this.resetCarByTag('m2sedan', 'sedan', POIS.storeSedan.x, POIS.storeSedan.z, Math.PI);
    await this.missionComplete();
    await this.next(id, 2);
  }

  // M2 第一单
  private async m2(id: number): Promise<void> {
    const d = this.deps;
    this.setTarget(POIS.storeSedan.x, POIS.storeSedan.z, 'M2 第一单：上健三的 sedan（F 上车）');
    // 等玩家上任意车
    await new Promise<void>((resolve, reject) => {
      this.waiters.push({
        id, x: 0, z: 0, r: -1, resolve, reject,
        cond: () => d.player.mode === 'drive',
      });
    });
    this.checkAlive(id);
    this.setTarget(POIS.cafe.x, POIS.cafe.z, 'M2 第一单：把包裹送到商店街尽头的美咲（网吧门口）');
    await this.waitReach(POIS.cafe.x, POIS.cafe.z, 5, () => d.player.currentCar ? d.player.currentCar.speed < 2 : true);
    this.checkAlive(id);
    this.clearTarget();
    d.audio.play('positive', 0.6);
    await this.dlg([
      L(MISAKI, '签收……嗯？等等。包裹上的追踪器信号，三秒前刚被激活。'),
      L(MISAKI, '你惹上麻烦了哦？'),
      L(HAYATO, '我只是个跑腿的，可跑腿也有跑腿的规矩。'),
      L(MISAKI, '小心——有人来了！！包裹被抢走了！'),
    ]);
    this.checkAlive(id);
    await this.missionComplete();
    await this.next(id, 3);
  }

  // M3 夺回包裹
  private async m3(id: number): Promise<void> {
    const d = this.deps;
    d.carSys.spawnRival(148, -78, -Math.PI / 2);
    this.spawnRivalMarker();
    this.setTarget(148, -78, 'M3 夺回包裹：抢一辆街上的车（F 抢车），撞停那辆改装车！(0/3)');
    // 等目标车被撞停（hp→0，update 里检测）
    await new Promise<void>((resolve, reject) => {
      this.waiters.push({
        id, x: 0, z: 0, r: -1, resolve, reject,
        cond: () => d.carSys.rivalState.stopped,
      });
    });
    this.checkAlive(id);
    // 掉包裹
    const r = d.carSys.rival!;
    this.spawnPackage(r.x + 2, r.z + 1);
    this.setTarget(r.x + 2, r.z + 1, 'M3 夺回包裹：下车捡回包裹！');
    await this.waitReach(r.x + 2, r.z + 1, 2.4, () => d.player.mode === 'foot');
    this.checkAlive(id);
    this.removePackage();
    d.audio.play('pickup', 0.8);
    this.clearTarget();
    d.carSys.clearRival();
    this.removeRivalMarker();
    await this.dlg([
      L(HAYATO, '拿回来了……哼，跑腿的东西也敢动。'),
      L(KENJI, '（电话）干得漂亮。店门口那台 AE86，归你了——别刮花。'),
      L(HAYATO, '了解。下一单，照旧：不看、不问、不迟到。'),
    ]);
    this.checkAlive(id);
    this.resetCarByTag('ae86', 'ae86', POIS.ae86Spot.x, POIS.ae86Spot.z, Math.PI);
    await this.missionComplete();
    this.checkAlive(id);
    // 漫画过场
    d.player.locked = true;
    await d.cutscene.show('assets/ai/cutscene_chase.png', '那一夜，樱丘市的高架下，一场追逐才刚刚开始——黑警的频道里，报出了隼人的车牌。');
    d.player.locked = false;
    await this.next(id, 4);
  }

  // M4 三连急送
  private async m4(id: number): Promise<void> {
    const d = this.deps;
    await this.dlg([
      L(MISAKI, '（电话）我帮你把追踪器洗白。作为交换——三个点，210 秒，全部送到。'),
      L(HAYATO, '210 秒？坐稳了，别眨眼。'),
      L(MISAKI, '顺序：神社山脚 → 东京塔 → 工业区仓库。过弯记得用手刹漂移！'),
    ]);
    this.checkAlive(id);
    const points: Array<{ x: number; z: number; name: string }> = [
      { ...POIS.shrineFoot, name: '神社山脚' },
      { ...POIS.towerPoint, name: '东京塔' },
      { ...POIS.warehouse, name: '工业区仓库' },
    ];
    this.timeLeft = 210;
    this.timerActive = true;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      this.setTarget(p.x, p.z, `M4 三连急送（${i + 1}/3）：${p.name}　限时 210 秒！`);
      await this.waitReach(p.x, p.z, 6);
      this.checkAlive(id);
      d.audio.play('pickup', 0.8);
    }
    this.timerActive = false;
    d.hud.setTimer(null);
    this.clearTarget();
    d.audio.play('positive', 0.6);
    await this.dlg([
      L(MISAKI, '（电话）全部签收！……等等，不对劲。黑警的频道在报你的车牌。'),
      L(HAYATO, '黑警？快递费里可没算这一项。'),
    ]);
    this.checkAlive(id);
    await this.missionComplete();
    await this.next(id, 5);
  }

  // M5 甩掉尾巴
  private async m5(id: number): Promise<void> {
    const d = this.deps;
    this.m5Escaped = false;
    d.police.setStars(2, this.now, d.player.x, d.player.z);
    this.deps.hud.setBanner('M5 甩掉尾巴：被黑警盯上了！甩开通缉（远离警车 60m 撑 20 秒）');
    this.timeLeft = 150;
    this.timerActive = true; // update 里只在 stars>0 时倒数
    // 等消星
    await new Promise<void>((resolve, reject) => {
      this.waiters.push({
        id, x: 0, z: 0, r: -1, resolve, reject,
        cond: () => d.police.stars === 0,
      });
    });
    this.checkAlive(id);
    this.m5Escaped = true;
    this.timerActive = false;
    d.hud.setTimer(null);
    d.audio.play('positive', 0.7);
    this.setTarget(POIS.safehouse.x, POIS.safehouse.z, 'M5 甩掉尾巴：安全了。去商店街安全屋');
    await this.waitReach(POIS.safehouse.x, POIS.safehouse.z, 4);
    this.checkAlive(id);
    this.clearTarget();
    await this.dlg([
      L(MISAKI, '进来，安全了。……包裹的真相，该让你知道了。'),
      L(HAYATO, '里面到底是什么？'),
      L(MISAKI, '明天日落前，上神社山来找我。到时候你就明白了。'),
    ]);
    this.checkAlive(id);
    await this.missionComplete();
    await this.next(id, 6);
  }

  // M6 樱丘日落
  private async m6(id: number): Promise<void> {
    const d = this.deps;
    if (!this.misakiShrine) {
      this.misakiShrine = makeVrmPed(d.assets, 'jkYayoi'); // 神社山下的弥生（粉紫系）
      this.misakiShrine.group.position.set(POIS.shrineTop.x + 2, surfaceHeight(POIS.shrineTop.x + 2, POIS.shrineTop.z), POIS.shrineTop.z);
      this.misakiShrine.group.rotation.y = -Math.PI / 2;
      this.misakiShrine.anims.play('Idle');
      d.scene.add(this.misakiShrine.group);
    }
    await this.dlg([
      L(MISAKI, '最后一单：把包裹送上神社山。日落之前，拜托了。'),
    ]);
    this.checkAlive(id);
    this.setTarget(POIS.shrineTop.x, POIS.shrineTop.z, 'M6 樱丘日落：登上神社山，送达最后一单');
    await this.waitReach(POIS.shrineTop.x, POIS.shrineTop.z, 4);
    this.checkAlive(id);
    this.clearTarget();
    await this.dlg([
      L(MISAKI, '你来了。……打开看看吧，这次允许你看。'),
      L(HAYATO, '这是……一枚旧怀表？'),
      L(MISAKI, '健三亡妻的遗物。今天，是她的忌日。他想让怀表在日落前回到神社。'),
      L(HAYATO, '那家伙，嘴上不说……这一单，我送到了。'),
      L(MISAKI, '嗯。准时、完好、不问内容——不愧是樱丘第一的跑腿。'),
    ]);
    this.checkAlive(id);
    await this.missionComplete();
    this.checkAlive(id);
    d.player.locked = true;
    await d.cutscene.show('assets/ai/cutscene_final.png', '夕阳落在樱丘市的屋檐上。怀表在神社的钟声中重新开始走动——而有些约定，跑腿少年用 30 分钟就完成了。');
    await d.staffroll.show();
    d.player.locked = false;
    this.deps.onEnding();
  }

  // ---------- 目标车红色倒三角标记 ----------
  private spawnRivalMarker(): void {
    this.removeRivalMarker();
    const geo = new THREE.ConeGeometry(0.85, 1.2, 3);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
    this.rivalMarker = new THREE.Mesh(geo, mat);
    this.rivalMarker.rotation.x = Math.PI; // 倒三角
    const r = this.deps.carSys.rival;
    if (r) this.rivalMarker.position.set(r.x, r.group.position.y + 3.1, r.z);
    this.deps.scene.add(this.rivalMarker);
  }

  private removeRivalMarker(): void {
    if (this.rivalMarker) {
      this.deps.scene.remove(this.rivalMarker);
      this.rivalMarker = null;
    }
  }

  // ---------- 包裹道具 ----------
  private spawnPackage(x: number, z: number): void {
    const g = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.55, 0.55),
      new THREE.MeshToonMaterial({ color: 0xffd23e, gradientMap: getGradientMap(), emissive: 0x8a6d00, emissiveIntensity: 0.7 })
    );
    g.add(box);
    g.position.set(x, groundHeight(x, z) + 0.8, z);
    this.deps.scene.add(g);
    this.packageMesh = g;
  }

  private removePackage(): void {
    if (this.packageMesh) {
      this.deps.scene.remove(this.packageMesh);
      this.packageMesh = null;
    }
  }

  // ---------- 帧更新 ----------
  update(dt: number, now: number, playerCarSpeed: number): void {
    this.time += dt;
    this.now = now;
    const d = this.deps;

    // 光柱动画
    if (this.beacon.visible) {
      this.beacon.rotation.y += dt * 1.5;
      const s = 1 + Math.sin(this.time * 4) * 0.12;
      this.beacon.scale.set(s, 1, s);
      (this.beacon.material as THREE.MeshBasicMaterial).opacity = 0.36 + Math.sin(this.time * 4) * 0.1;
    }
    // 包裹动画
    if (this.packageMesh) {
      this.packageMesh.rotation.y += dt * 2;
      this.packageMesh.position.y = groundHeight(this.packageMesh.position.x, this.packageMesh.position.z) + 0.8 + Math.sin(this.time * 3) * 0.2;
    }
    // NPC 动画
    this.sophia.anims.update(dt);
    this.robot.anims.update(dt);
    this.misakiShrine?.anims.update(dt);

    if (this.busted) return;

    // M3：玩家车撞目标车检测（接触 + 相对速度 > 3 m/s）
    const rival = d.carSys.rival;
    if (this.mission === 3 && rival && !d.carSys.rivalState.stopped && d.player.mode === 'drive') {
      const pc = d.player.currentCar!;
      // 速度矢量
      const pvx = Math.sin(pc.heading) * pc.fs - Math.cos(pc.heading) * pc.ls;
      const pvz = Math.cos(pc.heading) * pc.fs + Math.sin(pc.heading) * pc.ls;
      const rvx = Math.sin(rival.heading) * rival.fs;
      const rvz = Math.cos(rival.heading) * rival.fs;
      const relSpeed = Math.hypot(pvx - rvx, pvz - rvz);
      const dist = Math.hypot(pc.x - rival.x, pc.z - rival.z);
      if (d.carSys.rivalState.hitCooldown <= 0 && dist < 2.9 && relSpeed > 3) {
        rival.hp--;
        d.carSys.rivalState.hitCooldown = 1.2;
        d.audio.play('crash', 0.8);
        d.camera.addShake(0.4);
        for (let i = 0; i < 8; i++) d.smoke.spawn(rival.x, rival.group.position.y + 0.6, rival.z);
        const done = 3 - Math.max(rival.hp, 0);
        d.hud.setBanner(`M3 夺回包裹：撞停那辆改装车！(${done}/3)`);
        if (rival.hp <= 0) {
          d.carSys.rivalState.stopped = true;
          rival.fs = 0;
          d.audio.play('crash', 1);
          this.setTarget(rival.x, rival.z, 'M3 夺回包裹：目标车瘫痪了！');
        } else {
          // 被撞后停下 4 秒（打双闪/冒烟），方便补刀
          d.carSys.rivalState.stopT = 4;
        }
      }
    }
    // 目标车停顿/瘫痪期间持续冒烟 + 红色倒三角标记跟随
    if (this.mission === 3 && rival) {
      if (d.carSys.rivalState.stopT > 0 || d.carSys.rivalState.stopped) {
        if (Math.random() < dt * 8) d.smoke.spawn(rival.x, rival.group.position.y + 0.5, rival.z);
      }
      if (this.rivalMarker) {
        this.rivalMarker.position.set(
          rival.x,
          rival.group.position.y + 3.1 + Math.sin(this.time * 4) * 0.25,
          rival.z
        );
        this.rivalMarker.rotation.y += dt * 2.5;
      }
    }

    // 计时任务
    if (this.timerActive) {
      const countDown = this.mission === 4 || (this.mission === 5 && d.police.stars > 0);
      if (countDown) {
        this.timeLeft -= dt;
        d.hud.setTimer(this.timeLeft, this.timeLeft < 30);
        if (this.timeLeft <= 0) {
          this.timerActive = false;
          this.onBusted('timeout');
          return;
        }
      }
    }

    // 等待中的到达检测
    const px = d.player.x, pz = d.player.z;
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      const w = this.waiters[i];
      if (w.id !== this.runId) {
        this.waiters.splice(i, 1);
        w.reject(ABORT);
        continue;
      }
      const near = w.r < 0 || Math.hypot(px - w.x, pz - w.z) <= w.r;
      if (near && (!w.cond || w.cond())) {
        this.waiters.splice(i, 1);
        w.resolve();
      }
    }

    // 竞速时玩家怠速提示（M4 鼓励漂移）
    if (this.mission === 4 && this.timerActive && playerCarSpeed > 20) {
      // 保持横幅即可
    }
  }
}
