import { connect } from "node:net";
import type { Env } from "../env.js";
import type { AdapterReport, Person } from "../types.js";

export interface Outbound {
  to: string;
  subject: string;
  text: string;
}

function logged(channel: string, mail: Outbound, extra: Record<string, unknown> = {}): AdapterReport {
  return {
    adapter: "x-dm",
    available: true,
    summary: `Logged the ${channel} to ${mail.to}. No provider key is set.`,
    evidence: { channel, logged: true, ...mail, ...extra },
    candidates: [],
  };
}

async function sendResend(env: Env, mail: Outbound): Promise<AdapterReport> {
  const from = env.resendFrom || "OneAway <onboarding@resend.dev>";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return logged("email", mail, { resend_status: response.status });
  return {
    adapter: "x-dm",
    available: true,
    summary: `Emailed ${mail.to} through Resend.`,
    evidence: { channel: "email", logged: false, ...mail, resend_status: response.status },
    candidates: [],
  };
}

function sendSmtp(env: Env, mail: Outbound): Promise<void> {
  const port = env.smtpPort || 587;
  const from = env.smtpFrom;
  return new Promise((resolve, reject) => {
    const socket = connect({ host: env.smtpHost, port });
    let buffer = "";
    let step = 0;
    const commands = [
      "EHLO oneaway",
      `MAIL FROM:<${from}>`,
      `RCPT TO:<${mail.to}>`,
      "DATA",
      `Subject: ${mail.subject}\r\nFrom: ${from}\r\nTo: ${mail.to}\r\n\r\n${mail.text}\r\n.`,
      "QUIT",
    ];
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error("smtp timed out")), 8000);
    socket.on("error", fail);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (!buffer.includes("\n")) return;
      const line = buffer.trim().split(/\n/).at(-1) ?? "";
      buffer = "";
      const code = Number(line.slice(0, 3));
      if (code >= 400) {
        clearTimeout(timer);
        fail(new Error(line));
        return;
      }
      if (step >= commands.length) {
        clearTimeout(timer);
        socket.end();
        resolve();
        return;
      }
      socket.write(`${commands[step]}\r\n`);
      step += 1;
    });
  });
}

async function sendEmail(env: Env, mail: Outbound): Promise<AdapterReport> {
  if (env.resendApiKey) {
    try {
      return await sendResend(env, mail);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return logged("email", mail, { error: message });
    }
  }
  if (env.smtpHost && env.smtpFrom) {
    try {
      await sendSmtp(env, mail);
      return {
        adapter: "x-dm",
        available: true,
        summary: `Emailed ${mail.to} through SMTP.`,
        evidence: { channel: "email", logged: false, ...mail },
        candidates: [],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return logged("email", mail, { error: message });
    }
  }
  return logged("email", mail);
}

async function sendSms(env: Env, to: string, text: string): Promise<AdapterReport> {
  if (!env.twilioAccountSid || !env.twilioAuthToken || !env.twilioFrom) {
    return {
      adapter: "x-dm",
      available: false,
      summary: `SMS stub for ${to}. Twilio is not configured. The text is in this event.`,
      evidence: { channel: "sms", logged: true, to, text },
      candidates: [],
    };
  }
  const body = new URLSearchParams({ To: to, From: env.twilioFrom, Body: text });
  const auth = Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString("base64");
  try {
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.twilioAccountSid)}/Messages.json`,
      {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) {
      return {
        adapter: "x-dm",
        available: false,
        summary: `SMS to ${to} failed with HTTP ${response.status}. The text is in this event.`,
        evidence: { channel: "sms", logged: true, to, text, status: response.status },
        candidates: [],
      };
    }
    return {
      adapter: "x-dm",
      available: true,
      summary: `Texted ${to} through Twilio.`,
      evidence: { channel: "sms", logged: false, to, text },
      candidates: [],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      adapter: "x-dm",
      available: false,
      summary: `SMS to ${to} failed. The text is in this event.`,
      evidence: { channel: "sms", logged: true, to, text, error: message },
      candidates: [],
    };
  }
}

export async function contactHelper(env: Env, helper: Person, mail: Outbound): Promise<AdapterReport> {
  if (helper.email) return sendEmail(env, { ...mail, to: helper.email });
  if (helper.phone) return sendSms(env, helper.phone, mail.text);
  if (helper.linkedin_url) {
    return {
      adapter: "x-dm",
      available: false,
      summary: `LinkedIn message is ready for ${helper.name}. Send it by hand.`,
      evidence: { channel: "linkedin", logged: true, profile_url: helper.linkedin_url, text: mail.text },
      candidates: [],
    };
  }
  return {
    adapter: "x-dm",
    available: false,
    summary: `${helper.name} has no email, phone, or LinkedIn on the contact.`,
    evidence: { channel: "none", logged: true, text: mail.text },
    candidates: [],
  };
}

export async function notifyScout(env: Env, scout: Person, text: string): Promise<AdapterReport> {
  if (scout.email) return sendEmail(env, { to: scout.email, subject: "OneAway used one of your contacts", text });
  return {
    adapter: "x-dm",
    available: true,
    summary: `Noted for ${scout.name} that their contact was used.`,
    evidence: { channel: "log", logged: true, text },
    candidates: [],
  };
}
