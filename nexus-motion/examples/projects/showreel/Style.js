// Colors and helpers that all scenes of the film share.
// Change a color here, and every scene follows.
export const ink = "#0C0B14";
export const paper = "#F6F1E7";
export const violet = "#6C4DFF";
export const coral = "#FF5A45";
export const lime = "#D8FF45";
export const sky = "#45D4FF";

/** Seconds from beat to beat. */
export const BEAT = 0.5;

/**
 * The color behind a scene. The background of a composition is for working on it alone: put
 * into another one, it is as clear as glass. So each scene gets a layer in that color.
 */
export function ground(color) {
  scene.background(color);
  return scene.create("solid", { name: "Ground", color });
}

/**
 * The music, from the moment on when this scene is shown in the film. So a scene has its
 * sound when it is opened alone, and its times fit.
 */
export function playMusic(from) {
  const layer = scene.create("audio", { name: "Music", asset: "music.mp3", startTime: -from, start: 0, end: scene.duration });
  return audio(layer);
}
