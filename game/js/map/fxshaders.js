// Шейдеры слоя эффектов. Выход — премультиплицированный: у огня альфа 0, поэтому он складывается с картой, а дым её закрывает.

export const PACK_VS = `
precision highp float;
layout(location=0) in vec2 q; out vec2 v;
void main(){ v = q; gl_Position = vec4(q * 2. - 1., 0., 1.); }
`;
/** Собирает три серых плоскости (непрозрачность, свет, жар) в один атлас. */
export const PACK_FS = `
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o; uniform sampler2D u_t;
void main(){
  vec2 p = vec2(v.x, v.y / 3.);
  o = vec4(texture(u_t, p + vec2(0., 1. / 3.)).r, texture(u_t, p + vec2(0., 2. / 3.)).r, 0., texture(u_t, p).r);
}
`;

const FIRE = `
// цвет пламени по накопленному жару: тёмно-красный, оранжевый, жёлтый, белый
vec3 fire(float e){ return 1. - exp(-e * vec3(3.0, 1.02, .26)); }
float h11(float p){ p = fract(p * .1031); p *= p + 33.33; return fract(p * (p + p)); }
`;

export const SPRITE_VS = `
precision highp float;
layout(location=0) in vec2 q;
layout(location=1) in vec4 a;     // центр, ширина, высота (px)
layout(location=2) in vec4 b;     // поворот, наклон ветром, книга, кадр
layout(location=3) in vec4 c;     // цвет дыма, непрозрачность
layout(location=4) in vec4 d;     // отсвет соседних огней, яркость жара
layout(location=5) in vec4 e;     // солнце и рассеянный свет в этой точке
uniform vec2 u_v; uniform vec4 u_B[8], u_C[8];
out vec2 v_q; out vec3 v_0, v_1; out float v_m; flat out int v_k; out vec4 v_c, v_d, v_e; flat out float v_f; out vec2 v_wh;
void main(){
  vec2 p = (q - .5) * a.zw; p.x += b.y * (.5 - q.y) * a.w;
  float s = sin(b.x), k = cos(b.x);
  p = a.xy + vec2(p.x * k - p.y * s, p.x * s + p.y * k);
  gl_Position = vec4(p.x / u_v.x * 2. - 1., 1. - p.y / u_v.y * 2., 0., 1.);
  v_q = q; v_c = c; v_d = d; v_e = e; v_k = int(b.z + .5); v_f = b.w; v_wh = a.zw;
  v_0 = v_1 = vec3(0.); v_m = 0.;
  if (v_k < 8) {
    vec4 B = u_B[v_k], C = u_C[v_k]; float n = C.z, f = C.w > .5 ? mod(b.w, n) : clamp(b.w, 0., n - 1.);
    float f0 = floor(f), f1 = C.w > .5 ? mod(f0 + 1., n) : min(f0 + 1., n - 1.);
    vec2 uv = (q * (C.xy - 2.) + 1.);
    v_0 = vec3((B.xy + vec2(mod(f0, B.z), floor(f0 / B.z)) * C.xy + uv) / 2048., B.w);
    v_1 = vec3((B.xy + vec2(mod(f1, B.z), floor(f1 / B.z)) * C.xy + uv) / 2048., B.w);
    v_m = f - f0;
  }
}
`;

