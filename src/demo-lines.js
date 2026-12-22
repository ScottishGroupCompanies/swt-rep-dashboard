/**
 * Fake film lines for Jenny's demo quotes.
 * Demo quotes are not Zoho estimates, so the calculator has no job for them.
 * These rows are invented for the demo sheet. They are not sales data.
 */
import { computeCommission } from "./commission.js";

function isJennyName(name) {
  return String(name || "").replace(/\u00a0/g, " ").trim().replace(/\s+/g, " ").toLowerCase() === "jenny";
}

const DEMO_QUOTES = new Set(["WT-03725", "WT-03726", "WT-03727", "WT-03728"]);
const DEMO_RATE = 0.15;

function film(fields) {
  return {
    itemName: fields.itemName,
    description: fields.description,
    film: fields.film,
    catalogProduct: fields.film,
    sellPerSf: fields.sellPerSf,
    pricingGroup: fields.pricingGroup,
    sf: fields.sf,
    quoteLineAmount: fields.price,
    listAmount: fields.list,
    removal: fields.removal === true,
    cBond: fields.cBond === true,
    french: fields.french === true,
    lump: fields.lump === true,
  };
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function dollars(cents) {
  if (cents == null || cents === "") return null;
  const amount = Number(cents);
  return Number.isFinite(amount) ? round2(amount / 100) : null;
}

const FIXTURES = {
  "WT-03725": {
    location: "CO - Denver",
    quoteAmount: 1864.16,
    listAmount: 1980.4,
    commissionableAmount: 1792.46,
    rate: 0.15,
    lines: [
      film({ itemName: "Window Film", description: "Office 36x48 (2) Prestige 70", film: "Prestige 70", sellPerSf: 14, pricingGroup: 4, sf: 24, price: 336, list: 336 }),
      film({ itemName: "Window Film", description: "Lobby 48x72 (1) Night Vision 25", film: "Night Vision 25", sellPerSf: 16, pricingGroup: 5, sf: 24, price: 384, list: 384 }),
      film({ itemName: "Window Film", description: "Conference 60x84 (3) Ceramic 40", film: "Ceramic 40", sellPerSf: 12.5, pricingGroup: 3, sf: 105, price: 1072.46, list: 1312.5 }),
    ],
    listDetail: { bulkDiscountRate: 0.05, bulkDiscount: 52.1, bulkDiscountBase: 1042, highestPricingGroup: 5, bulkDiscountThreshold: 1000 },
    excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 71.7, reason: "Fee" }],
    discountLines: [],
  },
  "WT-03726": {
    location: "CO - Boulder",
    quoteAmount: 742.56,
    listAmount: 812,
    commissionableAmount: 714,
    rate: 0.15,
    lines: [
      film({ itemName: "Window Film", description: "Reception 42x60 (2) Affinity 15", film: "Affinity 15", sellPerSf: 11, pricingGroup: 2, sf: 35, price: 385, list: 385 }),
      film({ itemName: "Film Removal", description: "Reception 42x60 (2) existing film removal", film: "Film removal", sellPerSf: 1.25, pricingGroup: 2, sf: 35, price: 43.75, list: 43.75, removal: true }),
      film({ itemName: "Window Film", description: "Break room 30x36 (4) Night Vision 35", film: "Night Vision 35", sellPerSf: 15, pricingGroup: 5, sf: 30, price: 285.25, list: 450 }),
    ],
    listDetail: { bulkDiscountRate: 0.02, bulkDiscount: 16.78, bulkDiscountBase: 838.75, highestPricingGroup: 5, bulkDiscountThreshold: 500 },
    excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 28.56, reason: "Fee" }],
    discountLines: [],
  },
  "WT-03727": {
    location: "CO - Fort Collins",
    quoteAmount: 1291.68,
    listAmount: 1410.5,
    commissionableAmount: 1242,
    rate: 0.15,
    lines: [
      film({ itemName: "Window Film", description: "Storefront 72x96 (2) Prestige 40", film: "Prestige 40", sellPerSf: 18, pricingGroup: 6, sf: 96, price: 980, list: 1728 }),
      film({ itemName: "C-Bond", description: "Storefront 72x96 (2) C-Bond", film: "C-Bond", sellPerSf: 1.25, pricingGroup: 6, sf: 96, price: 120, list: 120, cBond: true }),
      film({ itemName: "French Panes", description: "Entry 36x80 French panes", film: "French panes", sellPerSf: null, pricingGroup: 6, sf: 20, price: 142, list: 60, french: true }),
    ],
    listDetail: { bulkDiscountRate: 0.07, bulkDiscount: 88.2, bulkDiscountBase: 1260, highestPricingGroup: 6, bulkDiscountThreshold: 1000 },
    excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 49.68, reason: "Fee" }],
    discountLines: [],
  },
  "WT-03728": {
    location: "CO - Denver",
    quoteAmount: 520,
    listAmount: 500,
    commissionableAmount: 500,
    rate: 0.15,
    lines: [
      film({ itemName: "Labor only install", description: "Shop floor lump sum install", film: "Labor only", sellPerSf: null, pricingGroup: null, sf: null, price: 500, list: 500, lump: true }),
    ],
    listDetail: { bulkDiscountRate: 0, bulkDiscount: 0, bulkDiscountBase: 500, highestPricingGroup: 1, bulkDiscountThreshold: 500 },
    excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: 20, reason: "Fee" }],
    discountLines: [],
  },
};

