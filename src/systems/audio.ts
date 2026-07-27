import type { Assets } from '../core/assets';

type BgmName = 'bgmTitle' | 'bgmCity' | 'bgmChase';

/** WebAudio 管理：BGM crossfade / 引擎双循环 / 警笛 / 单发音效 */
export class AudioSys {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private bgmNodes: { src: AudioBufferSourceNode; gain: GainNode; name: BgmName } | null = null;
  private engineLow: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private engineHigh: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private driftNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private sirenNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private muted = false;
  private currentBgm: BgmName | null = null;

  constructor(private assets: Assets) {}

  /** 标题屏点击开始时调用（用户手势内解锁 AudioContext） */
  async unlock(): Promise<void> {
    if (this.ctx) return;
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    const keys = [
      'bgmTitle', 'bgmCity', 'bgmChase', 'engineLow', 'engineHigh', 'drift',
      'doorOpen', 'doorClose', 'siren', 'footstep1', 'footstep2', 'pickup',
      'missionComplete', 'positive', 'uiClick', 'uiHover', 'crash',
    ];
    await Promise.all(keys.map(async (k) => {
      try {
        const buf = await this.ctx!.decodeAudioData(this.assets.audio(k).slice(0));
        this.buffers.set(k, buf);
      } catch {
        // 单个音频解码失败不阻塞游戏
      }
    }));
  }

  get ready(): boolean {
    return this.ctx !== null;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  }

  /** 单发音效 */
  play(name: string, volume = 1, rate = 1): void {
    if (!this.ctx) return;
    const buf = this.buffers.get(name);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g).connect(this.master);
    src.start();
  }

  private makeLoop(name: string, gain0: number): { src: AudioBufferSourceNode; gain: GainNode } | null {
    if (!this.ctx) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = gain0;
    src.connect(g).connect(this.master);
    src.start();
    return { src, gain: g };
  }

  /** BGM 场景切换，1s crossfade */
  playBgm(name: BgmName): void {
    if (!this.ctx || this.currentBgm === name) return;
    this.currentBgm = name;
    const t = this.ctx.currentTime;
    if (this.bgmNodes) {
      const old = this.bgmNodes;
      old.gain.gain.setValueAtTime(old.gain.gain.value, t);
      old.gain.gain.linearRampToValueAtTime(0, t + 1);
      setTimeout(() => { try { old.src.stop(); } catch { /* 已停止 */ } }, 1100);
    }
    const node = this.makeLoop(name, 0);
    if (!node) return;
    node.gain.gain.setValueAtTime(0, t);
    node.gain.gain.linearRampToValueAtTime(0.55, t + 1);
    this.bgmNodes = { ...node, name };
  }

  /** 引擎声：driving 开启；speed01 = 速度/极速 */
  engine(driving: boolean, speed01: number, drifting: boolean): void {
    if (!this.ctx) return;
    if (driving && !this.engineLow) {
      this.engineLow = this.makeLoop('engineLow', 0);
      this.engineHigh = this.makeLoop('engineHigh', 0);
    } else if (!driving && this.engineLow) {
      try { this.engineLow.src.stop(); } catch { /* noop */ }
      try { this.engineHigh?.src.stop(); } catch { /* noop */ }
      this.engineLow = this.engineHigh = null;
    }
    if (driving && this.engineLow && this.engineHigh) {
      const t = this.ctx.currentTime;
      const low = Math.max(0.5 - speed01, 0) * 0.5;
      const high = Math.min(speed01 * 1.4, 1) * 0.42;
      this.engineLow.gain.gain.setTargetAtTime(low, t, 0.1);
      this.engineHigh.gain.gain.setTargetAtTime(high, t, 0.1);
      const rate = 0.8 + speed01 * 0.8;
      this.engineLow.src.playbackRate.setTargetAtTime(rate, t, 0.1);
      this.engineHigh.src.playbackRate.setTargetAtTime(rate, t, 0.1);
    }
    // 漂移声
    if (drifting && !this.driftNode) {
      this.driftNode = this.makeLoop('drift', 0.0);
      if (this.driftNode) this.driftNode.gain.gain.setTargetAtTime(0.5, this.ctx.currentTime, 0.05);
    } else if (!drifting && this.driftNode) {
      const d = this.driftNode;
      d.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      setTimeout(() => { try { d.src.stop(); } catch { /* noop */ } }, 300);
      this.driftNode = null;
    }
  }

  /** 警笛：dist01 = 最近警车距离 / 80 */
  siren(active: boolean, dist01: number): void {
    if (!this.ctx) return;
    if (active && !this.sirenNode) this.sirenNode = this.makeLoop('siren', 0);
    if (!active && this.sirenNode) {
      try { this.sirenNode.src.stop(); } catch { /* noop */ }
      this.sirenNode = null;
      return;
    }
    if (active && this.sirenNode) {
      const g = Math.max(0, 1 - dist01) * 0.4;
      this.sirenNode.gain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.15);
    }
  }
}
