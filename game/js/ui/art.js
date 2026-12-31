// Картинки техники, авиации и объектов: снимки 16:9, лист видов «сверху-сбоку» и лист видов сверху.
// Порядок ключей совпадает с tools/models/pack.py.
export const UNITS = 'patriot sampt s300ps iris nasams buk1 crotale osa gepard mvg trml bukovel s400 s300v4 s300pm buk3 s350 buk2 tor strela pantsir mog nebo pole f16 mig29 su24 saab su35 mig31 su34 a50 uav0 uav1 decoy0 decoy1 jet0 jet1 cruise0 cruise1 ball0 ball1 recon0 recon1 stray hq airfield radar power factory depot hub missile uav covert'.split(' ');
export const TOPS = 'f16 mig29 su24 saab su35 mig31 su34 a50 uav0 uav1 decoy0 decoy1 jet0 jet1 cruise0 cruise1 ball0 ball1 recon0 recon1'.split(' ');
export const CW = 224, CH = 168, COLS = 8, TW = 128, TCOLS = 5;
const SITES = UNITS.slice(UNITS.indexOf('hq')), PAIR = ['uav', 'decoy', 'jet', 'cruise', 'ball', 'recon'];
/** Ключ картинки: у беспилотников и ракет сторон разные модели; «uav» с признаком site — это база, а не аппарат. */
export const artKey = (k, side = 0, site) => !site && PAIR.includes(k) ? k + (side === 1 ? 1 : 0) : k;
export const unitCell = k => UNITS.indexOf(k);
export const topCell = k => TOPS.indexOf(k);

/** Маленький вид для списков. */
export function thumb(key, side, site, cls = '') {
  const i = Math.max(0, UNITS.indexOf(artKey(key, side, site)));
  return `<i class="th ${cls}" style="background-position:${(i % COLS) / (COLS - 1) * 100}% ${Math.floor(i / COLS) / 6 * 100}%"></i>`;
}
/** Снимок 16:9 для карточки. */
export function photo(key, side, site) {
  const k = artKey(key, side, site);
  return `<img class="ph" src="art/p/${SITES.includes(k) && (site || k !== 'uav') ? 's-' : ''}${k}.webp" width="640" height="360" alt="" decoding="async" draggable="false">`;
}
