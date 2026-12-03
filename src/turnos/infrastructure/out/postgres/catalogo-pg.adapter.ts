import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { CACHE, CachePort } from '../../../../compartido/application/ports/cache.port';
import { PG_POOL } from '../../../../compartido/infrastructure/recursos';
import type { AgenciaCatalogo, CatalogoPort } from '../../../application/ports/out/otros.ports';
import { Fila } from '../../../domain/fila';

interface DatosFila {
  agenciaId: string;
  servicioId: string;
  prefijo: string;
  ventanillas: number;
  activa: boolean;
  parametros: Record<string, string>;
}

/** Valores de fábrica, los mismos de 02-datos-prueba.sql. */
const PARAMETROS_DE_FABRICA: Record<string, string> = {
  HORARIO_APERTURA: '08:00',
  HORARIO_CIERRE: '16:00',
  N_PROXIMO: '3',
  MAX_PREFERENCIALES_SEGUIDOS: '2',
  EDAD_ADULTO_MAYOR: '60',
  T_CONFIRMACION_MIN: '5',
  T_LLAMADO_MIN: '3',
};

/** 10 minutos: el catálogo cambia muy poco y se consulta en cada solicitud de turno. */
const TTL_CATALOGO_SEGUNDOS = 600;

/** Claves de caché del catálogo; la administración las borra al cambiar una agencia. */
export const CLAVE_AGENCIAS = 'catalogo:agencias';
export const prefijoFilasDe = (agenciaId: string) => `catalogo:fila:${agenciaId}:`;

/** Adaptador de salida: catálogo y parámetros desde PostgreSQL, con cache-aside en Redis. */
@Injectable()
export class CatalogoPgAdapter implements CatalogoPort {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CACHE) private readonly cache: CachePort,
  ) {}

  async obtenerFila(agenciaId: string, servicioId: string): Promise<Fila | null> {
    const clave = `${prefijoFilasDe(agenciaId)}${servicioId}`;
    let datos = await this.cache.obtener<DatosFila>(clave);
    if (!datos) {
      datos = await this.leerDePostgres(agenciaId, servicioId);
      if (!datos) return null;
      await this.cache.guardar(clave, datos, TTL_CATALOGO_SEGUNDOS);
    }
    // Los parámetros que nadie configuró toman su valor de fábrica.
    const p = { ...PARAMETROS_DE_FABRICA, ...datos.parametros };
    return new Fila(
      datos.agenciaId,
      datos.servicioId,
      datos.prefijo,
      datos.ventanillas,
      { apertura: p.HORARIO_APERTURA, cierre: p.HORARIO_CIERRE },
      {
        nProximo: Number(p.N_PROXIMO),
        maxPreferencialesSeguidos: Number(p.MAX_PREFERENCIALES_SEGUIDOS),
        edadAdultoMayor: Number(p.EDAD_ADULTO_MAYOR),
        tConfirmacionMin: Number(p.T_CONFIRMACION_MIN),
        tLlamadoMin: Number(p.T_LLAMADO_MIN),
      },
      datos.activa,
    );
  }

  async listarAgencias(): Promise<AgenciaCatalogo[]> {
    const clave = CLAVE_AGENCIAS;
    const guardadas = await this.cache.obtener<AgenciaCatalogo[]>(clave);
    if (guardadas) return guardadas;
    const { rows } = await this.pool.query<AgenciaCatalogo>(
      `SELECT a.id, a.codigo, a.nombre, a.municipio, a.activa,
              COALESCE(json_agg(json_build_object(
                'id', s.id, 'codigo', s.codigo, 'nombre', s.nombre,
                'prefijo', s.prefijo_turno, 'ventanillas', x.ventanillas
              ) ORDER BY s.codigo) FILTER (WHERE s.id IS NOT NULL AND s.activo AND x.activo), '[]') AS servicios
         FROM agencia a
         LEFT JOIN agencia_servicio x ON x.agencia_id = a.id
         LEFT JOIN servicio s ON s.id = x.servicio_id
        GROUP BY a.id
        ORDER BY a.codigo`,
    );
    await this.cache.guardar(clave, rows, TTL_CATALOGO_SEGUNDOS);
    return rows;
  }

  private async leerDePostgres(agenciaId: string, servicioId: string): Promise<DatosFila | null> {
    const fila = await this.pool.query<{ activa: boolean; prefijo: string; ventanillas: number }>(
      `SELECT (a.activa AND s.activo AND x.activo) AS activa, s.prefijo_turno AS prefijo, x.ventanillas
         FROM agencia_servicio x
         JOIN agencia a ON a.id = x.agencia_id
         JOIN servicio s ON s.id = x.servicio_id
        WHERE x.agencia_id = $1 AND x.servicio_id = $2`,
      [agenciaId, servicioId],
    );
    if (fila.rowCount === 0) return null;

    // Parámetros globales y de la agencia; los de la agencia ganan.
    const parametros = await this.pool.query<{ clave: string; valor: string; agencia_id: string | null }>(
      'SELECT clave, valor, agencia_id FROM parametro WHERE agencia_id = $1 OR agencia_id IS NULL ORDER BY agencia_id NULLS FIRST',
      [agenciaId],
    );
    const mapa: Record<string, string> = {};
    for (const p of parametros.rows) mapa[p.clave] = p.valor;

    const { activa, prefijo, ventanillas } = fila.rows[0];
    return { agenciaId, servicioId, prefijo: prefijo.trim(), ventanillas, activa, parametros: mapa };
  }
}
