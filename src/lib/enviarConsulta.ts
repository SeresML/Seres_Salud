// Envía las consultas de los formularios mediante la API interna /api/contacto (Resend).
export const DESTINO = 'consultas@seressalud.com.ar';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export async function enviarConsulta(
  asunto: string,
  campos: Record<string, string>,
  honeypot: string,
  contacto: { email?: string; telefono?: string } = {}
): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const respuesta = await fetch('/api/contacto', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        asunto,
        campos,
        honeypot,
        contacto,
        pagina: typeof window !== 'undefined' ? window.location.pathname : '',
      }),
    });

    const datos = await respuesta.json().catch(() => null);
    if (!respuesta.ok || !datos?.ok) {
      return false;
    }
  } catch (error) {
    console.error('enviarConsulta: error al enviar consulta', error);
    return false;
  } finally {
    clearTimeout(timeout);
  }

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
