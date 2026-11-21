# BL20-B: coordinacion y recuperacion LOCAL con proveedores simulados

Implementacion de ensayo, sin acceso a Turso, R2, Telegram ni otros servicios reales. No es un sistema de backups operativos configurado. BL20-A sigue siendo el validador local; no se modifican pagos, consumidores multimedia, cron, gates, dependencias o migraciones. No se pausa ningun escritor real. BL21 no se inicia.

## Contrato de simulacion

Los scripts solo exportan funciones locales, sin CLI de captura/restauracion remota. No cargan .env ni credenciales, no importan clientes de proveedores ni construyen URLs de servicios. El proveedor inyectado debe ser el simulador confiable de pruebas, con kind `local-simulator` y protocolo `bl20-local-simulator-v1`. Esa etiqueta no es un sandbox ni autentica callbacks hostiles: no conectar funciones arbitrarias o adaptadores remotos. Las pruebas se ejecutan con red bloqueada.

- `backup-preflight.cjs`: observa sourceId UUID, revision, esquema, pausa y drenaje simulados. Rechaza observaciones con campos adicionales o no conformes. No constituye evidencia de una pausa real.
- `backup-capture.cjs`: contrasta observaciones antes/despues, copia snapshot y objetos a archivos nuevos, lista paginas sin cursores repetidos, coteja versiones y hashes antes/despues y relee los bytes escritos. No sobrescribe ni elimina. Solo `complete` si consistencia y cobertura quedan demostradas dentro del alcance simulado.
- `backup-media-references.cjs`: SQLite solo lectura. Extrae claves desde tablas/campos conocidos y manifiestos durables, con un esquema esperado y alcance confirmado explicitamente. El archivo debe permanecer estable. La evidencia de bytes copiados solo completa claves ya derivadas de la DB; no agrega referencias ni reemplaza un hash persistido contradictorio.
- `backup-recovery-rehearsal.cjs`: verifica un candidato v2 completo contra una referencia actual v2 confirmada; copia a un destino aislado nuevo y verifica otra vez. No altera el origen, no reabre escritores ni ejecuta procesadores, replays, recompensas, generaciones o conciliaciones automaticas.

## Uso de las APIs y estados

`preflight({provider,sourceId,timeoutMs})` devuelve ok/observacion valida o un error fijo. `capture({provider,destinationRoot,sourceId,commit,expectedSchemaSha256,coverage,timeoutMs,totalTimeoutMs})` devuelve status `complete` o `incomplete`, manifiesto si pudo generarse, rutas locales y reasonCodes fijos. `coverage.complete===true` confirma el alcance simulado; `coverage.references` expresa las expectativas que deben coincidir con la extraccion de la DB, no la sustituye. Un booleano solo no demuestra cobertura.

Una captura incompleta puede conservar archivos parciales para revision, sin eliminarlos ni reintentarlos automaticamente. Los errores no incluyen mensajes originales del proveedor. Si ni siquiera se valida el snapshot, manifest es null. No interpretar un conjunto de archivos presentes o un retorno sin excepcion como backup completo.

`extractReferences(file,{scopeConfirmed,expectedSchemaSha256,objectEvidence})` devuelve references y coverage, incluyendo hash de la DB inspeccionada. Campos multimedia desconocidos poblados, referencias historicas ambiguas, URLs, marcadores no resueltos, hashes contradictorios o namespaces multiples dejan cobertura incompleta. Un hash de esquema esperado solo vincula una definicion revisada; no certifica el esquema remoto. En datos legacy sin hash previo, un hash de bytes observados acredita lo copiado en este ensayo, no su autenticidad historica ni su procedencia comercial. La asociacion de namespace a bucket real no se verifica aqui.

`rehearse({capture,destinationRoot,currentReference,referenceConfirmed})` devuelve `verified`, `blocked` o `incomplete`. Sin referencia confirmada, v2 completo o igualdad de comprobantes/datos/secuencias/inventario, no escribe. Prevalida los destinos recuperados antes de copiar; todos requieren creacion exclusiva. Si hay un fallo durante las escrituras, puede quedar una salida parcial que nunca se declara verificada. Nunca sustituye produccion ni reconcilia el intervalo perdido. La referencia confirmada es una declaracion independiente del operador/simulador, no algo que pueda deducirse del backup candidato.

## Manifiesto version 2 y privacidad

El lector sigue aceptando manifiestos v1 sin reinterpretarlos como capturas coordinadas. v2 conserva los campos v1 y agrega operation:

- mode siempre `local_simulation`;
- consistency y coverage: `verified` o `incomplete`;
- sourceRevisionSha256 y scopeSha256;
- reasonCodes de lista cerrada, sin errores arbitrarios.

