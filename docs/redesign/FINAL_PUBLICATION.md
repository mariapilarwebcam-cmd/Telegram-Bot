# Publicación controlada en el bot oficial

Este procedimiento se ejecuta con autorización de publicación. Usar el proyecto Vercel de producción, su base Turso oficial y el bot actual. La misma aplicación y el mismo bot se usan en cada comprobación. El valor `$ReleaseSha` se toma del cierre de esta revisión.

## Respaldo y punto de reversión

1. Confirmar que el árbol de trabajo está limpio y que `git rev-parse HEAD` devuelve `$ReleaseSha`. Guardar la URL o el ID del despliegue que sirve actualmente el dominio oficial. Registrar los valores de los interruptores en Production y la versión de las migraciones, sin copiar secretos al registro.
2. Acordar la ventana con el operador. Detener las pruebas de escritura en el bot y cerrar operaciones en curso. Comprobar que la cola operativa no tiene trabajos económicos en ejecución o con resultado ambiguo antes de tomar la copia. Registrar la hora UTC y el punto de restauración de Turso.
3. Exportar una copia consistente de la base oficial a almacenamiento cifrado con acceso restringido. Si se usa el cliente Turso con el shell SQLite, la orden de exportación es `turso db shell <base-oficial> ".dump"`. Guardar la salida como UTF-8 y revisar el código de salida. Importar la copia en un SQLite local aislado y comprobar `PRAGMA integrity_check` (solo `ok`) y `PRAGMA foreign_key_check` (cero filas). Cotejar recuentos y totales de control de usuarios, mensajes, operaciones de chat, saldos, inventario y accesos adquiridos. La copia de verificación no se conecta al bot. Guardar la huella y el registro de restauración en el almacenamiento de operaciones.

## Migraciones en orden

Usar las credenciales de la base oficial obtenidas por el mecanismo habitual de secretos en el proceso del operador. El nombre y el destino deben coincidir con los del proyecto oficial. Si algún objeto ya está instalado, inspeccionar `.verify.sql`. Continuar únicamente si la verificación completa devuelve 1 para el paso correspondiente. Una forma parcial detiene la publicación.

| Paso | Preflight | Instalación | Verify |
| --- | --- | --- | --- |
| 042 | `migrations/042_chat_turn_presentation.preflight.sql` → `listo_para_042=1` | `migrations/042_chat_turn_presentation.sql` en transacción de escritura del cliente | `migrations/042_chat_turn_presentation.verify.sql` → `verified_042=1` |
| 043 | `migrations/043_conversation_projection.preflight.sql` → `listo_para_043=1` | `migrations/043_conversation_projection.sql` en transacción de escritura del cliente | `migrations/043_conversation_projection.verify.sql` → `verified_043=1` |
| 044 | `migrations/044_conversation_learning.preflight.sql` → `prerequisites_ok=1` y `fresh_install=1` | `migrations/044_conversation_learning.sql` en una sesión, con su propia transacción | `migrations/044_conversation_learning.verify.sql` → `prerequisites_ok=1` y `schema_ok=1` |

1. Ejecutar los preflight como consultas de solo lectura antes de cada paso. Empezar por 042. Para 042 y 043, utilizar el cliente instalado `@libsql/client`: abrir `db.transaction('write')`, pasar el SQL íntegro a `tx.executeMultiple(sql)`, ejecutar la consulta `.verify.sql` en la misma transacción y confirmar con `tx.commit()` solo si devuelve 1. Ante cualquier error ejecutar `tx.rollback()` y detener la secuencia. Comprobar el verify otra vez desde una conexión nueva tras confirmar.
2. Para 044 pasar el fichero íntegro a `db.executeMultiple(sql)` en una sesión dedicada. El fichero contiene `PRAGMA foreign_keys=ON`, `BEGIN IMMEDIATE` y `COMMIT`. En la conexión de verificación ejecutar las dos consultas de `.verify.sql` por separado. Ante un error cerrar la sesión, confirmar el estado con verify y detener la secuencia.
3. Comprobar integridad, claves externas, recuentos y totales de control tras 044. Mantener el respaldo aunque los tres pasos hayan pasado. La migración habilita la estructura de memoria básica. El interruptor de extracción 044 gobierna el trabajo auxiliar.

## Despliegue y activación en el bot oficial

1. En las variables de **Production** dejar `CONVERSATION_SEMANTIC_LEARNING` sin valor y `COMMERCIAL_SPONTANEOUS_PHOTOS_ENABLED=false`. Mantener los demás valores vigentes. Desde el árbol limpio y vinculado al proyecto oficial, construir el SHA exacto con `vercel deploy --prod --skip-domain`. Registrar la URL devuelta. Revisar que el despliegue corresponde a Production y al SHA y promoverlo con `vercel promote <URL-candidata>` solo tras los verify. Mantener el bot apuntando al mismo dominio oficial.
2. Comprobar salud, webhooks ya configurados, historial y lectura de saldos en el bot oficial, con el operador como probador. Verificar que no hay incidencias de integridad ni aumento de operaciones ambiguas. Las comprobaciones que impliquen inferencia o consumo se reservan para la ventana autorizada. En esa ventana cubrir una recuperación de chat, fondos, derechos, memoria básica y solicitud explícita de foto según [la validación integrada](PHASE4B_VALIDATION.md).
3. Cambiar solo `CONVERSATION_SEMANTIC_LEARNING=compare` en Production y volver a desplegar el mismo SHA. Evaluar cobertura, precisión, recuperación de fuentes y antigüedad de cola frente a los límites del plan. Pasar a `active` en otro despliegue del mismo SHA únicamente con autorización y evidencia satisfactoria. Cada cambio de variable debe validarse en el despliegue que sirve al bot.
4. Habilitar `COMMERCIAL_SPONTANEOUS_PHOTOS_ENABLED=true` en un despliegue separado del mismo SHA, después de verificar vía explícita, disponibilidad, coherencia de la escena y resultado económico en el bot. Si el criterio de 4A falla, mantener el valor `false`.

## Reversión

1. Ante regresión en una función opcional, devolver el interruptor afectado a su valor anterior y desplegar el mismo SHA. Mantener la estructura aditiva para conservar historial, correcciones y derechos. Comprobar la cola, el replay y los saldos después del cambio. Para un problema general de aplicación usar `vercel rollback <URL-o-ID-anterior>` una vez comprobada su compatibilidad con el esquema aditivo.
2. Si hay un problema de integridad de datos, detener escrituras y tareas en la base oficial. Conciliar las operaciones posteriores al respaldo con sus recibos antes de restaurar. Restaurar solo con autorización, en la misma base oficial o mediante el mecanismo de restauración del proveedor, y verificar integridad, derechos y saldos antes de reabrir el bot. La restauración del respaldo no es el mecanismo ordinario de desactivación.
