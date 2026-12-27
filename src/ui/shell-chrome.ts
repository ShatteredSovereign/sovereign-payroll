/**
 * Flagship shell chrome for Sovereign Payroll: top bar (crown, Quick Jump, Replay Tutorial, theme toggle),
 * Ctrl+K quick-jump palette, and the replayable interactive tutorial markup.
 */
import { escapeHtml, renderSovereignCrownSvg } from './brand.ts';

/** localStorage key recording that the payroll tutorial was finished or skipped. */
export const TUTORIAL_STORAGE_KEY = 'sov-payroll-tutorial';

const TOPBAR_EMBLEM_SIZE = 30;

interface JumpTarget {
  readonly id: string;
  readonly label: string;
  readonly keywords: string;
}

const JUMP_TARGETS: readonly JumpTarget[] = [
  { id: 'overview', label: 'Overview KPIs', keywords: 'gross net employees contractors remittances' },
  { id: 'company-setup', label: 'Company Setup', keywords: 'legal name ein entity bank check' },
  { id: 'employee-setup', label: 'Employee Setup', keywords: 'w-2 w4 csv import ssn' },
  { id: 'contractor-setup', label: 'Contractor Setup', keywords: '1099 nec tin' },
  { id: 'run-payroll', label: 'Run Payroll', keywords: 'hours bonus preview post export nacha gl' },
  { id: 'payroll-runs', label: 'Payroll Runs', keywords: 'pay run stubs register interactive' },
  { id: 'tax-breakdown', label: 'Withholding, FICA & State Tax Breakdown', keywords: 'federal withholding fica social security medicare louisiana la state suta futa' },
  { id: 'filings-preview', label: 'Form 941 / 940 / W-2 Summary Preview', keywords: '941 940 w-2 w-3 quarterly annual' },
  { id: 'eftps-deposit', label: 'EFTPS Tax Deposit', keywords: 'eftps 94105 94005 federal deposit fica medicare' },
  { id: 'license-updates', label: 'License & Updates', keywords: 'license sov1 activate updates check' },
  { id: 'remittances', label: 'Remittance Tracker', keywords: 'eftps latap portal ach reconciled' },
];

interface TutorialStep {
  readonly target: string;
  readonly title: string;
  readonly body: string;
  readonly check?: string;
  readonly checkLabel?: string;
}

const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { target: 'overview', title: 'Welcome to Sovereign Payroll', body: 'Everything here stays on this machine: the dashboard is served only on 127.0.0.1 with zero telemetry and zero fund custody. The cards summarize employees, contractors, year-to-date gross payroll, and portal remittances.' },
  { target: 'payroll-runs', title: 'Interactive Payroll Runs', body: 'Pick any recorded pay run to inspect its stubs: gross pay, pre-tax deductions, employee taxes, and net pay. Totals tie out to the run register.', check: '.run-pick', checkLabel: 'Select a pay run in the register' },
  { target: 'tax-breakdown', title: 'Withholding, FICA & State Tax Breakdown', body: 'See federal income tax withholding, employee and employer Social Security and Medicare, Additional Medicare, FUTA, SUTA, and state income tax by state, with Louisiana shown separately for LaTAP.' },
  { target: 'filings-preview', title: 'Form 941 / 940 / W-2 Preview', body: 'Preview quarterly Form 941 lines, the annual Form 940 FUTA workpaper, and the W-2/W-3 box summary before you key them into EFTPS or SSA Business Services Online.', check: '.quarter-pick', checkLabel: 'Switch the Form 941 quarter' },
  { target: 'remittances', title: 'Remittance Tracker', body: 'Record direct portal filings and match them to bank ACH debits. Sovereign Payroll never holds or moves funds.' },
  { target: 'overview', title: 'Make It Yours: Theme & Quick Jump', body: 'Switch between Dark Obsidian and Crisp Paper-Light; your choice is remembered on this browser. Press Ctrl+K (or Cmd+K) to jump to any panel.', check: '#theme-toggle', checkLabel: 'Click the theme toggle in the header' },
  { target: 'overview', title: 'Replay Anytime', body: 'Use the Replay Tutorial button in the header whenever you want to walk through this tour again. Use Next / Back, arrow keys, or Esc to skip.', check: '#cmd-open', checkLabel: 'Open Quick Jump with the header button or Ctrl+K' },
];

/** Render the sticky Flagship top bar. */
export function renderTopbar(companyBadge: string): string {
  return [
    '<header class="topbar"><div class="brand">',
    renderSovereignCrownSvg(TOPBAR_EMBLEM_SIZE),
    '<div><div>Sovereign Payroll</div><div class="brand-sub">Loopback-Only 127.0.0.1 · Zero Telemetry</div></div></div>',
    '<div class="actions">',
    `<span class="badge">${escapeHtml(companyBadge)}</span>`,
    '<button id="cmd-open" type="button" aria-haspopup="dialog">Quick Jump <span class="kbd">Ctrl+K</span></button>',
    '<button id="replay-tutorial" type="button">Replay Tutorial</button>',
    '<button id="theme-toggle" type="button" aria-pressed="false">Paper-Light</button>',
    '</div></header>',
  ].join('');
}

function renderPalette(): string {
  const items = JUMP_TARGETS.map((t) => `<button type="button" class="cmd-item" data-target="${t.id}" data-keywords="${escapeHtml(t.keywords)}"><span>${escapeHtml(t.label)}</span><span class="muted mono">#${t.id}</span></button>`).join('');
  return `<div id="cmd-palette" class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick Jump"><div class="modal"><input id="cmd-input" type="search" placeholder="Jump to a panel… (↑↓ to move, Enter to jump, Esc to close)" aria-label="Filter panels" autocomplete="off" /><div id="cmd-list">${items}</div></div></div>`;
}

function renderTutorial(): string {
  const steps = TUTORIAL_STEPS.map((s) => {
    const check = s.check !== undefined ? ` data-check="${escapeHtml(s.check)}" data-check-label="${escapeHtml(s.checkLabel ?? 'Try it now')}"` : '';
    return `<li data-target="${s.target}" data-title="${escapeHtml(s.title)}"${check}>${escapeHtml(s.body)}</li>`;
  }).join('');
  return [
    `<ol id="tour-steps" hidden>${steps}</ol>`,
    '<div id="tour-card" class="tour-card" role="dialog" aria-live="polite" aria-label="Onboarding tutorial" hidden>',
    '<div class="tour-progress"><span id="tour-bar"></span></div>',
    '<div class="muted mono" id="tour-step-count"></div>',
    '<h2 id="tour-title"></h2><p id="tour-body"></p>',
    '<div class="tour-check" id="tour-check" hidden><span aria-hidden="true">▸</span><span id="tour-check-label"></span></div>',
    '<div class="tour-actions"><button id="tour-skip" type="button">Skip</button><span class="spacer"></span>',
    '<button id="tour-back" type="button">Back</button><button id="tour-next" type="button" class="btn-accent">Next</button></div>',
    '</div>',
  ].join('');
}

/** Render the quick-jump palette and tutorial markup placed at the end of <body>. */
export function renderOverlays(): string {
  return renderPalette() + renderTutorial();
}
