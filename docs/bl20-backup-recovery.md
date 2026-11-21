# BL20-A: validacion local de backups y recuperacion

Estado: herramientas y pruebas locales. No es un backup configurado, un restaurador ni una certificacion del esquema de produccion. No carga `.env`, no usa credenciales, no realiza solicitudes de red y no contiene comandos de sustitucion de bases. BL20-B y BL21 no estan implementados ni autorizados por este documento.

## Alcance y componentes

- `scripts/backup-safety.cjs`: rutas absolutas locales, rechazo de UNC/device paths, enlaces en ancestros, escapes y destinos existentes; escritura exclusiva de un archivo nuevo. Rechaza el repositorio y carpetas public/.next/.vercel/dist/build/out, ademas de destinos de despliegue adicionales indicados por el operador.
- `scripts/backup-validation.cjs`: SQLite abierto con `readOnly:true`, query_only, trusted_schema OFF y transaccion de lectura. Rechaza WAL/SHM/journal presentes, cabecera invalida, integridad/FK incorrectas y limites excedidos. No checkpoint, reparacion, normalizacion ni ejecucion de migraciones.
- `scripts/backup-manifest.cjs`: generacion, lectura estricta y escritura de manifiestos JSON nuevos; comparacion contra evidencia de referencia. No CLI remoto ni restauracion.
- `tests/helpers/bl20-backup-fixture.cjs`: reconstruccion SINTETICA local, no copia certificada de produccion. Utiliza DDL de fixtures sin datos personales y aplica los 30 archivos SQL versionados 001-028, incluidas ambas 009 y ambas 013. Los datos son ficticios.

Node debe disponer de node:sqlite (validacion local previa del proyecto con Node 24/26). No se modifican dependencias ni el runtime declarado.

## Uso local

El unico CLI productivo de esta entrega es de lectura:

```text
node scripts/backup-validation.cjs RUTA_ABSOLUTA_A_COPIA_LOCAL.db
```

No ejecutar contra un archivo activo. Por defecto admite hasta 256 MiB y 1.000.000 de filas; exceder el presupuesto falla cerrado. Los errores CLI son genericos y no imprimen ruta, SQL ni contenido. Los modulos se importan sin efectos de escritura:

- `inspectDatabase(file)`: SHA-256 del archivo y huellas del esquema/datos/secuencias, recuentos agregados y resultado de integridad/FK. Las filas se procesan internamente, nunca se devuelven o escriben en el manifiesto.
- `create({database,sourceId,commit,references,objects,schemaOrigin})`: referencia logica UUID sin nombres personales, commit y metadatos estrictos. schemaOrigin es `locally_reproduced` o `operator_snapshot_unverified`, nunca certificado automaticamente.
- `write(file,manifest,{allowedRoot,forbiddenRoots})`: archivo JSON nuevo, fuera del repositorio y dentro de una raiz privada existente expresamente elegida; no crea directorios ni sobrescribe archivos.
- `read`, `validate`, `verify`: rechazan propiedades desconocidas, campos invalidos y contenido arbitrario; verify compara exclusivamente el archivo DB, no los objetos multimedia.
- `inventoryLocalObjects(root,keys)`: calcula tamano y SHA-256 de bytes locales de extensiones multimedia admitidas, sin seguir enlaces ni aceptar traversal. Limite 32 MiB por objeto. No lee credenciales, URLs ni R2.
- `multimedia(references,objects)`: clasifica ausentes, alterados y huerfanos. Las claves se convierten en hashes para las huellas; solo devuelve recuentos y hashes. Metadatos suministrados por un tercero NO demuestran existencia ni autenticidad. Para pruebas de bytes usar inventoryLocalObjects.

Los manifiestos no incluyen filas, conversaciones, identificadores Telegram, nombres personales, claves de almacenamiento ni URLs firmadas. Los hashes NO son cifrado ni firmas: el manifiesto y el respaldo requieren custodia privada, y una referencia modificada junto a su copia no se autentica por SHA-256. Las huellas pueden revelar igualdad y requieren proteccion.

