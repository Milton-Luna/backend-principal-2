import { NoEncontradoError, ReglaNegocioError } from '../../../compartido/domain/errores';
import type { CatalogoFiltrosPort, ColaboradorVigente, OfertaAnalitica } from '../ports/out/catalogo-filtros.port';
import type { ActividadAnalitica, DemandaPort, FiltrosIndicadores, RangoAnalitica } from '../ports/out/demanda.port';

const DIA_MS = 24 * 60 * 60 * 1000;
export const DIAS_MAXIMOS = 366;

export function validarRangoIndicadores({ desde, hasta }: RangoAnalitica): void {
  if (desde > hasta) throw new ReglaNegocioError('RANGO_INVALIDO', 'La fecha inicial no puede ser posterior a la final');
  if ((Date.parse(hasta) - Date.parse(desde)) / DIA_MS >= DIAS_MAXIMOS) {
    throw new ReglaNegocioError('RANGO_INVALIDO', `El rango no puede pasar de ${DIAS_MAXIMOS} días`);
  }
}

export function rangoDelMes(mes: string): RangoAnalitica {
  const desde = `${mes}-01`;
  const ultimoDia = new Date(`${desde}T00:00:00Z`);
  ultimoDia.setUTCMonth(ultimoDia.getUTCMonth() + 1, 0);
  return { desde, hasta: ultimoDia.toISOString().slice(0, 10) };
}

interface OpcionAnalitica { id: string; nombre: string }

const porNombre = (a: OpcionAnalitica, b: OpcionAnalitica) => a.nombre.localeCompare(b.nombre, 'es-CO') || a.id.localeCompare(b.id);

/** El llamador siempre entrega las agencias que ya verificó para la sesión. */
export class FiltrosAnaliticaService {
  constructor(private readonly catalogo: CatalogoFiltrosPort, private readonly demanda: DemandaPort) {}

  async opciones(agenciaIds: string[], rango: RangoAnalitica, servicioId?: string) {
    validarRangoIndicadores(rango);
    if (!agenciaIds.length) return { servicios: [], colaboradores: [] };
    const [ofertas, historicas, vigentes] = await Promise.all([
      this.catalogo.ofertas(agenciaIds),
      this.demanda.opcionesHistoricas(rango, agenciaIds, servicioId),
      this.catalogo.colaboradoresVigentes(agenciaIds, servicioId),
    ]);
    const permitidas = new Set(agenciaIds);
    const actividad = historicas.filter(({ agenciaId }) => permitidas.has(agenciaId));
    const servicios = new Map(ofertas.filter(({ activa }) => activa).map(({ servicioId: id, nombre }) => [id, nombre]));
    const serviciosFaltantes = sumarServiciosConActividad(servicios, ofertas, actividad);
    const historialColaboradores = historialDeColaboradores(actividad, servicioId);
    const colaboradores = colaboradoresPermitidos(vigentes, permitidas);

    const [otrosServicios, otrosColaboradores] = await Promise.all([
      this.catalogo.nombresServicios([...serviciosFaltantes]),
      this.catalogo.nombresColaboradores([...historialColaboradores.keys()].filter((id) => !colaboradores.has(id))),
    ]);
    for (const { id, nombre } of otrosServicios) servicios.set(id, nombre);
    for (const { id, nombre } of otrosColaboradores) colaboradores.set(id, { id, nombre, agenciaIds: new Set() });
    sumarAgenciasHistoricas(colaboradores, historialColaboradores);

    return {
      servicios: [...servicios.entries()].map(([id, nombre]) => ({ id, nombre })).sort(porNombre),
      colaboradores: [...colaboradores.values()].map((colaborador) => ({
        ...colaborador, agenciaIds: [...colaborador.agenciaIds].sort(),
      })).sort(porNombre),
    };
  }

  /** Devuelve las agencias que ofrecen u ofrecieron el servicio, con su vigencia actual. */
  async validar(agenciaIds: string[], rango: RangoAnalitica, filtros: FiltrosIndicadores) {
    const ofertas = new Map<string, boolean>();
    if (!filtros.servicioId && !filtros.colaboradorId) return ofertas;
    if (!agenciaIds.length) throw new NoEncontradoError('AGENCIA_NO_ENCONTRADA', 'El ámbito consultado no contiene agencias');

    const colaboradorVigente = await this.sumarVigentes(ofertas, agenciaIds, filtros);
    if (faltaHistorial(filtros, ofertas.size < agenciaIds.length, colaboradorVigente)) {
      await this.sumarHistorial(ofertas, agenciaIds, rango, filtros, colaboradorVigente);
    }
    if (filtros.servicioId && !ofertas.size) {
      throw new NoEncontradoError('SERVICIO_NO_ENCONTRADO', 'El servicio no está disponible en el ámbito consultado');
    }
    return ofertas;
  }

