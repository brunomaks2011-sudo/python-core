/**
 * Fonts bundled with the studio (all under the SIL Open Font License), so a project looks
 * the same on every machine. Files are split per writing system and only fetched when a
 * text uses them. Import a font file to use any other face; it travels with the project.
 */
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/montserrat';
import '@fontsource-variable/oswald';
import '@fontsource-variable/playfair-display';
import '@fontsource-variable/orbitron';
import '@fontsource-variable/syne';
import '@fontsource/bebas-neue/400.css';
import '@fontsource/archivo-black/400.css';
import '@fontsource/pacifico/400.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/800.css';
import interLatin from '@fontsource/inter/files/inter-latin-800-normal.woff?url';
import interLatinExt from '@fontsource/inter/files/inter-latin-ext-800-normal.woff?url';
import interCyrillic from '@fontsource/inter/files/inter-cyrillic-800-normal.woff?url';
import interCyrillicExt from '@fontsource/inter/files/inter-cyrillic-ext-800-normal.woff?url';
import interGreek from '@fontsource/inter/files/inter-greek-800-normal.woff?url';
import interVietnamese from '@fontsource/inter/files/inter-vietnamese-800-normal.woff?url';
import bebasLatin from '@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff?url';
import bebasLatinExt from '@fontsource/bebas-neue/files/bebas-neue-latin-ext-400-normal.woff?url';
import archivoLatin from '@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff?url';
import archivoLatinExt from '@fontsource/archivo-black/files/archivo-black-latin-ext-400-normal.woff?url';
import pacificoLatin from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url';
import pacificoLatinExt from '@fontsource/pacifico/files/pacifico-latin-ext-400-normal.woff?url';
import pacificoCyrillic from '@fontsource/pacifico/files/pacifico-cyrillic-400-normal.woff?url';
import { fontRegistry, type FontOutlineFile } from '@nexus/core';

type Ranges = FontOutlineFile['ranges'];
const LATIN: Ranges = [[0x20, 0xff], [0x131, 0x131], [0x152, 0x153], [0x2000, 0x206f], [0x20ac, 0x20ac], [0x2122, 0x2122], [0x2212, 0x2212]];
const LATIN_EXT: Ranges = [[0x100, 0x2ba], [0x1e00, 0x1e9f], [0x1ef2, 0x1eff], [0x20a0, 0x20ab]];
const CYRILLIC: Ranges = [[0x400, 0x45f], [0x490, 0x491], [0x4b0, 0x4b1], [0x2116, 0x2116]];
const CYRILLIC_EXT: Ranges = [[0x460, 0x48f], [0x492, 0x4af], [0x4b2, 0x52f], [0x20b4, 0x20b4]];
const GREEK: Ranges = [[0x370, 0x3ff]];
const VIETNAMESE: Ranges = [[0x102, 0x103], [0x110, 0x111], [0x128, 0x129], [0x168, 0x169], [0x1a0, 0x1a1], [0x1af, 0x1b0], [0x1ea0, 0x1ef9]];

export function registerBundledFonts(): void {
  fontRegistry.register({
    name: 'Inter',
    css: 'Inter Variable',
    category: 'sans',
    outlines: [
      { url: interLatinExt, ranges: LATIN_EXT },
      { url: interVietnamese, ranges: VIETNAMESE },
      { url: interGreek, ranges: GREEK },
      { url: interCyrillicExt, ranges: CYRILLIC_EXT },
      { url: interCyrillic, ranges: CYRILLIC },
      { url: interLatin, ranges: LATIN },
    ],
  });
  fontRegistry.register({ name: 'Space Grotesk', css: 'Space Grotesk Variable', category: 'sans' });
  fontRegistry.register({ name: 'Montserrat', css: 'Montserrat Variable', category: 'sans' });
  fontRegistry.register({ name: 'Oswald', css: 'Oswald Variable', category: 'display' });
  fontRegistry.register({
    name: 'Bebas Neue',
    category: 'display',
    outlines: [
      { url: bebasLatinExt, ranges: LATIN_EXT },
      { url: bebasLatin, ranges: LATIN },
    ],
  });
  fontRegistry.register({
    name: 'Archivo Black',
    category: 'display',
    outlines: [
      { url: archivoLatinExt, ranges: LATIN_EXT },
      { url: archivoLatin, ranges: LATIN },
    ],
  });
  fontRegistry.register({ name: 'Orbitron', css: 'Orbitron Variable', category: 'display' });
  fontRegistry.register({ name: 'Syne', css: 'Syne Variable', category: 'display' });
  fontRegistry.register({ name: 'Playfair Display', css: 'Playfair Display Variable', category: 'serif' });
  fontRegistry.register({
    name: 'Pacifico',
    category: 'script',
    outlines: [
      { url: pacificoLatinExt, ranges: LATIN_EXT },
      { url: pacificoCyrillic, ranges: CYRILLIC },
      { url: pacificoLatin, ranges: LATIN },
    ],
  });
  fontRegistry.register({ name: 'JetBrains Mono', category: 'mono' });
}
