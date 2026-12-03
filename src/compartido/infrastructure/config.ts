/** Valor de cada variable de entorno cuando no está definida: sirve para el desarrollo local. */
const POR_DEFECTO = {
  URL_PUBLICA: 'http://localhost:8080',
  PORT: '3000',
  DATABASE_URL: 'postgres://cootep:cootep@localhost:5432/cootep',
  REDIS_URL: 'redis://localhost:6379/0',
  MONGO_URL: 'mongodb://localhost:27017/cootep',
  MONGO_DB: 'cootep',
  CASSANDRA_CONTACT_POINTS: 'localhost',
  CASSANDRA_DATACENTER: 'datacenter1',
  MOTOR_FILAS_URL: 'http://localhost:8081',
  ANALITICA_URL: 'http://localhost:8000',
  SERVICE_TOKEN: '',
  JWT_SECRETO: '',
  CORS_ORIGENES: 'http://localhost:5173',
  VENCIMIENTOS_INTERVALO_SEG: '30',
  CIERRE_INTERVALO_SEG: '60',
  COOKIE_SEGURA: 'true',
  CLAVE_CIFRADO_MFA: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  SMTP_HOST: 'localhost',
  SMTP_PUERTO: '1025',
  SMTP_USUARIO: '',
  SMTP_CLAVE: '',
  CORREO_REMITENTE: 'COOTEP Turno <no-responder@cootep-turno.test>',
};

/** Lee la variable en el momento de usarla; si no existe, toma su valor por defecto. */
function variable(nombre: keyof typeof POR_DEFECTO): string {
  return process.env[nombre] ?? POR_DEFECTO[nombre];
}

/** Lee la configuración del entorno. Se llama al usarla para que .env ya esté cargado. */
export function leerConfig() {
  const urlPublica = variable('URL_PUBLICA').replace(/\/$/, '');
  return {
    produccion: process.env.NODE_ENV === 'production',
    puerto: Number(variable('PORT')),
    databaseUrl: variable('DATABASE_URL'),
    redisUrl: variable('REDIS_URL'),
    mongoUrl: variable('MONGO_URL'),
    mongoDb: variable('MONGO_DB'),
    cassandraPuntos: variable('CASSANDRA_CONTACT_POINTS').split(','),
    cassandraDatacenter: variable('CASSANDRA_DATACENTER'),
    motorFilasUrl: variable('MOTOR_FILAS_URL'),
    analiticaUrl: variable('ANALITICA_URL'),
    serviceToken: variable('SERVICE_TOKEN'),
    jwtSecreto: variable('JWT_SECRETO'),
    corsOrigenes: variable('CORS_ORIGENES').split(','),
    /** Cada cuántos segundos se revisan los vencimientos de turnos (RN-10, RN-11); 0 la apaga. */
    vencimientosIntervaloSeg: Number(variable('VENCIMIENTOS_INTERVALO_SEG')),
    /** Cada cuántos segundos se buscan agencias que pasaron su hora de cierre (RN-13); 0 lo apaga. */
    cierreIntervaloSeg: Number(variable('CIERRE_INTERVALO_SEG')),
    /** Dirección de la web: retorno de Google y enlaces de los correos. */
    urlPublica,
    cookieSegura: variable('COOKIE_SEGURA') !== 'false',
    claveCifradoMfa: variable('CLAVE_CIFRADO_MFA'),
    google: {
      clientId: variable('GOOGLE_CLIENT_ID'),
      clientSecret: variable('GOOGLE_CLIENT_SECRET'),
      redireccion: `${urlPublica}/api/v1/auth/oidc/google/callback`,
    },
    smtp: {
      host: variable('SMTP_HOST'),
      puerto: Number(variable('SMTP_PUERTO')),
      seguro: process.env.SMTP_SEGURO === 'true',
      usuario: variable('SMTP_USUARIO'),
      clave: variable('SMTP_CLAVE'),
      remitente: variable('CORREO_REMITENTE'),
    },
  };
}

export const TIEMPO_LIMITE_SERVICIOS_MS = 2000;
