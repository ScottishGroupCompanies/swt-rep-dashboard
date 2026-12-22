import { monthCommission, monthOptions } from "./commission-months.js";
import { isSectionOpen, LIST_LIMITS, listFooter, readListVisible } from "./dashboard.js";
import { formatPayoutDate, groupPayouts, totalsFromPublic } from "./payouts.js";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function inYear(row, year) {
  return year === "all" || String(row?.year || "") === year;
}

function sumDollars(rows, field) {
  return rows.reduce((total, row) => total + Math.round((Number(row[field]) || 0) * 100), 0) / 100;
}

export function commissionYears(commission) {
  const years = new Set();
  const add = (row) => {
    if (/^\d{4}$/.test(String(row?.year || ""))) years.add(String(row.year));
  };
  for (const company of ["swt", "ssg"]) {
    for (const row of commission?.[company]?.rows || []) add(row);
    for (const group of commission?.[company]?.reps || []) {
      for (const row of group.rows || []) add(row);
    }
  }
  for (const row of commission?.pending?.rows || []) add(row);
  return [...years].sort((a, b) => b.localeCompare(a));
}

function approvedRows(commission) {
  const rows = [];
  for (const company of ["swt", "ssg"]) {
    const block = commission?.[company];
    if (!block) continue;
    if (commission.scope === "all" && block.reps?.length) {
      for (const group of block.reps) {
        for (const row of group.rows || []) rows.push({ ...row, company: row.company || company.toUpperCase(), name: row.name || group.name });
      }
    } else {
      for (const row of block.rows || []) rows.push({ ...row, company: row.company || company.toUpperCase() });
    }
  }
  return rows;
}

function filterBlock(block, year) {
  const rows = (block?.rows || []).filter((row) => inYear(row, year));
  const reps = (block?.reps || [])
    .map((group) => {
      const groupRows = (group.rows || []).filter((row) => inYear(row, year));
      return { ...group, rows: groupRows, totals: totalsFromPublic(groupRows) };
    })
    .filter((group) => group.rows.length);
  return { ...(block || {}), rows, reps, totals: totalsFromPublic(rows) };
}

export function omitQueuedPending(commission) {
  const source = commission || {};
  const queue = source.approval?.open ? [...(source.approval.items || []), ...(source.approval.answered || source.approval.agreed || [])] : [];
  if (!queue.length) return source;
  const hidden = new Set(queue.map((item) => `${item.company}:${item.jobNo || item.quote || ""}`));
  const rows = (source.pending?.rows || []).filter((row) => !hidden.has(`${row.company}:${row.jobNo || ""}`));
  if (rows.length === (source.pending?.rows || []).length) return source;
  const cents = (field) => rows.reduce((total, row) => total + Math.round((Number(row[field]) || 0) * 100), 0);
  return {
    ...source,
    pending: {
      ...(source.pending || {}),
      count: rows.length,
      totalComm: cents("totalComm") / 100,
      jobTotal: cents("jobTotal") / 100,
      rows,
    },
  };
}

function approvalValue(line) {
  if (line?.text != null && line.text !== "") return esc(line.text);
  return money.format(line?.amount || 0);
}

function approvalBreakdown(lines) {
  if (!lines?.length) return "";
  return `<dl class="approval-math">${lines
    .map((line) => `<div><dt>${esc(line.label)}</dt><dd>${approvalValue(line)}</dd></div>`)
    .join("")}</dl>`;
}

function shownNumber(value) {
  if (value == null || value === "") return "—";
  return esc(value);
}

function shownMoney(value) {
  if (value == null || value === "") return "—";
  return money.format(value);
}

function rateText(rate) {
  if (rate == null || rate === "") return "—";
  return `${esc(roundRate(rate))}%`;
}

function roundRate(rate) {
  return Math.round(Number(rate) * 10000) / 100;
}

function percentText(value) {
  if (value == null || value === "") return "—";
  const amount = Number(value);
  const sign = amount > 0 ? "+" : "";
  return `${sign}${esc(amount)}%`;
}

