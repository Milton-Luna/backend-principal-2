/** Carga el archivo .env si existe; en el contenedor el entorno ya viene definido. */
export function cargarEntorno(): void {
  try {
    process.loadEnvFile();
  } catch {
    /* sin .env */
  }
}
