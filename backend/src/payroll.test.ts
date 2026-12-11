import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakup, computeSlip, annualTax, professionalTax, rupeesInWords, type PayCfg } from './payrollCalc.js';
import { verhoeff } from './core.js';

const cfg: PayCfg = {
  pfWageCeiling: 15000, pfCapped: true, esiWageLimit: 21000, esiEmployeePct: 0.0075, esiEmployerPct: 0.0325, stdDeductionNew: 75000, stdDeductionOld: 50000,
  ptSlabsMP: [{ upTo: 18750, amount: 0 }, { upTo: 25000, amount: 125 }, { upTo: 33333, amount: 167 }, { upTo: null, amount: 208 }],
};
const st = { ctc: 900000, basicPct: 0.5, hraPctOfBasic: 0.4, fixedAllowances: 1600, variableMonthly: 0, declaredDeductions: 0 };
const base = { st, paidDays: 30, daysInMonth: 30, eligibleDays: 30, regime: 'NEW' as const, ptState: 'MP', employmentType: 'PERMANENT', extraEarnings: [], extraDeductions: [], reimbursement: 0, loanEmi: 0, tdsPaidYtd: 0, remainingMonths: 12 };

test('CTC breakup: components add up to gross and gross + employer PF = monthly CTC', () => {
  const b = breakup(st, cfg);
  assert.equal(Math.round(b.basic + b.hra + b.conveyance + b.special), Math.round(b.gross));
  assert.ok(Math.abs(b.gross + 0.13 * 15000 - st.ctc / 12) < 1);
  assert.ok(b.valid);
});

test('PF is 12% of wages capped at the ceiling; ESI not applicable above limit', () => {
  const s = computeSlip(base, cfg);
  assert.equal(s.deductions.find((d) => d.name === 'Provident Fund')?.amount, 1800);
  assert.equal(s.deductions.find((d) => d.name === 'ESI'), undefined);
});

test('ESI applies at low wages', () => {
  const s = computeSlip({ ...base, st: { ...st, ctc: 216000, fixedAllowances: 0 } }, cfg);
  assert.ok((s.deductions.find((d) => d.name === 'ESI')?.amount ?? 0) > 0);
});

test('LOP pro-rates earnings: half the month paid gives half the gross', () => {
  const full = computeSlip(base, cfg);
  const half = computeSlip({ ...base, paidDays: 15, eligibleDays: 30 }, cfg);
  assert.ok(Math.abs(half.earnings.reduce((a, e) => a + e.amount, 0) - full.earnings.reduce((a, e) => a + e.amount, 0) / 2) < 2);
  assert.equal(half.lopDays, 15);
});

test('net pay = gross - deductions and is never negative for a normal structure', () => {
  const s = computeSlip({ ...base, loanEmi: 5000 }, cfg);
  assert.equal(Math.round((s.gross - s.totalDed) * 100) / 100, s.net);
  assert.ok(s.net > 0);
});

test('new-regime tax: nil up to ₹12L taxable (87A), positive above', () => {
  assert.equal(annualTax(1200000, 'NEW'), 0);
  assert.ok(annualTax(1600000, 'NEW') > 0);
  // 4-8L @5% = 20k, 8-12L @10% = 40k, 12-16L @15% = 60k -> 120k * 1.04
  assert.equal(annualTax(1600000, 'NEW'), 124800);
});

test('Madhya Pradesh professional-tax slabs', () => {
  assert.equal(professionalTax(15000, cfg), 0);
  assert.equal(professionalTax(20000, cfg), 125);
  assert.equal(professionalTax(30000, cfg), 167);
  assert.equal(professionalTax(80000, cfg), 208);
});

test('TDS true-up: later months deduct less when more tax was already paid', () => {
  const hi = { ...base, st: { ...st, ctc: 3000000 } };
  const a = computeSlip({ ...hi, tdsPaidYtd: 0 }, cfg).tds;
  const b = computeSlip({ ...hi, tdsPaidYtd: 100000, remainingMonths: 11 }, cfg).tds;
  assert.ok(a > 0 && b < a * 12);
});

test('net pay in words uses Indian numbering', () => {
  assert.equal(rupeesInWords(125000), 'Rupees One Lakh Twenty Five Thousand only');
  assert.equal(rupeesInWords(0), 'Rupees Zero only');
});

test('Aadhaar Verhoeff checksum', () => {
  assert.equal(verhoeff('234567890124'), true);
  assert.equal(verhoeff('234567890123'), false);
  assert.equal(verhoeff('12345'), false);
});