function lineSize(line) {
  const bits = [];
  if (line.width !== "" && line.width != null && line.height !== "" && line.height != null) bits.push(`${line.width} × ${line.height} in`);
  if (line.qty !== "" && line.qty != null) bits.push(`qty ${line.qty}`);
  if (line.sqft !== "" && line.sqft != null) bits.push(`${line.sqft} sq ft`);
  return bits.join(", ") || "—";
}

export function renderQuoteCheck(check) {
  if (!check) return "";
  const tone = check.state === "match" ? "ok" : check.state === "mismatch" ? "warn" : "muted";
  const quoteTotal = check.quoteTotal == null ? "—" : money.format(check.quoteTotal);
  const difference = check.difference == null ? "—" : money.format(check.difference);
  const quoteBits = [check.quoteNumber, check.status].filter(Boolean).join(" · ");
  return `<section class="quote-check ${tone}">
    <h3>Quote check</h3>
    <p class="quote-check-state">${esc(check.label || "")}</p>
    <dl>
      <div><dt>Sheet job total</dt><dd>${money.format(check.sheetTotal || 0)}</dd></div>
      <div><dt>${String(check.label || "").includes("demo") || check.status === "demo" ? "Demo quote total" : "Zoho quote total"}</dt><dd>${quoteTotal}${quoteBits ? ` <span class="caption">${esc(quoteBits)}</span>` : ""}</dd></div>
      <div><dt>Difference</dt><dd>${difference}</dd></div>
    </dl>
    <p>${esc(check.sentence || "")}</p>
  </section>`;
}

export function renderCommissionMath(math) {
  if (!math) return "";
  if (math.company === "SSG" || math.source === "sheet") {
    return `<dl class="approval-math commission-math">
      <div><dt>Sale</dt><dd>${shownMoney(math.sale)}</dd></div>
      <div><dt>Rate</dt><dd>${rateText(math.rate)}</dd></div>
      <div><dt>Commission</dt><dd>${shownMoney(math.commission)}</dd></div>
    </dl>${math.note ? `<p class="caption">${esc(math.note)}</p>` : ""}`;
  }
  const lines = math.lines || [];
  const table = lines.length
    ? `<div class="scroll"><table class="jobs approval-lines"><thead><tr><th>Room</th><th>Film</th><th>Item</th><th>Description</th><th>Size</th><th>Sq. Ft.</th><th>$/SF</th><th>List</th><th>Charged</th><th>Flags</th></tr></thead><tbody>${lines.map((line) => `<tr>
        <td>${esc(line.room || "—")}</td>
        <td>${esc(line.film || "—")}</td>
        <td>${esc(line.itemName || "—")}</td>
        <td>${esc(line.description || "—")}</td>
        <td>${esc(lineSize(line))}</td>
        <td>${shownNumber(line.sqft)}</td>
        <td>${line.sellPerSf === "" || line.sellPerSf == null ? "—" : money.format(line.sellPerSf)}</td>
        <td>${shownMoney(line.listPrice)}</td>
        <td>${shownMoney(line.price)}</td>
        <td>${esc(line.flags || "—")}</td>
      </tr>`).join("")}</tbody></table></div>`
    : "";
  const flags = (math.flags || []).map((flag) => `<span class="pill ${flag === "Needs review" ? "warn" : "muted"}">${esc(flag)}</span>`).join(" ");
  const warnings = (math.warnings || []).map((warning) => `<p class="caption">${esc(warning)}</p>`).join("");
  return `<dl class="approval-math commission-math">
      <div><dt>Zoho quote</dt><dd>${esc(math.quote || "—")}</dd></div>
      <div><dt>Job number</dt><dd>${esc(math.jobNumber || "—")}</dd></div>
      <div><dt>Date sold</dt><dd>${esc(math.dateSold || "—")}</dd></div>
      <div><dt>Location</dt><dd>${esc(math.location || "—")}</dd></div>
      <div><dt>Sheet film type</dt><dd>${esc(math.filmType || "—")}</dd></div>
      <div><dt>Books status</dt><dd>${esc(math.booksStatus || "—")}</dd></div>
      <div><dt>Film Total</dt><dd>${shownMoney(math.filmTotal ?? math.charged)}</dd></div>
      <div><dt>Attachment</dt><dd>${shownMoney(math.attachment ?? 0)}</dd></div>
      <div><dt>Other</dt><dd>${shownMoney(math.other ?? math.bulkDiscount ?? 0)}</dd></div>
      <div><dt>C-Bond</dt><dd>${shownMoney(math.cBond ?? 0)}</dd></div>
      <div><dt>Subtotal</dt><dd>${shownMoney(math.subtotal ?? math.charged)}</dd></div>
      <div><dt>4% Fees</dt><dd>${shownMoney(math.fee ?? math.excludedFee)}</dd></div>
      <div><dt>Total Cost</dt><dd>${shownMoney(math.totalCost ?? math.quoteAmount)}</dd></div>
      <div><dt>Deposit</dt><dd>${shownMoney(math.deposit ?? 0)}</dd></div>
      <div><dt>Balance Due</dt><dd>${shownMoney(math.balanceDue ?? math.totalCost ?? math.quoteAmount)}</dd></div>
      <div><dt>Charged to Client</dt><dd>${shownMoney(math.charged)}</dd></div>
      <div><dt>List</dt><dd>${math.list == null ? esc(math.listNote || "List not verified") : shownMoney(math.list)}</dd></div>
      <div><dt>Difference (list vs charged)</dt><dd>${math.list == null || math.charged == null ? esc(math.listNote || "List not verified") : `${shownMoney(math.difference ?? (math.list - math.charged))} (${percentText(math.differencePercent ?? math.overUnderPercent)})`}</dd></div>
      <div><dt>Rate</dt><dd>${rateText(math.rate)}</dd></div>
      <div><dt>Commission Over/Under</dt><dd>${shownMoney(math.commissionOverUnder ?? (math.commission == null || math.rate == null || math.charged == null ? null : math.commission - math.rate * math.charged))}</dd></div>
      <div><dt>Total Commission</dt><dd>${shownMoney(math.commission)}</dd></div>
      <div><dt>Manager approved</dt><dd>${math.managerApproved ? "Yes" : "No"}</dd></div>
      <div><dt>Paid by card</dt><dd>${math.paidByCard ? "Yes" : "No"}</dd></div>
      <div><dt>Tier rule</dt><dd>${esc(math.tierRule || "—")}</dd></div>
    </dl>${renderQuoteCheck(math.quoteCheck)}${flags ? `<p class="sheet-flags">${flags}</p>` : ""}${warnings}${table}${math.note ? `<p class="caption">${esc(math.note)}</p>` : ""}`;
}

