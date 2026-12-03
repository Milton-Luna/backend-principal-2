/**
 * Genera un JWT de acceso para probar la API mientras el módulo de identidad está pendiente.
 * Solo funciona fuera de producción.
 *   npm run token:dev -- ASOCIADO <usuarioId>
 *   npm run token:dev -- FUNCIONARIO <usuarioId> <agenciaId> [servicioId]
 */
import { randomUUID } from 'node:crypto';
import type { AsignacionRol } from '../compartido/domain/principal';
import { cargarEntorno } from './cargar-entorno';
import { firmarTokenDePrueba } from './firmar-token';

/** La agencia y el servicio solo se incluyen si se pasaron. */
function asignacionDe(rol: string, agenciaId?: string, servicioId?: string): AsignacionRol {
  return { rol, ...(agenciaId ? { agenciaId } : {}), ...(servicioId ? { servicioId } : {}) } as AsignacionRol;
}

async function main(): Promise<void> {
  cargarEntorno();
  if (process.env.NODE_ENV === 'production') throw new Error('No disponible en producción');
  const secreto = process.env.JWT_SECRETO ?? '';
  if (secreto.length < 32) throw new Error('Defina JWT_SECRETO (32 caracteres o más) en .env');

  const [rol = 'ASOCIADO', usuarioId = randomUUID(), agenciaId, servicioId] = process.argv.slice(2);
  const asignacion = asignacionDe(rol, agenciaId, servicioId);
  console.log(await firmarTokenDePrueba(secreto, usuarioId, [asignacion]));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
