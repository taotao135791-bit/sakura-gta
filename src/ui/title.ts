/** 标题屏：加载进度 → 角色选择 → 点击开始（解锁 AudioContext 的手势） */
import { HEROES, heroDef } from '../systems/characters';

const STORE_KEY = 'sakura_hero';

export class TitleScreen {
  private el = document.getElementById('title-screen')!;
  private bar = document.getElementById('loading-bar')!;
  private text = document.getElementById('loading-text')!;
  private loadingWrap = document.getElementById('loading-wrap')!;
  private startBtn = document.getElementById('start-button') as HTMLButtonElement;
  private charSelect = document.getElementById('char-select')!;
  private charName = document.getElementById('char-name')!;
  private charDesc = document.getElementById('char-desc')!;
  private idx = 0;
  onHover: (() => void) | null = null;
  /** 切换角色时通知（3D 预览换装用） */
  onCharChange: ((key: string) => void) | null = null;

  constructor(titleUrl: string) {
    // CSS 中的相对 URL 会相对样式表解析，这里转成相对页面的绝对 URL
    const abs = new URL(titleUrl, window.location.href).href;
    this.el.style.setProperty('--title-bg', `url("${abs}")`);
    this.startBtn.addEventListener('mouseenter', () => this.onHover?.());

    // 角色选择（记忆上次选择）
    const saved = window.localStorage.getItem(STORE_KEY);
    this.idx = Math.max(0, HEROES.findIndex((h) => h.key === saved));
    this.renderChar();
    document.getElementById('char-prev')!.addEventListener('click', () => this.cycle(-1));
    document.getElementById('char-next')!.addEventListener('click', () => this.cycle(1));
  }

  private cycle(d: number): void {
    this.idx = (this.idx + d + HEROES.length) % HEROES.length;
    window.localStorage.setItem(STORE_KEY, HEROES[this.idx].key);
    this.renderChar();
    this.onHover?.();
  }

  private renderChar(): void {
    const h = heroDef(HEROES[this.idx].key);
    this.charName.textContent = h.label;
    this.charDesc.textContent = h.desc;
    this.onCharChange?.(HEROES[this.idx].key);
  }

  /** 当前选择的角色 key */
  get charKey(): string {
    return HEROES[this.idx].key;
  }

  setProgress(done: number, total: number): void {
    const p = total === 0 ? 0 : Math.round((done / total) * 100);
    this.bar.style.width = p + '%';
    this.text.textContent = `加载中… ${p}%（${done}/${total}）`;
    if (done >= total) {
      this.loadingWrap.classList.add('hidden');
      this.startBtn.classList.remove('hidden');
      this.charSelect.classList.remove('hidden');
    }
  }

  waitStart(): Promise<void> {
    return new Promise((res) => {
      this.startBtn.addEventListener('click', () => res(), { once: true });
    });
  }

  hide(): void {
    this.el.classList.add('hidden');
  }
  show(): void {
    this.el.classList.remove('hidden');
  }
}