function mathDropdown(math, label = "Show math") {
  if (!math) return "";
  return `<details class="math-drop"><summary>${esc(label)}</summary>${renderCommissionMath(math)}</details>`;
}

function approvalResult(response) {
  if (!response || (response.decision !== "agree" && response.decision !== "dispute")) return "";
  const word = response.decision === "dispute" ? "You disputed" : "You agreed";
  const note = response.note ? `<p class="approval-saved-note">${esc(response.note)}</p>` : "";
  return `<div class="approval-result"><p class="approval-status ${response.decision}">${word}</p>${note}</div>`;
}

export function approvalCommissionLines(item) {
  const total = Number(item?.commission) || 0;
  const parts = [];
  if (Number(item?.firstCommission)) parts.push({ label: "1st commission", amount: Number(item.firstCommission) });
  if (Number(item?.secondCommission)) parts.push({ label: "2nd commission", amount: Number(item.secondCommission) });
  if (parts.length > 1) return { lines: parts, total, once: false };
  if (parts.length === 1 && parts[0].amount !== total) return { lines: parts, total, once: false };
  return { lines: [], total, once: true };
}

export const APPROVAL_PAGE_SIZE = 6;

export function approvalPageAfterRemoval(page, remaining, pageSize = APPROVAL_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(Math.max(0, remaining) / pageSize));
  return Math.min(Math.max(0, Number(page) || 0), pages - 1);
}

