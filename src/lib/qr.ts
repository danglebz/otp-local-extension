// QR decoding with Chrome's built-in BarcodeDetector (shipped on macOS, ChromeOS and Android).

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>;
}
interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
  getSupportedFormats(): Promise<string[]>;
}

const UNSUPPORTED =
  'This Chrome has no built-in QR reader (it ships on macOS, ChromeOS and Android) — paste the otpauth:// link or type the secret instead';

function detectorClass(): BarcodeDetectorConstructor | undefined {
  return (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
}

export async function isQrSupported(): Promise<boolean> {
  const Detector = detectorClass();
  return Boolean(Detector && (await Detector.getSupportedFormats()).includes('qr_code'));
}

export async function decodeQr(source: Blob | ImageBitmap): Promise<string[]> {
  const Detector = detectorClass();
  if (!Detector || !(await isQrSupported())) throw new Error(UNSUPPORTED);
  const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
  try {
    const found = await new Detector({ formats: ['qr_code'] }).detect(bitmap);
    return found.map((b) => b.rawValue);
  } finally {
    bitmap.close();
  }
}

/** Screenshot the visible part of the active tab (needs activeTab) and read QR codes in it. */
export async function captureTabQr(windowId: number): Promise<string[]> {
  let dataUrl: string;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  } catch {
    throw new Error("This page can't be captured (e.g. chrome:// pages or the Web Store)");
  }
  const blob = await (await fetch(dataUrl)).blob();
  return decodeQr(blob);
}
