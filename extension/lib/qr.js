// QR decoding with Chrome's built-in BarcodeDetector (available on macOS, ChromeOS, Android).
const UNSUPPORTED =
  'This Chrome has no built-in QR reader (it ships on macOS, ChromeOS and Android) — paste the otpauth:// link or type the secret instead';

export async function decodeQr(source) {
  if (!('BarcodeDetector' in globalThis)) throw new Error(UNSUPPORTED);
  const formats = await globalThis.BarcodeDetector.getSupportedFormats();
  if (!formats.includes('qr_code')) throw new Error(UNSUPPORTED);
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
  try {
    const found = await new globalThis.BarcodeDetector({ formats: ['qr_code'] }).detect(bitmap);
    return found.map((b) => b.rawValue);
  } finally {
    bitmap.close?.();
  }
}

/** Screenshot the visible part of the active tab (needs activeTab) and read QR codes in it. */
export async function captureTabQr(windowId) {
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch {
    throw new Error("This page can't be captured (e.g. chrome:// pages or the Web Store)");
  }
  const blob = await (await fetch(dataUrl)).blob();
  return decodeQr(blob);
}