function approvalCommissionHtml(item) {
  const shown = approvalCommissionLines(item);
  if (shown.once) {
    return `<div class="approval-amounts"><div><div class="label">Sale amount</div><div class="value">${money.format(item.sale || 0)}</div></div><div><div class="label">Total commission</div><div class="value">${money.format(shown.total)}</div></div></div>`;
  }
  const lines = shown.lines.map((line) => `<div><div class="label">${esc(line.label)}</div><div class="value">${money.format(line.amount)}</div></div>`).join("");
  return `<div class="approval-amounts">${`<div><div class="label">Sale amount</div><div class="value">${money.format(item.sale || 0)}</div></div>`}${lines}<div><div class="label">Total commission</div><div class="value">${money.format(shown.total)}</div></div></div>`;
}

function approvalItemCard(item) {
  const meta = [];
  if (item.zoho && item.jobNo && item.zoho !== item.jobNo) meta.push(`Job ${item.jobNo}`);
  if (item.company) meta.push(item.company);
  if (item.client) meta.push(item.client);
  const math = item.math ? `<div class="approval-math-wrap"><button type="button" class="approval-math-toggle" data-approval-math aria-expanded="false">Show math</button><div class="approval-math-pop" hidden>${renderCommissionMath(item.math)}</div></div>` : "";
  return `<article class="approval-item" data-approval-id="${esc(item.id)}" data-approval-company="${esc(item.company)}" data-approval-job="${esc(item.jobNo)}" data-approval-quote="${esc(item.quote)}">
    <div class="approval-top">
      <div class="approval-quote-block">
        <div class="label">Quote</div>
        <div class="approval-quote">${esc(item.quote || "—")}</div>
        ${meta.length ? `<p class="approval-meta">${esc(meta.join(" · "))}</p>` : ""}
      </div>
      ${approvalCommissionHtml(item)}
    </div>
    ${math}
    <button type="button" class="approval-note-toggle" data-approval-note-toggle>Add note</button>
    <label class="approval-note-label" hidden>Note <span>(optional)</span>
      <textarea data-approval-note maxlength="1000" rows="2" placeholder="Add a note if you want"></textarea>
    </label>
    <div class="approval-actions">
      <button type="button" data-approval-decision="agree">Agree</button>
      <button type="button" data-approval-decision="dispute">Dispute</button>
    </div>
    <p class="approval-error" data-approval-error role="alert" hidden></p>
    <button type="button" class="approval-retry" data-approval-retry hidden>Retry</button>
  </article>`;
}

export function renderApprovalSection(approval, options = {}) {
  if (!approval) return "";
  const reset = options.reset ? `<button type="button" data-approval-reset>Reset demo</button>` : "";
  const items = approval.items || [];
  const count = items.length;
  const open = options.open ?? count > 0;
  const toggle = `<button type="button" class="section-toggle approval-toggle" data-collapse="approve" aria-expanded="${open ? "true" : "false"}">Approve (${count} waiting)</button>`;
  const head = `<div class="section-head">${toggle}${reset}</div>`;
  const caption = `<p class="caption">Review each commission and agree or dispute. Nothing here is in your totals until accounting marks it admin approved.</p>`;
  if (!count) {
    return `<section class="card collapsed" id="approve">${head}<p class="notice">You're all caught up.</p></section>`;
  }
  if (!open) return `<section class="card collapsed" id="approve">${head}</section>`;
  const pageSize = APPROVAL_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const page = Math.min(Math.max(0, Number(options.page) || 0), pages - 1);
  const start = page * pageSize;
  const shown = items.slice(start, start + pageSize);
  const from = start + 1;
  const to = start + shown.length;
  const pager = count > pageSize
    ? `<div class="approval-pager">
        <button type="button" data-approval-page="prev" ${page === 0 ? "disabled" : ""}>Previous</button>
        <span class="list-status">${from}–${to} of ${count}</span>
        <button type="button" data-approval-page="next" ${page >= pages - 1 ? "disabled" : ""}>Next</button>
      </div>`
    : "";
  return `<section class="card" id="approve">${head}${caption}<p class="approval-toast" data-approval-toast hidden></p><div class="approval-list">${shown.map(approvalItemCard).join("")}</div>${pager}<p class="approval-error" data-approval-reset-error role="alert" hidden></p></section>`;
}