function fixtureCommission(fixture) {
  const math = computeCommission(fixture.rate, fixture.commissionableAmount, fixture.listAmount, { managerApproved: false, paidByCard: false });
  return math?.commission ?? null;
}

const DEMO_SCENES = {
  "WT-03725": { price: "oversold", quote: "match" },
  "WT-03726": { price: "at_list", quote: "match" },
  "WT-03727": { price: "undersold", quote: "mismatch" },
  "WT-03728": { price: "no_list", quote: "match" },
  "WT-03729": { price: "undersold", quote: "match" },
  "WT-03730": { price: "floor", quote: "match" },
  "WT-03724": { price: "floor_approved", quote: "match" },
};

function generatedFixture(row) {
  const commission = dollars(row?.total_comm) ?? 0;
  const sale = dollars(row?.job_total);
  const quote = demoQuoteKey(`${row?.zoho || ""} ${row?.job_no || ""}`);
  const scene = DEMO_SCENES[quote] || { price: "at_list", quote: "match" };
  const sheet = sale && sale > 0 ? sale : (commission > 0 ? round2((commission / DEMO_RATE) * 1.04) : 100);
  const quoteAmount = scene.quote === "mismatch" ? round2(sheet * 0.92) : sheet;
  const charged = round2(quoteAmount / 1.04);
  const fee = round2(quoteAmount - charged);
  let list = charged;
  if (scene.price === "oversold") list = round2(charged * 0.9);
  if (scene.price === "undersold") list = round2(charged / 0.95);
  if (scene.price === "floor" || scene.price === "floor_approved") list = round2(charged / 0.85);
  if (scene.price === "no_list") list = null;
  const first = round2(charged * 0.6);
  const second = round2(charged - first);
  const location = String(row?.loc || "CO - Denver");
  const lines = scene.price === "no_list"
    ? [film({ itemName: "Labor only install", description: "Shop floor lump sum install", film: "Labor only", sellPerSf: null, pricingGroup: null, sf: null, price: charged, list: null, lump: true })]
    : [
      film({
        itemName: "Window Film",
        description: "Office 36x48 (2) Prestige 70",
        film: "Prestige 70",
        sellPerSf: 14,
        pricingGroup: 4,
        sf: 24,
        price: first,
        list: list == null ? null : round2(list * 0.6),
      }),
      film({
        itemName: "Window Film",
        description: "Lobby 48x72 (1) Night Vision 25",
        film: "Night Vision 25",
        sellPerSf: 16,
        pricingGroup: 5,
        sf: 24,
        price: second,
        list: list == null ? null : round2(list - round2(list * 0.6)),
      }),
    ];
  return {
    location,
    quoteAmount,
    listAmount: list,
    commissionableAmount: charged,
    rate: DEMO_RATE,
    commission,
    managerApproved: scene.price === "floor_approved",
    lines,
    listDetail: {
      bulkDiscountRate: 0,
      bulkDiscount: 0,
      bulkDiscountBase: list || charged,
      highestPricingGroup: 5,
      bulkDiscountThreshold: 500,
    },
    excludedLines: [{ name: "4% Fee", description: "4% Fee", amount: fee, reason: "Fee" }],
    discountLines: [],
  };
}

export function demoQuoteKey(quote) {
  const match = String(quote || "").toUpperCase().match(/WT-\d+/);
  return match ? match[0] : "";
}

export function isDemoLineQuote(row) {
  return isJennyName(row?.rep) && row?.company === "SWT";
}

function chosenFixture(row) {
  const quote = demoQuoteKey(`${row?.zoho || ""} ${row?.job_no || ""}`);
  const named = FIXTURES[quote];
  const sheetCommission = dollars(row?.total_comm);
  const sheetSale = dollars(row?.job_total);
  const namedFits = named && (sheetCommission == null || Math.abs((fixtureCommission(named) ?? 0) - sheetCommission) < 0.02) && (sheetSale == null || Math.abs(named.quoteAmount - sheetSale) < 0.02 || Math.abs(named.commissionableAmount - sheetSale) < 0.02);
  if (namedFits) return { quote: quote || "DEMO", fixture: named };
  return { quote: quote || demoQuoteKey(row?.client) || "DEMO", fixture: generatedFixture(row) };
}

/** Calculator-shaped job for a Jenny demo row, or null when the row is not Jenny's SWT demo. */
export function demoCalculatorJob(row) {
  if (!isDemoLineQuote(row)) return null;
  const chosen = chosenFixture(row);
  const fixture = chosen.fixture;
  return {
    status: "demo",
    quote: chosen.quote,
    fetchedAt: null,
    job: {
      quoteNumber: chosen.quote,
      estimateNumber: chosen.quote,
      jobNumber: row?.job_no || chosen.quote,
      customer: row?.client || "",
      location: fixture.location,
      dateSold: row?.date_sold || "",
      acceptedDate: row?.date_sold || "",
      status: "demo",
      filmType: fixture.lines.map((line) => line.film).filter(Boolean).join(", "),
      quoteAmount: fixture.quoteAmount,
      listAmount: fixture.listAmount,
      commissionableAmount: fixture.commissionableAmount,
      rate: fixture.rate,
      commission: fixture.commission ?? fixtureCommission(fixture),
      managerApproved: fixture.managerApproved === true,
      paidByCreditCard: false,
      lines: fixture.lines,
      listDetail: fixture.listDetail,
      excludedLines: fixture.excludedLines,
      discountLines: fixture.discountLines,
      flags: [],
    },
  };
}

export { DEMO_QUOTES };
