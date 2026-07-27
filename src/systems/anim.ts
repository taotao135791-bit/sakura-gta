import * as THREE from 'three';

/** 角色动画状态机：crossfade 切换。alias 把游戏通用名映射到各模型的真实剪辑名 */
export class AnimSet {
  readonly mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private currentName = '';

  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[], private alias: Record<string, string> = {}) {
    this.mixer = new THREE.AnimationMixer(root);
    for (const c of clips) this.actions.set(c.name, this.mixer.clipAction(c));
  }

  has(name: string): boolean {
    return this.actions.has(this.alias[name] ?? name);
  }

  /** crossfade 播放（默认循环）。once=true 时单次并 clamp */
  play(name: string, fade = 0.25, opts: { once?: boolean; timeScale?: number } = {}): void {
    if (this.currentName === name && !opts.once) return;
    const next = this.actions.get(this.alias[name] ?? name);
    if (!next) return;
    next.reset();
    next.setEffectiveTimeScale(opts.timeScale ?? 1);
    next.setEffectiveWeight(1);
    if (opts.once) {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    } else {
      next.setLoop(THREE.LoopRepeat, Infinity);
    }
    if (this.current && this.current !== next) {
      next.crossFadeFrom(this.current, fade, false);
    }
    next.play();
    this.current = next;
    this.currentName = name;
  }

  get playing(): string {
    return this.currentName;
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }
}