export function applyCommissionYear(commission, year) {
  const source = commission || {};
  const years = commissionYears(source);
  const selected = year !== "all" && years.includes(year) ? year : "all";
  const pendingRows = (source.pending?.rows || []).filter((row) => inYear(row, selected));
  const next = {
    ...source,
    swt: filterBlock(source.swt, selected),
    ssg: filterBlock(source.ssg, selected),
    pending: {
      ...(source.pending || {}),
      count: pendingRows.length,
      totalComm: sumDollars(pendingRows, "totalComm"),
      jobTotal: sumDollars(pendingRows, "jobTotal"),
      rows: pendingRows,
    },
  };
  const rows = approvedRows(next);
  next.totals = totalsFromPublic(rows);
  next.schedule = groupPayouts(rows);
  return { commission: next, year: selected, years };
}

function payoutLabel(status, date) {
  if (status === "paid") return date ? `Paid ${formatPayoutDate(date)}` : "Paid";
  if (status === "scheduled") return date ? `Scheduled ${formatPayoutDate(date)}` : "Scheduled";
  return "Unpaid · Date TBD";
}

function payoutCell(amount, status, date) {
  const kind = status === "paid" ? "ok" : status === "scheduled" ? "scheduled" : "muted";
  return `<div class="payout-cell"><div class="money payout-amount">${money.format(amount || 0)}</div><div class="payout-status ${kind}">${esc(payoutLabel(status, date))}</div></div>`;
}

function commissionTable(rows, listId) {
  if (!rows.length) return `<p class="notice">No admin-approved rows.</p>`;
  const limit = LIST_LIMITS.rows;
  const visible = readListVisible(listId, rows.length, limit);
  return `<div class="list-block" data-list-root="${esc(listId)}"><div class="scroll"><table class="jobs"><thead><tr>
    <th>Year</th><th>Pay period</th><th>Job #</th><th>Client</th><th>Date sold</th><th>Job total</th><th>Total comm</th>
    <th>1st commission</th><th>2nd commission</th><th>Validated</th><th>Notes</th>
  </tr></thead><tbody>${rows
    .slice(0, visible)
    .map(
      (row) => `<tr>
        <td>${esc(row.year || "—")}</td>
        <td>${esc(row.payPeriod || "—")}${row.payPeriodOnSheet === false ? `<div class="caption">period not set on sheet</div>` : ""}</td>
        <td>${esc(row.jobNo || row.zoho || "—")}</td>
        <td>${esc(row.client || "—")}</td>
        <td>${esc(row.date || "—")}</td>
        <td class="money">${money.format(row.jobTotal || 0)}</td>
        <td class="money">${money.format(row.totalComm || 0)}</td>
        <td>${payoutCell(row.firstCommission, row.firstStatus, row.firstPaidDate)}</td>
        <td>${payoutCell(row.secondCommission, row.secondStatus, row.secondPaidDate)}</td>
        <td>${row.validated ? `<span class="pill ok">Yes</span>` : `<span class="pill muted">No</span>`}</td>
        <td>${esc(row.notes || "")}</td>
      </tr>${row.math ? `<tr class="math-row"><td colspan="11">${mathDropdown(row.math)}</td></tr>` : ""}`,
    )
    .join("")}</tbody></table></div>${listFooter({ id: listId, total: rows.length, limit, noun: "rows" })}</div>`;
}

function commissionKpis(totals) {
  const row = totals || { approved: 0, paid: 0, scheduled: 0, unpaid: 0, count: 0, next: null };
  const label = `${row.count} admin-approved row${row.count === 1 ? "" : "s"}`;
  const next = row.next?.date
    ? `Next: ${money.format(row.next.amount || 0)} on ${formatPayoutDate(row.next.date)}`
    : "No dated payouts ahead";
  return `<section class="kpi-grid payout-kpis" id="payoutKpis">
    <article class="kpi accent"><div class="label">Approved Commission</div><div class="value">${money.format(row.approved || 0)}</div><div class="hint">${label}</div></article>
    <article class="kpi"><div class="label">Paid Out</div><div class="value">${money.format(row.paid || 0)}</div><div class="hint">Payout dates on or before today, plus legacy paid marks</div></article>
    <article class="kpi"><div class="label">Scheduled / Upcoming</div><div class="value">${money.format(row.scheduled || 0)}</div><div class="hint">${esc(next)}</div></article>
    <article class="kpi"><div class="label">Unpaid (Date TBD)</div><div class="value">${money.format(row.unpaid || 0)}</div><div class="hint">Approved amounts with no payout date yet</div></article>
  </section>`;
}

