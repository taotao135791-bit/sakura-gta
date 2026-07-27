import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { InkPass } from './core/inkpass';
import { Assets } from './core/assets';
import { City, POIS, PARKED_CARS } from './world/city';
import { SkyLight } from './world/sky';
import { SakuraPetals, SmokePool } from './world/particles';
import { Input } from './systems/input';
import { Autopilot } from './systems/autopilot';
import { FollowCamera } from './systems/camera';
import { AudioSys } from './systems/audio';
import { Player } from './systems/player';
import { CarSystem } from './systems/traffic';
import { Pedestrians } from './systems/pedestrians';
import { Police } from './systems/police';
import { Missions } from './systems/missions';
import { makeHero, heroDef, type Character } from './systems/characters';
import { makeVrmPed } from './systems/vrmhero';
import { Hud } from './ui/hud';
import { Dialogue } from './ui/dialogue';
import { Cutscene, StaffRoll } from './ui/cutscene';
import { Minimap } from './ui/minimap';
import { TitleScreen } from './ui/title';

type GameState = 'TITLE' | 'PLAYING' | 'ENDING';

/** 标题屏角色 3D 预览：小渲染器 + 旋转台（VRM 必须克隆，不能占用模板场景） */
class CharPreview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private char: Character | null = null;
  private raf = 0;
  private last = 0;

  constructor(private assets: Assets, container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    this.renderer.setSize(168, 168);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
    this.camera.position.set(0, 1.25, 2.6);
    this.camera.lookAt(0, 0.85, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a97ad, 1.4));
    const dir = new THREE.DirectionalLight(0xfff2dd, 2.2);
    dir.position.set(2, 3, 2.5);
    this.scene.add(dir);
  }

  setChar(key: string): void {
    if (this.char) this.scene.remove(this.char.group);
    this.char = heroDef(key).vrm ? makeVrmPed(this.assets, key) : makeHero(this.assets, key);
    this.char.anims.play('Idle');
    this.scene.add(this.char.group);
  }

  start(): void {
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min((t - this.last) / 1000, 0.05);
      this.last = t;
      if (this.char) {
        this.char.group.rotation.y += dt * 0.7;
        this.char.anims.update(dt);
      }
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }
}

class Game {
  state: GameState = 'TITLE';
  private renderer: THREE.WebGLRenderer;
  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private ink!: InkPass;
  private fxaa!: ShaderPass;
  private scene = new THREE.Scene();
  private followCam: FollowCamera;
  private clock = new THREE.Clock();
  private now = 0;
  private copHitCooldown = 0;

  private assets = new Assets();
  private input = new Input();
  private autopilot: Autopilot | null = null;
  private audio: AudioSys;
  private hud = new Hud();
  private dialogue = new Dialogue();
  private cutscene = new Cutscene();
  private staffroll = new StaffRoll();
  private minimap = new Minimap();
  private title = new TitleScreen(encodeURI('assets/ai/title.png'));
  private preview: CharPreview | null = null;

  private player!: Player;
  private carSys!: CarSystem;
  private peds!: Pedestrians;
  private police!: Police;
  private missions!: Missions;
  private petals!: SakuraPetals;
  private smoke!: SmokePool;
  private sky!: SkyLight;
  private rearA = new THREE.Vector3();
  private rearB = new THREE.Vector3();

