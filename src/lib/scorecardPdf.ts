import type { ScorecardRecord } from '../types/fluentra';

const PAGE_WIDTH = 595.28; // A4 pt
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const BOTTOM_MARGIN = 54;

function toPdfSafeAscii(input: string): string {
  return String(input || '')
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2022/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/\u00B7/g, ' | ')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

function pdfEscapeText(input: string): string {
  return toPdfSafeAscii(input)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxCharsPerLine: number): string[] {
  const clean = toPdfSafeAscii(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!word) continue;
    if (word.length > maxCharsPerLine) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxCharsPerLine) {
        lines.push(word.slice(i, i + maxCharsPerLine));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatDurationClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function sessionTypeLabel(type: ScorecardRecord['sessionType']): string {
  if (type === 'speaking_coach') return 'AI Speaking Coach Session';
  if (type === 'ielts_speaking') return 'IELTS Speaking Evaluation';
  if (type === 'ielts_writing') return 'IELTS Writing Evaluation';
  return 'IELTS Full Mock Examination';
}

interface PdfPageBuilder {
  pages: string[];
  current: string[];
  y: number;
}

function newPage(builder: PdfPageBuilder): void {
  if (builder.current.length > 0) {
    builder.pages.push(builder.current.join('\n'));
  }
  builder.current = [];
  builder.y = PAGE_HEIGHT - 46;
}

function ensureSpace(builder: PdfPageBuilder, neededHeight: number): void {
  if (builder.y - neededHeight < BOTTOM_MARGIN) {
    newPage(builder);
  }
}

function drawRect(
  builder: PdfPageBuilder,
  x: number,
  yBottom: number,
  w: number,
  h: number,
  rgbFill: [number, number, number],
  rgbStroke?: [number, number, number]
): void {
  builder.current.push(
    `${rgbFill[0].toFixed(3)} ${rgbFill[1].toFixed(3)} ${rgbFill[2].toFixed(3)} rg`
  );
  if (rgbStroke) {
    builder.current.push(
      `${rgbStroke[0].toFixed(3)} ${rgbStroke[1].toFixed(3)} ${rgbStroke[2].toFixed(3)} RG 0.75 w`
    );
    builder.current.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B`);
  } else {
    builder.current.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }
}

function drawText(
  builder: PdfPageBuilder,
  text: string,
  x: number,
  y: number,
  options: {
    size?: number;
    bold?: boolean;
    rgb?: [number, number, number];
  } = {}
): void {
  const size = options.size ?? 10;
  const font = options.bold ? '/F2' : '/F1';
  const rgb = options.rgb ?? [0.12, 0.16, 0.24];
  builder.current.push(
    `BT ${font} ${size.toFixed(1)} Tf ${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfEscapeText(text)}) Tj ET`
  );
}

/**
 * Generates a valid, self-contained multi-page PDF binary (%PDF-1.4) in pure TypeScript.
 * Works cleanly inside iframe previews and Node tests with zero browser print dialogs.
 */
export function buildScorecardPdfBytes(scorecard: ScorecardRecord): Uint8Array {
  const builder: PdfPageBuilder = {
    pages: [],
    current: [],
    y: PAGE_HEIGHT - 46,
  };

  // Top Header Card
  const headerH = 96;
  drawRect(builder, MARGIN_X, builder.y - headerH, CONTENT_WIDTH, headerH, [0.05, 0.08, 0.18]);
  drawText(builder, 'FLUENTRA  |  PERFORMANCE SCORECARD', MARGIN_X + 18, builder.y - 24, {
    size: 9,
    bold: true,
    rgb: [0.45, 0.78, 0.98],
  });
  drawText(builder, sessionTypeLabel(scorecard.sessionType), MARGIN_X + 18, builder.y - 44, {
    size: 16,
    bold: true,
    rgb: [1, 1, 1],
  });
  const titleLines = wrapText(scorecard.title, 58).slice(0, 2);
  let titleY = builder.y - 62;
  for (const line of titleLines) {
    drawText(builder, line, MARGIN_X + 18, titleY, {
      size: 10.5,
      rgb: [0.82, 0.87, 0.94],
    });
    titleY -= 13;
  }

  // Score badge inside header right
  drawRect(builder, PAGE_WIDTH - MARGIN_X - 122, builder.y - 78, 106, 60, [0.11, 0.17, 0.35], [0.35, 0.56, 0.95]);
  drawText(builder, 'OVERALL RESULT', PAGE_WIDTH - MARGIN_X - 110, builder.y - 34, {
    size: 7.5,
    bold: true,
    rgb: [0.65, 0.82, 0.98],
  });
  drawText(builder, scorecard.overallScoreLabel, PAGE_WIDTH - MARGIN_X - 110, builder.y - 62, {
    size: 20,
    bold: true,
    rgb: [1, 1, 1],
  });

  builder.y -= headerH + 16;

  // Student & Session Metadata Strip
  drawRect(builder, MARGIN_X, builder.y - 34, CONTENT_WIDTH, 34, [0.95, 0.97, 0.99], [0.85, 0.89, 0.94]);
  const issuedDate = (scorecard.createdAtIso || new Date().toISOString()).slice(0, 10);
  const metaText = `Learner: ${scorecard.studentDisplayName}   |   CEFR: ${scorecard.cefrLevel}   |   Time: ${formatDurationClock(scorecard.durationSeconds)}   |   XP: +${scorecard.xpEarned}   |   Date: ${issuedDate}`;
  drawText(builder, metaText, MARGIN_X + 12, builder.y - 21, {
    size: 9,
    bold: true,
    rgb: [0.22, 0.28, 0.38],
  });
  builder.y -= 50;

  // Summary Paragraph
  if (scorecard.summaryText) {
    const summaryLines = wrapText(scorecard.summaryText, 88);
    ensureSpace(builder, 26 + summaryLines.length * 14);
    drawText(builder, 'EXAMINER & COACH SUMMARY', MARGIN_X, builder.y, {
      size: 10,
      bold: true,
      rgb: [0.24, 0.2, 0.58],
    });
    builder.y -= 15;
    for (const line of summaryLines) {
      ensureSpace(builder, 16);
      drawText(builder, line, MARGIN_X, builder.y, { size: 9.8, rgb: [0.16, 0.2, 0.29] });
      builder.y -= 13.5;
    }
    builder.y -= 10;
  }

  // Skill Breakdown Bars
  if (scorecard.metrics.length > 0) {
    ensureSpace(builder, 32 + scorecard.metrics.length * 24);
    drawText(builder, 'SKILL BREAKDOWN', MARGIN_X, builder.y, {
      size: 10,
      bold: true,
      rgb: [0.24, 0.2, 0.58],
    });
    builder.y -= 16;

    for (const metric of scorecard.metrics.slice(0, 8)) {
      ensureSpace(builder, 26);
      const maxVal = metric.maxValue && metric.maxValue > 0 ? metric.maxValue : 100;
      const ratio = Math.max(0, Math.min(1, metric.value / maxVal));
      drawText(builder, metric.label, MARGIN_X, builder.y, {
        size: 9.5,
        bold: true,
        rgb: [0.14, 0.18, 0.26],
      });
      drawText(builder, metric.displayValue, PAGE_WIDTH - MARGIN_X - 46, builder.y, {
        size: 9.5,
        bold: true,
        rgb: [0.12, 0.35, 0.65],
      });
      const barY = builder.y - 8;
      const barW = CONTENT_WIDTH;
      drawRect(builder, MARGIN_X, barY, barW, 5.5, [0.9, 0.92, 0.96]);
      if (ratio > 0) {
        drawRect(builder, MARGIN_X, barY, Math.max(4, barW * ratio), 5.5, [0.32, 0.28, 0.85]);
      }
      builder.y -= 23;
    }
    builder.y -= 8;
  }

  // Strengths
  if (scorecard.strengths.length > 0) {
    ensureSpace(builder, 36);
    drawText(builder, 'WHAT WENT WELL', MARGIN_X, builder.y, {
      size: 10,
      bold: true,
      rgb: [0.06, 0.45, 0.3],
    });
    builder.y -= 15;
    for (const item of scorecard.strengths.slice(0, 6)) {
      const wrapped = wrapText(`+ ${item}`, 86);
      for (const line of wrapped) {
        ensureSpace(builder, 15);
        drawText(builder, line, MARGIN_X + 6, builder.y, { size: 9.5, rgb: [0.15, 0.2, 0.28] });
        builder.y -= 13.5;
      }
    }
    builder.y -= 8;
  }

  // Focus Areas
  if (scorecard.focusAreas.length > 0) {
    ensureSpace(builder, 36);
    drawText(builder, 'PRIORITY FOCUS NEXT SESSION', MARGIN_X, builder.y, {
      size: 10,
      bold: true,
      rgb: [0.68, 0.35, 0.05],
    });
    builder.y -= 15;
    for (const item of scorecard.focusAreas.slice(0, 6)) {
      const wrapped = wrapText(`* ${item}`, 86);
      for (const line of wrapped) {
        ensureSpace(builder, 15);
        drawText(builder, line, MARGIN_X + 6, builder.y, { size: 9.5, rgb: [0.15, 0.2, 0.28] });
        builder.y -= 13.5;
      }
    }
    builder.y -= 10;
  }

  // Sentence Corrections & Natural Upgrades
  if (scorecard.corrections.length > 0) {
    ensureSpace(builder, 46);
    drawText(builder, 'KEY CORRECTIONS & NATURAL UPGRADES', MARGIN_X, builder.y, {
      size: 10,
      bold: true,
      rgb: [0.24, 0.2, 0.58],
    });
    builder.y -= 16;

    for (const corr of scorecard.corrections.slice(0, 8)) {
      const origLines = wrapText(`Original: ${corr.original}`, 82);
      const fixLines = wrapText(`Natural:  ${corr.corrected}`, 82);
      const expLines = corr.explanation ? wrapText(`Why:      ${corr.explanation}`, 82) : [];
      const boxHeight = (origLines.length + fixLines.length + expLines.length) * 13 + 14;
      ensureSpace(builder, boxHeight + 8);

      drawRect(builder, MARGIN_X, builder.y - boxHeight + 8, CONTENT_WIDTH, boxHeight, [0.97, 0.98, 1.0], [0.86, 0.89, 0.95]);
      let lineY = builder.y - 6;
      for (const line of origLines) {
        drawText(builder, line, MARGIN_X + 10, lineY, { size: 9, rgb: [0.68, 0.16, 0.25] });
        lineY -= 13;
      }
      for (const line of fixLines) {
        drawText(builder, line, MARGIN_X + 10, lineY, { size: 9.2, bold: true, rgb: [0.05, 0.44, 0.28] });
        lineY -= 13;
      }
      for (const line of expLines) {
        drawText(builder, line, MARGIN_X + 10, lineY, { size: 8.8, rgb: [0.3, 0.35, 0.45] });
        lineY -= 13;
      }
      builder.y -= boxHeight + 6;
    }
  }

  if (builder.current.length > 0) {
    builder.pages.push(builder.current.join('\n'));
  }
  if (builder.pages.length === 0) {
    builder.pages.push('');
  }

  // Stamp clean page footers across all generated pages
  const totalPages = builder.pages.length;
  const finalizedStreams = builder.pages.map((content, idx) => {
    const footer = `BT /F1 8.0 Tf 0.45 0.50 0.58 rg 1 0 0 1 ${MARGIN_X.toFixed(2)} 28.00 Tm (${pdfEscapeText(
      `Fluentra Performance Scorecard  |  ID: ${scorecard.id || 'local-export'}  |  Page ${idx + 1} of ${totalPages}`
    )}) Tj ET`;
    return `${content}\n${footer}`;
  });

  // Assemble low-level PDF 1.4 objects with exact UTF-8 byte offsets
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // object 0 unused
  let byteLength = 0;

  const pushStr = (s: string) => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    byteLength += bytes.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const objects: string[] = [];
  const pageCount = finalizedStreams.length;
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica Regular, Obj 4: Helvetica Bold
  // Obj 5..5+pageCount-1: Page objects, Obj 5+pageCount..: Content streams
  const firstPageObjNum = 5;
  const firstStreamObjNum = firstPageObjNum + pageCount;
  const pageKids = Array.from({ length: pageCount }, (_, i) => `${firstPageObjNum + i} 0 R`).join(' ');

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageKids}] /Count ${pageCount} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  for (let i = 0; i < pageCount; i++) {
    const contentNum = firstStreamObjNum + i;
    objects.push(
      `${firstPageObjNum + i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(
        2
      )} ${PAGE_HEIGHT.toFixed(
        2
      )}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`
    );
  }

  for (let i = 0; i < pageCount; i++) {
    const streamStr = finalizedStreams[i];
    const streamByteLen = encoder.encode(streamStr).length;
    objects.push(
      `${firstStreamObjNum + i} 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamStr}\nendstream\nendobj\n`
    );
  }

  for (const obj of objects) {
    offsets.push(byteLength);
    pushStr(obj);
  }

  const xrefOffset = byteLength;
  const totalObjs = objects.length + 1;
  let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  pushStr(xref);

  const output = new Uint8Array(byteLength);
  let pos = 0;
  for (const chunk of chunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  return output;
}

export function buildScorecardPdfBlob(scorecard: ScorecardRecord): Blob {
  const bytes = buildScorecardPdfBytes(scorecard);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Blob([buffer], { type: 'application/pdf' });
}

export function downloadScorecardPdf(scorecard: ScorecardRecord): void {
  const blob = buildScorecardPdfBlob(scorecard);
  const url = URL.createObjectURL(blob);
  const safeTitle = toPdfSafeAscii(scorecard.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'session';
  const a = document.createElement('a');
  a.href = url;
  a.download = `fluentra-scorecard-${safeTitle}-${new Date().toISOString().slice(0, 10)}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
