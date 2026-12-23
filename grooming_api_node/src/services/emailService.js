import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import { runtimeConfig } from "../config/env.js";
import { incrementMetric, observeDuration } from "./telemetry.js";
import { bodyToHtml, bodyToText } from "./supportBody.js";

let sesClient = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatDateTime(value) {
  if (!value) return "Not available";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Not available";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: runtimeConfig().appTimeZone,
  }).format(parsed);
}

function formatDate(value) {
  const parsed = new Date(value || Date.now());
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: runtimeConfig().appTimeZone,
  }).format(parsed);
}

// One mail for a failed check: the report and the alert used to arrive
// separately, so a non-compliant result reached the instructor twice.
function attentionBlock(summary) {
  return `<p style="margin:0 0 4px"><strong>What needs attention</strong></p>
      <p style="background:#fff7ed;border-left:3px solid #f59e0b;padding:10px 14px;margin-top:0">${escapeHtml(summary)}</p>`;
}

function reportButton(reportUrl, label) {
  return reportUrl
    ? `<p><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">${escapeHtml(label)}</a></p>`
    : "";
}

function buildNonCompliantReport({ name, eventLabel, eventDate, timeLines, summary, qualityLine, reportUrl, notice, intro }) {
  return {
    subject: `Your ${eventLabel} on ${eventDate} did not meet the appearance standards`,
    text: [
      `Hello ${name},`,
      "",
      intro,
      "",
      ...timeLines.map(([label, value]) => `${label}: ${value}`),
      "Appearance status: NON-COMPLIANT",
      "",
      "What needs attention:",
      summary,
      ...(qualityLine ? ["", qualityLine] : []),
      ...(reportUrl ? ["", `View ${eventLabel} report:`, reportUrl] : []),
      "",
      notice,
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(name)},</p>
      <p>${escapeHtml(intro)}</p>
      <p>
        ${timeLines.map(([label, value]) => `<strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}<br>`).join("\n        ")}
        <strong>Appearance status:</strong> NON-COMPLIANT
      </p>
      ${attentionBlock(summary)}
      ${qualityLine ? `<p>${escapeHtml(qualityLine)}</p>` : ""}
      ${reportButton(reportUrl, `View ${eventLabel} report`)}
      <p>${escapeHtml(notice)}</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

function displayStatus(status) {
  const normalized = String(status || "").toLowerCase();
  if (["compliant", "done", "review_required", "needs_review"].includes(normalized)) {
    return "COMPLIANT";
  }
  if (["non_compliant", "non-compliant", "fail"].includes(normalized)) return "NON-COMPLIANT";
  if (normalized === "unassessed") return "NOT ASSESSED";
  if (["error", "analysis_error"].includes(normalized)) return "ANALYSIS UNAVAILABLE";
  return "AI ANALYSIS PENDING";
}

function reviewNotice(status) {
  return status === "NON-COMPLIANT" || status === "ANALYSIS UNAVAILABLE" || status === "NOT ASSESSED"
    ? "This is an automated, assistive appearance report. Please review the detail before acting on it."
    : "This is an automated, assistive appearance report.";
}

export function buildEvaluationEmail({
  instructorName,
  overallStatus,
  aiSummary,
  checkInTime,
  imageQuality,
  reportUrl,
}) {
  const name = instructorName || "Instructor";
  const status = displayStatus(overallStatus);
  const summary = aiSummary || "No additional observations were provided.";
  const checkIn = formatDateTime(checkInTime);
  const notice = reviewNotice(status);
  const qualityLine = imageQuality === "RETAKE_RECOMMENDED"
    ? "Image quality: A clearer full-body photo is recommended."
    : null;
  const introduction = status === "ANALYSIS UNAVAILABLE"
    ? "Your check-in photo could not be analysed."
    : "Your check-in photo has been analysed.";

  if (status === "NON-COMPLIANT") {
    return buildNonCompliantReport({
      name,
      eventLabel: "check-in",
      eventDate: formatDate(checkInTime),
      timeLines: [["Check-in", checkIn]],
      summary,
      qualityLine,
      reportUrl,
      notice,
      intro: "Your check-in photo has been analysed, and it did not meet the appearance standards.",
    });
  }

  return {
    subject: "Your check-in appearance report",
    text: [
      `Hello ${name},`,
      "",
      introduction,
      `Check-in: ${checkIn}`,
      `Appearance status: ${status}`,
      `Summary: ${summary}`,
      ...(qualityLine ? [qualityLine] : []),
      ...(reportUrl ? ["", "Full report:", reportUrl] : []),
      notice,
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(name)},</p>
      <p>${escapeHtml(introduction)}</p>
      <p>
        <strong>Check-in:</strong> ${escapeHtml(checkIn)}<br>
        <strong>Appearance status:</strong> ${escapeHtml(status)}<br>
        <strong>Summary:</strong> ${escapeHtml(summary)}
      </p>
      ${qualityLine ? `<p>${escapeHtml(qualityLine)}</p>` : ""}
      ${reportUrl ? `<p><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">View check-in report</a></p>` : ""}
      <p>${escapeHtml(notice)}</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

export function buildCheckoutEmail({
  instructorName,
  checkInTime,
  checkOutTime,
  status,
  remarks,
  imageQuality,
  reportUrl,
}) {
  const name = instructorName || "Instructor";
  const reportStatus = displayStatus(status);
  const summary = remarks || "No additional observations were provided.";
  const checkIn = formatDateTime(checkInTime);
  const checkOut = formatDateTime(checkOutTime);
  const notice = reviewNotice(reportStatus);
  const qualityLine = imageQuality === "RETAKE_RECOMMENDED"
    ? "Image quality: A clearer full-body photo is recommended."
    : null;

  if (reportStatus === "NON-COMPLIANT") {
    return buildNonCompliantReport({
      name,
      eventLabel: "check-out",
      eventDate: formatDate(checkOutTime || checkInTime),
      timeLines: [["Check-in", checkIn], ["Check-out", checkOut]],
      summary,
      qualityLine,
      reportUrl,
      notice,
      intro: "Your check-out has been recorded. Your check-out photo has been analysed, and it did not meet the appearance standards.",
    });
  }

  return {
    subject: "Checkout confirmation and appearance summary",
    text: [
      `Hello ${name},`,
      "",
      "Your checkout has been recorded successfully.",
      `Check-in: ${checkIn}`,
      `Check-out: ${checkOut}`,
      `Appearance status: ${reportStatus}`,
      `Summary: ${summary}`,
      ...(qualityLine ? [qualityLine] : []),
      ...(reportUrl ? ["", "Full report:", reportUrl] : []),
      notice,
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(name)},</p>
      <p>Your checkout has been recorded successfully.</p>
      <p>
        <strong>Check-in:</strong> ${escapeHtml(checkIn)}<br>
        <strong>Check-out:</strong> ${escapeHtml(checkOut)}<br>
        <strong>Appearance status:</strong> ${escapeHtml(reportStatus)}<br>
        <strong>Summary:</strong> ${escapeHtml(summary)}
      </p>
      ${qualityLine ? `<p>${escapeHtml(qualityLine)}</p>` : ""}
      ${reportUrl ? `<p><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">View checkout report</a></p>` : ""}
      <p>${escapeHtml(notice)}</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

function getSesConfig() {
  return {
    region: process.env.AWS_REGION,
    fromEmail: process.env.SES_FROM_EMAIL,
    configurationSet: process.env.SES_CONFIGURATION_SET,
  };
}

function getSesClient(config) {
  if (!sesClient || sesClient.__region !== config.region) {
    sesClient = new SESClient({
      region: config.region,
      maxAttempts: runtimeConfig().sesMaxAttempts,
    });
    sesClient.__region = config.region;
  }
  return sesClient;
}

// SES rejects a message that names the same address twice, so a CC address
// that is already a recipient is left out of CC.
export function sesDestination(toEmail, cc = []) {
  const to = (Array.isArray(toEmail) ? toEmail : [toEmail]).filter(Boolean);
  const taken = new Set(to.map((email) => String(email).trim().toLowerCase()));
  const ccAddresses = [];
  for (const email of cc) {
    const key = String(email || "").trim().toLowerCase();
    if (!key || taken.has(key)) continue;
    taken.add(key);
    ccAddresses.push(key);
  }
  return ccAddresses.length ? { ToAddresses: to, CcAddresses: ccAddresses } : { ToAddresses: to };
}

async function sendEmail(toEmail, content, { cc = [] } = {}) {
  if (!toEmail) return { sent: false, reason: "missing_recipient" };
  const config = getSesConfig();
  if (!config.region || !config.fromEmail) {
    console.warn("AWS SES is not fully configured; email was not sent.");
    return { sent: false, reason: "ses_not_configured" };
  }

  try {
    const startedAt = Date.now();
    const input = {
      Source: config.fromEmail,
      Destination: sesDestination(toEmail, cc),
      Message: {
        Subject: { Charset: "UTF-8", Data: content.subject },
        Body: {
          Text: { Charset: "UTF-8", Data: content.text },
          Html: { Charset: "UTF-8", Data: content.html },
        },
      },
    };
    if (config.configurationSet) input.ConfigurationSetName = config.configurationSet;
    const response = await getSesClient(config).send(
      new SendEmailCommand(input),
      { abortSignal: AbortSignal.timeout(runtimeConfig().sesTimeoutMs) }
    );
    observeDuration("ses_delivery_latency", Date.now() - startedAt);
    incrementMetric("ses_delivery_success_total");
    console.log(`AWS SES email accepted. Message ID: ${response.MessageId || "unavailable"}`);
    return { sent: true, messageId: response.MessageId };
  } catch (error) {
    incrementMetric("ses_delivery_failures_total");
    console.error(`AWS SES email failed: ${error.name || "Error"}`);
    return { sent: false, reason: error.name || "ses_error" };
  }
}

export function sendEvaluationEmail(toEmail, report) {
  return sendEmail(toEmail, buildEvaluationEmail(report));
}

export function sendCheckoutEmail(toEmail, report) {
  return sendEmail(toEmail, buildCheckoutEmail(report));
}

const ROLE_LABELS = {
  SUPER_ADMIN: "Super Administrator",
  ADMIN: "Administrator",
  BOA: "BOA",
};

function roleLabel(role) {
  return ROLE_LABELS[role] || "user";
}

export function buildAccountInviteEmail({ name, role, appUrl, token, expiresInDays = 7 }) {
  const person = name || "there";
  const link = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const expiry = `This link expires in ${expiresInDays} days and can be used once.`;

  return {
    subject: "Your NxtTrack account - set your password",
    text: [
      `Hello ${person},`,
      "",
      `A NxtTrack account has been created for you as a ${roleLabel(role)}.`,
      "",
      "Choose your password to activate the account:",
      link,
      "",
      expiry,
      "If you were not expecting this email, you can ignore it.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(person)},</p>
      <p>A NxtTrack account has been created for you as a <strong>${escapeHtml(roleLabel(role))}</strong>.</p>
      <p><a href="${escapeHtml(link)}">Choose your password to activate the account</a></p>
      <p style="color:#475569;font-size:13px">${escapeHtml(expiry)}<br>If you were not expecting this email, you can ignore it.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

export function buildAccountCreatedEmail({ name, email, role, appUrl }) {
  const person = name || "there";
  const signIn = `${appUrl}/`;

  return {
    subject: "Your NxtTrack account is ready",
    text: [
      `Hello ${person},`,
      "",
      `A NxtTrack account has been created for you as a ${roleLabel(role)}.`,
      `Sign in with your email: ${email}`,
      "",
      `An administrator has set your initial password. ${signIn}`,
      "",
      "If you do not have it, use \"Forgot password\" on the sign-in page to set your own.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(person)},</p>
      <p>A NxtTrack account has been created for you as a <strong>${escapeHtml(roleLabel(role))}</strong>.</p>
      <p><strong>Email:</strong> ${escapeHtml(email)}<br>
      An administrator has set your initial password.</p>
      <p><a href="${escapeHtml(signIn)}">Sign in to NxtTrack</a></p>
      <p style="color:#475569;font-size:13px">If you do not have your password, use &quot;Forgot password&quot; on the sign-in page to set your own.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

export function buildPasswordResetEmail({ name, appUrl, token, expiresInMinutes = 60 }) {
  const person = name || "there";
  const link = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const expiry = `This link expires in ${expiresInMinutes} minutes and can be used once.`;

  return {
    subject: "Reset your NxtTrack password",
    text: [
      `Hello ${person},`,
      "",
      "We received a request to reset your NxtTrack password.",
      "",
      "Choose a new password:",
      link,
      "",
      expiry,
      "If you did not request this, ignore this email. Your password will not change.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(person)},</p>
      <p>We received a request to reset your NxtTrack password.</p>
      <p><a href="${escapeHtml(link)}">Choose a new password</a></p>
      <p style="color:#475569;font-size:13px">${escapeHtml(expiry)}<br>If you did not request this, ignore this email. Your password will not change.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

export function sendAccountInviteEmail(toEmail, payload) {
  return sendEmail(toEmail, buildAccountInviteEmail(payload));
}

export function sendAccountCreatedEmail(toEmail, payload) {
  return sendEmail(toEmail, buildAccountCreatedEmail(payload));
}

export function sendPasswordResetEmail(toEmail, payload) {
  return sendEmail(toEmail, buildPasswordResetEmail(payload));
}

function dayLabel(dateKey) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function statusLabel(day) {
  if (!day.present) return "No check-in";
  if (day.status === "compliant") return "Compliant";
  if (day.status === "non_compliant") return "Non-compliant";
  if (day.status === "error") return "Analysis error";
  return "Pending";
}

const ATTIRE_LABELS = {
  FORMAL: "Formal",
  SAREE: "Saree",
  KURTI_WITH_DUPATTA: "Kurti with dupatta",
  ABAYA: "Abaya",
  KURTA_PAJAMA: "Kurta with payjama",
};

export function buildWeeklyReportEmail({ name, summary, reportUrl }) {
  const person = name || "there";
  const range = `${dayLabel(summary.week_start)} to ${dayLabel(summary.week_end)}`;
  const rows = summary.days.map((day) => ({
    label: dayLabel(day.date),
    status: statusLabel(day),
    attire: day.present ? (ATTIRE_LABELS[day.attire_type] || "Not identified") : "-",
  }));

  const textRows = rows
    .map((row) => `  ${row.label.padEnd(14)} ${row.status.padEnd(18)} ${row.attire}`)
    .join("\n");
  const htmlRows = rows
    .map((row) => `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0">${escapeHtml(row.label)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0">${escapeHtml(row.status)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0">${escapeHtml(row.attire)}</td>
      </tr>`)
    .join("");

  return {
    subject: `Your appearance summary for ${range}`,
    text: [
      `Hello ${person},`,
      "",
      `Here is your appearance summary for ${range}.`,
      "",
      `Days present: ${summary.present_days} of 6`,
      `Compliant: ${summary.compliant_days} | Non-compliant: ${summary.non_compliant_days}`,
      `Attire: formal ${summary.formal_days}, saree ${summary.saree_days}, kurti ${summary.kurti_days}`,
      ...(summary.missed_checkouts ? [`Missed check-outs: ${summary.missed_checkouts}`] : []),
      "",
      "Day by day:",
      textRows,
      "",
      "Full report:",
      reportUrl,
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(person)},</p>
      <p>Here is your appearance summary for <strong>${escapeHtml(range)}</strong>.</p>
      <p>
        Days present: <strong>${summary.present_days} of 6</strong><br>
        Compliant: ${summary.compliant_days} &middot; Non-compliant: ${summary.non_compliant_days}<br>
        Attire: formal ${summary.formal_days}, saree ${summary.saree_days}, kurti ${summary.kurti_days}
        ${summary.missed_checkouts ? `<br>Missed check-outs: ${summary.missed_checkouts}` : ""}
      </p>
      <table style="border-collapse:collapse;font-size:14px;margin:16px 0">
        <thead><tr style="background:#f1f5f9">
          <th style="padding:6px 10px;text-align:left">Day</th>
          <th style="padding:6px 10px;text-align:left">Result</th>
          <th style="padding:6px 10px;text-align:left">Attire</th>
        </tr></thead>
        <tbody>${htmlRows}</tbody>
      </table>
      <p><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">View your full report</a></p>
      <p style="color:#64748b;font-size:12px">This link is personal to you. Please do not forward it.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

export function buildGroomingAlertEmail({
  name,
  status,
  summary,
  dateLabel,
  reportUrl,
  forReviewer = false,
  kind = "checkin",
}) {
  const person = name || "Instructor";
  const eventLabel = kind === "checkout" ? "check-out" : "check-in";
  if (status === "compliant") {
    return buildCompliantReportEmail({ person, eventLabel, summary, dateLabel, reportUrl, forReviewer, kind });
  }
  const heading = status === "non_compliant"
    ? "did not meet the appearance standards"
    : "needs attention";
  const subject = forReviewer
    ? `${kind === "checkout" ? "Check-out" : "Check-in"} appearance alert: ${person} - ${dateLabel}`
    : `Your ${eventLabel} on ${dateLabel} ${heading}`;

  const opening = forReviewer
    ? `${person}'s ${eventLabel} on ${dateLabel} ${heading}.`
    : `Your ${eventLabel} on ${dateLabel} ${heading}.`;

  return {
    subject,
    text: [
      forReviewer ? "Hello," : `Hello ${person},`,
      "",
      opening,
      "",
      summary || "See the full report for the checkpoint detail.",
      "",
      "Full report:",
      reportUrl,
      "",
      "This is an assistive screening result and should be reviewed before any action is taken.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>${forReviewer ? "Hello," : `Hello ${escapeHtml(person)},`}</p>
      <p>${escapeHtml(opening)}</p>
      <p style="background:#fff7ed;border-left:3px solid #f59e0b;padding:10px 14px">${escapeHtml(summary || "See the full report for the checkpoint detail.")}</p>
      <p><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">View the full report</a></p>
      <p style="color:#64748b;font-size:12px">This is an assistive screening result and should be reviewed before any action is taken.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

function buildCompliantReportEmail({ person, eventLabel, summary, dateLabel, reportUrl, forReviewer, kind }) {
  const eventTitle = kind === "checkout" ? "Check-out" : "Check-in";
  const subject = forReviewer
    ? `${eventTitle} appearance report: ${person} - ${dateLabel} (Compliant)`
    : `Your ${eventLabel} on ${dateLabel} met the appearance standards`;
  const opening = forReviewer
    ? `${person}'s ${eventLabel} on ${dateLabel} met the appearance standards.`
    : `Your ${eventLabel} on ${dateLabel} met the appearance standards.`;
  const detail = summary || "See the full report for the checkpoint detail.";
  return {
    subject,
    text: [
      forReviewer ? "Hello," : `Hello ${person},`,
      "",
      opening,
      "",
      detail,
      "",
      "Full report:",
      reportUrl,
      "",
      "This is an assistive screening result and should be reviewed before any action is taken.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>${forReviewer ? "Hello," : `Hello ${escapeHtml(person)},`}</p>
      <p>${escapeHtml(opening)}</p>
      <p style="background:#ecfdf5;border-left:3px solid #10b981;padding:10px 14px">${escapeHtml(detail)}</p>
      <p><a href="${escapeHtml(reportUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">View the full report</a></p>
      <p style="color:#64748b;font-size:12px">This is an assistive screening result and should be reviewed before any action is taken.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

function shortDay(dateKey) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? String(dateKey || "")
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function clockTime(value) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: runtimeConfig().appTimeZone,
  }).format(parsed);
}

export function buildEscalationEmail({ name, count, weekStart, weekEnd, occurrences = [], streak = false }) {
  const person = name || "Instructor";
  const range = `${shortDay(weekStart)} to ${shortDay(weekEnd)}`;
  const subject = streak
    ? `URGENT action needed: Check-in appearance report - ${person} non-compliant ${count} days in a row (${range})`
    : `URGENT action needed: Check-in appearance report - ${person} non-compliant ${count} times this week (${range})`;
  const rows = occurrences.map((occurrence, index) => ({
    number: index + 1,
    day: shortDay(occurrence.day),
    event: occurrence.kind === "checkout" ? "Check-out" : "Check-in",
    time: clockTime(occurrence.time),
    summary: occurrence.summary || "See the report for the checkpoint detail.",
    reportUrl: occurrence.reportUrl,
  }));
  const opening = streak
    ? `${person} has not met the appearance standards at check-in on ${count} days in a row this week (${range}). This needs your attention.`
    : `${person} has not met the appearance standards ${count} times this week (${range}). This needs your attention.`;

  return {
    subject,
    text: [
      "Hello,",
      "",
      opening,
      "",
      ...rows.flatMap((row) => [
        `${row.number}. ${row.day} - ${row.event} at ${row.time}`,
        `   ${row.summary}`,
        `   Report: ${row.reportUrl}`,
        "",
      ]),
      `Please follow up with ${person} about the appearance standards.`,
      "",
      "This is an assistive screening result and should be reviewed before any action is taken.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello,</p>
      <p style="background:#fef2f2;border-left:4px solid #dc2626;padding:10px 14px;color:#991b1b"><strong>Urgent:</strong> ${escapeHtml(opening)}</p>
      <table style="border-collapse:collapse;font-size:14px;margin:16px 0;width:100%">
        <thead><tr style="background:#f1f5f9">
          <th style="padding:6px 10px;text-align:left">#</th>
          <th style="padding:6px 10px;text-align:left">Date</th>
          <th style="padding:6px 10px;text-align:left">Event</th>
          <th style="padding:6px 10px;text-align:left">Time</th>
          <th style="padding:6px 10px;text-align:left">What was found</th>
          <th style="padding:6px 10px;text-align:left">Report</th>
        </tr></thead>
        <tbody>${rows.map((row) => `
          <tr style="border-top:1px solid #e2e8f0;vertical-align:top">
            <td style="padding:6px 10px">${row.number}</td>
            <td style="padding:6px 10px;white-space:nowrap">${escapeHtml(row.day)}</td>
            <td style="padding:6px 10px">${escapeHtml(row.event)}</td>
            <td style="padding:6px 10px;white-space:nowrap">${escapeHtml(row.time)}</td>
            <td style="padding:6px 10px">${escapeHtml(row.summary)}</td>
            <td style="padding:6px 10px"><a href="${escapeHtml(row.reportUrl)}">View</a></td>
          </tr>`).join("")}
        </tbody>
      </table>
      <p>Please follow up with ${escapeHtml(person)} about the appearance standards.</p>
      <p style="color:#64748b;font-size:12px">This is an assistive screening result and should be reviewed before any action is taken.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

export function buildAttendanceReminderEmail({ name, kind, dateLabel }) {
  const person = name || "there";
  const missedCheckout = kind === "checkout";
  const line = missedCheckout
    ? `It looks like you checked in on ${dateLabel} but did not check out.`
    : `We have not received a check-in from you today (${dateLabel}).`;
  const ask = missedCheckout
    ? "Please remember to check out at the end of the day so your attendance is complete."
    : "Please remember to check in at the start of the day so your attendance is complete.";

  return {
    subject: missedCheckout
      ? `Reminder: check-out missing for ${dateLabel}`
      : `Reminder: check-in missing for ${dateLabel}`,
    text: [
      `Hello ${person},`,
      "",
      line,
      ask,
      "",
      "No action is needed if this was intentional.",
      "",
      "Regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <p>Hello ${escapeHtml(person)},</p>
      <p>${escapeHtml(line)}</p>
      <p>${escapeHtml(ask)}</p>
      <p style="color:#64748b;font-size:12px">No action is needed if this was intentional.</p>
      <p>Regards,<br>NxtWave Administration</p>
    `,
  };
}

function dailyStatusLabel(status) {
  return status === "non_compliant" ? "Non-compliant" : status === "compliant" ? "Compliant" : "-";
}

function statusCell(status) {
  const color = status === "non_compliant" ? "#b91c1c" : status === "compliant" ? "#15803d" : "#64748b";
  return `<td class="t" style="color:${color};font-weight:700">${escapeHtml(dailyStatusLabel(status))}</td>`;
}

export function buildDailyReportEmail({ subject, dateLabel, windowLabel, rows = [], pageUrl, institute = "", kind = "checkin" }) {
  const checkout = kind === "checkout";
  const count = rows.length;
  const countLabel = `${count} ${count === 1 ? "instructor" : "instructors"}`;
  const intro = institute
    ? `Attendance & grooming check, ${institute}, ${dateLabel}, ${windowLabel}: ${countLabel}.`
    : `Attendance & grooming check, ${dateLabel}, ${windowLabel}: ${countLabel}.`;
  const empty = checkout ? `No check-outs between ${windowLabel}.` : `No check-ins between ${windowLabel}.`;
  const reportCell = (row) => `<td>${row.reportUrl ? `<a href="${escapeHtml(row.reportUrl)}" style="color:#2563eb">Report</a>` : "-"}</td>`;
  const headerRow = checkout
    ? "<tr><th>Instructor Name</th><th>Institute Name</th><th>Check-out Time</th><th>Check-out Status</th><th>Check-in Status</th><th>Check-out Feedback</th><th>Check-out Report</th></tr>"
    : "<tr><th>Instructor Name</th><th>Institute Name</th><th>Check-in Time</th><th>Status</th><th>Feedback</th><th>Report</th></tr>";
  const columns = checkout ? 7 : 6;
  const body = count
    ? rows.map((row) => (checkout
      ? `<tr><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.institute || "-")}</td><td class="t">${escapeHtml(row.checkOut)}</td>${statusCell(row.status)}${statusCell(row.checkinStatus)}<td>${row.points.map(escapeHtml).join("<br>")}</td>${reportCell(row)}</tr>`
      : `<tr><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.institute || "-")}</td><td class="t">${escapeHtml(row.checkIn)}</td>${statusCell(row.status)}<td>${row.points.map(escapeHtml).join("<br>")}</td>${reportCell(row)}</tr>`)).join("\n")
    : `<tr><td colspan="${columns}">${escapeHtml(empty)}</td></tr>`;

  return {
    subject,
    text: [
      intro,
      `See all reports: ${pageUrl}`,
      "",
      ...(count
        ? rows.map((row) => [
          checkout
            ? `${row.name} | ${row.institute || "-"} | Check-out ${row.checkOut} | Check-out ${dailyStatusLabel(row.status)} | Check-in ${dailyStatusLabel(row.checkinStatus)}`
            : `${row.name} | ${row.institute || "-"} | Check-in ${row.checkIn} | ${dailyStatusLabel(row.status)}`,
          `  Feedback: ${row.points.join(" / ")}`,
          row.reportUrl ? `  Report: ${row.reportUrl}` : null,
        ].filter(Boolean).join("\n"))
        : [empty]),
    ].join("\n"),
    html: `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:Arial,Helvetica,sans-serif;color:#0f172a}
table{border-collapse:collapse}
th,td{border:1px solid #e2e8f0;padding:6px 8px;text-align:left;vertical-align:top;font-size:13px}
th{background:#f1f5f9;white-space:nowrap}
.t{white-space:nowrap}
a{color:#2563eb;font-weight:600;text-decoration:none}
</style></head><body>
<p style="margin:0 0 12px;font-size:12px;color:#475569">${escapeHtml(intro)} <a href="${escapeHtml(pageUrl)}" style="color:#2563eb">See all reports</a></p>
<table cellpadding="6" cellspacing="0">
${headerRow}
${body}
</table>
</body></html>`,
  };
}

export function sendDailyReportEmail(toEmail, payload) {
  return sendEmail(toEmail, buildDailyReportEmail(payload));
}

export function sendWeeklyReportEmail(toEmail, payload) {
  return sendEmail(toEmail, buildWeeklyReportEmail(payload));
}

export function sendGroomingAlertEmail(toEmail, payload) {
  return sendEmail(toEmail, buildGroomingAlertEmail(payload));
}

export function sendEscalationEmail(toEmail, payload) {
  return sendEmail(toEmail, buildEscalationEmail(payload));
}

export function sendAttendanceReminderEmail(toEmail, payload) {
  return sendEmail(toEmail, buildAttendanceReminderEmail(payload));
}

function longDate(dateKey) {
  const parsed = new Date(`${dateKey}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return String(dateKey || "");
  return new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(parsed);
}

// The 6:30 pm email to an institute's contacts when its daily grooming-photo
// form has not been sent: friendly, short, with one button to the form.
export function buildFormReminderEmail({ institute, date, formUrl }) {
  const name = String(institute || "your institute");
  const day = longDate(date);
  return {
    subject: `Reminder: today's grooming photo form for ${name} is pending`,
    text: [
      `Dear ${name} team,`,
      "",
      `This is a friendly reminder that today's grooming photo form for ${name} (${day}) has not been submitted yet.`,
      "",
      "It takes only a minute: please upload today's photos, or, if photos could not be taken, select the reason.",
      "",
      `Submit today's form: ${formUrl}`,
      "",
      "If the form has been submitted in the last few minutes, please ignore this email.",
      "",
      "Thank you for your support in keeping our grooming standards consistent.",
      "",
      "Warm regards,",
      "NxtWave Administration",
    ].join("\n"),
    html: `
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;max-width:560px">
        <p>Dear ${escapeHtml(name)} team,</p>
        <p>This is a friendly reminder that today's grooming photo form for <strong>${escapeHtml(name)}</strong>
          (${escapeHtml(day)}) has not been submitted yet.</p>
        <p>It takes only a minute: please upload today's photos, or, if photos could not be taken, select the reason.</p>
        <p style="margin:22px 0">
          <a href="${escapeHtml(formUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:11px 20px;border-radius:6px;text-decoration:none;font-weight:bold">Submit today's form</a>
        </p>
        <p style="color:#64748b;font-size:12px">If the button does not open, copy this link into your browser:<br>
          <a href="${escapeHtml(formUrl)}" style="color:#2563eb;word-break:break-all">${escapeHtml(formUrl)}</a></p>
        <p style="color:#64748b;font-size:12px">If the form has been submitted in the last few minutes, please ignore this email.</p>
        <p>Thank you for your support in keeping our grooming standards consistent.</p>
        <p>Warm regards,<br>NxtWave Administration</p>
      </div>
    `,
  };
}

const CC_EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

// FORM_REMINDER_CC: comma-separated addresses copied on every form reminder.
// Entries that are not valid email addresses are ignored.
export function formReminderCcEmails(raw = process.env.FORM_REMINDER_CC) {
  const emails = String(raw || "")
    .split(/[,;\s]+/)
    .map((value) => value.trim().toLowerCase())
    .filter((value) => CC_EMAIL_PATTERN.test(value));
  return [...new Set(emails)];
}

// toEmail: one address, or several separated by commas (all in "To").
// The FORM_REMINDER_CC addresses are copied on every reminder.
export function sendFormReminderEmail(toEmail, payload) {
  const recipients = String(toEmail || "").split(",").map((value) => value.trim()).filter(Boolean);
  return sendEmail(
    recipients.length > 1 ? recipients : recipients[0],
    buildFormReminderEmail(payload),
    { cc: formReminderCcEmails() }
  );
}

// ---- help desk ---------------------------------------------------------------

const SUPPORT_STATUS_LABELS = { open: "Open", in_progress: "In progress", resolved: "Resolved" };

function supportShell(inner) {
  return `
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;max-width:600px">
        ${inner}
      </div>
    `;
}

function supportButton(url, label) {
  if (!url) return "";
  return `<p style="margin:20px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#4f46e5;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">${escapeHtml(label)}</a></p>`;
}

function supportMessageBlock(body, attachmentCount) {
  const html = bodyToHtml(Array.isArray(body) ? body : []);
  const pictures = attachmentCount
    ? `<p style="margin:8px 0 0;color:#64748b;font-size:12px">${attachmentCount} picture${attachmentCount === 1 ? "" : "s"} attached - open the ticket to see ${attachmentCount === 1 ? "it" : "them"}.</p>`
    : "";
  return `<div style="border:1px solid #e2e8f0;border-left:3px solid #4f46e5;border-radius:6px;padding:12px 14px;margin:12px 0;background:#f8fafc">${html || "<p style=\"margin:0\">(no text)</p>"}${pictures}</div>`;
}

function supportPicturesLine(count) {
  return count ? [`${count} picture${count === 1 ? "" : "s"} attached - open the ticket to see ${count === 1 ? "it" : "them"}.`] : [];
}

// To the support emails in Settings -> Config: a new ticket, or a reply from
// the person who raised it.
export function buildSupportStaffEmail({ event, code, subject, institute, requester = {}, source, message_body: body, attachment_count: pictures = 0, url }) {
  const isNew = event !== "reply";
  const heading = isNew ? `New help desk ticket ${code}` : `New reply on ticket ${code}`;
  const from = [requester.name, requester.email, requester.mobile].filter(Boolean).join(" · ");
  const via = source === "public" ? "Public support form" : "Help Desk (BOA account)";
  return {
    subject: `[${code}] ${isNew ? "New ticket" : "Reply"}: ${subject} - ${institute}`,
    text: [
      heading,
      "",
      `Institute: ${institute}`,
      `From: ${from}`,
      `Raised through: ${via}`,
      `Subject: ${subject}`,
      "",
      bodyToText(body),
      ...supportPicturesLine(pictures),
      "",
      `Open the ticket: ${url}`,
    ].join("\n"),
    html: supportShell(`
        <p style="margin:0 0 4px;font-size:16px;font-weight:bold">${escapeHtml(heading)}</p>
        <p style="margin:0 0 12px;color:#475569">
          <strong>Institute:</strong> ${escapeHtml(institute)}<br>
          <strong>From:</strong> ${escapeHtml(from)}<br>
          <strong>Raised through:</strong> ${escapeHtml(via)}<br>
          <strong>Subject:</strong> ${escapeHtml(subject)}
        </p>
        ${supportMessageBlock(body, pictures)}
        ${supportButton(url, "Open the ticket")}
      `),
  };
}

// To the person who raised the ticket: the support team replied. A reply
// resolves the ticket, so the email says so and how to reopen it.
export function buildSupportReplyEmail({ code, subject, requester = {}, status, message_body: body, attachment_count: pictures = 0, url }) {
  const name = requester.name || "there";
  const resolved = status === "resolved";
  const reopen = "If the problem is still there, reply on the ticket and it will be opened again.";
  return {
    subject: resolved ? `[${code}] Resolved: ${subject}` : `[${code}] Reply from NxtWave Support: ${subject}`,
    text: [
      `Hello ${name},`,
      "",
      resolved
        ? `The support team has replied to your ticket ${code} (${subject}) and marked it resolved.`
        : `The support team has replied to your ticket ${code} (${subject}).`,
      "",
      bodyToText(body),
      ...supportPicturesLine(pictures),
      "",
      `Status: ${SUPPORT_STATUS_LABELS[status] || "Open"}`,
      ...(resolved ? [reopen] : []),
      `View the ticket and reply: ${url}`,
      "",
      "Regards,",
      "NxtWave Support",
    ].join("\n"),
    html: supportShell(`
        <p>Hello ${escapeHtml(name)},</p>
        <p>The support team has replied to your ticket <strong>${escapeHtml(code)}</strong> (${escapeHtml(subject)})${
          resolved ? ' and marked it <strong style="color:#059669">resolved</strong>' : ""}.</p>
        ${supportMessageBlock(body, pictures)}
        <p style="margin:0;color:#475569"><strong>Status:</strong> ${escapeHtml(SUPPORT_STATUS_LABELS[status] || "Open")}</p>
        ${resolved ? `<p style="color:#475569">${reopen}</p>` : ""}
        ${supportButton(url, "View the ticket and reply")}
        <p>Regards,<br>NxtWave Support</p>
      `),
  };
}

// To the person who raised the ticket: it has been resolved.
export function buildSupportResolvedEmail({ code, subject, requester = {}, url }) {
  const name = requester.name || "there";
  return {
    subject: `[${code}] Resolved: ${subject}`,
    text: [
      `Hello ${name},`,
      "",
      `Your ticket ${code} (${subject}) has been resolved.`,
      "",
      "If the problem is still there, reply on the ticket and it will be opened again.",
      `View the ticket: ${url}`,
      "",
      "Regards,",
      "NxtWave Support",
    ].join("\n"),
    html: supportShell(`
        <p>Hello ${escapeHtml(name)},</p>
        <p>Your ticket <strong>${escapeHtml(code)}</strong> (${escapeHtml(subject)}) has been
          <strong style="color:#059669">resolved</strong>.</p>
        <p>If the problem is still there, reply on the ticket and it will be opened again.</p>
        ${supportButton(url, "View the ticket")}
        <p>Regards,<br>NxtWave Support</p>
      `),
  };
}

function recipientList(toEmail) {
  const recipients = String(toEmail || "").split(",").map((value) => value.trim()).filter(Boolean);
  return recipients.length > 1 ? recipients : recipients[0];
}

export function sendSupportStaffEmail(toEmail, payload) {
  return sendEmail(recipientList(toEmail), buildSupportStaffEmail(payload));
}

export function sendSupportReplyEmail(toEmail, payload) {
  return sendEmail(toEmail, buildSupportReplyEmail(payload));
}

export function sendSupportResolvedEmail(toEmail, payload) {
  return sendEmail(toEmail, buildSupportResolvedEmail(payload));
}