function commissionCaption(totals) {
  const row = totals || { approved: 0, paid: 0, scheduled: 0, unpaid: 0, count: 0 };
  return `${row.count} approved · ${money.format(row.approved || 0)} commission · ${money.format(row.paid || 0)} paid · ${money.format(row.scheduled || 0)} scheduled · ${money.format(row.unpaid || 0)} unpaid`;
}

function commissionCompany(title, block, scope) {
  const data = block || { totals: { approved: 0, paid: 0, scheduled: 0, unpaid: 0, count: 0 }, rows: [], reps: [] };
  const groups = scope === "all" ? data.reps || [] : [];
  const slug = /glass/i.test(title) ? "ssg" : "swt";
  const body = scope === "all"
    ? groups.length
      ? groups
          .map(
            (group, index) => `<h3>${esc(group.name)}</h3><p class="caption">${commissionCaption(group.totals)}</p>${commissionTable(group.rows || [], `approved-${slug}-${index}`)}`,
          )
          .join("")
      : `<p class="notice">No admin-approved rows.</p>`
    : commissionTable(data.rows || [], `approved-${slug}`);
  return `<section class="card"><h2>${esc(title)}</h2>
    <p class="caption">${commissionCaption(data.totals)}</p>
    ${body}
  </section>`;
}

function payoutLine(payout) {
  const who = [payout.name, payout.client || "—", payout.jobNo || "—"].filter(Boolean).join(" · ");
  const company = payout.company ? `<span class="pill muted">${esc(payout.company)}</span>` : "";
  return `<li><span class="payout-job">${esc(who)}</span>${company}<span class="pill">${esc(payout.part)}</span><span class="money">${money.format(payout.amount || 0)}</span></li>`;
}

function paydayBadge(group) {
  const when = formatPayoutDate(group.date);
  const amount = money.format(group.total || 0);
  const count = `${group.count} payout${group.count === 1 ? "" : "s"}`;
  if (group.status === "scheduled") return `<span class="pill scheduled">Upcoming · ${esc(when)} — ${amount} (${count})</span>`;
  return `<span class="pill ok">Paid · ${esc(when)} — ${amount} (${count})</span>`;
}

function payoutList(group) {
  return `<ul class="payout-list">${(group.payouts || []).map(payoutLine).join("")}</ul>`;
}

function paydayBlock(groups, id, limit, mode) {
  const visible = readListVisible(id, groups.length, limit);
  const items = groups
    .slice(0, visible)
    .map((group) =>
      id === "payout-past"
        ? `<details class="payday past"><summary class="payday-head">${paydayBadge(group)}</summary>${payoutList(group)}</details>`
        : `<article class="payday upcoming"><div class="payday-head">${paydayBadge(group)}</div>${payoutList(group)}</article>`,
    )
    .join("");
  return `<div class="payday-group" data-list-root="${esc(id)}">${items}${listFooter({ id, total: groups.length, limit, noun: "paydays", mode })}</div>`;
}

function scheduleCard(schedule) {
  const upcoming = schedule?.upcoming || [];
  const past = schedule?.past || [];
  const coming = upcoming.length
    ? paydayBlock(upcoming, "payout-upcoming", LIST_LIMITS.upcoming, "more")
    : `<p class="notice">No upcoming payout dates.</p>`;
  const history = past.length
    ? paydayBlock(past, "payout-past", LIST_LIMITS.past, "older")
    : `<p class="notice">No paid payout dates yet.</p>`;
  return `<section class="card payout-card" id="payoutSchedule"><h2>Payout Schedule &amp; History</h2>
    <p class="caption">Every approved payday. Upcoming dates are first. The latest paid dates are shown below. Open a paid date to see each job.</p>
    ${coming}
    ${history}
  </section>`;
}

