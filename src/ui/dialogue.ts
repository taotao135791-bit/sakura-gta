export interface DialogueLine {
  name: string;      // 说话人
  color: string;     // 名字标签色
  portrait: string;  // 立绘 URL（空串隐藏）
  text: string;
}

/** 视觉小说式对话：打字机 30ms/字，E/点击推进 */
export class Dialogue {
  private el = document.getElementById('dialogue')!;
  private portrait = document.getElementById('dlg-portrait') as HTMLImageElement;
  private nameEl = document.getElementById('dlg-name')!;
  private textEl = document.getElementById('dlg-text')!;
  private lines: DialogueLine[] = [];
  private idx = 0;
  private charI = 0;
  private typeTimer: number | null = null;
  private resolveFn: (() => void) | null = null;
  private onAdvance: (() => void) | null = null;

  constructor() {
    this.el.addEventListener('click', () => this.advance());
  }

  get active(): boolean {
    return !this.el.classList.contains('hidden');
  }

  /** 播放一串台词，全部播完 resolve */
  show(lines: DialogueLine[], onAdvance?: () => void): Promise<void> {
    this.lines = lines;
    this.idx = 0;
    this.onAdvance = onAdvance ?? null;
    this.el.classList.remove('hidden');
    this.startLine();
    return new Promise((res) => { this.resolveFn = res; });
  }

  private startLine(): void {
    const l = this.lines[this.idx];
    this.nameEl.textContent = l.name;
    this.nameEl.style.background = l.color;
    if (l.portrait) {
      this.portrait.src = l.portrait;
      this.portrait.style.visibility = 'visible';
    } else {
      this.portrait.style.visibility = 'hidden';
    }
    this.textEl.textContent = '';
    this.charI = 0;
    if (this.typeTimer !== null) window.clearInterval(this.typeTimer);
    this.typeTimer = window.setInterval(() => {
      this.charI++;
      this.textEl.textContent = l.text.slice(0, this.charI);
      if (this.charI >= l.text.length && this.typeTimer !== null) {
        window.clearInterval(this.typeTimer);
        this.typeTimer = null;
      }
    }, 30);
  }

  /** E 键/点击：打字中→补全；否则→下一句 */
  advance(): void {
    if (!this.active) return;
    const l = this.lines[this.idx];
    if (this.typeTimer !== null) {
      window.clearInterval(this.typeTimer);
      this.typeTimer = null;
      this.textEl.textContent = l.text;
      return;
    }
    this.idx++;
    this.onAdvance?.();
    if (this.idx >= this.lines.length) {
      this.el.classList.add('hidden');
      const r = this.resolveFn;
      this.resolveFn = null;
      r?.();
    } else {
      this.startLine();
    }
  }

  /** 强制关闭（任务重开等） */
  forceClose(): void {
    if (this.typeTimer !== null) { window.clearInterval(this.typeTimer); this.typeTimer = null; }
    if (this.active) {
      this.el.classList.add('hidden');
      const r = this.resolveFn;
      this.resolveFn = null;
      r?.();
    }
  }
}
