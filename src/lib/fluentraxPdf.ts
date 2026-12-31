import { jsPDF } from 'jspdf';
import type { FluentraXReport } from './fluentraxTypes';

const PAGE_W = 210; // A4 width mm
const PAGE_H = 297; // A4 height mm
const MARGIN_X = 16;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 20;
const BOTTOM_LIMIT = PAGE_H - 18;

const COLORS = {
  ink: [15, 23, 42] as const, // #0F172A
  body: [51, 65, 85] as const, // #334155
  muted: [100, 116, 139] as const, // #64748B
  hairline: [226, 232, 240] as const, // #E2E8F0
  surface: [248, 250, 252] as const, // #F8FAFC
  surfaceAlt: [241, 245, 249] as const, // #F1F5F9
  brand: [79, 70, 229] as const, // #4F46E5
  brandSoft: [238, 242, 255] as const, // #EEF2FF
  emerald: [5, 150, 105] as const, // #059669
  emeraldSoft: [236, 253, 245] as const, // #ECFDF5
  amber: [217, 119, 6] as const, // #D97706
  amberSoft: [255, 251, 235] as const, // #FFFBEB
  rose: [225, 29, 72] as const, // #E11D48
  roseSoft: [255, 241, 242] as const, // #FFF1F2
  white: [255, 255, 255] as const,
};

/**
 * Normalize typographic Unicode characters to clean Latin-1/ASCII equivalents
 * so standard Helvetica inside jsPDF never produces mojibake glyphs.
 */
export function pdfSafeText(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2022\u2023\u25E6\u2043\u2219]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00D7/g, 'x')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA1-\xFF]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

