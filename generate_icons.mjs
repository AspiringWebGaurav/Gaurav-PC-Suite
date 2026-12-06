import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const sharp = require('c:/GITHUB/gaurav-webdev-portfolio/node_modules/sharp');

const inputPath = 'C:/Users/gaura/.gemini/antigravity/brain/7c03a24a-4b3e-4703-b26f-eeeb8a32d5e8/gp_suite_app_icon_amber_carbon_1795087360801.jpg';
const outputDir = 'c:/GITHUB/Gaurav-PC-Suite/src-tauri/icons';
const publicDir = 'c:/GITHUB/Gaurav-PC-Suite/public';
fs.mkdirSync(outputDir, { recursive: true });
fs.mkdirSync(publicDir, { recursive: true });

async function createIcons() {
  const metadata = await sharp(inputPath).metadata();
  const cx = 512;
  const cy = 512;
  const r = 466; // Exact outer bezel edge

  const cropSize = r * 2;
  const left = cx - r;
  const top = cy - r;

  const circleMask = Buffer.from(
    `<svg width="${cropSize}" height="${cropSize}"><circle cx="${r}" cy="${r}" r="${r - 1}" fill="white"/></svg>`
  );

  const cropped = await sharp(inputPath)
    .extract({ left, top, width: cropSize, height: cropSize })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const sizes = [16, 32, 48, 64, 128, 256, 512];
  for (const s of sizes) {
    await sharp(cropped).resize(s, s).png().toFile(path.join(outputDir, `${s}x${s}.png`));
  }

  // Copy to public for frontend webview and 128x128@2x for Tauri
  fs.copyFileSync(path.join(outputDir, '512x512.png'), path.join(outputDir, 'icon.png'));
  fs.copyFileSync(path.join(outputDir, '256x256.png'), path.join(outputDir, '128x128@2x.png'));
  fs.copyFileSync(path.join(outputDir, '512x512.png'), path.join(publicDir, 'logo.png'));

  // Create standard multi-res Windows .ico (16, 32, 48, 64, 128, 256)
  const icoSizes = [16, 32, 48, 64, 128, 256];
  const pngBuffers = [];
  for (const s of icoSizes) {
    pngBuffers.push({
      size: s,
      buffer: fs.readFileSync(path.join(outputDir, `${s}x${s}.png`))
    });
  }

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = ICO
  header.writeUInt16LE(pngBuffers.length, 4);

  let offset = 6 + (16 * pngBuffers.length);
  const dirEntries = [];
  for (const item of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(item.size === 256 ? 0 : item.size, 0); // width
    entry.writeUInt8(item.size === 256 ? 0 : item.size, 1); // height
    entry.writeUInt8(0, 2); // color count
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(item.buffer.length, 8); // size
    entry.writeUInt32LE(offset, 12); // offset
    dirEntries.push(entry);
    offset += item.buffer.length;
  }

  const icoBuffer = Buffer.concat([header, ...dirEntries, ...pngBuffers.map(p => p.buffer)]);
  fs.writeFileSync(path.join(outputDir, 'icon.ico'), icoBuffer);
  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), icoBuffer);
  console.log('Done: Generated pure circular transparent icon.ico and PNGs');
}

createIcons().catch(console.error);
