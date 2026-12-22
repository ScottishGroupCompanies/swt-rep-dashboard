import assert from "node:assert/strict";
import test from "node:test";
import { mathFromCalculator } from "../src/commission-math.js";
import { demoCalculatorJob } from "../src/demo-lines.js";
import { confidentMatch, sheetQuote } from "../src/quote-match.js";
import { renderCommissionMath } from "../src/commission-page.js";
import { baselineBreakdown, quoteCheck } from "../src/accounting.js";
import { renderAccountingPage } from "../src/accounting-page.js";

test("a demo row with commission gets calculator math that matches Total Comm", () => {
  const row = {
    company: "SWT",
    rep: "Jenny",
    client: "Demo Hall",
    zoho: "WT-03723",
    job_no: "WT-03723",
    job_total: 50000,
    total_comm: 7500,
    date_sold: "2026-04-04",
    loc: "CO - Denver",
    validated: true,
  };
  const calculator = demoCalculatorJob(row);
  assert.equal(calculator.status, "demo");
  assert.ok(calculator.job.lines.length >= 2);
  const math = mathFromCalculator(row, calculator);
  assert.equal(math.commission, 75);
  assert.equal(math.sheetCommission, 75);
  assert.equal(math.source, "demo");
  const html = renderCommissionMath(math);
  assert.match(html, /Zoho quote/);
  assert.equal(html.includes("Quote check"), false);
  assert.equal(html.includes("before sending to rep"), false);
  assert.match(html, /Prestige 70/);
  assert.match(html, /\$75\.00/);
  assert.equal(html.includes("Calculator lines are not available"), false);
});

test("a named demo fixture stays in use when its commission matches the sheet", () => {
  const calculator = demoCalculatorJob({
    company: "SWT",
    rep: "Jenny",
    zoho: "WT-03725",
    job_no: "WT-03725",
  });
  assert.equal(calculator.job.lines[0].film, "Prestige 70");
  assert.equal(calculator.job.commissionableAmount, 1792.46);
});

test("quote matching accepts one confident job and rejects two", () => {
  const row = {
    company: "SWT",
    rep: "Blake Sample",
    client: "Sample Shop",
    job_no: "",
    zoho: "",
    date_sold: "2026-04-04",
    job_total: 100000,
  };
  const job = {
    quoteNumber: "WT-01010",
    rep: "Blake Sample",
    customer: "Sample Shop",
    acceptedDate: "2026-04-06",
    commissionableAmount: 1000,
    quoteAmount: 1040,
  };
  assert.equal(confidentMatch(row, [job]).quoteNumber, "WT-01010");
  assert.equal(confidentMatch(row, [job, { ...job, quoteNumber: "WT-01011" }]), null);
  assert.equal(confidentMatch(row, [{ ...job, rep: "Amy Sample" }]), null);
  assert.equal(sheetQuote({ zoho: "WT-01010-QT01" }), "WT-01010");
});

test("accounting and Show math use the same quote summary, including list and difference", () => {
  const row = {
    company: "SWT",
    rep: "Dana Hojnacki",
    client: "Sample Shop",
    zoho: "WT-01020",
    job_no: "WT-01020",
    job_total: 35000,
    total_comm: 2356,
    date_sold: "2026-04-04",
    validated: true,
  };
  const calculator = {
    status: "ok",
    quote: "WT-01020",
    job: {
      quoteNumber: "WT-01020",
      estimateNumber: "WT-01020-QT01",
      jobNumber: "WT-01020-QT01",
      customer: "Sample Shop",
      location: "CO - Sample",
      status: "invoiced",
      quoteAmount: 350,
      listAmount: 336.54,
      commissionableAmount: 336.54,
      rate: 0.07,
      commission: 23.56,
      managerApproved: false,
      paidByCreditCard: false,
      lines: [{
        itemName: "Window Film",
        description: "Office 36x36 (1) Sample Film",
        film: "Sample Film",
        sellPerSf: 37.3933,
        sf: 9,
        quoteLineAmount: 336.54,
        listAmount: 336.54,
      }],
      listDetail: { bulkDiscountRate: 0, bulkDiscount: 0, bulkDiscountBase: 336.54 },
      excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 13.46, reason: "Fee" }],
      discountLines: [],
    },
  };
  const job = baselineBreakdown(row, calculator);
  assert.equal(job.amounts.filmTotal, 336.54);
  assert.equal(job.amounts.fee, 13.46);
  assert.equal(job.amounts.totalCost, 350);
  assert.equal(job.amounts.charged, 336.54);
  assert.equal(job.amounts.list, 336.54);
  assert.equal(job.amounts.difference, 0);
  assert.equal(job.amounts.commission, 23.56);
  assert.equal(job.amounts.commissionOverUnder, 0);
  assert.equal(job.amounts.managerApproved, false);
  assert.equal(job.amounts.paidByCard, false);
  const html = renderCommissionMath(mathFromCalculator(row, calculator));
  assert.match(html, /Film Total/);
  assert.match(html, /\$336\.54/);
  assert.match(html, /\$13\.46/);
  assert.match(html, /\$23\.56/);
  assert.match(html, /Difference \(list vs charged\)/);
  assert.equal(html.includes("List not verified"), false);
});

