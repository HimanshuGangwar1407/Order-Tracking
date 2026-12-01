import { PDFDocument } from "pdf-lib";

/** 4 × 6 in thermal label and A4, in PDF points (72 per inch). */
export const LABEL_4X6: [number, number] = [288, 432];
export const A4: [number, number] = [595.28, 841.89];

export interface LabelFile {
  data: Uint8Array;
  contentType: string;
}

/**
 * Combine labels into one PDF. "4x6": one label per 4×6 page (thermal printers). "a4": up to four
 * labels per A4 sheet (2 × 2), each scaled to fit its quarter. Courier PDFs keep their own pages;
 * PNG/JPEG labels are placed on a page.
 */
export async function composeLabels(files: LabelFile[], size: "4x6" | "a4"): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  // Every source page (or image) becomes one label.
  const list: ({ kind: "page"; doc: PDFDocument; index: number } | { kind: "image"; bytes: Uint8Array; png: boolean })[] = [];
  for (const f of files) {
    if (f.contentType.includes("pdf")) {
      const doc = await PDFDocument.load(f.data, { ignoreEncryption: true });
      for (let i = 0; i < doc.getPageCount(); i++) list.push({ kind: "page", doc, index: i });
    } else if (/png|jpe?g/.test(f.contentType)) {
      list.push({ kind: "image", bytes: f.data, png: f.contentType.includes("png") });
    }
  }

  const draw = async (page: ReturnType<PDFDocument["addPage"]>, item: (typeof list)[number], box: { x: number; y: number; w: number; h: number }) => {
    if (item.kind === "page") {
      const [embedded] = await out.embedPdf(item.doc, [item.index]);
      const s = Math.min(box.w / embedded!.width, box.h / embedded!.height);
      page.drawPage(embedded!, { x: box.x + (box.w - embedded!.width * s) / 2, y: box.y + (box.h - embedded!.height * s) / 2, width: embedded!.width * s, height: embedded!.height * s });
    } else {
      const img = item.png ? await out.embedPng(item.bytes) : await out.embedJpg(item.bytes);
      const s = Math.min(box.w / img.width, box.h / img.height);
      page.drawImage(img, { x: box.x + (box.w - img.width * s) / 2, y: box.y + (box.h - img.height * s) / 2, width: img.width * s, height: img.height * s });
    }
  };

  if (size === "4x6") {
    for (const item of list) {
      const page = out.addPage(LABEL_4X6);
      await draw(page, item, { x: 0, y: 0, w: LABEL_4X6[0], h: LABEL_4X6[1] });
    }
  } else {
    const margin = 18;
    const w = (A4[0] - margin * 3) / 2;
    const h = (A4[1] - margin * 3) / 2;
    for (let i = 0; i < list.length; i += 4) {
      const page = out.addPage(A4);
      for (let j = 0; j < 4 && i + j < list.length; j++) {
        const col = j % 2;
        const row = Math.floor(j / 2);
        await draw(page, list[i + j]!, { x: margin + col * (w + margin), y: A4[1] - margin - (row + 1) * h - row * margin, w, h });
      }
    }
  }
  return out.save();
}
