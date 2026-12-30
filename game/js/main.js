import { App } from './ui/app.js';

const app = new App('./');
if (/[?&]debug/.test(location.search)) window.app = app;       // для автоматических проверок
app.boot().catch(e => {
  console.error(e);
  const gl = e?.message === 'WEBGL2', p = document.querySelector('#boot .load');
  p.replaceChildren(); const t = document.createElement('p'); t.style.cssText = 'font-size:17px;line-height:1.45;color:#e9e4d4';
  t.textContent = gl ? 'Для карты нужен WebGL 2. Откройте игру в свежей версии Chrome, Firefox, Edge или Safari и проверьте, что в настройках браузера включено аппаратное ускорение.' : `Не удалось загрузить игру: ${e?.message || e}. Обновите страницу.`;
  p.append(t);
});
