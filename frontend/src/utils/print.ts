/**
 * Dedicated isolated print helpers using a hidden iframe so printing
 * NEVER captures the surrounding web UI (sidebar, tables, modal backdrop)
 * and ALWAYS locks the exact physical @page paper size (Brother QL-800 mm labels or A4 portrait receipts).
 */

function waitForIframeAssets(doc: Document, timeoutMs = 2500): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = window.setTimeout(done, timeoutMs);

    const imgs = Array.from(doc.images || []);
    const pendingImgs = imgs.filter((img) => !img.complete);

    const checkFontsAndFinish = () => {
      const fontsReady = (doc as any).fonts?.ready;
      if (fontsReady && typeof fontsReady.then === 'function') {
        fontsReady.then(() => {
          window.clearTimeout(timer);
          done();
        }).catch(() => {
          window.clearTimeout(timer);
          done();
        });
      } else {
        window.clearTimeout(timer);
        done();
      }
    };

    if (pendingImgs.length === 0) {
      checkFontsAndFinish();
      return;
    }

    let remaining = pendingImgs.length;
    const onImgDone = () => {
      remaining -= 1;
      if (remaining <= 0) {
        checkFontsAndFinish();
      }
    };
    for (const img of pendingImgs) {
      img.addEventListener('load', onImgDone, { once: true });
      img.addEventListener('error', onImgDone, { once: true });
    }
  });
}

export async function printStandaloneHtml(htmlDocument: string): Promise<void> {
  const existing = document.getElementById('itam-isolated-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'itam-isolated-print-frame';
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '0',
    height: '0',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument || win?.document;
  if (!win || !doc) {
    iframe.remove();
    window.print();
    return;
  }

  doc.open();
  doc.write(htmlDocument);
  doc.close();

  await waitForIframeAssets(doc, 2500);
  // Allow one layout frame before invoking print spooler
  await new Promise((r) => window.setTimeout(r, 120));

  const cleanup = () => {
    window.setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        // ignore
      }
    }, 1000);
  };

  win.addEventListener('afterprint', cleanup, { once: true });
  win.focus();
  win.print();
  // Fallback cleanup if afterprint doesn't fire on some browsers
  window.setTimeout(cleanup, 60_000);
}

/**
 * Print an official A4 document (Handover / Transfer / Return receipt) with fixed A4 paper size,
 * identical whether printed right after creation or reprinted later from a modal.
 */
export async function printA4Element(element: HTMLElement | null, documentTitle = 'Bien-ban-tai-san'): Promise<void> {
  if (!element) {
    window.print();
    return;
  }

  // Collect all active stylesheets (<link rel="stylesheet"> and <style>) from the SPA head
  const styleNodes = Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'))
    .map((node) => node.outerHTML)
    .join('\n');

  // Clone element and normalize relative image URLs to absolute so iframe resolves them reliably
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('img').forEach((img) => {
    if (img.getAttribute('src')) {
      img.src = img.src;
    }
  });

  const safeTitle = documentTitle.replace(/[<>:"/\\|?*]+/g, '-');

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  ${styleNodes}
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 14mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      overflow: visible !important;
      background: #ffffff !important;
      color: #0f172a !important;
      font-family: 'Mulish', 'Segoe UI', system-ui, -apple-system, sans-serif;
    }
    .no-print {
      display: none !important;
    }
    .receipt-printable {
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      background: #ffffff !important;
    }
    .receipt-printable .overflow-x-auto {
      overflow: visible !important;
    }
    .receipt-printable table {
      min-width: 0 !important;
      width: 100% !important;
    }
  </style>
</head>
<body>
  ${clone.outerHTML}
</body>
</html>`;

  await printStandaloneHtml(html);
}

export interface ThermalLabelPrintOptions {
  /** HTML markup of a single label inner content (rendered with SVG QR + pure black text) */
  labelInnerHtml: string;
  /** Physical page width sent to @page in millimeters (e.g. 62 for Brother QL-800 62mm roll) */
  widthMm: number;
  /** Physical page height sent to @page in millimeters (e.g. 29 for 62x29mm label) */
  heightMm: number;
  /** Number of copies (each copy is a separate page so Brother QL-800 auto-cutter cuts between labels) */
  copies?: number;
  /** Rotate content 90 degrees when printer driver feed orientation is swapped */
  rotate90?: boolean;
  /** Document title for print spooler queue */
  documentTitle?: string;
}

/**
 * Print thermal barcode/QR sticker labels (Brother QL-800, QL-700, QL-820NWB, Xprinter, Godex, Zebra).
 * Uses exact @page { size: Wmm Hmm; margin: 0mm; } so printer drivers detect the exact label roll dimensions
 * with zero web page chrome and zero browser headers/footers.
 */
export async function printThermalLabel(opts: ThermalLabelPrintOptions): Promise<void> {
  const pageW = Math.max(12, Math.round(Number(opts.widthMm) * 10) / 10);
  const pageH = Math.max(12, Math.round(Number(opts.heightMm) * 10) / 10);
  const copies = Math.max(1, Math.min(50, Math.floor(Number(opts.copies) || 1)));
  const rotate90 = Boolean(opts.rotate90);
  const safeTitle = (opts.documentTitle || 'Tem-QR-Tai-San').replace(/[<>:"/\\|?*]+/g, '-');

  // If rotate90 is active, the physical page box sent to driver is swapped (pageH x pageW),
  // while the inner design canvas stays (pageW x pageH) rotated 90deg clockwise.
  const cssPageW = rotate90 ? pageH : pageW;
  const cssPageH = rotate90 ? pageW : pageH;

  const pagesHtml = Array.from({ length: copies })
    .map(
      () => `<div class="thermal-page">
  <div class="thermal-canvas">
    ${opts.labelInnerHtml}
  </div>
</div>`,
    )
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page {
      size: ${cssPageW}mm ${cssPageH}mm;
      margin: 0mm !important;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: ${cssPageW}mm !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .thermal-page {
      width: ${cssPageW}mm;
      height: ${cssPageH}mm;
      position: relative;
      overflow: hidden;
      background: #ffffff;
      page-break-after: always;
      break-after: page;
    }
    .thermal-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .thermal-canvas {
      width: ${pageW}mm;
      height: ${pageH}mm;
      overflow: hidden;
      ${
        rotate90
          ? `position: absolute;
      top: 0;
      left: ${cssPageW}mm;
      transform-origin: top left;
      transform: rotate(90deg);`
          : ''
      }
    }
    svg {
      display: block;
      shape-rendering: crispEdges;
    }
  </style>
</head>
<body>
${pagesHtml}
</body>
</html>`;

  await printStandaloneHtml(html);
}
