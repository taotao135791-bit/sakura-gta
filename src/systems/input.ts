/** 键盘 + 鼠标输入（支持指针锁定自由视角） */
export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  mouseX = 0; // -1 .. 1（相对屏幕中心，未锁定时的备用视角）
  pointerLocked = false;
  private lookDX = 0;
  private lookDY = 0;
  private wheelDY = 0;

  constructor() {
    window.addEventListener('keydown', (e) => {
      // 阻止空格/方向键滚动页面
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement !== null;
    });
    window.addEventListener('mousemove', (e) => {
      if (this.pointerLocked) {
        this.lookDX += e.movementX;
        this.lookDY += e.movementY;
      } else {
        this.mouseX = Math.max(-1, Math.min(1, (e.clientX / window.innerWidth) * 2 - 1));
      }
    });
    window.addEventListener('wheel', (e) => {
      if (this.pointerLocked) this.wheelDY += e.deltaY;
    }, { passive: true });
  }

  requestPointerLock(el: HTMLElement): void {
    if (!this.pointerLocked) el.requestPointerLock();
  }

  /** 取走本帧的视角增量（未锁定时全为 0） */
  takeLook(): { dx: number; dy: number; wheel: number } {
    const r = { dx: this.lookDX, dy: this.lookDY, wheel: this.wheelDY };
    this.lookDX = 0; this.lookDY = 0; this.wheelDY = 0;
    return r;
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }
  /** 本帧是否刚按下（每帧结束调用 endFrame 清零） */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }
  endFrame(): void {
    this.pressed.clear();
  }

  /** 移动轴：x 右为正，y 前为正 */
  axes(): { x: number; y: number } {
    let x = 0, y = 0;
    if (this.isDown('KeyW') || this.isDown('ArrowUp')) y += 1;
    if (this.isDown('KeyS') || this.isDown('ArrowDown')) y -= 1;
    if (this.isDown('KeyA') || this.isDown('ArrowLeft')) x -= 1;
    if (this.isDown('KeyD') || this.isDown('ArrowRight')) x += 1;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return { x, y };
  }
}
