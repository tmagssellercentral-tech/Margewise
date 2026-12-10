// Emails the owner when a store installs, uninstalls or changes plan. Never throws: a failed
// notification must not break an install or a webhook.

import { db } from "./db";

const TO = () => (process.env.OWNER_NOTIFY_EMAIL ?? "nkanyiso@fleximuscles.co.za").split(",").map((s) => s.trim()).filter(Boolean);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function totals() {
  const [installed, paying] = await Promise.all([
    db().from("shops").select("id", { count: "exact", head: true }).is("uninstalled_at", null).not("is_owner", "is", true),
    db().from("shops").select("id", { count: "exact", head: true }).is("uninstalled_at", null).not("is_owner", "is", true).neq("plan", "free"),
  ]);
  return `Stores with Margewise installed: ${installed.count ?? "?"} (${paying.count ?? "?"} on a paid plan).`;
}

export async function notifyOwner(subject: string, lines: [string, string | null | undefined][]) {
  try {
    const key = process.env.RESEND_API_KEY;
    if (!key) return;
    const rows = lines.filter(([, v]) => v != null && v !== "") as [string, string][];
    const summary = await totals().catch(() => "");
    const text = [...rows.map(([k, v]) => `${k}: ${v}`), "", summary].join("\n");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#14241d"><table cellpadding="4">${rows
      .map(([k, v]) => `<tr><td style="color:#5d6f66">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join("")}</table><p>${esc(summary)}</p></div>`;
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM ?? "Margewise <reports@margewise.io>", to: TO(), subject, text, html }),
      cache: "no-store",
    });
  } catch {
    /* best effort */
  }
}