function pendingCard(commission) {
  const pending = commission.pending || { count: 0, totalComm: 0, jobTotal: 0, rows: [] };
  const showRep = commission.scope === "all";
  const rows = pending.rows || [];
  const count = rows.length || pending.count || 0;
  const caption = count
    ? `${count} row${count === 1 ? "" : "s"} · ${money.format(pending.totalComm || 0)} total comm · ${money.format(pending.jobTotal || 0)} job total · not included in the approved totals`
    : "No rows are waiting for admin approval.";
  const open = count > 0 && isSectionOpen("pending", count);
  const toggle = count
    ? `<button type="button" class="section-toggle" data-collapse="pending" aria-expanded="${open ? "true" : "false"}">${open ? "Hide" : "Show"}</button>`
    : "";
  const head = `<div class="section-head"><h2>Pending admin approval${count ? ` (${count})` : ""}</h2>${toggle}</div>`;
  if (!count) return `<section class="card" id="pendingApproval">${head}<p class="notice">${caption}</p></section>`;
  if (!open) return `<section class="card collapsed" id="pendingApproval">${head}<p class="caption">${caption}</p></section>`;
  const limit = LIST_LIMITS.rows;
  const id = "pending-rows";
  const visible = readListVisible(id, count, limit);
  const table = `<div class="list-block" data-list-root="${id}"><div class="scroll"><table class="jobs"><thead><tr>
        ${showRep ? "<th>Rep</th>" : ""}<th>Company</th><th>Job #</th><th>Client</th><th>Date sold</th><th>Job total</th><th>Total comm</th><th>Validated</th>
      </tr></thead><tbody>${rows
        .slice(0, visible)
        .map(
          (row) => `<tr>
            ${showRep ? `<td>${esc(row.name || "")}</td>` : ""}
            <td>${esc(row.company || "")}</td>
            <td>${esc(row.jobNo || row.zoho || "—")}</td>
            <td>${esc(row.client || "—")}</td>
            <td>${esc(row.date || "No date")}</td>
            <td class="money">${money.format(row.jobTotal || 0)}</td>
            <td class="money">${money.format(row.totalComm || 0)}</td>
            <td>${row.validated ? `<span class="pill ok">Yes</span>` : `<span class="pill muted">No</span>`}</td>
          </tr>${row.math ? `<tr class="math-row"><td colspan="${showRep ? 9 : 8}">${mathDropdown(row.math)}</td></tr>` : ""}`,
        )
        .join("")}</tbody></table></div>${listFooter({ id, total: count, limit, noun: "rows" })}</div>`;
  return `<section class="card" id="pendingApproval">${head}<p class="caption">${caption}</p>${table}</section>`;
}

function monthJobRows(summary, showRep) {
  if (!summary.jobs.length) return `<p class="notice">No admin-approved jobs in ${esc(summary.label)}.</p>`;
  return `<div class="scroll"><table class="jobs"><thead><tr>
    ${showRep ? "<th>Rep</th>" : ""}<th>Company</th><th>Job #</th><th>Client</th><th>Date sold</th><th>Pay period</th><th>Total comm</th>
  </tr></thead><tbody>${summary.jobs
    .map(
      (row) => `<tr>
        ${showRep ? `<td>${esc(row.name || "")}</td>` : ""}
        <td>${esc(row.company || "")}</td>
        <td>${esc(row.jobNo || "—")}</td>
        <td>${esc(row.client || "—")}</td>
        <td>${esc(row.date || "—")}</td>
        <td>${esc(row.payPeriod || "—")}${row.payPeriodOnSheet === false ? `<div class="caption">period not set on sheet</div>` : ""}</td>
        <td class="money">${money.format(row.totalComm || 0)}</td>
      </tr>${row.math ? `<tr class="math-row"><td colspan="${showRep ? 8 : 7}">${mathDropdown(row.math)}</td></tr>` : ""}`,
    )
    .join("")}</tbody></table></div>`;
}

