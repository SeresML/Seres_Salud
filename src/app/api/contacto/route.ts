import { NextResponse } from 'next/server';

const DEFAULT_FROM = 'Seres Salud Web <web@seressalud.com.ar>';
const DEFAULT_TO = ['consultas@seressalud.com.ar'];
const DEFAULT_CC = ['gestionimpulsodigital@gmail.com'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseEmailList(raw: string | undefined, fallback: string[]): string[] {
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => EMAIL_RE.test(item));
}

function buildHtml(asunto: string, filas: Array<[string, string]>, pagina?: string): string {
  const rowsHtml = filas
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;font-weight:600;color:#374151;width:180px;vertical-align:top;">
            ${escapeHtml(label)}
          </td>
          <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#111827;white-space:pre-wrap;vertical-align:top;">
            ${escapeHtml(value)}
          </td>
        </tr>`
    )
    .join('');

  const pageRow = pagina
    ? `
        <tr>
          <td style="padding:10px 14px;font-weight:600;color:#6b7280;width:180px;vertical-align:top;">
            Página de origen
          </td>
          <td style="padding:10px 14px;color:#6b7280;vertical-align:top;">
            ${escapeHtml(pagina)}
          </td>
        </tr>`
    : '';

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <div style="background:#0A5229;padding:20px 24px;color:#ffffff;">
        <h1 style="margin:0;font-size:18px;font-weight:700;">Seres Salud — Nueva consulta web</h1>
        <p style="margin:6px 0 0;font-size:13px;color:#d1fae5;">${escapeHtml(asunto)}</p>
      </div>
      <div style="padding:20px 24px;">
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${rowsHtml}
          ${pageRow}
        </table>
      </div>
    </div>
  `.trim();
}

function buildText(asunto: string, filas: Array<[string, string]>, pagina?: string): string {
  const lines = [asunto, '----------------------------------------'];
  for (const [label, value] of filas) {
    lines.push(`${label}: ${value}`);
  }
  if (pagina) {
    lines.push(`Página de origen: ${pagina}`);
  }
  return lines.join('\n');
}

export async function POST(request: Request) {
  let body: {
    asunto?: unknown;
    campos?: unknown;
    honeypot?: unknown;
    contacto?: { email?: unknown; telefono?: unknown };
    pagina?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Solicitud inválida.' }, { status: 400 });
  }

  // Honeypot anti-spam: responder ok silenciosamente sin enviar correo
  if (typeof body.honeypot === 'string' && body.honeypot.trim().length > 0) {
    return NextResponse.json({ ok: true });
  }

  if (!body.campos || typeof body.campos !== 'object' || Array.isArray(body.campos)) {
    return NextResponse.json({ ok: false, error: 'Faltan los campos del formulario.' }, { status: 400 });
  }

  const filas: Array<[string, string]> = Object.entries(body.campos as Record<string, unknown>)
    .slice(0, 20)
    .map(([key, val]): [string, string] => [
      String(key).trim().slice(0, 80),
      String(val ?? '').trim().slice(0, 5000),
    ])
    .filter(([key, val]) => key.length > 0 && val.length > 0);

  if (filas.length === 0) {
    return NextResponse.json({ ok: false, error: 'El formulario está vacío.' }, { status: 400 });
  }

  const asunto =
    typeof body.asunto === 'string' && body.asunto.trim().length > 0
      ? body.asunto.trim().slice(0, 200)
      : 'Nueva consulta — Seres Salud';

  const pagina =
    typeof body.pagina === 'string' && body.pagina.trim().length > 0
      ? body.pagina.trim().slice(0, 300)
      : undefined;

  const emailContacto =
    typeof body.contacto?.email === 'string' ? body.contacto.email.trim() : '';
  const replyTo = EMAIL_RE.test(emailContacto) ? emailContacto : undefined;

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.error('[api/contacto] Falta configurar la variable de entorno RESEND_API_KEY.');
    return NextResponse.json(
      { ok: false, error: 'Servicio de correo no configurado.' },
      { status: 500 }
    );
  }

  const from = process.env.RESEND_FROM?.trim() || DEFAULT_FROM;
  const to = parseEmailList(process.env.CONTACT_TO, DEFAULT_TO);
  const cc = parseEmailList(process.env.CONTACT_CC, DEFAULT_CC).filter(
    (addr) => !to.includes(addr)
  );

  if (to.length === 0) {
    console.error('[api/contacto] No hay destinatarios válidos configurados en CONTACT_TO.');
    return NextResponse.json(
      { ok: false, error: 'Destinatario de correo no configurado.' },
      { status: 500 }
    );
  }

  const resendPayload: Record<string, unknown> = {
    from,
    to,
    subject: asunto,
    html: buildHtml(asunto, filas, pagina),
    text: buildText(asunto, filas, pagina),
  };

  if (cc.length > 0) {
    resendPayload.cc = cc;
  }
  if (replyTo) {
    resendPayload.reply_to = replyTo;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    if (!res.ok) {
      const detalle = await res.text().catch(() => '');
      console.error(`[api/contacto] Error de Resend (${res.status}):`, detalle);
      return NextResponse.json(
        { ok: false, error: 'No se pudo enviar la consulta.' },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[api/contacto] Error de conexión con Resend:', error);
    return NextResponse.json(
      { ok: false, error: 'Error de conexión al enviar la consulta.' },
      { status: 502 }
    );
  } finally {
    clearTimeout(timeout);
  }
}