## Actualidad y conservacion

`assess(candidate,reference,{referenceConfirmed:true})` solo acepta una referencia que el operador declare confirmada mediante evidencia independiente de origen, actualidad y pausa/drenaje. Sin esa confirmacion devuelve freshness_unknown. Una identidad de origen distinta, datos/esquema/secuencias/inventario o referencias multimedia divergentes requieren revision. Un timestamp reciente, hash valido o mismo saldo total no prueba actualidad. Una fecha posterior a la referencia tampoco concede permiso.

La igualdad confirma la referencia declarada, NO autoriza sobrescribir produccion. Pagos aplicados, facturas, recibos, derechos, inventarios, snapshots, reservas, leases, resultados, fronteras y sqlite_sequence forman parte de las huellas de todas las tablas. No se recalculan saldos ni secuencias a partir de MAX(id). La comparacion conservadora puede rechazar archivos logicamente equivalentes con bytes distintos: requiere revision, no conversion automatica.

No hay garantia de recuperar operaciones posteriores si se perdieron tambien sus comprobantes. Restaurar una DB antigua puede eliminar idempotencia y causar doble acreditacion al reanudar. No ejecutar replay automatico, regeneraciones, compensaciones, reenvios ni fusiones de saldos para resolver ese intervalo. Los objetos huerfanos no se borran; un objeto ausente no extingue derechos.

## Seguridad de almacenamiento

Backups reales siempre fuera del repositorio y del arbol de despliegue. La raiz debe ser privada, controlada por el operador, sin otros escritores hostiles y con ACL revisada. O_EXCL evita sobrescritura y O_NOFOLLOW se utiliza si existe; la revision de ancestros no elimina por si sola carreras contra cambios concurrentes de directorios en todos los sistemas. No se promete aislamiento frente a un administrador/usuario que pueda modificar esa raiz durante la operacion.

Las escrituras nuevas solicitan modo 0600 donde el sistema lo respete; Windows requiere ACL independiente. Un error al escribir puede dejar archivo parcial; no se elimina ni reescribe automaticamente. No publicar ni registrar el dump ni los datos privados. Custodiar claves de cifrado por separado; cifrado, programacion, transferencia y retencion no estan implementados en BL20-A.

.gitignore y .vercelignore excluyen backups/, DB/sidecars, dumps y formatos usuales de claves y .env.*. Las migraciones SQL siguen siendo versionables. Dumps SQL sueltos sin nombre reconocible no pueden identificarse de forma infalible: no guardarlos en el repositorio. `sensitiveTracked` detecta nombres sospechosos YA rastreados sin leer credenciales; no es escaner completo de secretos. Exclusiones no impiden git add -f ni eliminan contenido historico: revisar indice antes de cada commit. Esta entrega no hace staging ni borra archivos rastreados.

## Pruebas locales

```text
node --test --test-concurrency=1 tests/bl20-backup-safety.test.cjs tests/bl20-backup-validation.test.cjs
```

Las pruebas crean exclusivamente DB y archivos sinteticos nuevos y eliminan solo sus propios directorios desechables. Cubren integridad/FK, cabecera/truncamiento, WAL real y sidecars, esquema/indices/triggers/restricciones, saldos/pagos/derechos/inventario, secuencias por encima de MAX(id), divergencia y antiguedad, manifiestos invalidos y minimizacion, bytes multimedia/ausentes/alterados/huerfanos, enlaces/escapes/destinos existentes y errores sin contenido sensible. No ensayan ni certifican pagos E2E, restauracion de una copia real, Turso o R2 reales.

## BL20-B: propuesta pendiente de autorizacion separada

