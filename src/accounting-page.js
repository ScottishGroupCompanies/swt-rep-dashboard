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

function edited(fields, path) {
  return (fields || []).includes(path) ? " edited" : "";
}

function moneyInput(path, value, fields, { step = "0.01" } = {}) {
  const shown = value == null || value === "" ? "" : value;
  return `<input class="sheet-input${edited(fields, path)}" data-path="${esc(path)}" type="number" step="${step}" value="${esc(shown)}" />`;
}

function textInput(path, value, fields) {
  return `<input class="sheet-input${edited(fields, path)}" data-path="${esc(path)}" type="text" value="${esc(value || "")}" />`;
}

function amountRow(label, path, value, fields) {
  return `<div class="sheet-total"><span>${esc(label)}</span>${moneyInput(path, value, fields)}</div>`;
}

const LINE_COLUMNS = [
  ["room", "Room"],
  ["exposure", "Exp."],
  ["frame", "Frame/Glass"],
  ["pane", "Pane Type"],
  ["film", "Film"],
  ["itemName", "Item"],
  ["description", "Description"],
  ["width", "Width"],
  ["height", "Height"],
  ["qty", "Qty"],
  ["sqft", "Sq. Ft."],
  ["sellPerSf", "$/SF"],
  ["price", "Price"],
  ["listPrice", "List"],
  ["pricingGroup", "Group"],
  ["flags", "Flags"],
];

const NUMBER_LINE_KEYS = new Set(["price", "sqft", "width", "height", "qty", "sellPerSf", "listPrice"]);

function lineCell(line, index, key, fields) {
  const path = `lines.${index}.${key}`;
  const hidden = key === "film"
    ? `<input type="hidden" data-path="lines.${index}.kind" value="${esc(line.kind || "film")}" />`
    : "";
  if (NUMBER_LINE_KEYS.has(key)) return `<td>${moneyInput(path, line[key], fields)}</td>`;
  return `<td>${textInput(path, line[key], fields)}${hidden}</td>`;
}

function present(value) {
  return value != null && value !== "";
}

function lineMark(line) {
  const flags = String(line.flags || "");
  if (line.kind === "fee" || /\bfee\b/i.test(`${line.film || ""} ${line.itemName || ""}`)) return { key: "fee", label: "4% fee excluded" };
  if (line.kind === "other" && /bulk discount/i.test(line.film || "")) return { key: "other", label: "Bulk discount · Other" };
  if (line.kind === "cbond" || /C-Bond/i.test(flags)) return { key: "cbond", label: "C-Bond" };
  if (/French panes/i.test(flags)) return { key: "french", label: "French panes" };
  if (line.kind === "removal" || /Removal/i.test(flags)) return { key: "removal", label: "Removal" };
  if (/Lump sum/i.test(flags)) return { key: "lump", label: "Lump sum" };
  return null;
}

function sizesLine(line) {
  const parts = [];
  if (present(line.width) && present(line.height)) parts.push(`${line.width} × ${line.height} in`);
  else if (present(line.width)) parts.push(`${line.width} in wide`);
  else if (present(line.height)) parts.push(`${line.height} in high`);
  if (present(line.qty)) parts.push(`qty ${line.qty}`);
  if (present(line.sqft)) parts.push(`${line.sqft} sq ft`);
  return parts.join(", ");
}

function lineCommission(line, rate) {
  if (rate == null || !present(line.price)) return "";
  if (line.kind === "fee" || line.kind === "attachment" || line.kind === "other") return "";
  return money.format(Math.round(Number(rate) * Number(line.price) * 100) / 100);
}

