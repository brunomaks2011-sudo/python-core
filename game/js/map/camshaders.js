// Шейдеры окна наблюдения: место пуска с небом и дымом, снимки ракет и целей, картинка оптического прицела.
// Всё считается в линейном свете и только в конце переводится в экранный.

export const CAM_VS = `
precision highp float;
layout(location=0) in vec2 q; out vec2 v;
void main(){ v = q; gl_Position = vec4(q * 2. - 1., 0., 1.); }
`;

const LIB = `
float fbm(vec2 p){ return texture(u_n, p).r * .56 + texture(u_n, p * 2.17 + .31).g * .28 + texture(u_n, p * 5.3 + .7).g * .16; }
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;

/** Место пуска. S — координаты кадра на неподвижной сцене: x вправо, y вверх, единица — кадр при исходном положении камеры. */
export const CAM_FS = `
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o;
uniform sampler2D u_l, u_m, u_n;
uniform vec4 u_c;                 // центр камеры, 1/увеличение, соотношение сторон
uniform vec4 u_d;                 // день, сумерки, ночь, время
uniform vec4 u_y;                 // сдвиг ближних облаков, их плотность, экспозиция
uniform vec4 u_q, u_r;            // сцена → кадр дыма: q = u_q.xy + (S - u_q.zw) * [u_r.x u_r.z; u_r.y u_r.w]
uniform vec4 u_f;                 // кадр, доля следующего, непрозрачность дыма, верхний край следа
uniform vec4 u_g;                 // вспышка: место на сцене, сила света на земле, свет в небе
uniform vec2 u_k;                 // доля дыма перед машиной внизу и у среза
uniform vec3 u_s;                 // есть ли сцена, высота среза, высота земли
uniform vec2 u_w;                 // небо отстаёт от камеры: купол не бесконечен
` + LIB + `
const vec3 HOT = vec3(1., .50, .19); const float WIDE = 1.9;   // снимок шире кадра, как в tools/models/render.py
vec3 sky(vec2 S, out float cov){
  float h = clamp((S.y - .24) / 2.7, 0., 1.), a = pow(h, .62), e = max(S.y - .22, .015);
  vec3 day = mix(vec3(.47, .56, .61), vec3(.085, .175, .315), a), dusk = mix(mix(vec3(.62, .27, .115), vec3(.17, .155, .20), smoothstep(0., .22, h)), vec3(.022, .036, .078), smoothstep(.12, .85, h)), nt = mix(vec3(.0125, .0185, .0290), vec3(.0024, .0038, .0072), a);
  vec3 c = day * u_d.x + dusk * u_d.y + nt * u_d.z;
  // облака лежат слоем: у горизонта сжаты, над головой крупные
  vec2 p = vec2((S.x - .5) * u_c.w, 1.) / (e + .20) * .115 + vec2(u_d.w * .0011, u_d.w * .0004);
  float n = fbm(p), m = fbm(p + vec2(.012, -.016)), k = smoothstep(.50, .74, n) * smoothstep(.0, .22, e), l = clamp(.52 + (n - m) * 5.5, 0., 1.);
  cov = k; vec3 cl = mix(vec3(.30, .34, .38), vec3(.80, .79, .75), l) * u_d.x + mix(vec3(.10, .07, .085), vec3(.72, .30, .14), l * (1. - h * .8)) * u_d.y + mix(vec3(.0060, .0084, .0130), vec3(.017, .023, .033), l) * u_d.z;
  c = mix(c, cl, k * .86);
  // звёзды
  vec2 g = S * vec2(u_c.w, 1.) * 46., f = floor(g); float r = h12(f), q = length(fract(g) - .5 - (vec2(h12(f + 7.), h12(f + 19.)) - .5) * .6);
  c += vec3(.75, .82, 1.) * smoothstep(.10, .0, q) * step(.955, r) * (r - .955) * 9. * u_d.z * (1. - k) * smoothstep(.03, .5, h);
  return c;
}
vec4 cell(float f, vec2 q, float row){ vec2 uv = (vec2(mod(f, 10.), floor(f / 10.)) + clamp(vec2(q.x, 1. - q.y), .004, .996)) / vec2(10., 12.); uv.y += row / 3.; return texture(u_m, uv); }
vec3 frame(float f, vec2 q){ return vec3(cell(f, q, 0.).r, cell(f, q, 1.).r, cell(f, q, 2.).r); }
void main(){
  vec2 S = u_c.xy + (v - .5) * u_c.z; float cov;
  vec3 c = sky(S + u_w, cov), sun = vec3(1.02, .985, .93) * u_d.x + vec3(.62, .36, .22) * u_d.y + vec3(.020, .028, .042) * u_d.z;
  vec2 A = vec2(u_c.w, 1.);
  { float d = length((S - u_g.xy) * A); c += HOT * u_g.w * (.010 + .10 * cov) / (1. + d * d * 9.); }          // отсвет в облаках
  float mask = 0.;
  if (u_s.x > .5 && S.y < 1.) {
    vec2 u = vec2(clamp((S.x - .5) / WIDE + .5, .001, .999), (1. - clamp(S.y, .002, .998)) * .5);
    vec4 a = texture(u_l, u), b = texture(u_l, u + vec2(0., .5)); mask = b.a;
    vec3 p = pow(a.rgb, vec3(2.2)), day = p * (vec3(1.02, .99, .94) * u_d.x + vec3(.52, .33, .26) * u_d.y) + p * vec3(.030, .043, .066) * u_d.z;
    float L = pow(b.r, 1.5); vec3 fl = (p * 1.7 + .018) * HOT * L * u_g.z;
    c = mix(c, day + fl, a.a);
  }
  if (u_f.z > .001) {
    vec2 D = S - u_q.zw, q = u_q.xy + vec2(D.x * u_r.x + D.y * u_r.z, D.x * u_r.y + D.y * u_r.w);
    if (q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) {
      vec3 t = mix(frame(u_f.x, q), frame(min(u_f.x + 1., 39.), q), u_f.y);
      vec2 w = q * vec2(2.7, 2.7) - vec2(0., u_d.w * .05); float n = texture(u_n, w).g * .55 + texture(u_n, w * 2.4 + .4).g * .45 - .5;
      float a = t.r, l = t.g * 1.35, E = t.b * t.b * 7., edge = u_f.w > 1. ? 1. : 1. - smoothstep(u_f.w - .16, u_f.w, q.y);
      a = clamp(a + n * 1.1 * a * (1. - a) * 1.6, 0., 1.) * edge; l *= (1. + n * .55) * edge; E *= (1. + n * .5) * edge;
      float front = mix(u_k.x, u_k.y, smoothstep(u_s.z, u_s.y, S.y)), hide = 1. - mask * (1. - front); a *= u_f.z * hide; l *= u_f.z * hide; E *= hide;
      vec3 s = vec3(.90, .89, .86) * l * sun + vec3(.90, .89, .86) * t.r * u_f.z * hide * edge * HOT * .05 * u_g.z * (1. - u_d.x * .6);
      vec3 fire = 1. - exp(-HOT * E * 1.55);
      c = c * (1. - a) + s + fire * mix(1.15, .72, u_d.x);
    }
  }
  if (u_y.z > .001) {                                 // ближние облака проносятся мимо
    vec2 p = v * vec2(u_c.w, 1.) * .23 + u_y.xy; float n = fbm(p), k = smoothstep(.46, .82, n) * u_y.z;
    c = mix(c, vec3(.62, .66, .69) * u_d.x + vec3(.40, .22, .16) * u_d.y + vec3(.010, .014, .021) * u_d.z + HOT * .05 * u_g.w * u_d.z, k);
  }
  c *= u_y.w; c = min(c, .62) + (1. - exp(-max(c - .62, 0.) * 2.2)) * .38; c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  vec2 z = v - .5; c *= 1. - dot(z, z) * .42; c += (h12(gl_FragCoord.xy + fract(u_d.w) * 91.) - .5) * mix(.018, .040, u_d.z);
  o = vec4(c, 1.);
}
`;

/** Прямоугольник со снимком: ракета или цель. */
export const PIC_VS = `
precision highp float;
layout(location=0) in vec2 q; uniform vec4 u_r; uniform vec2 u_a, u_v; uniform vec4 u_t; out vec2 v_u, v_p, v_q;
void main(){ vec2 p = (q - .5) * u_r.zw; p = u_r.xy + vec2(p.x * u_a.y - p.y * u_a.x, p.x * u_a.x + p.y * u_a.y); v_p = p; v_q = q; v_u = u_t.xy + q * u_t.zw; gl_Position = vec4(p.x / u_v.x * 2. - 1., 1. - p.y / u_v.y * 2., 0., 1.); }
`;
export const PIC_FS = `
precision highp float; precision highp sampler2D;
in vec2 v_u, v_p, v_q; out vec4 o;
uniform sampler2D u_i; uniform vec4 u_m;   // цвет света, непрозрачность
uniform vec3 u_k; uniform vec2 u_v;          // плоскость среза: нормаль и сдвиг; размер окна
uniform vec4 u_h;                           // горячее пятно: место, размер, сила
uniform vec4 u_e;                           // режим (0 обычный, 1 прицел), яркость фона цели, размах, отсвет факела
void main(){
  float j = u_e.x > .5 ? (sin(v_q.y * 47.) * .5 + sin(v_q.y * 131. + 2.) * .3) * u_v.y * .014 : 0.;   // рваный край излома
  if (dot(v_p, u_k.xy) + j < u_k.z) discard;
  vec4 t = texture(u_i, v_u); vec2 d = (v_q - u_h.xy) * vec2(1.777, 1.);
  if (u_e.x < .5) { o = vec4(t.rgb * (u_m.rgb + vec3(1., .56, .26) * u_e.w * exp(-v_q.x * 3.4)), 1.) * t.a * u_m.a; return; }
  float g = u_e.y + t.r * u_e.z, h = exp(-dot(d, d) / (u_h.z * u_h.z)) * u_h.w; g = mix(g, 1., clamp(h, 0., 1.));
  o = vec4(vec3(g) * u_m.rgb, 1.) * t.a * u_m.a + vec4(vec3(h * .55) * (1. - t.a), 0.) * u_m.a;
}
`;

/** Небо в прицеле: слоистые облака и зерно матрицы. */
export const EYE_FS = `
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o; uniform sampler2D u_n; uniform vec4 u_c, u_d; uniform vec4 u_y;
` + LIB + `
void main(){
  vec2 p = (v - .5) * vec2(u_c.w, 1.) * u_c.z + u_c.xy; float n = fbm(p * vec2(.16, .30)), m = fbm(p * vec2(.42, .75) + .37), k = smoothstep(.36, .82, n * .7 + m * .3);
  float g = mix(.115, .335, k) + (v.y - .5) * -.05; g += u_y.x;
  vec2 z = v - .5; g *= 1. - dot(z, z) * .75;
  float r = h12(gl_FragCoord.xy + fract(u_d.w * 7.31) * 173.), s = h12(vec2(floor(gl_FragCoord.y * .5), floor(u_d.w * 24.))); g += (r - .5) * .046 + (s - .5) * .010;
  o = vec4(vec3(g) * vec3(.96, 1., .97), 1.);
}
`;
/** Последний слой прицела: зерно поверх цели, засветка от взрыва. */
export const GRAIN_FS = `
precision highp float; in vec2 v; out vec4 o; uniform vec4 u_d, u_y;
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){ float r = h12(gl_FragCoord.xy + fract(u_d.w * 3.7) * 311.) - .5; vec2 z = v - .5; float g = u_y.x * (1. - dot(z, z) * .6); o = vec4(vec3(max(r, 0.) * .10 + g), max(-r, 0.) * .13 + g * .9 + dot(z, z) * .25); }
`;

// Дым за ракетой крупным планом: мягкий столб, освещённый солнцем и факелом.
export const TRAIL_VS = `
precision highp float;
layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec4 c; layout(location=3) in vec4 d; layout(location=4) in vec4 e;
uniform vec2 u_v; out vec4 v_a, v_b, v_c, v_d, v_e;
void main(){ gl_Position = vec4(a.x / u_v.x * 2. - 1., 1. - a.y / u_v.y * 2., 0., 1.); v_a = a; v_b = b; v_c = c; v_d = d; v_e = e; }
`;
export const TRAIL_FS = `
precision highp float; precision highp sampler2D;
in vec4 v_a, v_b, v_c, v_d, v_e; uniform sampler2D u_n; uniform float u_g; out vec4 o;
void main(){
  float v = v_a.z, u = v_a.w, s = v_e.w, age = v_b.z;
  float n1 = texture(u_n, vec2(u * .21 + s, v * .13 + s * 1.7)).r, n2 = texture(u_n, vec2(u * .62 - s, v * .33 + s * .6)).g, n3 = texture(u_n, vec2(u * 1.7 + s, v * .8)).g, n = n1 * .46 + n2 * .34 + n3 * .20;
  float r = abs(v + (n1 - .5) * .30 * min(1., age * 4.)), a = 1. - smoothstep(.44, .98, r + (n - .5) * .62); a *= smoothstep(age * 1.1 - .35, age * 1.1 + .25, n + .28) * v_c.a;
  float l = clamp(.74 + .30 * dot(v_b.xy * v, vec2(-.62, -.78)) + (n2 - n1) * .34 + (n3 - .5) * .22, .42, 1.12), h = v_b.w * exp(-v * v * 4.5) * (.7 + n * .6);
  vec3 c = v_c.rgb * (v_d.rgb * l * 1.14 + v_d.a * vec3(.90, .97, 1.05) + v_e.rgb), f = 1. - exp(-h * vec3(3.0, 1.02, .26));
  o = vec4(min(c, 1.) * a + f, a); o.rgb = mix(o.rgb, vec3(dot(o.rgb, vec3(.40, .42, .18))), u_g);
}
`;