test("a sent quote is labeled and pays no commission", () => {
  const row = {
    company: "SWT",
    rep: "Blake Sample",
    client: "Sample Shop",
    zoho: "WT-01021",
    job_no: "WT-01021",
    job_total: 377944,
    total_comm: 5000,
    validated: false,
  };
  const calculator = {
    status: "ok",
    quote: "WT-01021",
    job: {
      quoteNumber: "WT-01021",
      status: "sent",
      quoteAmount: 3779.44,
      listAmount: null,
      commissionableAmount: 3634.08,
      rate: 0.15,
      commission: 0,
      lines: [{
        itemName: "Privacy Film",
        description: "Storefront lump sum privacy film",
        film: "Privacy Film",
        sf: 1,
        quoteLineAmount: 3634.08,
        listAmount: null,
        lump: true,
      }],
      excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 145.36, reason: "Fee" }],
      discountLines: [],
    },
  };
  const job = baselineBreakdown(row, calculator);
  assert.equal(job.quoteStatusLabel, "Quote not accepted yet");
  assert.equal(job.amounts.commission, 0);
  assert.match(job.listNote, /List not verified/);
  assert.match(job.lines[0].description, /lump sum/);
  assert.ok(job.flags.includes("Needs review"));
  assert.equal(job.quoteCheck.state, "match");
});

test("quote check explains a match and a mismatch without a list dollar tag", () => {
  const match = quoteCheck(
    { job_total: 35000 },
    { quoteNumber: "WT-01020", status: "invoiced", quoteAmount: 350, commissionableAmount: 336.54 },
  );
  assert.equal(match.state, "match");
  assert.equal(match.label, "Matches Zoho quote");
  const miss = quoteCheck(
    { job_total: 2000000 },
    { quoteNumber: "WT-01022", status: "accepted", quoteAmount: 9706.66, commissionableAmount: 9333.33 },
  );
  assert.equal(miss.state, "mismatch");
  assert.match(miss.sentence, /higher than the Zoho quote/);
  const html = renderAccountingPage({
    tab: "jobs",
    company: "all",
    rep: "all",
    status: "all",
    q: "",
    stage: "validate",
    list: {
      count: 1,
      jobs: [{ id: "SWT:x", rep: "Dana", company: "SWT", customer: "Sample", zoho: "WT-01022", statusLabel: "Pending", commission: 1, issue: "Quote mismatch", quoteCheck: miss, workflow: { validator: "Validated" } }],
      stages: [{ id: "validate", label: "Validate & send to rep" }],
      stageCounts: { validate: 1 },
    },
  });
  assert.match(html, /Quote mismatch/);
  assert.equal(html.includes("Needs check"), false);
  assert.match(html, />Open</);
  assert.equal(html.includes("Send to rep"), false);
  assert.equal(html.includes("Select all"), false);
  assert.equal(html.includes("Sheet total $"), false);
  assert.match(html, /Validate &amp; send to rep|Validate & send to rep/);
  const opened = renderAccountingPage({ tab: "jobs", job: { ...baselineBreakdown({ company: "SWT", rep: "Dana", client: "Sample", job_no: "WT-01022", zoho: "WT-01022", job_total: 2000000, total_comm: 0 }, { status: "ok", job: { quoteNumber: "WT-01022", status: "accepted", quoteAmount: 9706.66, commissionableAmount: 9333.33, lines: [], excludedLines: [], discountLines: [] } }), workflow: {} } });
  assert.match(opened, /Quote check/);
  assert.match(opened, /Sheet vs Zoho quote/);
  assert.match(opened, /higher than the Zoho quote/);
  assert.ok(opened.lastIndexOf(">Send to rep</button>") > opened.indexOf("Quote check"));
});

test("a demo quote uses the sheet job total for charged and list", () => {
  const row = {
    company: "SWT",
    rep: "Jenny",
    zoho: "WT-03729",
    job_no: "WT-03729",
    job_total: 2000000,
    total_comm: 140000,
    validated: true,
  };
  const job = demoCalculatorJob(row).job;
  assert.equal(job.commissionableAmount, 20000);
  assert.equal(job.quoteAmount, 20000);
  assert.ok(job.listAmount > job.commissionableAmount);
  const breakdown = baselineBreakdown(row, demoCalculatorJob(row));
  assert.equal(breakdown.amounts.charged, 20000);
  assert.equal(breakdown.priceVerdict.state, "undersold");
});

test("missing film and square footage stay visible on the breakdown", () => {
  const row = {
    company: "SWT",
    rep: "Blake Sample",
    client: "Sample Shop",
    zoho: "WT-01012",
    job_no: "WT-01012",
    job_total: 100000,
    total_comm: 15000,
    validated: false,
  };
  const calculator = {
    status: "ok",
    quote: "WT-01012",
    job: {
      quoteNumber: "WT-01012",
      jobNumber: "WT-01012",
      customer: "Sample Shop",
      location: "CO - Denver",
      status: "invoiced",
      filmType: "",
      quoteAmount: 1040,
      listAmount: null,
      commissionableAmount: 1000,
      rate: 0.15,
      lines: [{ itemName: "Window Film", description: "Office", film: "", sf: null, quoteLineAmount: 1000, listAmount: null }],
      excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 40, reason: "Fee" }],
      discountLines: [],
    },
  };
  const job = baselineBreakdown(row, calculator);
  assert.match(job.lines[0].flags, /Film is missing/);
  assert.match(job.lines[0].flags, /Square footage is missing/);
  const html = renderCommissionMath(mathFromCalculator(row, calculator));
  assert.match(html, /Film is missing/);
  assert.match(html, /Square footage is missing/);
  assert.match(html, /Needs review/);
  assert.match(html, /WT-01012/);
});