function readLineCard(line, index, rate) {
  const mark = lineMark(line);
  const title = [line.film, line.itemName].filter(present).filter((value, index, all) => all.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index).join(" · ") || "Line";
  const extras = [
    present(line.room) ? line.room : "",
    present(line.exposure) ? `Exp. ${line.exposure}` : "",
    present(line.frame) ? line.frame : "",
    present(line.pane) ? line.pane : "",
    present(line.pricingGroup) ? `Group ${line.pricingGroup}` : "",
  ].filter(Boolean);
  const sizes = sizesLine(line);
  const commission = lineCommission(line, rate);
  return `<article class="line-card${mark ? ` mark-${mark.key}` : ""}">
    <div class="line-card-top">
      <div>
        <h3>${esc(title)}</h3>
        ${line.description ? `<p class="line-desc">${esc(line.description)}</p>` : ""}
        ${extras.length ? `<p class="caption">${esc(extras.join(" · "))}</p>` : ""}
        ${line.flags && (!mark || !String(line.flags).includes(mark.label.split(" · ")[0])) ? `<p class="caption">${esc(line.flags)}</p>` : line.flags && mark && line.flags !== mark.label ? `<p class="caption">${esc(line.flags)}</p>` : ""}
        ${sizes ? `<p class="line-sizes">${esc(sizes)}</p>` : ""}
      </div>
      <button type="button" data-accounting-action="edit-line" data-line="${index}">Edit</button>
    </div>
    ${mark ? `<p class="line-mark">${esc(mark.label)}</p>` : ""}
    <dl class="line-amounts">
      ${present(line.sellPerSf) ? `<div><dt>$/SF</dt><dd>${money.format(line.sellPerSf)}</dd></div>` : ""}
      ${present(line.listPrice) ? `<div><dt>List</dt><dd>${money.format(line.listPrice)}</dd></div>` : ""}
      ${present(line.price) ? `<div><dt>Charged</dt><dd>${money.format(line.price)}</dd></div>` : ""}
      ${commission ? `<div><dt>Commission</dt><dd>${commission}</dd></div>` : ""}
    </dl>
  </article>`;
}

