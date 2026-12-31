// GLSL-шейдеры карты. Все позиции — в юнитах, проекция — сдвиг на камеру и масштаб.

const VHEAD = `
precision highp float;
uniform vec2 u_cam; uniform vec2 u_k;
vec4 proj(vec2 w){ return vec4((w - u_cam) * u_k, 0., 1.); }
`;

const FHEAD = `
precision highp float;
precision highp sampler2D;
out vec4 o;
uniform vec3 u_sun;      // x подсолнечной точки, sin и cos склонения
uniform float u_nightOn;
float night(vec2 w){
  float m = 3.14159265 * (1. - 2. * w.y / 1048576.);
  float sl = tanh(m), cl = 1. / cosh(m);
  float e = sl * u_sun.y + cl * u_sun.z * cos((w.x - u_sun.x) / 1048576. * 6.2831853);
  return (1. - smoothstep(-.16, .09, e)) * u_nightOn;
}
vec3 dusk(vec3 c, float n){
  float l = dot(c, vec3(.3, .59, .11));
  vec3 d = mix(vec3(l), c, .62) * vec3(.42, .50, .60);
  return mix(c, d, n);
}
`;

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec2 h22(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
`;

export const TERRAIN_VS = VHEAD + `
layout(location=0) in vec2 a_q;
uniform vec4 u_rect;             // x, y, ширина, высота
out vec2 v_w; out vec2 v_uv;
void main(){ v_uv = a_q; v_w = u_rect.xy + a_q * u_rect.zw; gl_Position = proj(v_w); }
`;

export const TERRAIN_FS = FHEAD + NOISE + `
in vec2 v_w; in vec2 v_uv;
uniform sampler2D u_tex, u_mask;
uniform vec4 u_maskRect;
uniform float u_zoom, u_alpha, u_texel;   // u_texel — размер текселя в uv
uniform vec2 u_org;                       // начало отсчёта шума (точность)
float forestOf(vec3 c){ return smoothstep(1.10, 1.21, c.g / max(c.r, .02)); }
void main(){
  float d = smoothstep(7.0, 8.6, u_zoom);
  vec2 q = v_w - u_org;
  vec2 uv = v_uv;
  vec3 c;
  if (d > 0. && u_texel > 0.) {
    // рвём билинейную размытость: выборка со смещением по шуму
    vec2 j = vec2(vn(q * .045), vn(q * .045 + 71.3)) - .5;
    vec2 j2 = vec2(vn(q * .13 + 9.1), vn(q * .13 + 33.7)) - .5;
    vec3 s = texture(u_tex, uv).rgb;
    c = texture(u_tex, uv + (j * 1.25 + j2 * .55) * u_texel * d).rgb;
    float f0 = forestOf(c);
    float n1 = vn(q * .07 + 4.), n2 = vn(q * .21 + 17.), n3 = vn(q * .62);
    float hi = smoothstep(8.6, 10.2, u_zoom);
    float e = f0 + (n1 - .5) * .42 + (n2 - .5) * .30 + (n3 - .5) * .24 * hi;
    float w = mix(.24, .07, hi);
    float f1 = smoothstep(.5 - w, .5 + w, e);
    float l = dot(s, vec3(.3, .59, .11));
    vec3 FO = vec3(.246, .322, .240), FI = vec3(.412, .425, .328);
    c += (f1 - f0) * (FO - FI) * .85 * d;
    // пашня: лоскуты полей южнее тайги, дальше — естественная пятнистость
    float lat = v_w.y;
    float crop = smoothstep(318000., 332000., lat) * (1. - f1);
    // направление полей постоянно внутри «хозяйства», границы хозяйств рваные
    vec2 hw = q + (vec2(vn(q * .009), vn(q * .009 + 40.)) - .5) * 170.;
    vec2 hc = floor(hw / 330.);
    float a = h21(hc) * 3.1416;
    mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
    vec2 g = R * (q - hc * 330.) / vec2(38., 25.);
    g.x += floor(g.y) * .37;
    vec2 gi = floor(g) + hc * 17., gf = fract(g);
    float fld = h21(gi) - .5, fld2 = h21(gi + 57.) - .5;
    float edge = min(min(gf.x, 1. - gf.x) * 38., min(gf.y, 1. - gf.y) * 25.);
    float fz = smoothstep(7.9, 9.2, u_zoom);
    vec3 par = c * (1. + fld * .19) + vec3(.028, .004, -.024) * fld2 * 1.5;
    par *= mix(1., .90, (1. - smoothstep(.4, 2.2, edge)) * hi);
    float rows = sin((g.x * (fld2 > 0. ? 38. : 0.) + g.y * (fld2 > 0. ? 0. : 25.)) * 3.1) * .5;
    par *= 1. + rows * .022 * smoothstep(9.8, 10.8, u_zoom);
    c = mix(c, par, crop * fz * .9);
    float nat = (1. - crop) * (1. - f1);
    c *= 1. + nat * ((n2 - .5) * .16 + (n3 - .5) * .12 * hi) * d;
    // кроны леса
    float can = vn(q * 1.15) * .6 + vn(q * 2.7) * .4;
    c *= 1. + f1 * ((n2 - .5) * .13 + (can - .5) * .34 * hi) * d;
    c *= 1. + (vn(q * .018 + 3.) - .5) * .07 * d;
  } else {
    c = texture(u_tex, uv).rgb;
  }
  vec2 mv = (v_w - u_maskRect.xy) / u_maskRect.zw;
  float m = texture(u_mask, mv).r;
  float g = dot(c, vec3(.3, .59, .11));
  float sea = smoothstep(1.18, 1.42, c.b / max(c.r, .02)) * step(c.r, .62);
  c = mix(mix(vec3(g), c, mix(.55, .95, sea)) * mix(.72, .93, sea), c, smoothstep(.15, .8, m));
  o = vec4(dusk(c, night(v_w)), u_alpha);
}
`;

export const WATER_VS = VHEAD + `
layout(location=0) in vec2 a_p;
out vec2 v_w;
void main(){ v_w = a_p; gl_Position = proj(a_p); }
`;

export const WATER_FS = FHEAD + NOISE + `
in vec2 v_w;
uniform sampler2D u_depth, u_mask;
uniform vec4 u_depthRect, u_maskRect;
uniform float u_zoom, u_alpha, u_time;
uniform vec2 u_org;
void main(){
  float t = texture(u_depth, (v_w - u_depthRect.xy) / u_depthRect.zw).r;
  vec3 c = mix(vec3(.196, .306, .369), vec3(.337, .486, .533), t);
  float z = smoothstep(7.2, 9.5, u_zoom);
  if (z > 0.) {
    vec2 q = v_w - u_org;
    float a = vn(q * vec2(.09, .16) + vec2(u_time * .35, u_time * .1));
    float b = vn(q * vec2(.31, .52) - vec2(u_time * .5, u_time * .22));
    c *= 1. + ((a - .5) * .09 + (b - .5) * .10) * z;
  }
  float m = texture(u_mask, (v_w - u_maskRect.xy) / u_maskRect.zw).r;
  c *= mix(.90, 1., m);
  o = vec4(dusk(c, night(v_w)), u_alpha);
}
`;

// Линии: толщина в пикселях, сглаживание и штрих в шейдере.
export const LINE_VS = VHEAD + `
layout(location=0) in vec2 a_p; layout(location=1) in vec2 a_n; layout(location=2) in vec2 a_s;   // a_s: сторона, длина
uniform vec2 u_px;     // размер пикселя в clip
uniform float u_w;     // ширина, px
out float v_s; out float v_d; out vec2 v_w;
void main(){
  float hw = u_w * .5 + 1.;
  vec4 c = proj(a_p);
  c.xy += vec2(a_n.x, -a_n.y) * hw * u_px;
  v_s = a_s.x * hw; v_d = a_s.y; v_w = a_p;
  gl_Position = c;
}
`;

export const LINE_FS = FHEAD + `
in float v_s; in float v_d; in vec2 v_w;
uniform vec4 u_col; uniform float u_w; uniform vec3 u_dash;   // период, доля, px на юнит
uniform float u_glow;
void main(){
  float a = 1. - smoothstep(u_w * .5 - .5, u_w * .5 + .6, abs(v_s));
  if (u_dash.x > 0.) {
    float k = fract(v_d * u_dash.z / u_dash.x) * u_dash.x, on = u_dash.x * u_dash.y;
    a *= smoothstep(-.5, .5, k) * (1. - smoothstep(on - .5, on + .5, k));
  }
  vec3 c = mix(u_col.rgb, dusk(u_col.rgb, night(v_w)), 1. - u_glow);
  o = vec4(c, a * u_col.a);
}
`;

export const FILL_FS = FHEAD + `
in vec2 v_w;
uniform vec4 u_col; uniform float u_hatch, u_scale;
void main(){
  float a = u_col.a;
  if (u_hatch > 0.) { float s = fract((gl_FragCoord.x + gl_FragCoord.y) / 11.); a *= mix(1., .4 + 1.05 * smoothstep(.44, .56, s) * (1. - smoothstep(.94, 1., s)), u_hatch); }
  o = vec4(u_col.rgb, a);
}
`;

// Застройка: серое пятно с кварталами.
export const URBAN_FS = FHEAD + NOISE + `
in vec2 v_w;
uniform float u_zoom, u_alpha; uniform vec2 u_org;
void main(){
  vec2 q = v_w - u_org;
  vec2 hc = floor((q + (vec2(vn(q * .02), vn(q * .02 + 9.)) - .5) * 70.) / 150.);
  float a = h21(hc) * 1.5708;
  vec2 g = mat2(cos(a), -sin(a), sin(a), cos(a)) * (q - hc * 150.);
  float z = smoothstep(8.2, 10., u_zoom);
  vec2 b = g / vec2(9., 7.); vec2 i = floor(b) + hc * 31., f = fract(b);
  float bl = h21(i);
  float st = 1. - smoothstep(.0, .16, min(min(f.x, 1. - f.x), min(f.y, 1. - f.y)));
  vec3 c = vec3(.50, .515, .49) * (1. + (vn(q * .05) - .5) * .28);
  c *= 1. + ((bl - .5) * .34 + st * .20) * z;
  c = mix(c, vec3(.33, .39, .30), step(.86, bl) * z * .7);
  c = dusk(c, night(v_w));
  float edge = smoothstep(.25, .7, vn(q * .055 + 3.) * .55 + .45);
  o = vec4(c, u_alpha * edge);
}
`;

// Ночные огни: складываются с картинкой, гаснут при отключении региона.
export const LIGHTS_FS = FHEAD + NOISE + `
in vec2 v_w; in vec2 v_uv;
uniform sampler2D u_tex, u_mask;
uniform vec4 u_maskRect;
uniform float u_zoom, u_alpha; uniform vec2 u_org;
void main(){
  float n = night(v_w);
  if (n < .01) discard;
  float l = texture(u_tex, v_uv).r;
  vec2 m = texture(u_mask, (v_w - u_maskRect.xy) / u_maskRect.zw).rg;
  l *= mix(.55, m.g, step(.3, m.r));
  float z = smoothstep(7.4, 9.4, u_zoom);
  if (z > 0.) {
    vec2 q = v_w - u_org;
    float s = vn(q * .22), t = h21(floor(q * .55));
    l *= mix(1., .35 + s * .7 + step(.72, t) * 1.1, z);
  }
  vec3 c = mix(vec3(1., .62, .26), vec3(1., .90, .68), smoothstep(.25, 1., l));
  o = vec4(c * l * n * u_alpha, 1.);
}
`;

// Готовый кадр карты: под мерцающий свет его незачем рисовать заново.
export const KEEP_FS = `
precision highp float; precision highp sampler2D;
in vec2 v_uv; uniform sampler2D u_tex; out vec4 o;
void main(){ o = vec4(texture(u_tex, v_uv).rgb, 1.); }
`;
// Пятно света от вспышки или пожара. Складывается с картой умножением, поэтому лес остаётся лесом, а поле полем.
export const FLASH_FS = FHEAD + `
in vec2 v_w; in vec2 v_uv; uniform vec4 u_col;
void main(){ vec2 p = v_uv * 2. - 1.; float q = dot(p, p); if (q >= 1.) discard; o = vec4(u_col.rgb * u_col.a * (1. - q) * (1. - q) / (1. + q * 9.) * mix(.24, 1., night(v_w)), 1.); }
`;

// Зоны обнаружения и поражения: конусы складываются по максимуму в отдельный буфер.
// Край листа: местность уходит в тёмный фон, за листом ничего не видно.
export const EDGE_FS = `
precision highp float;
in vec2 v_w; out vec4 o; uniform vec4 u_in, u_out;
void main(){ vec2 a = smoothstep(u_out.xy, u_in.xy, v_w), b = 1. - smoothstep(u_in.zw, u_out.zw, v_w); o = vec4(.055, .075, .078, 1. - a.x * a.y * b.x * b.y); }
`;

export const COVER_VS = VHEAD + `
layout(location=0) in vec2 a_p; layout(location=1) in float a_v; layout(location=2) in vec4 a_c;
out float v_v; out vec4 v_c;
void main(){ v_v = a_v; v_c = a_c; gl_Position = proj(a_p); }
`;
export const COVER_FS = `
precision highp float;
in float v_v; in vec4 v_c; out vec4 o;
void main(){ o = v_c * (v_v * .5 + .5); }   // край зоны = .5, за краем меньше, пустота = 0
`;
export const POST_VS = `
precision highp float;
layout(location=0) in vec2 a_q; out vec2 v_uv;
void main(){ v_uv = a_q; gl_Position = vec4(a_q * 2. - 1., 0., 1.); }
`;
export const POST_FS = `
precision highp float;
precision highp sampler2D;
in vec2 v_uv; out vec4 o;
uniform sampler2D u_tex; uniform vec3 u_c0, u_c1, u_c2, u_c3; uniform float u_cs, u_dpr;
void main(){
  vec2 t = 1. / vec2(textureSize(u_tex, 0));
  vec4 c0 = texture(u_tex, v_uv), xa = texture(u_tex, v_uv + vec2(t.x, 0.)), xb = texture(u_tex, v_uv - vec2(t.x, 0.)), ya = texture(u_tex, v_uv + vec2(0., t.y)), yb = texture(u_tex, v_uv - vec2(0., t.y));
  vec4 v = c0 * 2. - 1.;
  vec4 gx = min(abs(xa - c0), abs(c0 - xb)), gy = min(abs(ya - c0), abs(c0 - yb));
  vec4 w = sqrt(gx * gx + gy * gy) * 2. * u_cs * u_dpr + 1e-5;       // прирост на экранный пиксель
  vec4 d = v / w;                                                     // расстояние до края в пикселях
  vec4 in_ = smoothstep(vec4(-.9), vec4(.4), d) * step(-.12, v);
  vec4 ln = in_ * (1. - smoothstep(vec4(1.1), vec4(2.1), d));
  vec4 gl = in_ * exp(-max(d, 0.) / 24.);
  vec4 a = in_ * vec4(.065, .050, .070, .045) + ln * vec4(.42, .55, .55, .30) + gl * vec4(.075, .085, .10, .05);
  float h = step(.5, fract((gl_FragCoord.x - gl_FragCoord.y) / 13.));
  a.z += in_.z * h * .035;
  vec3 c = u_c0 * a.x + u_c1 * a.y + u_c2 * a.z + u_c3 * a.w;
  float s = a.x + a.y + a.z + a.w;
  o = vec4(c, clamp(s, 0., .8));      // премультиплицированный цвет
}
`;

// Погода и помехи.
export const CLOUD_VS = VHEAD + `
layout(location=0) in vec2 a_q;
uniform vec4 u_ell; uniform float u_rot;      // центр, полуоси
out vec2 v_q; out vec2 v_w;
void main(){
  v_q = (a_q * 2. - 1.) * 1.25;
  vec2 p = v_q * u_ell.zw; float s = sin(u_rot), c = cos(u_rot);
  v_w = u_ell.xy + vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  gl_Position = proj(v_w);
}
`;
export const CLOUD_FS = FHEAD + NOISE + `
in vec2 v_q; in vec2 v_w;
uniform float u_kind, u_pow, u_time, u_seed; uniform vec4 u_ell;
float fbm(vec2 p){ return vn(p) * .5 + vn(p * 2.1 + 7.) * .27 + vn(p * 4.3 + 19.) * .15 + vn(p * 8.7 + 41.) * .08; }
void main(){
  float r = length(v_q);
  if (u_kind < .5) {
    vec2 p = v_q * vec2(2.3, 1.8) + u_seed;
    vec2 w = vec2(fbm(p * 1.1 + u_time * .012), fbm(p * 1.1 + 31. - u_time * .010)) - .5;
    vec2 q = p * 1.7 + w * 1.9 + u_time * vec2(.016, .006);
    float n = fbm(q), m = fbm(q + vec2(.16, .20));
    float env = 1. - smoothstep(.10, 1.16, r);
    float d = smoothstep(.34, .72, n * .62 + env * .60), core = smoothstep(.64, 1.0, n * .55 + env * .68);
    // свет с северо-запада: верхушки светлые, грозовое ядро тёмно-синее
    float lit = clamp(.56 + (n - m) * 3.4, 0., 1.);
    vec3 c = mix(vec3(.36, .41, .46), vec3(.86, .89, .90), lit);
    c = mix(c, vec3(.17, .21, .30), core * .60);
    c = dusk(c, night(v_w) * .78);
    float t = floor(u_time * 2.5), f = h21(vec2(t, u_seed)), g = step(.90, f) * (1. - fract(u_time * 2.5));
    vec2 s = (h22(vec2(t * 1.7, u_seed + 3.)) - .5) * 1.1;
    c += vec3(.62, .72, .95) * g * core * smoothstep(.62, .0, length(v_q - s));
    o = vec4(c, d * (.50 + .26 * core) * u_pow);
  } else {
    float n = vn(v_q * 7. + u_time * .35) * .5 + .5;
    float e1 = 1. - smoothstep(.985, 1., r), e2 = 1. - smoothstep(.70, .71, r), e3 = 1. - smoothstep(.42, .43, r);
    float a = e1 * .17 + e2 * .15 + e3 * .15 * n;
    float ring = smoothstep(.02, 0., abs(r - fract(u_time * .12))) * .10 * e1;
    o = vec4(vec3(.13, .14, .24) + ring, (a + ring) * u_pow);
  }
}
`;