La comparacion v2 incluye revision y alcance. Un estado incompleto impide una recuperacion verificada; v1 sigue sirviendo para lectura/comparacion local BL20-A, no para demostrar consistencia operativa v2. No se migra ni modifica ningun manifiesto previo. SHA-256 no firma ni autentica por si solo evidencia o identidad.

El resumen del manifiesto contiene hashes y recuentos, no claves multimedia ni datos personales. El resultado en memoria `objects` y las referencias extraidas incluyen claves exactas y rutas para poder ensayar recuperacion: son un catalogo privado, NO deben imprimirse completos en consola, telemetria o reportes publicos. Esta entrega no persiste ese catalogo de manera autonoma ni implementa su cifrado; su almacenamiento cifrado y custodia para una recuperacion tras reinicio siguen bloqueados hasta decidir BL20-B operativo. Los informes de pruebas solo muestran casos, contadores y codigos seguros.

## Limites y seguridad local

Presupuesto por llamada: 2 s por defecto (maximo 30 s); total de captura: 15 s por defecto (maximo 60 s), hasta 100 paginas/1.000 objetos, 32 MiB por objeto y 256 MiB acumulados de objetos. Se usan ademas los limites SQLite BL20-A. Un timeout no demuestra rechazo definitivo ni cancela una funcion arbitraria ya iniciada: los callbacks simulados confiables no deben realizar efectos tardios. El trabajo sincrono no es preemptible; si supera el presupuesto la captura no se declara completa.

Destinos absolutos privados fuera del repositorio y del despliegue, sin enlaces, con padres existentes. Nombres de objetos locales derivados de hashes, no de rutas del proveedor. ACL y custodia siguen siendo responsabilidad del entorno; no se promete inmunidad frente a sustitucion hostil concurrente de directorios. No hay sincronizacion con delete, lifecycle, sustitucion o limpieza de huérfanos. No se copian archivos .env ni credenciales.

## Pruebas y criterios locales

Las pruebas usan archivos nuevos desechables y el esquema reproducido localmente con migraciones hasta 028; no una copia certificada de produccion. Cubren pausas/drenaje ausentes, esquema diferente, snapshot roto, paginacion incompleta/ciclica, versiones/bytes cambiados, fallo/timeout, ausencia de evidencia, referencias omitidas, preservacion de pagos/saldos/derechos/inventario/secuencias, copia antigua y recuperaciones repetidas sin sobrescritura. Tambien comprueban lectura v1 y rechazo de proveedores no simulados.

Comandos locales:

```text
node --test --test-concurrency=1 tests/bl20-media-references.test.cjs tests/bl20-operational-recovery.test.cjs
node --test --test-concurrency=1 tests/bl20-backup-safety.test.cjs tests/bl20-backup-validation.test.cjs
```

Criterio de cierre de esta entrega: suites y regresiones locales aprobadas, diff revisado, archivos protegidos intactos y staging vacio. No autoriza backups/restauraciones reales ni cierra los criterios operativos de BL20.

## Bloqueos antes de cualquier operacion real

1. Aprobar DDL y alcance de referencias reales mediante lectura autorizada, revisar ambiguedades y demostrar la pausa/drenaje de todos los escritores y previews. Un gate comercial OFF no es pausa total; no descartar updates ni emitir acuses falsos.
2. Confirmar mecanismo Turso de snapshot consistente/actual, capacidades PITR, cuotas y plan. No reejecutar el consolidado historico 007-016 ni asumir instaladas 017-028 en produccion.
3. Elegir destino privado independiente, cifrado aprobado, claves/custodia separadas y catalogo recuperable con namespaces/claves exactos. No crear bucket, servicio ni exportador remoto en esta entrega.
4. Verificar permisos/listado/versiones y lectura real de R2, asi como su relacion con el punto de corte DB; ETag no se presume SHA-256. Preservar todos los originales y derechos.
5. Autorizar separadamente cualquier captura real y restauracion aislada, conciliar operaciones posteriores sin duplicar pagos o consumos y medir RPO/RTO. Los objetivos propuestos de una hora y 4-8 horas no quedan acreditados por simulaciones.
6. Aprobar procedimiento de reapertura y tratar manualmente resultados inciertos. No hay comando aqui para sustituir una DB existente o reanudar servicios reales.

## Extension BL20-C exclusivamente local

La persistencia del catalogo privado puede ensayarse con scripts/backup-catalog.cjs mediante AES-256-GCM y claves sinteticas efimeras, con carga desde un proceso nuevo y validacion de rutas/hashes/referencia actual. No se guarda la clave ni se usan secretos reales. Esto resuelve la dependencia de memoria del ensayo local; no acredita custodia, cifrado de los artefactos o recuperacion de produccion. El runbook docs/bl20-operational-runbook.md conserva los puntos de parada y las autorizaciones externas pendientes. La comprobacion de reproducibilidad informa tambien que fuentes estan sin versionar; no hace staging ni convierte el commit parcial en una entrega completa.