Objetivo MVP propuesto, no medido: RPO DB/multimedia 1 h, RTO 4-8 h; DB 48 horarias/14 diarias/8 semanales y objetos eliminados/sustituidos retenidos 60 dias. Alternativa basica: RPO 24 h, RTO 8-24 h; reforzada: RPO 15 min, RTO 1-4 h. Presupuesto orientativo MVP pequeno US$1-15/mes (basico US$0-5, reforzado US$5-40+), no cotizacion ni precios verificados: depende de GB retenidos, solicitudes, transferencia, programador y plan de Turso. Acordar politica y verificar capacidades antes de prometer estos objetivos.

1. Verificar DDL remoto y capacidades de snapshot/PITR/retencion mediante autorizacion independiente; no reejecutar el consolidado historico 007-016.
2. Inventariar y detener/drenar TODOS los escritores, incluidos previews, webhook de pagos, bots, soporte, crons y procesos locales. Gates comerciales OFF no son pausa total. No descartar updates ni devolver acuses sin persistencia.
3. Capturar DB consistente y R2 con punto de corte documentado. Mantener originales R2 y copia independiente privada; inventario paginado, claves exactas y hashes de bytes. DB y R2 no tienen transaccion distribuida; un corte incoherente queda como excepcion, nunca como backup completo.
4. Restaurar solo en aislamiento con permiso especifico, validar schema/FK/integridad, datos y secuencias, cobertura multimedia y comprobar intervalo posterior antes de considerar cambio de produccion.
5. Respaldar configuracion no secreta y custodiar secretos cifrados fuera de Git/logs/argumentos; ensayar perdida/rotacion de credenciales sin extraerlas de logs.
6. Conciliar pagos/recompensas/derechos y operaciones inciertas sin inventar evidencia. Reapertura y cualquier sustitucion necesitan autorizacion adicional. Si hay operaciones posteriores o incertidumbre, no sobrescribir el estado actual.

Cierre BL20-A: pruebas locales y revision aprobadas, sin modificar contratos ni documentos protegidos. Cierre operativo BL20 requiere backup real reciente restaurable, cobertura DB-R2 conocida, custodia recuperable, pausa/reapertura demostradas y RPO/RTO medidos. BL20-A no cierra esa fase ni inicia BL21.

### Limite de cobertura multimedia

BL20-A compara las listas de referencias suministradas; no descubre automaticamente todas las referencias de la DB ni certifica cobertura completa DB-R2. El llamador debe obtener originales, previews y audios de fuentes servidor confiables, declarar cobertura y conservar excepciones legacy. Un resultado sin ausentes en una lista incompleta no demuestra que todo el contenido sea recuperable. Las pruebas verifican ademas las referencias original/preview de photo_assets sinteticos contra sus objetos. La extraccion completa por tipo de referencia y el inventario real paginado siguen pendientes de BL20-B.

## Extension BL20-B local simulada

Existe una implementacion de coordinacion y ensayo exclusivamente local, descrita en docs/bl20-operational-recovery.md. Este apendice actualiza las menciones anteriores de BL20-B no implementado solo respecto de sus simuladores y pruebas: las capacidades remotas, backups/restauraciones reales, pausa real, cifrado, custodia y programacion siguen pendientes y no autorizadas.

El manifiesto v2 mantiene lectura v1, separa consistencia/cobertura y registra revision/alcance mediante hashes. La captura deriva referencias de la DB copiada y las contrasta con objetos simulados cuyos bytes se verifican; cualquier incertidumbre queda incompleta. El catalogo detallado en memoria es privado y no debe publicarse. Ningun pase local certifica Turso, R2, pagos E2E o produccion ni autoriza BL21.

## BL20-C local: reproducibilidad y catalogo protegido

La preparacion local C1-C4 incorpora una lista cerrada de fuentes, un catalogo AES-256-GCM con clave suministrada en memoria y pruebas de carga desde un proceso nuevo. Ver docs/bl20-operational-runbook.md. Los catalogos no se guardan en Git ni en el despliegue. El cifrado del catalogo no cifra automaticamente la DB o los objetos ni resuelve custodia, actualidad o pausa real. Una referencia confirmada independiente sigue siendo obligatoria; los riesgos operativos y los documentos protegidos permanecen sin modificar.