  /** Anota en `ofertas` las agencias que hoy ofrecen el servicio; devuelve si el colaborador está vigente. */
  private async sumarVigentes(
    ofertas: Map<string, boolean>,
    agenciaIds: string[],
    { servicioId, colaboradorId }: FiltrosIndicadores,
  ): Promise<boolean> {
    const [catalogo, vigentes] = await Promise.all([
      servicioId ? this.catalogo.ofertas(agenciaIds) : [],
      colaboradorId ? this.catalogo.colaboradoresVigentes(agenciaIds, servicioId) : [],
    ]);
    for (const oferta of catalogo) {
      if (oferta.servicioId === servicioId) ofertas.set(oferta.agenciaId, oferta.activa);
    }
    return vigentes.some(({ id }) => id === colaboradorId);
  }

  /** Lo que ya no está vigente puede consultarse si tuvo actividad en el rango. */
  private async sumarHistorial(
    ofertas: Map<string, boolean>,
    agenciaIds: string[],
    rango: RangoAnalitica,
    filtros: FiltrosIndicadores,
    colaboradorVigente: boolean,
  ): Promise<void> {
    const historicas = await this.demanda.opcionesHistoricas(rango, agenciaIds, filtros.servicioId);
    const colaboradorHistorico = sumarOfertasHistoricas(ofertas, historicas, new Set(agenciaIds), filtros);
    if (filtros.colaboradorId && !colaboradorVigente && !colaboradorHistorico) {
      throw new NoEncontradoError('COLABORADOR_NO_ENCONTRADO', 'El colaborador no está disponible en el ámbito consultado');
    }
  }
}

/** Solo se consulta el historial si falta alguna agencia con el servicio o el colaborador ya no está vigente. */
function faltaHistorial({ servicioId, colaboradorId }: FiltrosIndicadores, faltanOfertas: boolean, colaboradorVigente: boolean): boolean {
  return (Boolean(servicioId) && faltanOfertas) || (Boolean(colaboradorId) && !colaboradorVigente);
}

/** Las agencias que ofrecieron el servicio entran como no vigentes; devuelve si el colaborador tuvo actividad. */
function sumarOfertasHistoricas(
  ofertas: Map<string, boolean>,
  historicas: ActividadAnalitica[],
  permitidas: Set<string>,
  { servicioId, colaboradorId }: FiltrosIndicadores,
): boolean {
  const relevantes = historicas.filter(
    (fila) => permitidas.has(fila.agenciaId) && (!servicioId || fila.servicioId === servicioId),
  );
  if (servicioId) {
    for (const fila of relevantes) if (!ofertas.has(fila.agenciaId)) ofertas.set(fila.agenciaId, false);
  }
  return Boolean(colaboradorId) && relevantes.some((fila) => fila.colaboradorId === colaboradorId);
}

type ColaboradorConAgencias = { id: string; nombre: string; agenciaIds: Set<string> };

/**
 * Los servicios con actividad en el rango entran aunque hoy no se ofrezcan.
 * Devuelve los que ya no están en la oferta: sus nombres se buscan aparte.
 */
function sumarServiciosConActividad(
  servicios: Map<string, string>,
  ofertas: OfertaAnalitica[],
  actividad: ActividadAnalitica[],
): Set<string> {
  const nombresOfertas = new Map(ofertas.map(({ servicioId: id, nombre }) => [id, nombre]));
  const faltantes = new Set<string>();
  for (const fila of actividad) {
    const nombre = nombresOfertas.get(fila.servicioId);
    if (nombre !== undefined) servicios.set(fila.servicioId, nombre);
    else faltantes.add(fila.servicioId);
  }
  return faltantes;
}

/** Agencias en las que atendió cada colaborador, del servicio pedido si lo hay. */
function historialDeColaboradores(actividad: ActividadAnalitica[], servicioId?: string): Map<string, Set<string>> {
  const historial = new Map<string, Set<string>>();
  for (const fila of actividad) {
    if (!fila.colaboradorId || (servicioId && servicioId !== fila.servicioId)) continue;
    const agencias = historial.get(fila.colaboradorId) ?? new Set<string>();
    agencias.add(fila.agenciaId);
    historial.set(fila.colaboradorId, agencias);
  }
  return historial;
}

function colaboradoresPermitidos(vigentes: ColaboradorVigente[], permitidas: Set<string>): Map<string, ColaboradorConAgencias> {
  const colaboradores = new Map<string, ColaboradorConAgencias>();
  for (const { id, nombre, agenciaId } of vigentes) {
    if (!permitidas.has(agenciaId)) continue;
    const agencias = colaboradores.get(id)?.agenciaIds ?? new Set<string>();
    agencias.add(agenciaId);
    colaboradores.set(id, { id, nombre, agenciaIds: agencias });
  }
  return colaboradores;
}

function sumarAgenciasHistoricas(colaboradores: Map<string, ColaboradorConAgencias>, historial: Map<string, Set<string>>): void {
  for (const [id, agencias] of historial) {
    const colaborador = colaboradores.get(id);
    if (colaborador) for (const agenciaId of agencias) colaborador.agenciaIds.add(agenciaId);
  }
}