function safeFileSegment(raw: string): string {
  const cleaned = pdfSafeText(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return cleaned || 'interview';
}

function scoreColor(score: number): readonly [number, number, number] {
  if (score >= 82) return COLORS.emerald;
  if (score >= 65) return COLORS.brand;
  if (score >= 50) return COLORS.amber;
  return COLORS.rose;
}

class PdfWriter {
  doc: jsPDF;
  y = TOP_Y;
  report: FluentraXReport;

  constructor(report: FluentraXReport) {
    this.doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    this.report = report;
  }

  private drawRunningHeader(): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(8.5);
    this.doc.setTextColor(...COLORS.brand);
    this.doc.text('FLUENTRAX', MARGIN_X, 11);

    this.doc.setFont('helvetica', 'normal');
    this.doc.setTextColor(...COLORS.muted);
    this.doc.text(
      pdfSafeText(`Interview Coaching Dossier  |  ${this.report.targetRole}`),
      MARGIN_X + 22,
      11
    );

    this.doc.setDrawColor(...COLORS.hairline);
    this.doc.setLineWidth(0.25);
    this.doc.line(MARGIN_X, 13.5, PAGE_W - MARGIN_X, 13.5);
  }

  ensureSpace(neededHeight: number): void {
    if (this.y + neededHeight <= BOTTOM_LIMIT) return;
    this.doc.addPage();
    this.drawRunningHeader();
    this.y = TOP_Y;
  }

  wrap(text: string, width: number, fontSize: number, style: 'normal' | 'bold' | 'italic' = 'normal'): string[] {
    this.doc.setFont('helvetica', style);
    this.doc.setFontSize(fontSize);
    const cleaned = pdfSafeText(text);
    if (!cleaned) return [];
    return this.doc.splitTextToSize(cleaned, width) as string[];
  }

  sectionHeading(num: string, title: string, subtitle?: string): void {
    const extra = subtitle ? 6 : 0;
    this.ensureSpace(16 + extra);
    if (this.y > TOP_Y + 4) {
      this.y += 4;
    }
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(8);
    this.doc.setTextColor(...COLORS.brand);
    this.doc.text(pdfSafeText(num), MARGIN_X, this.y);

    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(13.5);
    this.doc.setTextColor(...COLORS.ink);
    this.doc.text(pdfSafeText(title), MARGIN_X, this.y + 5.5);

    let lineY = this.y + 8;
    if (subtitle) {
      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(8.8);
      this.doc.setTextColor(...COLORS.muted);
      this.doc.text(pdfSafeText(subtitle), MARGIN_X, this.y + 10.5);
      lineY = this.y + 13;
    }
    this.doc.setDrawColor(...COLORS.hairline);
    this.doc.setLineWidth(0.35);
    this.doc.line(MARGIN_X, lineY, PAGE_W - MARGIN_X, lineY);
    this.y = lineY + 4.5;
  }

  drawCardBox(
    bg: readonly [number, number, number],
    border: readonly [number, number, number],
    height: number
  ): void {
    this.doc.setFillColor(...bg);
    this.doc.setDrawColor(...border);
    this.doc.setLineWidth(0.25);
    this.doc.roundedRect(MARGIN_X, this.y, CONTENT_W, height, 2.2, 2.2, 'FD');
  }

  paragraph(
    text: string,
    opts?: { size?: number; color?: readonly [number, number, number]; style?: 'normal' | 'bold' | 'italic'; x?: number; w?: number; lineH?: number; after?: number }
  ): void {
    const size = opts?.size ?? 9.2;
    const lineH = opts?.lineH ?? size * 0.45;
    const x = opts?.x ?? MARGIN_X;
    const w = opts?.w ?? CONTENT_W;
    const lines = this.wrap(text, w, size, opts?.style ?? 'normal');
    if (!lines.length) return;
    this.doc.setFont('helvetica', opts?.style ?? 'normal');
    this.doc.setFontSize(size);
    this.doc.setTextColor(...(opts?.color ?? COLORS.body));
    for (const line of lines) {
      this.ensureSpace(lineH + 1);
      this.doc.text(line, x, this.y);
      this.y += lineH;
    }
    this.y += opts?.after ?? 2;
  }

  bulletList(items: string[], accent: readonly [number, number, number] = COLORS.brand, fontSize = 8.9): void {
    const lineH = fontSize * 0.47;
    for (const rawItem of items) {
      const lines = this.wrap(rawItem, CONTENT_W - 6, fontSize, 'normal');
      if (!lines.length) continue;
      this.ensureSpace(lines.length * lineH + 2.5);
      this.doc.setFillColor(...accent);
      this.doc.circle(MARGIN_X + 1.8, this.y - 1.2, 0.8, 'F');
      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(fontSize);
      this.doc.setTextColor(...COLORS.body);
      for (const line of lines) {
        this.doc.text(line, MARGIN_X + 5, this.y);
        this.y += lineH;
      }
      this.y += 1.6;
    }
  }

  labeledCard(
    kicker: string,
    title: string,
    bodyLines: Array<{ label?: string; text: string; color?: readonly [number, number, number]; italic?: boolean }>,
    bg: readonly [number, number, number],
    border: readonly [number, number, number],
    kickerColor: readonly [number, number, number]
  ): void {
    const padX = 4;
    const innerW = CONTENT_W - padX * 2;
    let totalH = 4; // top pad
    if (kicker) totalH += 4.2;
    if (title) {
      totalH += this.wrap(title, innerW, 9.6, 'bold').length * 4.4 + 1;
    }
    const prepared = bodyLines
      .filter((b) => b.text && b.text.trim())
      .map((b) => {
        const prefix = b.label ? `${b.label}: ` : '';
        const style: 'normal' | 'italic' = b.italic ? 'italic' : 'normal';
        const lines = this.wrap(`${prefix}${b.text}`, innerW, 8.6, style);
        return { ...b, lines, style };
      });
    for (const p of prepared) {
      totalH += p.lines.length * 4.05 + 1.3;
    }
    totalH += 2.6; // bottom pad

    // If a single card is huge (> bottom limit), render gracefully with ensureSpace per line instead of giant blank page
    if (totalH <= BOTTOM_LIMIT - TOP_Y) {
      this.ensureSpace(totalH + 2.5);
      this.drawCardBox(bg, border, totalH);
    } else {
      this.ensureSpace(22);
    }

    let cy = this.y + 4.8;
    if (kicker) {
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(7.4);
      this.doc.setTextColor(...kickerColor);
      this.doc.text(pdfSafeText(kicker).toUpperCase(), MARGIN_X + padX, cy);
      cy += 4.2;
    }
    if (title) {
      const tLines = this.wrap(title, innerW, 9.6, 'bold');
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(9.6);
      this.doc.setTextColor(...COLORS.ink);
      for (const tl of tLines) {
        this.doc.text(tl, MARGIN_X + padX, cy);
        cy += 4.4;
      }
      cy += 0.8;
    }
    for (const p of prepared) {
      this.doc.setFont('helvetica', p.style);
      this.doc.setFontSize(8.6);
      this.doc.setTextColor(...(p.color ?? COLORS.body));
      for (const line of p.lines) {
        if (totalH > BOTTOM_LIMIT - TOP_Y && cy > BOTTOM_LIMIT - 4) {
          this.doc.addPage();
          this.drawRunningHeader();
          cy = TOP_Y;
        }
        this.doc.text(line, MARGIN_X + padX, cy);
        cy += 4.05;
      }
      cy += 1.3;
    }

    this.y = (totalH <= BOTTOM_LIMIT - TOP_Y ? this.y + totalH : cy) + 3;
  }

  stampFooters(): void {
    const total = this.doc.getNumberOfPages();
    const dateStr = new Date(this.report.createdAt).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    for (let i = 1; i <= total; i += 1) {
      this.doc.setPage(i);
      this.doc.setDrawColor(...COLORS.hairline);
      this.doc.setLineWidth(0.25);
      this.doc.line(MARGIN_X, PAGE_H - 12.5, PAGE_W - MARGIN_X, PAGE_H - 12.5);
      this.doc.setFont('helvetica', 'normal');
      this.doc.setFontSize(7.8);
      this.doc.setTextColor(...COLORS.muted);
      this.doc.text(
        pdfSafeText(`${this.report.candidateName}  |  ${dateStr}  |  Confidential Coaching Report`),
        MARGIN_X,
        PAGE_H - 8
      );
      this.doc.text(`Page ${i} of ${total}`, PAGE_W - MARGIN_X, PAGE_H - 8, { align: 'right' });
    }
  }
}