  constructor() {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // 清晰度与帧率平衡
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    document.getElementById('app')!.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.followCam = new FollowCamera(window.innerWidth / window.innerHeight);
    this.audio = new AudioSys(this.assets);
    // HDR 渲染管线：场景(带深度) → 水墨描边+水彩 → 轻微泛光 → 色调映射输出
    const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType });
    this.composer = new EffectComposer(renderer, rt);
    // 深度纹理必须每个缓冲各自一份（共享会在采样时形成 framebuffer 反馈环）
    this.composer.renderTarget1.depthTexture = new THREE.DepthTexture(window.innerWidth, window.innerHeight, THREE.UnsignedInt248Type);
    this.composer.renderTarget2.depthTexture = new THREE.DepthTexture(window.innerWidth, window.innerHeight, THREE.UnsignedInt248Type);
    this.composer.addPass(new RenderPass(this.scene, this.followCam.camera));
    this.ink = new InkPass(this.followCam.camera, window.innerWidth, window.innerHeight);
    this.composer.addPass(this.ink);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.2, 0.4, 0.9); // 半分辨率泛光
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    // 离屏 RT 无 MSAA，最后补一道 FXAA 抗锯齿（电线/斑马线重灾区）
    this.fxaa = new ShaderPass(FXAAShader);
    this.composer.addPass(this.fxaa);
    this.syncBufferSize();
    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.followCam.camera.aspect = window.innerWidth / window.innerHeight;
      this.followCam.camera.updateProjectionMatrix();
      this.syncBufferSize();
    });
    this.title.onHover = () => this.audio.play('uiHover', 0.4);
    // 游戏中点击画面 → 锁定鼠标，自由转视角（Esc 解锁，再点重新锁定）
    renderer.domElement.addEventListener('click', () => {
      if (this.state === 'PLAYING') this.input.requestPointerLock(renderer.domElement);
    });
  }

  /** 后处理缓冲按 devicePixelRatio 对齐（retina 不再 1× 拉伸发糊），并同步墨线/FXAA 分辨率 */
  private syncBufferSize(): void {
    this.composer.setSize(window.innerWidth, window.innerHeight);
    const buf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.ink.setSize(buf.x, buf.y);
    (this.fxaa.material.uniforms.resolution.value as THREE.Vector2).set(1 / buf.x, 1 / buf.y);
  }

  async run(): Promise<void> {
    // ?auto=1：自动化冒烟测试钩子（跳过手势、过场，错误写入 title，机器人代打）
    const AUTO = new URLSearchParams(window.location.search).has('auto');
    if (AUTO) {
      window.addEventListener('error', (e) => { document.title = 'ERR:' + (e.message || '?'); });
      window.addEventListener('unhandledrejection', (e) => {
        document.title = 'REJ:' + String(e.reason).slice(0, 120);
      });
      this.autopilot = new Autopilot();
      this.input = this.autopilot;
    }

    // 预载全部素材（标题屏进度条）
    await this.assets.loadAll((d, t) => this.title.setProgress(d, t));

    // 标题屏 3D 角色预览（素材已就位）
    if (!AUTO) {
      const pvEl = document.getElementById('char-preview');
      if (pvEl) {
        this.preview = new CharPreview(this.assets, pvEl);
        this.title.onCharChange = (k) => this.preview?.setChar(k);
        this.preview.setChar(this.title.charKey);
        this.preview.start();
      }
    }

    // 等玩家在标题屏选好角色并点击开始（AUTO 跳过），再建世界（快速，素材已在内存）
    if (!AUTO) await this.title.waitStart();
    this.preview?.stop();
    this.buildWorld();
    this.audio.play('uiClick', 0.7);
    if (!AUTO) await this.audio.unlock();
    this.audio.playBgm('bgmTitle');

    // 开场漫画
    this.title.hide();
    if (!AUTO) {
      await this.cutscene.show(
        encodeURI('assets/ai/cutscene_open.png'),
        '樱丘市，樱花盛开的四月。18 岁的跑腿少年隼人，今天也跨上球鞋穿梭在街巷之间——他还不知道，一个「不能问内容」的包裹，会把他卷进多大的一局棋。'
      );
    }

    this.state = 'PLAYING';
    this.hud.show();
    this.audio.playBgm('bgmCity');
    this.followCam.snapBehind(this.player.pos, this.player.heading);
    const jumpM = AUTO ? Number(new URLSearchParams(window.location.search).get('m') ?? 0) : 0;
    if (jumpM >= 1 && jumpM <= 6) this.missions.debugStart(jumpM);
    else this.missions.startStory();
    // ?px=&pz=&ph=：传送调试（冒烟截图用）；&freeze=1 冻结机器人
    if (AUTO) {
      const q = new URLSearchParams(window.location.search);
      if (q.has('px') && q.has('pz')) {
        const ph = Number(q.get('ph') ?? 0);
        this.player.teleport(Number(q.get('px')), Number(q.get('pz')), ph);
        this.followCam.snapBehind(this.player.pos, ph);
      }
      if (q.has('freeze')) this.autopilot = null;
    }

    if (AUTO) {
      // 状态上报：打到 http 服务器日志便于无人值守监控
      window.setInterval(() => {
        const err = /^(ERR|REJ)/.test(document.title) ? document.title.slice(0, 90) : '';
        const tg = this.missions.targetPos();
        const q = `m=${this.missions.mission}&t=${Math.floor(this.now)}&stars=${this.police.stars}&st=${this.state}&x=${Math.round(this.player.x)}&z=${Math.round(this.player.z)}&h=${this.player.heading.toFixed(2)}&cy=${this.followCam.currentYaw.toFixed(2)}${tg ? `&tx=${Math.round(tg.x)}&tz=${Math.round(tg.z)}` : ''}${err ? '&err=' + encodeURIComponent(err) : ''}`;
        fetch('/__status?' + q).catch(() => undefined);
      }, 4000);
      this.autopilot?.bind({
        player: this.player,
        carSys: this.carSys,
        police: this.police,
        missions: this.missions,
        dialogue: this.dialogue,
        cutscene: this.cutscene,
      });
      window.setInterval(() => {
        if (!/^(ERR|REJ)/.test(document.title)) {
          document.title = `OK m=${this.missions.mission} t=${Math.floor(this.now)} cars=${this.carSys.cars.length} peds=${this.peds.count}`;
        }
      }, 1000);
    }

    this.renderer.setAnimationLoop(() => this.frame());
  }

  private buildWorld(): void {
    const city = new City(this.assets);
    this.scene.add(city.group);
    this.sky = new SkyLight(this.scene, this.assets);
    this.petals = new SakuraPetals(this.scene, 600);
    this.smoke = new SmokePool(this.scene);

    this.player = new Player(this.assets, this.scene, POIS.home.x, POIS.home.z, Math.PI / 2, this.title.charKey);
    this.carSys = new CarSystem(this.assets, this.scene);
    this.carSys.spawnParked(PARKED_CARS);
    this.carSys.spawnTraffic(8, POIS.home.x, POIS.home.z);
    this.peds = new Pedestrians(this.assets, this.scene);
    this.peds.spawnCrowd(16);
    this.police = new Police(this.assets, this.scene, this.carSys);

    this.missions = new Missions({
      assets: this.assets,
      scene: this.scene,
      player: this.player,
      carSys: this.carSys,
      peds: this.peds,
      police: this.police,
      audio: this.audio,
      hud: this.hud,
      dialogue: this.dialogue,
      cutscene: this.cutscene,
      staffroll: this.staffroll,
      minimap: this.minimap,
      camera: this.followCam,
      smoke: this.smoke,
      onEnding: () => this.onEnding(),
    });
    // 调试句柄（冒烟/测量用）
    (window as unknown as { __game: Game }).__game = this;

    // 撞路人 → +1★
    this.peds.onPedHit = () => {
      this.police.addCrime(1, this.now, this.player.x, this.player.z);
      this.audio.play('crash', 0.4);
      this.followCam.addShake(0.25);
    };
    // AI 车撞倒步行玩家（交通车/目标车）
    this.carSys.onCarHitPlayer = (dx, dz) => {
      if (this.player.mode !== 'foot') return;
      this.player.hitByCar(dx, dz);
      this.audio.play('crash', 0.5);
      this.followCam.addShake(0.3);
    };
  }

  private onEnding(): void {
    this.state = 'ENDING';
    this.hud.hide();
    this.audio.playBgm('bgmTitle');
    this.title.show();
    this.preview?.start();
    // 回到标题后重新开始 = 刷新一局（素材有浏览器缓存，秒载）
    void this.title.waitStart().then(() => window.location.reload());
  }

  // ---------- 上下车 ----------
  private handleCarKey(): void {
    if (this.missions.uiActive) return;
    if (this.player.mode === 'foot') {
      const car = this.carSys.nearestEnterable(this.player.x, this.player.z);
      if (!car) return;
      if (car.aiTag === 'traffic' || car.aiTag === 'parked') {
        // 抢车（无论巡游车还是路边停靠车）→ +1★；巡游车司机下车逃跑
        if (car.aiTag === 'traffic') {
          const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
          this.peds.spawnFleeing(car.x - fz * 1.8, car.z + fx * 1.8, this.player.x, this.player.z);
        }
        this.police.addCrime(1, this.now, this.player.x, this.player.z);
        car.aiTag = '';
      }
      this.player.enterCar(car);
      this.audio.play('doorOpen', 0.7);
      this.followCam.snapBehind(car.group.position, car.heading);
    } else {
      if (this.player.exitCar()) {
        this.audio.play('doorClose', 0.7);
        this.followCam.snapBehind(this.player.pos, this.player.heading);
      }
    }
  }

  private frame(): void {
    if (this.state === 'TITLE') return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (dt <= 0) return;
    // AUTO 模式：固定步长子步进，对抗无头浏览器 RAF 限流（加速测试）
    const steps = this.autopilot ? 25 : 1;
    const sdt = this.autopilot ? 0.05 : dt;
    for (let i = 0; i < steps; i++) this.update(sdt);
    this.composer.render();
    this.input.endFrame();
  }

  private update(dt: number): void {
    this.now += dt;
    this.autopilot?.update(dt);
    const uiLocked = this.missions.uiActive;

    // 全局按键
    if (this.input.wasPressed('KeyE')) {
      if (this.dialogue.active) this.dialogue.advance();
      else if (this.cutscene.active) this.cutscene.advance();
    }
    if (this.input.wasPressed('KeyM')) {
      this.hud.setMuted(this.audio.toggleMute());
    }
    if (this.input.wasPressed('KeyF')) this.handleCarKey();

    // ---- 玩家 / 车辆 ----
    const driving = this.player.mode === 'drive';
    const car = this.player.currentCar;
    if (driving && car) {
      const ctl = uiLocked
        ? { throttle: 0, steer: 0, handbrake: false }
        : {
            throttle: this.input.axes().y,
            steer: -this.input.axes().x,
            handbrake: this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight'),
          };
      const res = car.step(dt, ctl);
      if (res.crashed) {
        this.audio.play('crash', 0.8);
        this.followCam.addShake(0.3);
      }
      // 漂移烟尘
      if (car.drifting) {
        car.rearPositions([this.rearA, this.rearB]);
        this.smoke.spawn(this.rearA.x, this.rearA.y, this.rearA.z);
        this.smoke.spawn(this.rearB.x, this.rearB.y, this.rearB.z);
      }
      // 撞路人（车头/车身双判定）
      this.peds.tryHitByCar(car.x, car.z, car.speed, car.forwardX, car.forwardZ);
      // 撞警车 → +2★（冷却 2s）；被警车追尾（警车在后半球）不算玩家的罪
      this.copHitCooldown = Math.max(0, this.copHitCooldown - dt);
      if (this.copHitCooldown <= 0) {
        for (const cp of this.police.copPositions()) {
          const ddx = cp.x - car.x, ddz = cp.z - car.z;
          const ahead = ddx * car.forwardX + ddz * car.forwardZ;
          if (Math.hypot(ddx, ddz) < 2.7 && car.speed > 3 && ahead > 0.5) {
            this.police.addCrime(2, this.now, this.player.x, this.player.z);
            this.audio.play('crash', 0.8);
            this.followCam.addShake(0.35);
            this.copHitCooldown = 2;
            break;
          }
        }
      }
      // 与其它车推挤（防穿模）
      for (const other of this.carSys.cars) {
        if (other === car) continue;
        const dx = car.x - other.x, dz = car.z - other.z;
        const d = Math.hypot(dx, dz);
        if (d < 2.5 && d > 1e-4) {
          const push = (2.5 - d);
          car.group.position.x += (dx / d) * push * 0.7;
          car.group.position.z += (dz / d) * push * 0.7;
          if (car.speed > 6 && other.aiTag !== 'rival') {
            car.fs *= 0.96;
          }
        }
      }
      this.audio.engine(true, car.speed01, car.drifting && !uiLocked);
    } else {
      this.audio.engine(false, 0, false);
    }
    this.player.update(dt, this.followCam.currentYaw, uiLocked ? LOCKED_INPUT : this.input, this.carSys.cars, this.audio);

    // ---- NPC ----
    const obstacles: Array<{ x: number; z: number }> = [{ x: this.player.x, z: this.player.z }];
    this.peds.obstaclePoints(obstacles);
    this.carSys.update(dt, obstacles, this.player.x, this.player.z, this.player.mode === 'foot');
    this.peds.update(dt, this.player.x, this.player.z);
    const playerSpeed = this.player.moveSpeed;
    const playerMax = driving && car ? car.spec.max : 22;
    this.police.update(dt, this.now, this.player.x, this.player.z, playerSpeed, playerMax, () => {
      this.missions.onBusted('busted');
    });
    this.missions.update(dt, this.now, driving && car ? car.speed : 0);

    // ---- 相机 ----
    const camTarget = driving && car ? car.group.position : this.player.pos;
    const camHeading = driving && car ? car.heading : this.player.followHeading();
    const lk = this.input.takeLook();
    this.followCam.update(dt, camTarget, camHeading, driving, {
      dx: lk.dx, dy: lk.dy, wheel: lk.wheel,
      fallbackX: this.input.mouseX, locked: this.input.pointerLocked,
    });
    this.player.noteCamYaw(this.followCam.currentYaw);

    // ---- 氛围 ----
    this.petals.update(dt, this.now, this.player.x, this.player.z);
    this.smoke.update(dt);
    this.sky.update(this.player.x, this.player.z, dt);

    // ---- HUD / 音频 ----
    this.hud.setStars(this.police.stars, this.police.timeSinceCrime(this.now) > 15);
    this.hud.setSpeed(driving && car ? car.speed * 3.6 : null, driving && car ? car.fs < -0.3 : false);
    this.hud.setPrompt(this.computePrompt());
    const rivalForMap = this.missions.mission === 3 && this.carSys.rival && !this.carSys.rivalState.stopped
      ? { x: this.carSys.rival.x, z: this.carSys.rival.z }
      : null;
    this.minimap.update(this.player.x, this.player.z, camHeading, this.police.copPositions(), this.now, rivalForMap);
    const nearest = this.police.nearestCopDist(this.player.x, this.player.z);
    this.audio.siren(this.police.stars >= 1, nearest === Infinity ? 1 : nearest / 80);
    const wantChase = this.police.stars >= 2 || this.missions.chaseMusic;
    this.audio.playBgm(wantChase ? 'bgmChase' : 'bgmCity');

  }

  private computePrompt(): string | null {
    if (this.missions.uiActive) return null;
    if (this.player.mode === 'foot') {
      const car = this.carSys.nearestEnterable(this.player.x, this.player.z);
      if (car) return (car.aiTag === 'traffic' || car.aiTag === 'parked') ? 'F 抢车' : 'F 上车';
      return null;
    }
    const car = this.player.currentCar;
    if (car && car.speed < 5) return 'F 下车';
    return null;
  }
}

// 对话期间屏蔽操作的空输入
const LOCKED_INPUT = {
  axes: () => ({ x: 0, y: 0 }),
  isDown: () => false,
  wasPressed: () => false,
} as unknown as Input;

const game = new Game();
void game.run();
