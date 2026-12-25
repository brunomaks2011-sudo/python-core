/** How long to wait for a context that was lost, in ms. Browsers try again every second. */
const PATIENCE = 30000;

/**
 * The GPU can forget everything at any moment: its driver is updated or hangs, its process
 * crashes, a laptop changes to its other graphics card. The browser gives the context back
 * a moment later, empty. Pixi and Three send their data again, but pictures that were drawn
 * on the GPU, and most 2D canvases, are gone and have to be drawn again by their owners.
 *
 * To be made after the renderer: then its own listeners have run when `onChange` is called.
 */
export class ContextWatch {
  /** How often the context was lost and came back. */
  restarts = 0;
  private away = false;
  private waiting: Array<() => void> = [];

  constructor(
    private readonly gl: WebGLRenderingContext | WebGL2RenderingContext,
    private readonly onChange: (lost: boolean) => void,
  ) {
    gl.canvas.addEventListener('webglcontextlost', this.lose);
    gl.canvas.addEventListener('webglcontextrestored', this.restore);
  }

  /** Nothing can be drawn at the moment, and what was drawn last is not to be trusted. */
  get lost(): boolean {
    return this.away || this.gl.isContextLost();
  }

  /** Resolves when it is possible to draw. */
  back(): Promise<void> {
    if (!this.lost) return Promise.resolve();
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('The graphics driver stopped and did not start again. Restart the app or the browser.')), PATIENCE);
      this.waiting.push(() => {
        clearTimeout(timer);
        done();
      });
    });
  }

  private lose = (e: Event) => {
    // only then it is given back
    e.preventDefault();
    this.away = true;
    this.onChange(true);
  };

  private restore = () => {
    // Chromium shows such a canvas, but whoever reads it (another canvas, an encoder) gets
    // nothing until it had a different size
    const { canvas } = this.gl;
    canvas.width += 1;
    canvas.width -= 1;
    this.away = false;
    this.restarts++;
    this.onChange(false);
    for (const done of this.waiting.splice(0)) done();
  };

  destroy(): void {
    this.gl.canvas.removeEventListener('webglcontextlost', this.lose);
    this.gl.canvas.removeEventListener('webglcontextrestored', this.restore);
  }
}
