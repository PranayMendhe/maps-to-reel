import { chromium } from "playwright";

/** Renders an HTML string to a PNG file at an exact pixel size using headless Chromium. */
export async function renderHtmlToPng(opts: {
  html: string;
  width: number;
  height: number;
  outputPath: string;
  transparent: boolean;
}): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: opts.width, height: opts.height } });
    await page.setContent(opts.html, { waitUntil: "load" });
    await page.screenshot({ path: opts.outputPath, omitBackground: opts.transparent });
  } finally {
    await browser.close();
  }
}
