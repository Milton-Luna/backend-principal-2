import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { type INestApplicationContext, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Db } from 'mongodb';
import type { Pool } from 'pg';
import { InfraestructuraModule } from '../compartido/infrastructure/infraestructura.module';
import { MONGO_DB, PG_POOL } from '../compartido/infrastructure/recursos';
import { SOLICITAR_TURNO, type SolicitarTurnoUseCase } from '../turnos/application/ports/in/solicitar-turno.use-case';
import { MOTOR_FILAS, type MotorFilasPort } from '../turnos/application/ports/out/motor-filas.port';
import { CATALOGO, JORNADAS, type CatalogoPort, type JornadasPort } from '../turnos/application/ports/out/otros.ports';
import { TURNO_REPOSITORY, type TurnoRepository } from '../turnos/application/ports/out/turno.repository';
import { TurnosModule } from '../turnos/turnos.module';
import { asignarCorreoDemo, generarCuentas, sinBom } from './demo-cuentas';
import { cargarEntorno } from './cargar-entorno';
import { limpiarDemo } from './demo-limpieza';
import { dejarPendientes, importarHistorial, type EntradaPendientes } from './demo-turnos';

@Module({ imports: [InfraestructuraModule, TurnosModule] })
class DemoCliModule {}

const AYUDA = `Uso interno del comando demo.ps1:
  demo.js cuentas --semilla 7
  demo.js importar                       # leer el historial JSONL de stdin
  demo.js pendientes --lote inicial      # leer las agencias elegibles de stdin
  demo.js activar-usuario --id UUID-o-correo-demo --correo persona@ejemplo.com
  demo.js limpiar                        # borra cuentas, turnos y filas de la demostración
Solo fuera de producción: en Docker, docker compose exec -e NODE_ENV=development ...`;

async function leerPendientes(): Promise<EntradaPendientes> {
  process.stdin.setEncoding('utf8');
  let entrada = '';
  for await (const fragmento of process.stdin) entrada += fragmento;
  return JSON.parse(sinBom(entrada)) as EntradaPendientes;
}

const ACCIONES = ['cuentas', 'importar', 'pendientes', 'activar-usuario', 'limpiar'] as const;
type Accion = (typeof ACCIONES)[number];

interface Valores {
  semilla: string;
  lote: string;
  id?: string;
  correo?: string;
}

/** Lee la acción y sus opciones; null si se pidió la ayuda. */
function leerOrden(): { accion: Accion; valores: Valores } | null {
  const { positionals, values } = parseArgs({
    options: {
      semilla: { type: 'string', default: '7' },
      lote: { type: 'string', default: 'inicial' },
      id: { type: 'string' }, correo: { type: 'string' }, help: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  if (values.help) return null;
  const [accion] = positionals;
  if (positionals.length !== 1 || !esAccion(accion)) throw new Error(AYUDA);
  return { accion, valores: values };
}

function esAccion(valor: string): valor is Accion {
  return (ACCIONES as readonly string[]).includes(valor);
}

function esSemillaValida(texto: string): boolean {
  const semilla = Number(texto);
  return /^-?[0-9]+$/.test(texto) && Number.isInteger(semilla) && semilla >= -2_147_483_648 && semilla <= 2_147_483_647;
}

/** Lo que exige cada acción a sus opciones: el mensaje de error, o null si están bien. */
const VALIDACIONES: Partial<Record<Accion, (v: Valores) => string | null>> = {
  cuentas: (v) => (esSemillaValida(v.semilla) ? null : 'La semilla debe ser un entero de 32 bits.'),
  pendientes: (v) => (/^[A-Za-z0-9_-]{1,64}$/.test(v.lote) ? null : 'Identificador de lote inválido.'),
  'activar-usuario': (v) => (v.id && v.correo ? null : 'Indica --id y --correo.'),
};

function validarOpciones(accion: Accion, valores: Valores): void {
  const error = VALIDACIONES[accion]?.(valores);
  if (error) throw new Error(error);
}

async function ejecutar(app: INestApplicationContext, accion: Accion, valores: Valores): Promise<unknown> {
  const pool = app.get<Pool>(PG_POOL);
  if (accion === 'activar-usuario') return asignarCorreoDemo(pool, valores.id!, valores.correo!);
  const db = app.get<Db>(MONGO_DB);
  switch (accion) {
    case 'limpiar':
      return limpiarDemo(pool, db, app.get<MotorFilasPort>(MOTOR_FILAS));
    case 'cuentas':
      return generarCuentas(pool, app.get<CatalogoPort>(CATALOGO), Number(valores.semilla));
    case 'importar':
      return importarHistorial(pool, db, process.stdin);
    default:
      return dejarPendientes(pool, db, app.get<CatalogoPort>(CATALOGO), app.get<JornadasPort>(JORNADAS),
        app.get<TurnoRepository>(TURNO_REPOSITORY), app.get<SolicitarTurnoUseCase>(SOLICITAR_TURNO),
        await leerPendientes(), valores.lote);
  }
}

async function main() {
  const orden = leerOrden();
  if (!orden) {
    console.log(AYUDA);
    return;
  }
  validarOpciones(orden.accion, orden.valores);

  cargarEntorno();
  // Igual que token:dev y codigo-totp: los datos ficticios nunca se generan en producción.
  if (process.env.NODE_ENV === 'production') throw new Error('No disponible en producción (use -e NODE_ENV=development).');
  // El servidor HTTP sigue siendo el único dueño de las tareas periódicas del turnero.
  process.env.VENCIMIENTOS_INTERVALO_SEG = '0';
  process.env.CIERRE_INTERVALO_SEG = '0';
  const app = await NestFactory.createApplicationContext(DemoCliModule, { logger: false, abortOnError: false });
  try {
    console.log(JSON.stringify(await ejecutar(app, orden.accion, orden.valores)));
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
