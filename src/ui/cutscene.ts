/** 漫画过场：全屏图 + 底部字幕条 + 点击继续 */
export class Cutscene {
  private el = document.getElementById('cutscene')!;
  private img = document.getElementById('cutscene-img') as HTMLImageElement;
  private caption = document.getElementById('cutscene-caption')!;
  private resolveFn: (() => void) | null = null;

  constructor() {
    this.el.addEventListener('click', () => this.finish());
  }

  get active(): boolean {
    return !this.el.classList.contains('hidden');
  }

  show(url: string, captionText: string): Promise<void> {
    this.img.src = url;
    this.caption.textContent = captionText;
    this.el.classList.remove('hidden');
    return new Promise((res) => { this.resolveFn = res; });
  }

  /** E 键也可推进 */
  advance(): void {
    if (this.active) this.finish();
  }

  private finish(): void {
    this.el.classList.add('hidden');
    const r = this.resolveFn;
    this.resolveFn = null;
    r?.();
  }

  forceClose(): void {
    if (this.active) this.finish();
  }
}

/** Staff roll + 结局 */
export class StaffRoll {
  private el = document.getElementById('staffroll')!;
  private scroll = document.getElementById('staffroll-scroll')!;
  private endBtn = document.getElementById('staffroll-end') as HTMLButtonElement;

  show(): Promise<void> {
    this.el.classList.remove('hidden');
    this.scroll.style.animation = 'none';
    void this.scroll.offsetWidth; // 重启动画
    this.scroll.style.animation = '';
    this.endBtn.classList.add('hidden');
    window.setTimeout(() => this.endBtn.classList.remove('hidden'), 18500);
    return new Promise((res) => {
      this.endBtn.onclick = () => {
        this.el.classList.add('hidden');
        res();
      };
    });
  }
}
