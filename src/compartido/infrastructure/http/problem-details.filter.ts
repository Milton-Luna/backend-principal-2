import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  DatosInvalidosError,
  DemasiadosIntentosError,
  NoAutenticadoError,
  ServicioNoDisponibleError,
} from '../../application/errores-aplicacion';
import {
  ConflictoError,
  NoEncontradoError,
  PermisoDenegadoError,
  ReglaNegocioError,
} from '../../domain/errores';
import { requestIdActual } from '../contexto-solicitud';

const TITULOS: Record<number, string> = {
  400: 'Datos inválidos',
  401: 'Sesión requerida',
  403: 'Sin permiso',
  404: 'No encontrado',
  409: 'Conflicto',
  422: 'Regla de negocio incumplida',
  429: 'Demasiados intentos',
  501: 'Pendiente de implementar',
  503: 'Servicio no disponible',
  500: 'Error interno',
};

interface Traduccion {
  status: number;
  codigo: string;
  detalle: string;
}

interface ErrorConCodigo {
  codigo: string;
  message: string;
}

/** Cada error propio con su estado HTTP; el código estable lo trae el error. */
const ESTADO_POR_ERROR: [new (...args: never[]) => ErrorConCodigo, number][] = [
  [DatosInvalidosError, 400],
  [ConflictoError, 409],
  [ReglaNegocioError, 422],
  [NoEncontradoError, 404],
  [PermisoDenegadoError, 403],
  [NoAutenticadoError, 401],
  [DemasiadosIntentosError, 429],
  [ServicioNoDisponibleError, 503],
];

/** Traduce cualquier error a Problem Details (RFC 9457) con un código estable. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw error;
    }
    const http = host.switchToHttp();
    const respuesta = http.getResponse<Response>();
    const peticion = http.getRequest<Request>();
    const { status, codigo, detalle } = this.traducir(error);
    if (error instanceof DemasiadosIntentosError && error.reintentarEnSegundos) {
      respuesta.setHeader('Retry-After', String(error.reintentarEnSegundos));
    }

    respuesta
      .status(status)
      .type('application/problem+json')
      .json({
        type: `https://cootep-turno.local/errores/${codigo.toLowerCase().replace(/_/g, '-')}`,
        title: TITULOS[status] ?? 'Error',
        status,
        detail: detalle,
        instance: peticion.originalUrl,
        codigo,
        requestId: requestIdActual(),
      });
  }

  private traducir(error: unknown): Traduccion {
    if (error instanceof HttpException) return traducirHttp(error);
    const conocido = ESTADO_POR_ERROR.find(([clase]) => error instanceof clase);
    if (conocido) {
      const { codigo, message } = error as ErrorConCodigo;
      if (error instanceof ServicioNoDisponibleError) this.logger.warn(message);
      return { status: conocido[1], codigo, detalle: message };
    }
    this.logger.error(error instanceof Error ? error.stack ?? error.message : String(error));
    return { status: 500, codigo: 'ERROR_INTERNO', detalle: 'Ocurrió un error inesperado' };
  }
}

/** Errores de Nest (validación de DTO, rutas inexistentes): su mensaje puede venir como lista. */
function traducirHttp(error: HttpException): Traduccion {
  const status = error.getStatus();
  const cuerpo = error.getResponse();
  const mensaje = typeof cuerpo === 'string' ? cuerpo : (cuerpo as { message?: string | string[] }).message ?? error.message;
  return {
    status,
    codigo: status === 400 ? 'DATOS_INVALIDOS' : `HTTP_${status}`,
    detalle: Array.isArray(mensaje) ? mensaje.join('; ') : mensaje,
  };
}
