// title: Product spin
// about: A little 3D camera turns once around itself next to its name
const { name, claim, background, ink, body, band } = controls({
  name: "Pocket One",
  claim: "A small camera for big light",
  background: "#F6C6A8",
  ink: { value: "#3A1F1A", label: "Text color" },
  body: { value: "#FFF6E8", label: "Camera body" },
  band: { value: "#E4572E", label: "Camera band" },
});

scene.setDuration(8);
scene.background(background);

const { width: W, height: H } = scene;
const u = Math.min(W, H) / 1080;
const wide = W > H;
// the product stands beside the text, or above it in portrait
const px = wide ? W * 0.68 : W * 0.5;
const py = wide ? H * 0.5 : H * 0.38;
const view = wide ? H : W * 1.05;

const disc = scene.create("circle", { name: "Disc", x: px, y: py, radius: view * 0.37, color: mixColor(background, "#FFFFFF", 0.5) });
disc.animate({ scale: 1, from: { scale: 0 }, delay: 0, duration: 1.1, easing: "easeOutExpo" });
const shadow = scene.create("ellipse", { name: "Shadow", x: px, y: py + view * 0.29, width: view * 0.42, height: view * 0.05, color: "#8A3B22", opacity: 0.35 });
shadow.effect("blur", { amount: 26 * u });
shadow.animate({ scale: 1, from: { scale: 0 }, delay: 0.4, duration: 1, easing: "easeOutCubic" });

const studio = scene.create("scene3d", { name: "Studio", x: px, y: py, width: view, height: view, cameraPosition: [0, 0.9, 9], cameraTarget: [0, 0, 0], fov: 30, environment: "studio", ambientIntensity: 0.9, toneMapping: "neutral" });
studio.object("directionalLight", { name: "Key light", position: [3, 5, 6], intensity: 2.2 });

// everything hangs on one group, so the camera turns as a whole
const camera = studio.object("group", { name: "Camera" });
const part = (kind, label, props) => studio.object(kind, { name: label, parent: camera, roughness: 0.5, metalness: 0, ...props });
part("box", "Body", { size: [2.9, 1.75, 0.95], bevel: 0.18, color: body });
part("box", "Band", { size: [2.94, 0.78, 0.99], bevel: 0.1, position: [0, -0.1, 0], color: band, roughness: 0.8 });
part("box", "Viewfinder", { size: [0.95, 0.36, 0.7], bevel: 0.12, position: [0, 0.98, 0], color: body });
part("cylinder", "Shutter", { radiusTop: 0.17, radiusBottom: 0.17, height: 0.2, position: [0.98, 0.94, 0], color: "#2B2B2E", metalness: 0.6, roughness: 0.3 });
part("cylinder", "Dial", { radiusTop: 0.26, radiusBottom: 0.26, height: 0.14, position: [-0.98, 0.92, 0], color: "#C9C2B6", metalness: 0.8, roughness: 0.3 });
part("cylinder", "Lens", { radiusTop: 0.66, radiusBottom: 0.72, height: 0.62, position: [0, -0.08, 0.72], rotation: [90, 0, 0], color: "#242428", roughness: 0.35 });
part("torus", "Lens ring", { radius: 0.62, tube: 0.06, position: [0, -0.08, 1.03], color: "#D9D3C8", metalness: 0.9, roughness: 0.25 });
part("sphere", "Glass", { radius: 0.5, position: [0, -0.08, 0.86], scale: [1, 1, 0.42], color: "#16324F", metalness: 0.3, roughness: 0.05 });
part("sphere", "Reflection", { radius: 0.09, position: [-0.17, 0.12, 1.05], scale: [1, 1, 0.3], color: "#FFFFFF", material: "basic", opacity: 0.85 });
part("box", "Flash", { size: [0.42, 0.24, 0.08], bevel: 0.03, position: [1.02, 0.52, 0.48], color: "#F4F7FF", emissive: "#FFFFFF", emissiveIntensity: 0.4 });

camera.animate({ scale: [1, 1, 1], from: { scale: [0, 0, 0] }, delay: 0.25, duration: 1.1, easing: "springGentle" });
camera.animate({ rotation: [8, 332, 0], from: { rotation: [8, -90, 0] }, delay: 0.25, duration: 4.2, easing: "easeInOutCubic" });
camera.animate({ rotation: [8, 392, 0], delay: 4.45, duration: 3.55, easing: "easeInOutSine" });
camera.expression("position", "[0, Math.sin(time * 1.6) * 0.06, 0]");

const tx = wide ? W * 0.08 : W / 2;
const align = wide ? "left" : "center";
const room = wide ? W * 0.36 : W * 0.86;
const ty = wide ? H * 0.46 : H * 0.74;
const heading = scene.create("text", {
  name: "Name", text: name, font: "Syne", fontWeight: 800, fontSize: 124 * u, align, fitWidth: room, color: ink,
  x: tx, y: ty, revealStyle: "rise", revealClip: true, reveal: 0,
});
heading.animate({ reveal: 1, delay: 0.8, duration: 1.1, easing: "linear" });
const line = scene.create("text", {
  name: "Claim", text: claim, fontWeight: 500, fontSize: 44 * u, align, fitWidth: room, color: ink, opacity: 0.8,
  x: tx, y: ty + 104 * u, revealStyle: "rise", revealMode: "words", revealAmount: 0.6, reveal: 0,
});
line.animate({ reveal: 1, delay: 1.4, duration: 1.1, easing: "linear" });