export const SPRITE_FS = `
precision highp float; precision highp sampler2D; precision highp sampler2DArray;
in vec2 v_q; in vec3 v_0, v_1; in float v_m; flat in int v_k; in vec4 v_c, v_d, v_e; flat in float v_f; in vec2 v_wh;
uniform sampler2DArray u_a; uniform sampler2D u_n; uniform float u_t, u_g;   // u_g — серый кадр прицела
out vec4 o;` + FIRE + `
void main(){
  if (v_k < 8) {                                    // просчитанные кадры
    vec4 t = mix(texture(u_a, v_0), texture(u_a, v_1), v_m);
    float a = t.a * v_c.a, rel = t.r / max(t.a, .06), h = t.g * t.g * 4. * v_d.a;
    h = pow(h * (.34 + .92 * rel), 1.28) * (v_k == 4 ? 1.35 : 1.);   // рельеф клубов виден и в самом огне
    vec3 s = v_c.rgb * (v_e.rgb * t.r * 1.22 + (v_e.a * vec3(.88, .97, 1.06) + v_d.rgb) * t.a);
    o = vec4(s * v_c.a + fire(h) * min(1., v_c.a * 1.4), a); o.rgb = mix(o.rgb, vec3(dot(o.rgb, vec3(.40, .42, .18))), u_g);
    return;
  }
  vec2 p = v_q * 2. - 1.; float r2 = dot(p, p);
  if (v_k == 20) {                                  // свечение
    float g = exp(-r2 * 5.5) - .004; if (g <= 0.) discard; o = vec4(v_c.rgb * g * v_c.a, 0.);
  } else if (v_k == 21) {                           // факел двигателя: q.y = 0 у сопла
    float y = v_q.y, x = abs(p.x), n = texture(u_n, vec2(v_q.x * .35 + v_f, y * .55 - u_t * 2.6 + v_f)).r;
    float w = mix(.30, .86, smoothstep(0., .35, y)) * (1. - y * .62);
    float g = exp(-pow(x / max(w, .02), 2.) * 2.6) * smoothstep(0., .03, y) * pow(1. - y, 1.35 + n * 1.2);
    float core = exp(-pow(x / .20, 2.) * 2.) * exp(-y * 5.) * (1. - y);
    o = vec4(fire((g * (1.1 + n * 1.5) + core * 5.) * v_d.a) * v_c.a, 0.);
  } else if (v_k == 22) {                           // тело ракеты: нос вверх
    vec2 u = p * v_wh * .5; float L = v_wh.y * .5, R = v_wh.x * .17, y = u.y / L;
    float w = R * smoothstep(-1., -.66, y) * step(y, .94), d = abs(u.x) - w;
    float fin = step(.60, y) * step(y, .92) * step(abs(u.x), R + (y - .60) * v_wh.x * 1.05);
    float a = max(1. - smoothstep(-.4, .5, d), fin * .95) * step(-1., y); if (a < .02) discard;
    float sh = .62 + .38 * clamp(-u.x / max(w, .5), -1., 1.);
    o = vec4(v_c.rgb * (v_e.rgb * sh + v_e.a + v_d.rgb), 1.) * a * v_c.a;
  } else if (v_k == 23) {                           // трассер, искра: светлая голова вверху
    float g = exp(-p.x * p.x * 5.) * smoothstep(1., .72, v_q.y + .0) * smoothstep(0., .05, v_q.y) * mix(1., .0, v_q.y);
    o = vec4(fire(g * v_d.a * 3.) * v_c.rgb * v_c.a, 0.);
  } else if (v_k == 24) {                           // ударная волна
    float r = sqrt(r2), g = smoothstep(.72, .93, r) * (1. - smoothstep(.93, 1., r));
    o = vec4(v_c.rgb * g * v_c.a * .6, g * v_c.a * .22);
  } else if (v_k == 25) {                           // вспышка: рваное белое ядро
    float an = atan(p.y, p.x), r = sqrt(r2), sp = .55 + .45 * texture(u_n, vec2(an * .32 + v_f, v_f * .7)).r + .25 * pow(texture(u_n, vec2(an * 1.1 + v_f, .3)).g, 3.);
    float g = exp(-pow(r / (sp * .42), 2.) * 1.6); o = vec4(fire(g * 9. * v_d.a) * v_c.a, 0.);
  } else {                                          // гарь на земле
    float n = texture(u_n, v_q * .9 + v_f).r * .6 + texture(u_n, v_q * 2.3 + v_f).g * .4, r = sqrt(r2);
    float a = smoothstep(1., .25, r + (n - .5) * 1.1) * (.55 + .45 * smoothstep(.55, .1, r)); o = vec4(v_c.rgb * v_e.a * a, a) * v_c.a;
  }
  o.rgb = mix(o.rgb, vec3(dot(o.rgb, vec3(.40, .42, .18))), u_g);
}
`;

// Дымный след: лента по точкам полёта, рваная по краям и редеющая со временем.
export const RIB_VS = `
precision highp float;
layout(location=0) in vec4 a;     // x, y (px), поперёк −1..1, вдоль
layout(location=1) in vec4 b;     // нормаль, возраст 0..1, жар
layout(location=2) in vec4 c;     // цвет, непрозрачность
layout(location=3) in vec4 d;     // солнце, рассеянный свет
layout(location=4) in vec4 e;     // отсвет, зерно
uniform vec2 u_v; out vec4 v_a, v_b, v_c, v_d, v_e;
void main(){ gl_Position = vec4(a.x / u_v.x * 2. - 1., 1. - a.y / u_v.y * 2., 0., 1.); v_a = a; v_b = b; v_c = c; v_d = d; v_e = e; }
`;
export const RIB_FS = `
precision highp float; precision highp sampler2D;
in vec4 v_a, v_b, v_c, v_d, v_e; uniform sampler2D u_n; uniform float u_g; out vec4 o;` + FIRE + `
void main(){
  float v = v_a.z, u = v_a.w, s = v_e.w, age = v_b.z;
  vec2 n1 = texture(u_n, vec2(u * .42 + s, v * .20 + s * 1.7)).rg, n2 = texture(u_n, vec2(u * 1.15 - s, v * .52 + s * .6)).rg;
  float n = n1.r * .62 + n2.g * .38, r = abs(v + (n1.g - .5) * .5 * (.4 + age));
  float body = 1. - smoothstep(.30, .96, r + (n - .5) * .85);
  float cut = smoothstep(age * 1.25 - .34, age * 1.25 + .20, n + .20 - r * .22);
  float a = body * cut * v_c.a; if (a < .003 && v_b.w < .01) discard;
  // объёмность: сторона к солнцу светлее, другая темнее
  float l = clamp(.60 + .46 * dot(v_b.xy * v, vec2(-.72, -.69)) + (n2.r - n1.r) * .75, .12, 1.15);
  vec3 col = v_c.rgb * (v_d.rgb * l * 1.12 + v_d.a * vec3(.88, .97, 1.06) + v_e.rgb);
  float h = v_b.w * exp(-v * v * 3.2);
  o = vec4(col * a + fire(h * (.6 + n)) * step(.001, v_b.w), a); o.rgb = mix(o.rgb, vec3(dot(o.rgb, vec3(.40, .42, .18))), u_g);
}
`;
