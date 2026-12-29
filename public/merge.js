// Dotted dates (ink-jet printing) read badly: enlarged and slightly blurred, the dots join into lines.
// Takes part of a picture (x, y, w, h) and returns a canvas 1280 wide, grey, with the dots merged.
function mergeDots(src, sw, sh, x, y, w, hh) {
  const c = document.createElement('canvas'), s = 1280 / w; c.width = 1280; c.height = Math.round(hh * s);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.filter = 'grayscale(1) blur(1.8px) contrast(2)';
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, x, y, w, hh, 0, 0, c.width, c.height);
  return c;
}
