import { randomUUID } from 'node:crypto';
import { ServicioNoDisponibleError } from '../../application/errores-aplicacion';
import { TIEMPO_LIMITE_SERVICIOS_MS } from '../config';
import { requestIdActual } from '../contexto-solicitud';

export interface Respuesta<T> {
  status: number;
  datos: T | null;
}

interface Opciones {
  cuerpo?: unknown;
  /** Solo las operaciones idempotentes se reintentan (encolar, retirar, consultas). */
  reintentable: boolean;
  tiempoLimiteMs?: number;
  estadosSinDatos?: readonly number[];
}

/**
 * Llamada HTTP entre servicios: token de servicio, X-Request-Id propagado y tiempo límite de 2 s
 * con AbortSignal (la petición se cancela de verdad). 404 y 204 devuelven datos null.
 */
export async function llamarServicio<T>(
  baseUrl: string,
  token: string,
  metodo: string,
  ruta: string,
  opciones: Opciones,
): Promise<Respuesta<T>> {
  const intentos = opciones.reintentable ? 3 : 1;
  let ultimoError: unknown;
  for (let intento = 1; intento <= intentos; intento++) {
    const envio = await enviar(`${baseUrl}${ruta}`, token, metodo, opciones);
    if ('fallo' in envio) {
      ultimoError = envio.fallo; // red caída o tiempo límite: se puede reintentar
      continue;
    }
    if (envio.respuesta.status >= 500) {
      ultimoError = new Error(`respondió ${envio.respuesta.status}`);
      continue;
    }
    return leerRespuesta<T>(envio.respuesta, `${metodo} ${ruta}`, opciones.estadosSinDatos);
  }
  throw new ServicioNoDisponibleError(`${baseUrl} no disponible (${String(ultimoError)})`);
}

type Envio = { respuesta: Response } | { fallo: unknown };

/** Envía la petición. Un fallo de red o del tiempo límite se devuelve, no se lanza, para reintentar. */
async function enviar(
  url: string,
  token: string,
  metodo: string,
  { cuerpo, tiempoLimiteMs = TIEMPO_LIMITE_SERVICIOS_MS }: Opciones,
): Promise<Envio> {
  try {
    const respuesta = await fetch(url, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Token': token,
        'X-Request-Id': requestIdActual() ?? randomUUID(),
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(tiempoLimiteMs),
    });
    return { respuesta };
  } catch (error) {
    return { fallo: error };
  }
}

/** 204, 404 y los estados indicados devuelven datos null; otro 4xx es un error de contrato. */
async function leerRespuesta<T>(
  respuesta: Response,
  operacion: string,
  estadosSinDatos: readonly number[] = [],
): Promise<Respuesta<T>> {
  if (respuesta.status === 204 || respuesta.status === 404 || estadosSinDatos.includes(respuesta.status)) {
    return { status: respuesta.status, datos: null };
  }
  if (respuesta.status >= 400) {
    // Reintentar no sirve.
    throw new Error(`${operacion} rechazado con ${respuesta.status}: ${await respuesta.text()}`);
  }
  return { status: respuesta.status, datos: (await respuesta.json()) as T };
}