export function buildFluentraXPdf(report: FluentraXReport): jsPDF {
  const w = new PdfWriter(report);
  const { doc } = w;

  // ========== PAGE 1 HERO COVER HEADER ==========
  doc.setFillColor(...COLORS.ink);
  doc.rect(0, 0, PAGE_W, 56, 'F');

  // Subtle accent strip across top
  doc.setFillColor(...COLORS.brand);
  doc.rect(0, 0, PAGE_W, 2.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(165, 180, 252);
  doc.text('FLUENTRAX  |  INTERVIEW NAVIGATION COACH', MARGIN_X, 15);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(...COLORS.white);
  doc.text(pdfSafeText('Interview Feedback Dossier'), MARGIN_X, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(203, 213, 225);
  const subtitle = pdfSafeText(`${report.targetRole}  |  ${report.companyContext}`);
  const subLines = doc.splitTextToSize(subtitle, CONTENT_W - 44) as string[];
  doc.text(subLines.slice(0, 2), MARGIN_X, 34);

  const createdStr = new Date(report.createdAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  doc.setFontSize(8.6);
  doc.setTextColor(148, 163, 184);
  doc.text(
    pdfSafeText(
      `Candidate: ${report.candidateName}   |   Interviewer: ${report.personaName} (${report.personaRole})   |   ${createdStr}`
    ),
    MARGIN_X,
    49
  );

  // Score badge on cover right
  const badgeX = PAGE_W - MARGIN_X - 36;
  doc.setFillColor(30, 41, 59);
  doc.roundedRect(badgeX, 14, 36, 26, 2.5, 2.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(...COLORS.white);
  doc.text(`${report.overallScore}%`, badgeX + 18, 26, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  const badgeColor = scoreColor(report.overallScore);
  doc.setTextColor(
    Math.min(255, badgeColor[0] + 60),
    Math.min(255, badgeColor[1] + 60),
    Math.min(255, badgeColor[2] + 60)
  );
  doc.text(pdfSafeText(report.readinessLabel).toUpperCase(), badgeX + 18, 33.5, {
    align: 'center',
    maxWidth: 33,
  });

  w.y = 65;

  // Metadata summary row
  doc.setFillColor(...COLORS.surface);
  doc.setDrawColor(...COLORS.hairline);
  doc.setLineWidth(0.25);
  doc.roundedRect(MARGIN_X, w.y, CONTENT_W, 13, 2, 2, 'FD');
  const metaItems = [
    ['FOCUS', report.focusLabel],
    ['CEFR LEVEL', report.cefrLevel],
    ['TURNS', `${report.turnsCount} Q&A`],
    ['DURATION', formatDuration(report.durationSeconds)],
  ];
  const cellW = CONTENT_W / metaItems.length;
  metaItems.forEach(([k, v], idx) => {
    const cx = MARGIN_X + idx * cellW + 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.muted);
    doc.text(k, cx, w.y + 4.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...COLORS.ink);
    doc.text(pdfSafeText(v), cx, w.y + 9.6, { maxWidth: cellW - 6 });
  });
  w.y += 19;

  // ========== SECTION 01: EXECUTIVE ASSESSMENT ==========
  w.sectionHeading('SECTION 01', 'Executive Assessment', 'Honest synthesis of your interview readiness and biggest levers');
  w.paragraph(report.executiveSummary, { size: 9.5, color: COLORS.ink, lineH: 4.6, after: 4 });

  if (report.standoutMoment.quote) {
    w.labeledCard(
      'Standout Moment',
      `"${report.standoutMoment.quote}"`,
      [{ label: 'Why it worked', text: report.standoutMoment.whyItWorked, color: COLORS.body }],
      COLORS.emeraldSoft,
      COLORS.emerald,
      COLORS.emerald
    );
  }
  if (report.biggestBlindSpot.summary) {
    w.labeledCard(
      'Highest-Impact Blind Spot',
      report.biggestBlindSpot.summary,
      [
        { label: 'Moment caught', text: report.biggestBlindSpot.exactMoment, italic: true },
        { label: 'How to fix it', text: report.biggestBlindSpot.fixStrategy, color: COLORS.ink },
      ],
      COLORS.amberSoft,
      COLORS.amber,
      COLORS.amber
    );
  }

  // ========== SECTION 02: SCORECARD BREAKDOWN ==========
  if (report.dimensions.length > 0) {
    w.sectionHeading('SECTION 02', 'Detailed Rubric Breakdown', 'Six core dimensions grounded directly in your answers');
    for (const dim of report.dimensions) {
      const evLines = w.wrap(`Evidence: ${dim.evidence}`, CONTENT_W - 8, 8.3, 'normal');
      const raiseLines = w.wrap(`To improve: ${dim.howToRaise}`, CONTENT_W - 8, 8.3, 'normal');
      const cardH = 11.5 + (evLines.length + raiseLines.length) * 3.85 + 3.2;
      w.ensureSpace(cardH + 2.5);
      w.drawCardBox(COLORS.surface, COLORS.hairline, cardH);

      const barColor = scoreColor(dim.score);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...COLORS.ink);
      doc.text(pdfSafeText(dim.name), MARGIN_X + 4, w.y + 5.5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...barColor);
      doc.text(`${dim.score}/100`, PAGE_W - MARGIN_X - 4, w.y + 5.5, { align: 'right' });

      // Vector score track
      doc.setFillColor(...COLORS.surfaceAlt);
      doc.roundedRect(MARGIN_X + 4, w.y + 7.5, CONTENT_W - 8, 2.2, 1, 1, 'F');
      doc.setFillColor(...barColor);
      doc.roundedRect(
        MARGIN_X + 4,
        w.y + 7.5,
        Math.max(2, ((CONTENT_W - 8) * dim.score) / 100),
        2.2,
        1,
        1,
        'F'
      );

      let cy = w.y + 13.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.3);
      doc.setTextColor(...COLORS.body);
      for (const l of evLines) {
        doc.text(l, MARGIN_X + 4, cy);
        cy += 3.85;
      }
      doc.setTextColor(...COLORS.ink);
      for (const l of raiseLines) {
        doc.text(l, MARGIN_X + 4, cy);
        cy += 3.85;
      }
      w.y += cardH + 2.8;
    }
  }

  // Strengths
  if (report.strengths.length > 0) {
    w.ensureSpace(20);
    w.paragraph('Core Strengths to Preserve', { size: 10.5, style: 'bold', color: COLORS.ink, after: 2 });
    w.bulletList(report.strengths, COLORS.emerald, 8.8);
  }

  // ========== SECTION 03: ROBOTIC PHRASING AUDIT ==========
  w.sectionHeading(
    'SECTION 03',
    'Robotic & Scripted Answer Audit',
    'Phrases that sounded rehearsed or generic, with natural human rewrites'
  );
  if (report.roboticAudit.length === 0) {
    w.paragraph('Your answers sounded natural and spontaneous throughout — no stiff or memorized clichés stood out.', {
      size: 9,
      color: COLORS.emerald,
      after: 3,
    });
  } else {
    report.roboticAudit.forEach((item, idx) => {
      w.labeledCard(
        `Robotic Alert ${idx + 1}`,
        `"${item.quote}"`,
        [
          { label: 'Why it sounded scripted', text: item.whyRobotic, color: COLORS.body },
          { label: 'Natural human rewrite', text: item.humanRewrite, color: COLORS.emerald },
        ],
        COLORS.roseSoft,
        COLORS.rose,
        COLORS.rose
      );
    });
  }

  // ========== SECTION 04: TINY DETAILS & MICRO-OBSERVATIONS ==========
  w.sectionHeading(
    'SECTION 04',
    'Tiny Details & Micro-Observations',
    'Every filler word, hedging habit, grammar slip, missed cue, and delivery detail noted'
  );

  const mo = report.microObservations;

  // Filler Words Tally
  w.ensureSpace(16);
  w.paragraph('Filler Words Tally', { size: 10, style: 'bold', color: COLORS.ink, after: 1.5 });
  if (mo.fillerTally.length === 0) {
    w.paragraph('Clean delivery — no recurring filler words detected.', { size: 8.8, color: COLORS.emerald, after: 3 });
  } else {
    for (const f of mo.fillerTally) {
      w.ensureSpace(8);
      const impact = w.wrap(f.impactNote || 'Break with a calm silent pause instead.', CONTENT_W - 38, 8.4, 'normal');
      const rowH = Math.max(7, impact.length * 3.8 + 2.5);
      doc.setFillColor(...COLORS.surface);
      doc.roundedRect(MARGIN_X, w.y - 3, CONTENT_W, rowH, 1.2, 1.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(...COLORS.ink);
      doc.text(pdfSafeText(`"${f.word}"`), MARGIN_X + 3, w.y + 1.2);
      doc.setTextColor(...COLORS.amber);
      doc.text(`x${f.count}`, MARGIN_X + 28, w.y + 1.2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.4);
      doc.setTextColor(...COLORS.body);
      impact.forEach((line, li) => {
        doc.text(line, MARGIN_X + 38, w.y + 1.2 + li * 3.8);
      });
      w.y += rowH + 1.2;
    }
    w.y += 2;
  }

  // Hedging & Weak Openers
  if (mo.hedgingAndWeakOpeners.length > 0) {
    w.ensureSpace(16);
    w.paragraph('Hedging & Weak Openers', { size: 10, style: 'bold', color: COLORS.ink, after: 1.5 });
    for (const h of mo.hedgingAndWeakOpeners) {
      w.labeledCard(
        `Used x${h.count}`,
        `"${h.phrase}"`,
        [{ label: 'Stronger alternative', text: h.strongerAlternative, color: COLORS.brand }],
        COLORS.surface,
        COLORS.hairline,
        COLORS.muted
      );
    }
  }

  // Grammar & Word Choice Micro-Slips
  if (mo.grammarAndWordChoice.length > 0) {
    w.ensureSpace(16);
    w.paragraph('Grammar, Phrasing & Word Choice Slips', { size: 10, style: 'bold', color: COLORS.ink, after: 1.5 });
    mo.grammarAndWordChoice.forEach((g, idx) => {
      w.labeledCard(
        `Detail ${idx + 1}  |  ${g.issue}`,
        `Original: "${g.quote}"`,
        [
          { label: 'Natural fix', text: g.fix, color: COLORS.emerald },
          { label: 'Rule / Why', text: g.rule, color: COLORS.muted },
        ],
        COLORS.surface,
        COLORS.hairline,
        COLORS.brand
      );
    });
  }

  if (mo.missedSubQuestions.length > 0) {
    w.ensureSpace(14);
    w.paragraph('Missed Details & Unanswered Sub-Questions', { size: 10, style: 'bold', color: COLORS.ink, after: 1.5 });
    w.bulletList(mo.missedSubQuestions, COLORS.amber, 8.7);
  }

  if (mo.deliveryAndPacingNotes.length > 0) {
    w.ensureSpace(14);
    w.paragraph('Tone, Pacing & Delivery Notes', { size: 10, style: 'bold', color: COLORS.ink, after: 1.5 });
    w.bulletList(mo.deliveryAndPacingNotes, COLORS.brand, 8.7);
  }

  if (mo.repeatedPhrases.length > 0) {
    w.ensureSpace(14);
    w.paragraph('Repeated Phrases Noticed', { size: 10, style: 'bold', color: COLORS.ink, after: 1.5 });
    w.bulletList(mo.repeatedPhrases, COLORS.muted, 8.6);
  }

  // ========== SECTION 05: CURIOSITY THREAD NAVIGATION ==========
  if (report.threadNavigationMap.length > 0) {
    w.sectionHeading(
      'SECTION 05',
      'Curiosity Thread Navigation Map',
      'How well you handled spontaneous follow-up threads'
    );
    for (const th of report.threadNavigationMap) {
      const verdictBg =
        th.verdict === 'strong'
          ? COLORS.emeraldSoft
          : th.verdict === 'missed'
            ? COLORS.roseSoft
            : COLORS.amberSoft;
      const verdictAccent =
        th.verdict === 'strong' ? COLORS.emerald : th.verdict === 'missed' ? COLORS.rose : COLORS.amber;
      w.labeledCard(
        `Thread Verdict: ${th.verdict.toUpperCase()}`,
        th.thread,
        [
          { label: 'How you handled it', text: th.candidateHandling },
          { label: 'Coaching tip', text: th.coachingTip, color: COLORS.ink },
        ],
        verdictBg,
        verdictAccent,
        verdictAccent
      );
    }
  }

  // ========== SECTION 06: TURN-BY-TURN FORENSIC BREAKDOWN ==========
  if (report.turnBreakdowns.length > 0) {
    w.sectionHeading(
      'SECTION 06',
      'Complete Turn-by-Turn Transcript & Coaching',
      'Every question, what you said, subtext noticed, and a sharper rewrite'
    );
    for (const tb of report.turnBreakdowns) {
      const bodyLines: Array<{ label?: string; text: string; color?: readonly [number, number, number]; italic?: boolean }> = [
        { label: 'Your answer', text: tb.candidateQuote, italic: true, color: COLORS.ink },
        { label: 'What the interviewer noticed', text: tb.subtextNoticed },
        { label: 'What the interviewer really wanted', text: tb.interviewerWanted, color: COLORS.brand },
      ];
      if (tb.issues.length > 0) {
        bodyLines.push({ label: 'Issues to fix', text: tb.issues.join(' | '), color: COLORS.rose });
      }
      bodyLines.push({ label: 'Sharper natural rewrite', text: tb.naturalRewrite, color: COLORS.emerald });
      if (tb.phraseUpgrades.length > 0) {
        bodyLines.push({ label: 'Upgrade phrases', text: tb.phraseUpgrades.join('  |  '), color: COLORS.muted });
      }
      w.labeledCard(
        `Turn ${tb.turnIndex}`,
        tb.question,
        bodyLines,
        COLORS.surface,
        COLORS.hairline,
        COLORS.brand
      );
    }
  }

  // ========== SECTION 07: VOCABULARY & PHRASE BANK ==========
  if (report.vocabularyBank.length > 0) {
    w.sectionHeading(
      'SECTION 07',
      'Personalized Vocabulary & Phrase Upgrades',
      'Natural upgrades anchored directly inside your own stories'
    );
    for (const v of report.vocabularyBank) {
      w.labeledCard(
        'Phrase Swap',
        `"${v.weakPhrase}"  ->  "${v.strongerPhrase}"`,
        [{ label: 'In your story', text: v.exampleInYourStory, italic: true, color: COLORS.body }],
        COLORS.brandSoft,
        COLORS.brand,
        COLORS.brand
      );
    }
  }

  // ========== SECTION 08: ACTION PLAN & RETRY QUESTIONS ==========
  if (report.studyPlan.length > 0) {
    w.sectionHeading(
      'SECTION 08',
      'Prioritized Action Plan & Micro-Drills',
      'Targeted drills to turn every weakness caught today into a strength'
    );
    report.studyPlan.forEach((step, idx) => {
      w.labeledCard(
        `Priority ${idx + 1}  |  ${step.timeframe}`,
        step.priorityTitle,
        [
          { label: 'Drill', text: step.specificDrill, color: COLORS.body },
          { label: 'Success metric', text: step.successMetric, color: COLORS.emerald },
        ],
        COLORS.surface,
        COLORS.hairline,
        COLORS.brand
      );
    });
  }

  if (report.retryQuestions.length > 0) {
    w.ensureSpace(22);
    w.paragraph('Custom Retry Questions to Practice Next', {
      size: 10.5,
      style: 'bold',
      color: COLORS.ink,
      after: 2,
    });
    report.retryQuestions.forEach((q, idx) => {
      w.labeledCard(
        `Practice Q${idx + 1}  |  Target: ${q.targetSkill}`,
        q.question,
        [{ label: 'Why practice this', text: q.whyPractice }],
        COLORS.surface,
        COLORS.hairline,
        COLORS.muted
      );
    });
  }

  w.stampFooters();
  return doc;
}

export function downloadFluentraXPdf(report: FluentraXReport): string {
  const doc = buildFluentraXPdf(report);
  const datePart = new Date(report.createdAt).toISOString().slice(0, 10);
  const filename = `FluentraX-Report-${safeFileSegment(report.targetRole)}-${datePart}.pdf`;
  doc.save(filename);
  return filename;
}