function monthBody(commission, key, undated) {
  const summary = monthCommission(approvedRows(commission), commission.pending?.rows || [], key);
  const showRep = commission.scope === "all";
  const note = key === "undated"
    ? `<p class="muted-line">These approved jobs have a missing or unreadable Date Sold, so they are not included in a month.</p>`
    : undated
      ? `<p class="muted-line">${undated} approved job${undated === 1 ? "" : "s"} have no usable Date Sold and are listed under “No date sold”.</p>`
      : "";
  const pending = summary.pendingCount
    ? `<p class="muted-line">${key === "undated" ? "Pending with no date sold" : "Pending this month"}: ${money.format(summary.pending)} · ${summary.pendingCount} job${summary.pendingCount === 1 ? "" : "s"} · not in the total</p>`
    : "";
  return `<div class="month-kpis">
      <article class="kpi accent"><div class="label">Approved commission</div><div class="value">${money.format(summary.approved)}</div><div class="hint">${summary.count} job${summary.count === 1 ? "" : "s"} in ${esc(summary.label)}</div></article>
      <article class="kpi"><div class="label">Scottish Window Tinting</div><div class="value">${money.format(summary.swt.approved)}</div><div class="hint">${summary.swt.count} job${summary.swt.count === 1 ? "" : "s"}</div></article>
      <article class="kpi"><div class="label">Scottish Stained Glass</div><div class="value">${money.format(summary.ssg.approved)}</div><div class="hint">${summary.ssg.count} job${summary.ssg.count === 1 ? "" : "s"}</div></article>
    </div>
    ${monthJobRows(summary, showRep)}
    ${pending}
    ${note}`;
}

function filters(years, year, options, month) {
  const yearOptions = [`<option value="all"${year === "all" ? " selected" : ""}>All years</option>`]
    .concat(years.map((value) => `<option value="${esc(value)}"${value === year ? " selected" : ""}>${esc(value)}</option>`))
    .join("");
  const monthOptionsHtml = options
    .map((option) => `<option value="${esc(option.key)}"${option.key === month ? " selected" : ""}>${esc(option.label)}</option>`)
    .join("");
  return `<div class="commission-filters">
    <label class="month-field"><span>Year</span><select id="commissionYear" class="month-select" aria-label="Commission year">${yearOptions}</select></label>
    <label class="month-field"><span>Month</span><select id="commissionMonth" class="month-select" aria-label="Commission month">${monthOptionsHtml}</select></label>
  </div>`;
}

export function renderCommissionPage(commission, state = {}) {
  const applied = applyCommissionYear(commission, state.year || "all");
  const view = applied.commission;
  const count = view.totals?.count || 0;
  const scope = view.scope === "all" ? "all" : "rep";
  const approved = approvedRows(view);
  const pending = view.pending?.rows || [];
  const now = state.now instanceof Date ? state.now : new Date();
  const options = monthOptions(approved, now, pending, applied.year === "all" ? "" : applied.year);
  const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const fallback = options.find((option) => option.key === currentKey)?.key || options.find((option) => option.key !== "undated")?.key || "";
  const month = options.some((option) => option.key === state.month) ? state.month : fallback;
  const undated = approved.filter((row) => !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date || ""))).length;
  const yearLabel = applied.year === "all" ? "all years" : applied.year;
  const html = `${commissionKpis(view.totals)}
    <section class="card" id="commissionMonthCard"><h2>Monthly commission</h2>
      <p class="caption">Approved commission by Date Sold for ${esc(yearLabel)}, SWT and SSG together. Pending rows are not included.</p>
      ${filters(applied.years, applied.year, options, month)}
      <div id="commissionMonthBody">${monthBody(view, month, undated)}</div>
    </section>
    ${scheduleCard(view.schedule)}
    ${count ? "" : `<section class="card"><h2>Commissions</h2><p class="notice">No admin-approved commissions yet.</p></section>`}
    ${commissionCompany("Scottish Window Tinting", view.swt, scope)}
    ${commissionCompany("Scottish Stained Glass", view.ssg, scope)}
    ${pendingCard(view)}`;
  return { html, year: applied.year, month, years: applied.years };
}