function editLineTable(lines, fields, onlyIndex) {
  const rows = lines.map((line, index) => {
    if (onlyIndex != null && index !== onlyIndex) return "";
    return `<tr>${LINE_COLUMNS.map(([key]) => lineCell(line, index, key, fields)).join("")}</tr>`;
  }).join("");
  return `<div class="scroll"><table class="jobs sheet-lines"><thead><tr>${LINE_COLUMNS.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${LINE_COLUMNS.length}">No line items yet. Add a line to build the sheet.</td></tr>`}</tbody></table></div>`;
}

function breakdown(job, state = {}) {
  const fields = job.editedFields || [];
  const amounts = job.amounts || {};
  const lines = job.lines || [];
  const ratePercent = amounts.rate == null ? "" : Math.round(amounts.rate * 10000) / 100;
  const flags = (job.flags || []).map((flag) => `<span class="pill ${flag === "Needs review" ? "warn" : flag === "Card fee" ? "muted" : "danger"}">${esc(flag)}</span>`).join(" ");
  const editing = state.editingLines;
  const editingAll = editing === "all";
  const editingOne = Number.isInteger(editing) ? editing : null;
  const lineView = editingAll || editingOne != null
    ? `${editLineTable(lines, fields, editingAll ? null : editingOne)}<p class="sheet-actions"><button type="button" data-accounting-action="done-edit">Done editing</button></p>`
    : `<div class="line-list">${lines.length ? lines.map((line, index) => readLineCard(line, index, amounts.rate)).join("") : `<p class="notice">No line items yet. Add a line to build the sheet.</p>`}</div>`;
  return `<article class="card sheet-card">
    <div class="sheet-toolbar">
      <button type="button" data-accounting-action="back">All jobs</button>
      <div class="sheet-actions">
        <button type="button" data-accounting-action="edit-lines">Edit lines</button>
        <button type="button" data-accounting-action="add-line">Add line</button>
        <button type="button" data-accounting-action="save">Save edits</button>
        <button type="button" data-accounting-action="revert">Revert to Zoho</button>
      </div>
    </div>
    ${state.approvalProcess === false ? "" : workflowCard(job)}
    <p class="caption">${esc(job.company)} · ${esc(job.statusLabel)}${job.demo ? " · Demo rep" : ""} · ${esc(job.calculator?.message || "")}</p>
    ${job.demo ? `<p class="notice">Demo rep. These rows are Jenny's demo sheet, not a live rep.</p>` : ""}
    ${flags ? `<p class="sheet-flags">${flags}</p>` : ""}
    <div class="sheet-head">
      ${[
        ["Customer", "header.customer", job.header?.customer],
        ["Estimate date", "header.estimateDate", job.header?.estimateDate],
        ["Installation date", "header.installDate", job.header?.installDate],
        ["Designer", "header.designer", job.header?.designer],
        ["Location", "header.location", job.header?.location],
        ["Manufacturer", "header.manufacturer", job.header?.manufacturer],
        ["Warranty", "header.warranty", job.header?.warranty],
        ["Zoho estimate", "header.zoho", job.header?.zoho],
      ].map(([label, path, value]) => `<label>${esc(label)}${textInput(path, value, fields)}</label>`).join("")}
    </div>
    ${lineView}
    <p class="caption">Total sq ft ${esc(job.totalSqft || 0)}</p>
    <div class="sheet-totals">
      ${amountRow("Film Total", "amounts.filmTotal", amounts.filmTotal, fields)}
      ${amountRow("Attachment", "amounts.attachment", amounts.attachment, fields)}
      ${amountRow("Other", "amounts.other", amounts.other, fields)}
      ${amountRow("C-Bond", "amounts.cBond", amounts.cBond, fields)}
      ${amountRow("Subtotal", "amounts.subtotal", amounts.subtotal, fields)}
      ${amountRow("4% Fees", "amounts.fee", amounts.fee, fields)}
      ${amountRow("Total Cost", "amounts.totalCost", amounts.totalCost, fields)}
      ${amountRow("Deposit", "amounts.deposit", amounts.deposit, fields)}
      ${amountRow("Balance Due", "amounts.balanceDue", amounts.balanceDue, fields)}
      ${amountRow("Charged to Client", "amounts.charged", amounts.charged, fields)}
      ${amounts.difference == null
        ? `<div class="sheet-total"><span>Difference (list vs charged)</span><span>${esc(job.listNote || "List not verified")}</span></div>`
        : `${amountRow("Difference (list vs charged)", "amounts.difference", amounts.difference, fields)}<p class="caption">${esc(amounts.differencePercent == null ? "" : `${amounts.differencePercent}%`)}</p>`}
      <div class="sheet-total"><span>Rate% Commission on Sale</span><input class="sheet-input${edited(fields, "amounts.rate")}" data-path="amounts.rate" data-rate="percent" type="number" step="0.01" value="${esc(ratePercent)}" /></div>
      ${amountRow("Commission Over/Under", "amounts.commissionOverUnder", amounts.commissionOverUnder, fields)}
      ${amountRow("Total Commission", "amounts.commission", amounts.commission, fields)}
      ${amounts.list == null
        ? `<div class="sheet-total"><span>List</span><span>${esc(job.listNote || "List not verified")}</span></div>`
        : `<div class="sheet-total"><span>List</span>${moneyInput("amounts.list", amounts.list, fields)}</div>`}
      <label class="sheet-check${edited(fields, "amounts.managerApproved")}"><input data-path="amounts.managerApproved" type="checkbox" ${amounts.managerApproved ? "checked" : ""} /> Manager approved in writing</label>
      <label class="sheet-check${edited(fields, "amounts.paidByCard")}"><input data-path="amounts.paidByCard" type="checkbox" ${amounts.paidByCard ? "checked" : ""} /> Paid by card</label>
    </div>
    ${job.quoteStatusLabel ? `<p class="notice">${esc(job.quoteStatusLabel)}. No commission until the quote is accepted or invoiced.</p>` : ""}
    ${quoteCheckBlock(job.quoteCheck, job.priceVerdict)}
    <p class="caption">Sheet sale ${money.format(job.sheetSale || 0)} · Sheet commission ${money.format(job.sheetCommission || 0)}${changeMark(job.commissionChange)}</p>
    ${state.approvalProcess === false ? "" : job.workflow?.zohoReminder ? `<p class="notice">${esc(job.workflow.zohoReminder)}</p>` : ""}
    ${state.approvalProcess === false ? "" : sendFooter(job)}
  </article>`;
}

function sendFooter(job) {
  const flow = job.workflow || {};
  if (flow.stage === "agreed") {
    return `<p class="sheet-actions send-footer"><button type="button" data-accounting-action="admin-approved">Mark admin approved</button></p>`;
  }
  if (flow.adminApproved || flow.stage === "approved") return "";
  const canSend = flow.stage === "disputed" || !flow.sentToRepAt;
  if (!canSend) return "";
  const label = flow.stage === "disputed" ? "Re-send to rep" : "Send to rep";
  return `<p class="sheet-actions send-footer"><button type="button" data-accounting-action="sent">${label}</button></p>`;
}

function when(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

function workflowCard(job) {
  const flow = job.workflow || {};
  const flags = (job.flags || []).map((flag) => `<span class="pill warn">${esc(flag)}</span>`).join(" ");
  const mike = flow.mikeEmail === "not_sent"
    ? `<button type="button" data-accounting-action="mike" disabled aria-disabled="true">Send Mike email</button> <span class="caption">Not sent. Email is a later stage.</span>`
    : `<span class="caption">No Mike email for this job.</span>`;
  const sent = flow.sentToRepAt
    ? `Sent ${esc(when(flow.sentToRepAt))}${flow.sentBy ? ` by ${esc(flow.sentBy)}` : ""}`
    : "Not sent";
  let rep = "Waiting on the rep";
  if (flow.rep?.decision === "agree") rep = `Agreed ${when(flow.rep.at)}`;
  if (flow.rep?.decision === "dispute") rep = `Disputed ${when(flow.rep.at)}${flow.rep.note ? ` — ${flow.rep.note}` : ""}`;
  const agree = flow.rep?.decision === "agree" ? `<p class="notice agree-notice">Rep agreed ${esc(when(flow.rep.at))}.</p>` : "";
  const files = Array.isArray(flow.rep?.attachments) ? flow.rep.attachments : [];
  const attachments = files.length
    ? `<ul class="dispute-attachments">${files.map((file) => `<li><button type="button" data-dispute-attachment="${esc(file.id)}">${esc(file.filename || "Attachment")}</button></li>`).join("")}</ul>`
    : flow.rep?.decision === "dispute" ? `<p class="caption">No attachments.</p>` : "";
  return `${agree}<section class="card"><h2>Workflow</h2><ul class="workflow-list">
    <li><strong>Validator</strong> ${esc(flow.validator || "Not validated")} ${flags}</li>
    <li><strong>Mike email</strong> ${mike}</li>
    <li><strong>Send to rep</strong> ${sent}</li>
    <li><strong>Rep</strong> ${esc(rep)}</li>
    <li><strong>Attachments</strong> ${attachments || "None"}</li>
    <li><strong>Admin approved</strong> ${flow.adminApproved ? "Yes" : "No"}</li>
  </ul>${flow.zeroCommission ? `<p class="caption">This commission is $0. Email for a $0 or nonsensical commission is a later stage, not for each agree.</p>` : ""}</section>`;
}

function agreeNotice(jobs) {
  const agreed = (jobs || []).filter((job) => job.workflow?.rep?.decision === "agree");
  if (!agreed.length) return "";
  const line = agreed.slice(0, 6).map((job) => `${job.demo ? "Demo · " : ""}${job.customer || job.jobNo} agreed ${when(job.workflow.rep.at)}`).join(" · ");
  return `<p class="notice agree-notice">Rep agreed. ${esc(line)}</p>`;
}

function quoteCheckBlock(check, verdict) {
  if (!check && !verdict) return "";
  const tone = verdict?.tone || "muted";
  const quoteTotal = check?.quoteTotal == null ? "—" : money.format(check.quoteTotal);
  const difference = check?.difference == null ? "—" : money.format(check.difference);
  const quoteBits = [check?.quoteNumber, check?.status].filter(Boolean).join(" · ");
  const sheetLabel = String(check?.label || "").includes("demo") || check?.status === "demo" ? "Demo quote total" : "Zoho quote total";
  const sheetTitle = sheetLabel.startsWith("Demo") ? "Sheet vs demo quote" : "Sheet vs Zoho quote";
  return `<section class="quote-check ${tone}">
    <h3>Quote check</h3>
    ${verdict ? `<p class="quote-verdict ${esc(verdict.tone || "muted")}">${esc(verdict.verdict || "")}</p>${verdict.detail ? `<p class="caption">${esc(verdict.detail)}</p>` : ""}` : ""}
    <dl>
      <div><dt>List price</dt><dd>${verdict?.list == null ? "—" : money.format(verdict.list)}</dd></div>
      <div><dt>Charged</dt><dd>${verdict?.charged == null ? "—" : money.format(verdict.charged)}</dd></div>
    </dl>
    ${check ? `<section class="quote-sheet">
      <h4>${esc(sheetTitle)}</h4>
      <p class="quote-check-state">${esc(check.label || "")}</p>
      <dl>
        <div><dt>Sheet job total</dt><dd>${money.format(check.sheetTotal || 0)}</dd></div>
        <div><dt>${esc(sheetLabel)}</dt><dd>${quoteTotal}${quoteBits ? ` <span class="caption">${esc(quoteBits)}</span>` : ""}</dd></div>
        <div><dt>Difference</dt><dd>${difference}</dd></div>
      </dl>
      <p>${esc(check.sentence || "")}</p>
    </section>` : ""}
  </section>`;
}

function stageTabs(state) {
  const stages = state.list?.stages || [];
  const counts = state.list?.stageCounts || {};
  const current = state.stage || "validate";
  if (!stages.length) return "";
  return `<div class="switch accounting-stages">${stages.map((stage) => `<button type="button" data-accounting-stage="${esc(stage.id)}" class="${stage.id === current ? "active" : ""}" aria-pressed="${stage.id === current}">${esc(stage.label)} (${counts[stage.id] || 0})</button>`).join("")}</div>`;
}

function changeMark(change) {
  const fields = change?.fields || [];
  if (!fields.length) return "";
  const detail = fields.map((field) => `${field.label} ${money.format(field.old || 0)} → ${money.format(field.new || 0)}`).join("; ");
  return ` <span class="pill warn" title="${esc(detail)}">Changed</span><div class="caption">${esc(detail)}</div>`;
}

function jobTable(list, stage) {
  const jobs = list?.jobs || [];
  if (!jobs.length) return `<p class="notice">No commission jobs in this stage.</p>`;
  return `<div class="scroll"><table class="jobs"><thead><tr>
    <th>Rep</th><th>Company</th><th>Customer</th><th>Zoho</th><th>Status</th><th>Date sold</th><th>Commission</th><th></th>
  </tr></thead><tbody>${jobs.map((job) => `<tr>
    <td>${esc(job.demo ? `${job.rep} (demo)` : job.rep)}</td>
    <td>${esc(job.company)}</td>
    <td>${esc(job.customer || "—")}</td>
    <td>${esc(job.zoho || job.jobNo || "—")}</td>
    <td>${esc(job.workflow?.validator || job.statusLabel)}${job.issue ? ` <span class="pill warn">${esc(job.issue)}</span>` : ""}${job.quoteStatusLabel ? ` <span class="pill muted">${esc(job.quoteStatusLabel)}</span>` : ""}${job.workflow?.rep?.decision === "dispute" && job.workflow.rep.note ? ` <span class="caption">${esc(job.workflow.rep.note)}</span>` : ""}${job.workflow?.rep?.attachments?.length ? ` <span class="pill muted">${job.workflow.rep.attachments.length} attachment${job.workflow.rep.attachments.length === 1 ? "" : "s"}</span>` : ""}${job.math ? ` <span class="caption">List ${job.math.list == null ? esc(job.math.listNote || "not verified") : money.format(job.math.list)} · Charged ${money.format(job.math.charged || 0)}</span>` : ""}</td>
    <td>${esc(job.dateSold || "—")}</td>
    <td class="money">${money.format(job.commission || 0)}${changeMark(job.commissionChange)}</td>
    <td><button type="button" data-accounting-job="${esc(job.id)}">Open</button></td>
  </tr>`).join("")}</tbody></table></div>`;
}

function filters(state) {
  const list = state.list || { reps: [] };
  const company = state.company || "all";
  const rep = state.rep || "all";
  const status = state.status || "all";
  const reps = (list.reps || []).map((item) => `<option value="${esc(item.rep)}" ${item.rep === rep ? "selected" : ""}>${esc(item.label || item.rep)}</option>`).join("");
  return `<div class="filters accounting-filters">
    <label>Company <select data-accounting-filter="company">
      <option value="all" ${company === "all" ? "selected" : ""}>All</option>
      <option value="SWT" ${company === "SWT" ? "selected" : ""}>SWT</option>
      <option value="SSG" ${company === "SSG" ? "selected" : ""}>SSG</option>
    </select></label>
    <label>Rep <select data-accounting-filter="rep"><option value="all" ${rep === "all" ? "selected" : ""}>All reps</option>${reps}</select></label>
    <label>Status <select data-accounting-filter="status">
      <option value="all" ${status === "all" ? "selected" : ""}>All</option>
      <option value="pending" ${status === "pending" ? "selected" : ""}>Pending admin approval</option>
      <option value="approved" ${status === "approved" ? "selected" : ""}>Admin approved</option>
    </select></label>
    <label class="job-search">Search <input data-accounting-filter="q" type="search" value="${esc(state.q || "")}" placeholder="Zoho number or customer" /></label>
  </div>`;
}

function payroll(state) {
  const report = state.payroll;
  if (!report) return `<p class="notice">Loading this pay period.</p>`;
  const rows = (report.rows || []).map((row) => `<tbody class="payroll-person">
    <tr>
      <td>${esc(row.demo ? `${row.rep} (demo)` : row.rep)}</td>
      <td>${esc(row.company)}</td>
      <td>${row.jobs}</td>
      <td class="money">${money.format(row.commission || 0)}</td>
    </tr>
    <tr class="payroll-jobs"><td colspan="4"><details><summary>${row.jobs} job${row.jobs === 1 ? "" : "s"}</summary>
      <ul class="payout-list">${(row.items || []).map((job) => `<li><span>${esc(job.customer || "—")} · ${esc(job.zoho || job.jobNo || "—")}</span><span class="pill muted">${esc(job.dateSourceLabel)}</span><span class="money">${money.format(job.commission || 0)}</span></li>`).join("")}</ul>
    </details></td></tr>
  </tbody>`).join("");
  const subs = (report.companies || []).map((company) => `<tr class="payroll-sub"><td colspan="2">${esc(company.company)} subtotal</td><td>${company.jobs}</td><td class="money">${money.format(company.commission || 0)}</td></tr>`).join("");
  return `<section class="card">
    <div class="sheet-toolbar">
      <div class="switch">
        <button type="button" data-accounting-action="period" data-shift="-1">Previous</button>
        <button type="button" class="active" aria-pressed="true">${esc(report.label)}</button>
        <button type="button" data-accounting-action="period" data-shift="1">Next</button>
      </div>
      <button type="button" data-accounting-action="csv">Export CSV</button>
    </div>
    <p class="caption">${esc(report.period?.start || "")} through ${esc(report.period?.end || "")}. Monday through Sunday. Only admin-approved commissions. ${esc(report.dateSourceNote || "")}</p>
    <div class="scroll"><table class="jobs payroll">
      <thead><tr><th>Rep</th><th>Company</th><th>Jobs</th><th>Commission</th></tr></thead>
      ${rows || `<tbody><tr><td colspan="4">No admin-approved commissions in this period.</td></tr></tbody>`}
      ${subs}
      <tfoot><tr class="payroll-total"><td colspan="2">Period total</td><td>${report.total?.jobs || 0}</td><td class="money">${money.format(report.total?.commission || 0)}</td></tr></tfoot>
    </table></div>
  </section>`;
}

export function showAccountingNav(data) {
  return data?.canAccount === true || data?.role === "admin" || data?.role === "accounting" || data?.accountingOnly === true;
}

export function renderAccountingPage(state) {
  const tab = state.tab === "payroll" ? "payroll" : "jobs";
  const error = state.error ? `<p class="notice">${esc(state.error)}</p>` : "";
  const demoNote = state.demoView ? `<p class="notice">Demo view. These are Jenny's demo rows.</p>` : "";
  const stage = state.stage || "validate";
  const approvalOn = state.approvalProcess !== false && state.list?.approvalProcess !== false;
  const body = tab === "payroll" ? `${demoNote}${payroll(state)}` : state.job ? `${demoNote}${breakdown(state.job, state)}` : `<section class="card"><h2>Commission jobs</h2>${approvalOn ? stageTabs(state) : ""}<p class="caption">${state.list ? `${state.list.count || 0} jobs` : "Loading jobs."} SWT and SSG. SHI is later. Edits stay on this accounting view.</p>${demoNote}${approvalOn ? agreeNotice(state.list?.jobs) : ""}${jobTable(state.list, stage)}</section>`;
  return `<div class="accounting">
    <div class="switch accounting-tabs">
      <button type="button" data-accounting-tab="jobs" class="${tab === "jobs" ? "active" : ""}" aria-pressed="${tab === "jobs"}">Commission breakdowns</button>
      <button type="button" data-accounting-tab="payroll" class="${tab === "payroll" ? "active" : ""}" aria-pressed="${tab === "payroll"}">Payroll</button>
    </div>
    ${tab === "jobs" && !state.job ? filters(state) : ""}
    ${error}
    ${body}
  </div>`;
}

export function readAccountingForm(root) {
  const header = {};
  const amounts = {};
  const lines = [];
  const touched = [];
  for (const input of root.querySelectorAll("[data-path]")) {
    const path = input.dataset.path;
    if (input.dataset.touched === "yes") touched.push(path);
    if (path.startsWith("header.")) header[path.slice(7)] = input.value;
    else if (path.startsWith("amounts.")) {
      const key = path.slice(8);
      if (input.type === "checkbox") amounts[key] = input.checked;
      else if (input.dataset.rate === "percent") amounts.rate = input.value === "" ? null : Number(input.value) / 100;
      else amounts[key] = input.value === "" ? null : Number(input.value);
    } else if (path.startsWith("lines.")) {
      const [, index, key] = path.split(".");
      const at = Number(index);
      lines[at] = lines[at] || { kind: "film" };
      if (["price", "sqft", "width", "height", "qty", "listPrice", "sellPerSf"].includes(key)) lines[at][key] = input.value === "" ? "" : Number(input.value);
      else lines[at][key] = input.value;
    }
  }
  return { header, lines, amounts, touched };
}
