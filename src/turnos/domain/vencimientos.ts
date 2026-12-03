import { EstadoTurno } from './estado-turno';
import type { Fila } from './fila';
import type { DatosTurno } from './turno';

/** Motivos con los que un turno termina sin que nadie lo marque. */
export type MotivoVencimiento = 'SIN_CONFIRMAR' | 'NO_SE_PRESENTO' | 'CIERRE_AUTOMATICO';

/**
 * RN-10 y RN-11. Un turno Próximo que no confirmó dentro de T_CONFIRMACION, o un turno Llamado
 * que no pasó a atención dentro de T_LLAMADO, vence. Confirmar a tiempo detiene el primer plazo.
 * RN-13: una atención que nadie finalizó vence un margen después del cierre.
 */
export function motivoDeVencimiento(t: Readonly<DatosTurno>, fila: Fila, ahora: Date): MotivoVencimiento | null {
  if (noConfirmoATiempo(t, fila, ahora)) return 'SIN_CONFIRMAR';
  if (noSePresento(t, fila, ahora)) return 'NO_SE_PRESENTO';
  if (atencionOlvidada(t, fila, ahora)) return 'CIERRE_AUTOMATICO';
  return null;
}

/** RN-10: Próximo, sin confirmar y ya pasó T_CONFIRMACION. */
function noConfirmoATiempo(t: Readonly<DatosTurno>, fila: Fila, ahora: Date): boolean {
  if (t.estado !== EstadoTurno.PROXIMO || t.confirmadoEn || !t.proximoEn) return false;
  return ahora >= fila.limiteConfirmacion(t.proximoEn);
}

/** RN-11: Llamado y ya pasó T_LLAMADO sin que empezara la atención. */
function noSePresento(t: Readonly<DatosTurno>, fila: Fila, ahora: Date): boolean {
  if (t.estado !== EstadoTurno.LLAMADO || !t.llamadoEn) return false;
  return ahora >= fila.limitePresentacion(t.llamadoEn);
}

/** RN-13: En atención y ya pasó el margen después del cierre. */
function atencionOlvidada(t: Readonly<DatosTurno>, fila: Fila, ahora: Date): boolean {
  if (t.estado !== EstadoTurno.EN_ATENCION || !t.inicioAtencionEn) return false;
  return ahora >= fila.limiteAtencion(t.fecha, t.inicioAtencionEn);
}
