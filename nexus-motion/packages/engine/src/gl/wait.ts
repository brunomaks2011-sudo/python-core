const waiting: Array<() => void> = [];
let channel: MessageChannel | null = null;

/** Let other tasks run. Unlike `setTimeout` it is not slowed down while the tab is in the background. */
export function nextTask(): Promise<void> {
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
  }
  return new Promise((done) => {
    waiting.push(done);
    channel!.port2.postMessage(null);
  });
}

/**
 * Resolves when the GPU has carried out everything drawn so far. Reading a frame earlier
 * makes the whole window wait for the GPU, which shows as stutter with heavy scenes.
 */
export async function gpuDone(gl: WebGL2RenderingContext): Promise<void> {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return;
  gl.flush();
  const started = performance.now();
  for (;;) {
    const waited = performance.now() - started;
    if (gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED || gl.isContextLost() || waited > 30000) break;
    // most frames are ready at once; do not burn the CPU for the slow ones
    await (waited < 8 || document.hidden ? nextTask() : new Promise((r) => setTimeout(r, 2)));
  }
  gl.deleteSync(sync);
}
