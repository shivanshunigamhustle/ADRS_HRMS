// Pure payroll calculations (Spec 6.6). All rates/slabs come from configurable settings and must be
// validated by a compliance consultant against current law before go-live (Spec 1.5, 9.2).
export interface Struct {
  ctc: number;
  basicPct: number;
  hraPctOfBasic: number;
  fixedAllowances: number;
  variableMonthly: number;
  declaredDeductions: number;
}
export interface PayCfg {
  pfWageCeiling: number;
  pfCapped: boolean;
  esiWageLimit: number;
  esiEmployeePct: number;
  esiEmployerPct: number;
  stdDeductionNew: number;
  stdDeductionOld: number;
  ptSlabsMP: { upTo: number | null; amount: number }[];
}
export const round = (n: number) => Math.round(n * 100) / 100;

/** Splits CTC into monthly components. Employer PF + admin/EDLI (13% of capped basic) is part of CTC. */
export function breakup(st: Struct, cfg: PayCfg) {
  const fixedCtc = st.ctc / 12 - st.variableMonthly;
  const ceil = cfg.pfWageCeiling;
  let gross = fixedCtc - 0.13 * ceil;
  if (!cfg.pfCapped || st.basicPct * gross <= ceil) gross = fixedCtc / (1 + 0.13 * st.basicPct);
  const basic = gross * st.basicPct;
  const hra = basic * st.hraPctOfBasic;
  const special = gross - basic - hra - st.fixedAllowances;
  return {
    gross: round(gross),
    basic: round(basic),
    hra: round(hra),
    conveyance: round(st.fixedAllowances),
    special: round(special),
    variable: round(st.variableMonthly),
    valid: special >= 0,
  };
}

export function professionalTax(monthlyGross: number, cfg: PayCfg, state = 'MP') {
  if (state !== 'MP') return 0; // other states: add slabs to settings
  for (const s of cfg.ptSlabsMP) if (s.upTo === null || monthlyGross <= s.upTo) return s.amount;
  return 0;
}

/** Annual tax. New regime slabs (FY 2025-26) and old regime; 4% cess; 87A rebate. */
export function annualTax(taxable: number, regime: 'NEW' | 'OLD') {
  const slabs =
    regime === 'NEW'
      ? [[400000, 0], [800000, 0.05], [1200000, 0.1], [1600000, 0.15], [2000000, 0.2], [2400000, 0.25], [Infinity, 0.3]]
      : [[250000, 0], [500000, 0.05], [1000000, 0.2], [Infinity, 0.3]];
  let tax = 0;
  let prev = 0;
  for (const [limit, rate] of slabs) {
    if (taxable > prev) tax += (Math.min(taxable, limit) - prev) * rate;
    prev = limit;
  }
  const rebateLimit = regime === 'NEW' ? 1200000 : 500000;
  const rebateMax = regime === 'NEW' ? 60000 : 12500;
  if (taxable <= rebateLimit) tax = Math.max(0, tax - rebateMax);
  return round(tax * 1.04);
}

/** Monthly TDS u/s 192: projected annual tax less TDS already deducted, spread over remaining months. */
export function monthlyTds(p: { annualGross: number; regime: 'NEW' | 'OLD'; declared: number; employeePfAnnual: number; tdsPaidYtd: number; remainingMonths: number }, cfg: PayCfg) {
  const std = p.regime === 'NEW' ? cfg.stdDeductionNew : cfg.stdDeductionOld;
  const ded = p.regime === 'OLD' ? Math.min(150000, p.declared + p.employeePfAnnual) : 0; // Sec 80C-type cap; other deductions via declared amount in future
  const taxable = Math.max(0, p.annualGross - std - ded);
  const annual = annualTax(taxable, p.regime);
  return { annualTax: annual, tds: Math.max(0, round((annual - p.tdsPaidYtd) / Math.max(1, p.remainingMonths))) };
}

export interface SlipInput {
  st: Struct;
  paidDays: number;
  daysInMonth: number;
  eligibleDays: number;
  regime: 'NEW' | 'OLD';
  ptState: string;
  employmentType: string;
  extraEarnings: { name: string; amount: number }[];
  extraDeductions: { name: string; amount: number }[];
  reimbursement: number;
  loanEmi: number;
  tdsPaidYtd: number;
  remainingMonths: number;
}

