// Las consultas van a la API propia de formularios de Seres (apimails), que
// las guarda y las manda por mail. Los destinatarios los define el servidor
// (formulario "seres_salud_contacto"): hoy DESTINO, con COPIA en copia.
// Si la API no responde se prueba FormSubmit, que era el envío anterior.
const API_FORMULARIOS = 'https://apimails.examenespreocupacionales.com.ar/api/v1/submit';
const FORMULARIO = 'seres_salud_contacto';

// FormSubmit manda la consulta por mail sin servidor propio. La primera vez
// envía un mail de activación a DESTINO (nunca a la COPIA); hasta que no se
// confirma, no reenvía. FormSubmit activa por página de origen: con
// referrerPolicy "origin" todas las páginas del sitio cuentan como una sola.
export const DESTINO = 'consultas@seressalud.com.ar';
const COPIA = 'gestionimpulsodigital@gmail.com';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

// 'ok' = quedó guardada · 'rechazada' = la API la rechazó por los datos o por
// demasiados envíos (no se reintenta por otro lado) · 'caida' = no respondió.
async function postApi(payload: Record<string, string>): Promise<'ok' | 'rechazada' | 'caida'> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const respuesta = await fetch(API_FORMULARIOS, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    if (respuesta.ok) {
      const datos = await respuesta.json().catch(() => ({}));
      return datos.ok === true ? 'ok' : 'caida';
    }
    return [400, 413, 429].includes(respuesta.status) ? 'rechazada' : 'caida';
  } catch {
    return 'caida';
  } finally {
    clearTimeout(timeout);
  }
}

async function postFormSubmit(destinatario: string, copia: string, payload: Record<string, string>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const respuesta = await fetch(`https://formsubmit.co/ajax/${destinatario}`, {
      method: 'POST',
      referrerPolicy: 'origin',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        ...payload,
        _cc: copia,
      }),
    });
    const datos = await respuesta.json();
    return respuesta.ok && String(datos.success) === 'true';
  } finally {
    clearTimeout(timeout);
  }
}

export async function enviarConsulta(
  asunto: string,
  campos: Record<string, string>,
  honeypot: string,
  contacto: { email?: string; telefono?: string } = {}
): Promise<boolean> {
  const pagina = typeof window !== 'undefined' ? window.location.pathname : '';

  // La API reconoce nombre, telefono, email y mensaje; lo demás lo guarda como dato extra
  const payloadApi: Record<string, string> = {
    formulario: FORMULARIO,
    nombre: campos['Contacto / Empresa'] ?? '',
    telefono: contacto.telefono ?? '',
    email: contacto.email ?? '',
    mensaje: campos['Consulta'] ?? '',
    'Página': pagina,
    web: honeypot,
  };
  if (campos['Servicio']) payloadApi['Servicio'] = campos['Servicio'];

  let enviado = false;
  const resultado = await postApi(payloadApi);
  if (resultado === 'ok') {
    enviado = true;
  } else if (resultado === 'caida') {
    const basePayload: Record<string, string> = {
      ...campos,
      'Página': pagina,
      _subject: asunto,
      _template: 'table',
      _captcha: 'false',
      _honey: honeypot,
    };
    try {
      enviado = await postFormSubmit(DESTINO, COPIA, basePayload);
      if (!enviado) {
        enviado = await postFormSubmit(COPIA, DESTINO, basePayload);
      }
    } catch (error) {
      console.warn('enviarConsulta: aviso de conexión con FormSubmit', error);
    }
  }

  if (!enviado) return false;

  // Mismo evento que mandaba Site Kit al enviar un WPForms en el WordPress
  if (typeof window !== 'undefined') {
    window.gtag?.('event', 'submit_lead_form', {
      user_data: { email: contacto.email, phone_number: contacto.telefono },
    });
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: 'formulario_enviado', pagina: window.location.pathname });
  }
  return true;
}
