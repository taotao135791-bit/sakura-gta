/** HUD：星星 / 金额 / 速度表 / 任务横幅 / 情境提示 / 任务完成卡 / 被捕 */
export class Hud {
  private root = document.getElementById('hud')!;
  private starsEl = document.getElementById('stars')!;
  private starEls = Array.from(this.starsEl.querySelectorAll<HTMLSpanElement>('.star'));
  private moneyEl = document.getElementById('money')!;
  private speedoEl = document.getElementById('speedo')!;
  private speedNum = document.getElementById('speed-num')!;
  private bannerEl = document.getElementById('mission-banner')!;
  private timerEl = document.getElementById('mission-timer')!;
  private promptEl = document.getElementById('prompt')!;
  private mcEl = document.getElementById('mission-complete')!;
  private bustedEl = document.getElementById('busted')!;
  private muteTag = document.getElementById('mute-tag')!;
  private money = 0;
  private mcTimer: number | null = null;

  show(): void { this.root.classList.remove('hidden'); }
  hide(): void { this.root.classList.add('hidden'); }

  setStars(n: number, escaping: boolean): void {
    for (const s of this.starEls) {
      s.classList.toggle('on', Number(s.dataset.i) <= n);
    }
    this.starsEl.classList.toggle('escaping', escaping && n > 0);
  }

  addMoney(n: number): void {
    this.money += n;
    this.moneyEl.textContent = '¥' + this.money.toLocaleString();
  }

  setSpeed(kmh: number | null, reversing = false): void {
    if (kmh === null) this.speedoEl.classList.add('hidden');
    else {
      this.speedoEl.classList.remove('hidden');
      this.speedNum.textContent = (reversing ? 'R ' : '') + String(Math.round(kmh));
    }
  }

  setBanner(text: string | null): void {
    if (text === null) this.bannerEl.classList.add('hidden');
    else {
      this.bannerEl.classList.remove('hidden');
      this.bannerEl.textContent = text;
    }
  }

  /** 计时器（秒）。null 隐藏 */
  setTimer(sec: number | null, danger = false): void {
    if (sec === null) { this.timerEl.classList.add('hidden'); return; }
    this.timerEl.classList.remove('hidden');
    const s = Math.max(0, Math.ceil(sec));
    this.timerEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    this.timerEl.classList.toggle('danger', danger);
  }

  setPrompt(text: string | null): void {
    if (text === null) this.promptEl.classList.add('hidden');
    else {
      this.promptEl.classList.remove('hidden');
      this.promptEl.textContent = text;
    }
  }

  setMuted(m: boolean): void {
    this.muteTag.classList.toggle('hidden', !m);
  }

  missionComplete(bonus: number): void {
    document.getElementById('mc-bonus')!.textContent = `+¥${bonus.toLocaleString()}`;
    this.mcEl.classList.remove('hidden');
    if (this.mcTimer !== null) window.clearTimeout(this.mcTimer);
    this.mcTimer = window.setTimeout(() => this.mcEl.classList.add('hidden'), 1800);
  }

  showBusted(text = '逮 捕'): void {
    document.getElementById('busted-text')!.textContent = text;
    this.bustedEl.classList.remove('hidden');
  }
  hideBusted(): void { this.bustedEl.classList.add('hidden'); }
}