export function computeSlip(i: SlipInput, cfg: PayCfg) {
  const b = breakup(i.st, cfg);
  const k = i.paidDays / i.daysInMonth;
  const e = (x: number) => round(x * k);
  const earnings = [
    { name: 'Basic', amount: e(b.basic) },
    { name: 'HRA', amount: e(b.hra) },
    ...(b.conveyance ? [{ name: 'Conveyance / Medical', amount: e(b.conveyance) }] : []),
    { name: 'Special Allowance', amount: e(b.special) },
    ...(b.variable ? [{ name: 'Variable / Incentive', amount: e(b.variable) }] : []),
    ...i.extraEarnings,
  ];
  const fixedEarned = e(b.basic) + e(b.hra) + e(b.conveyance) + e(b.special);
  const grossTaxable = earnings.reduce((a, x) => a + x.amount, 0);
  if (i.reimbursement) earnings.push({ name: 'Reimbursements (non-taxable)', amount: round(i.reimbursement) });
  const gross = round(earnings.reduce((a, x) => a + x.amount, 0));

  const basicEarned = e(b.basic);
  const pfWage = cfg.pfCapped ? Math.min(basicEarned, cfg.pfWageCeiling) : basicEarned;
  const pfEe = Math.round(pfWage * 0.12);
  const esiApplicable = b.gross + b.variable <= cfg.esiWageLimit && i.employmentType !== 'CONSULTANT';
  const esiEe = esiApplicable ? Math.ceil(fixedEarned * cfg.esiEmployeePct) : 0;
  const esiEr = esiApplicable ? Math.ceil(fixedEarned * cfg.esiEmployerPct) : 0;
  const pt = i.employmentType === 'CONSULTANT' ? 0 : professionalTax(grossTaxable, cfg, i.ptState);
  const t = i.employmentType === 'CONSULTANT'
    ? { tds: round(grossTaxable * 0.1), annualTax: 0 } // Sec. 194J flat 10%
    : monthlyTds({ annualGross: (b.gross + b.variable) * 12, regime: i.regime, declared: i.st.declaredDeductions, employeePfAnnual: pfEe * 12, tdsPaidYtd: i.tdsPaidYtd, remainingMonths: i.remainingMonths }, cfg);
  const tdsMonthly = i.employmentType === 'CONSULTANT' ? t.tds : round(t.tds * (i.paidDays > 0 ? 1 : 0));

  const deductions = [
    ...(pfEe ? [{ name: 'Provident Fund', amount: pfEe }] : []),
    ...(esiEe ? [{ name: 'ESI', amount: esiEe }] : []),
    ...(pt ? [{ name: 'Professional Tax', amount: pt }] : []),
    ...(tdsMonthly ? [{ name: 'Income Tax (TDS)', amount: tdsMonthly }] : []),
    ...(i.loanEmi ? [{ name: 'Loan / Advance EMI', amount: round(i.loanEmi) }] : []),
    ...i.extraDeductions,
  ];
  const totalDed = round(deductions.reduce((a, x) => a + x.amount, 0));
  const employer = [
    { name: 'Employer PF', amount: Math.round(pfWage * 0.12) },
    { name: 'EDLI / PF Admin', amount: Math.round(pfWage * 0.01) },
    ...(esiEr ? [{ name: 'Employer ESI', amount: esiEr }] : []),
    { name: 'Gratuity provision', amount: round((basicEarned * 15) / 26 / 12) },
  ];
  return {
    earnings, deductions, employer, gross, totalDed, net: round(gross - totalDed), tds: tdsMonthly,
    lopDays: round(i.eligibleDays - i.paidDays), componentsValid: b.valid,
  };
}

// ---------- number to words (Indian system) ----------
const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : ''));
export function rupeesInWords(amount: number) {
  let n = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - n) * 100);
  if (n === 0 && !paise) return 'Rupees Zero only';
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thou = Math.floor(n / 1e3); n %= 1e3;
  const hund = Math.floor(n / 100); n %= 100;
  if (crore) parts.push(two(crore) + ' Crore');
  if (lakh) parts.push(two(lakh) + ' Lakh');
  if (thou) parts.push(two(thou) + ' Thousand');
  if (hund) parts.push(ones[hund] + ' Hundred');
  if (n) parts.push(two(n));
  return `Rupees ${parts.join(' ')}${paise ? ' and ' + two(paise) + ' Paise' : ''} only`;
}
