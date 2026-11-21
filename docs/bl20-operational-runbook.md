# BL20-C - Runbook local de reproducibilidad y recuperacion

Alcance: C1 fuentes reproducibles, C2 catalogo cifrado recuperable en un proceso nuevo, C3 validacion local completa y C4 puntos de parada. No es un respaldo operativo de produccion. Ninguna instruccion de este documento autoriza Turso/R2 reales, pausa de escritores, migraciones, cron, despliegue, sustitucion de datos o BL21/22/23.

## 1. Checkpoint y separacion de archivos

Checkpoint de implementacion: main/b9101fedcbf54811105c07cd468c6bd9ac201ad4. Ese commit solo incorporo backup-capture.cjs y su prueba operativa; las demas dependencias locales de BL20 no quedaron automaticamente versionadas. No afirmar que un checkout de ese commit contenga la entrega completa.

`scripts/check-bl20-reproducibility.cjs --check` inventaria una lista cerrada de fuentes BL20, fixtures SQL sin datos y las 30 migraciones hasta 028. No usa todos los archivos no rastreados. Reporta existencia, hashes, cierre de dependencias y si las fuentes estan versionadas. No hace git add, no empaqueta secretos ni certifica que el HEAD incluya cambios locales no confirmados.

Punto de parada C1: si faltan fuentes, hay dependencias fuera del inventario o los hashes difieren de la entrega revisada, detener el ensayo. La reproducibilidad local no equivale a cierre versionado: antes de usar un checkout para operaciones autorizadas debe revisarse e incorporarse explicitamente el conjunto, con permiso independiente de staging/commit. Un versionedClosure falso no se corrige automaticamente.

## 2. Condiciones previas al ensayo local

- Usar solo datos sinteticos, proveedores local-simulator y destinos nuevos privados fuera del repositorio/despliegue.
- No cargar .env ni copiar secretos o bases reales. No importar adaptadores remotos. Las marcas del simulador no aislan callbacks hostiles: usar unicamente funciones de fixture confiables.
- Tener Node con node:sqlite y crypto integrados y Git disponible para comprobaciones de nombres/exclusiones. No se instalan dependencias.
- Validar firmas de archivos/rutas, permisos y ausencia de enlaces conforme a BL20-A. Un administrador hostil puede alterar ancestros: las comprobaciones portables no sustituyen aislamiento ni ACL.
- Mantener gates y configuracion productivos intactos. No tratar los gates comerciales como una pausa total.

Punto de parada C2: cualquier ruta fuera de la raiz permitida, destino existente, enlace, secreto en argumentos/logs o entrada no reconocida impide persistir o recuperar. No eliminar ni sobrescribir para forzar el paso.

## 3. Captura simulada y punto de corte

Usar backup-preflight/capture con origen, revision y esquema esperado. Exigir pausa y drenaje simulados antes y despues, inventario paginado completo, limites de tiempo/trabajo y hashes de bytes copiados. La extraccion deriva referencias del snapshot; los datos observados solo completan claves existentes y no sustituyen hashes persistidos contradictorios.

Antes del manifiesto definitivo, la captura vuelve a comprobar TODOS los objetos almacenados: existencia, tipo regular, tamano y SHA-256. Cualquier discrepancia deja estado incomplete con copy_mismatch. Preservar archivos parciales para revision; no reenviar, regenerar ni reembolsar automaticamente.

Punto de parada C3: una captura incomplete, sin manifiesto, con cobertura ambigua o cuya fuente cambia NO se usa para ensayo verificado ni como backup completo. Los objetos huerfanos no se borran. Un archivo ausente no extingue derechos.

## 4. Persistencia protegida del catalogo

`scripts/backup-catalog.cjs` guarda exclusivamente un catalogo privado cifrado `.bl20catalog`. Usa AES-256-GCM de node:crypto, clave de 32 bytes suministrada en memoria, IV aleatorio y autenticacion del formato. No implementa un cifrado propio ni un almacen de claves. No guarda la clave, no carga .env y no acepta credenciales reales en los ensayos.

El catalogo conserva el manifiesto completo y la asociacion entre claves multimedia y nombres relativos de archivos dentro de una raiz de artefactos explicitamente elegida. No contiene filas de usuarios, conversaciones, credenciales o URLs firmadas. Las claves multimedia y las rutas siguen siendo datos privados incluso si el manifiesto resumido solo contiene hashes. No imprimir el objeto descifrado completo ni pasarlo a telemetria.

Contrato local: saveCatalog recibe capture/file/allowedRoot/artifactRoot/key; loadCatalog recibe file/allowedRoot/artifactRoot/key/currentReference/referenceConfirmed. allowedRoot es obligatorio y autoriza exclusivamente la ubicacion del catalogo; artifactRoot se valida de forma independiente. Antes de leer el catalogo se verifican pertenencia a allowedRoot, componentes sin symlinks/junctions y exclusion del repositorio y directorios public/despliegue, incluidos los anidados. Ambos validan estructura, limites, rutas y evidencia de los artefactos. Guardar solo una captura v2 completa, con creacion exclusiva. Un catalogo no prueba que la referencia sea actual: load requiere ademas una referencia v2 independiente confirmada y concordante, no inventada a partir del mismo candidato.

Las pruebas usan claves efimeras sinteticas. Un proceso hijo recibe la clave por stdin, no por argumentos ni variables de entorno; carga el catalogo desde disco sin recibir el objeto capture en memoria y ensaya la recuperacion aislada. No se almacena material secreto de prueba junto al catalogo.

Punto de parada C4: clave ausente/equivocada, etiqueta de autenticacion o ciphertext alterados, campos adicionales, rutas manipuladas, artefactos cambiados o referencia antigua bloquean la carga. No hay fallback en claro ni recuperacion de claves por logs. Si se pierde la clave real, este formato no permite descifrar: la custodia separada debera resolverse antes de cualquier uso real.

Este catalogo NO cifra los archivos DB y multimedia. Los fixtures se guardan temporalmente como datos ficticios; para datos reales se necesita una politica de cifrado integral del destino y custodia aprobada. Un archivo cifrado dentro del repositorio sigue estando prohibido; .gitignore/.vercelignore son defensa adicional, no permiso para almacenar datos ahi. Los catalogos estan excluidos por extension, y ningun mecanismo evita un git add -f deliberado.

Las comprobaciones de componentes mediante lstat no fijan los ancestros frente a cambios concurrentes, especialmente en Windows. No se agrega proteccion mediante descriptores en este ajuste. Se requieren raices privadas, ACL confiables y aislamiento operativo durante validacion, lectura y escritura; los hashes y AES-GCM no sustituyen ese requisito.

completeSourceClosure: true significa cierre local completo; versionedClosure: false significa que el conjunto no esta completo en HEAD. Este ajuste no cambia ni fuerza esos indicadores.

## 5. Reinicio y recuperacion aislada

1. Reunir catalogo cifrado, raiz de artefactos y clave por canales separados. Comprobar origen e integridad de la entrega de fuentes.
2. Obtener una referencia ACTUAL por un mecanismo independiente autorizado; no marcar referenceConfirmed por disponer del catalogo.
3. Cargar con loadCatalog. La descodificacion autenticada y los hashes no reemplazan el requisito de actualidad.
4. Seleccionar un destino NUEVO aislado. Usar rehearse exclusivamente con la captura recuperada y la misma referencia confirmada.
5. Validar integridad/FK, huellas de esquema/datos y todos los sqlite_sequence; cotejar pagos, saldos, inventario, derechos, operaciones pendientes y bytes multimedia. No reconstruir secuencias con MAX(id).
6. Conservar origen/catalogo y resultados del ensayo. Ninguna salida verified autoriza reemplazar produccion ni reabrir escritores.

Punto de parada C5: si hay operaciones posteriores al backup, una referencia discordante, pagos inciertos o falta de evidencia del intervalo perdido, no sobrescribir nada. Preservar ambos estados para conciliacion autorizada. No repetir acreditaciones, recompensas, consumos o generaciones. Si se perdieron tambien los comprobantes posteriores, no prometer recuperacion completa.

## 6. Matriz de validacion y evidencias

Ejecutar las seis suites locales: seguridad BL20-A, validacion SQLite BL20-A, referencias multimedia, captura/recuperacion BL20-B, catalogo cifrado y reproducibilidad. Registrar comando, runtime, duracion, exitcode y recuentos; un timeout es INCOMPLETO, nunca aprobado.

La copia aislada de fuentes se construye solo desde la lista cerrada; no incluye .git, node_modules, .env, bases ni archivos de recuperacion. Para las pruebas que consultan git check-ignore/ls-files, el ejecutor usa la metadata del repositorio original en modo lectura y el work-tree de la copia; no crea un repositorio ni escribe al indice. No se declara que esa metadata forme parte de la copia ni que todos sus archivos esten confirmados.

Punto de parada C6: una suite fallida/interrumpida, dependencia ausente, modificacion de fuente durante validacion o fuga de datos impide aprobar la entrega. Revisar y corregir solo dentro de su autorizacion. No ocultar fallos con retries automaticos ni ampliar silenciosamente el presupuesto.

## 7. Operaciones reales: BLOQUEADAS en esta entrega

Antes de un backup/restauracion real se requieren autorizaciones separadas para:

- Leer el DDL real y verificar migraciones instaladas; no reejecutar consolidado historico 007-016 ni asumir instaladas 017-028.
- Confirmar mecanismo soportado de snapshot consistente/actual y capacidad PITR/retencion de la cuenta Turso.
- Detener y drenar Next, previews, pagos, bots, soporte, cron y procesos locales. No descartar Telegram updates ni emitir HTTP 200 sin evidencia durable.
- Relacionar namespaces con buckets reales, verificar permisos, inventario paginado y bytes R2, preservando todos los originales.
- Elegir destino privado independiente, cifrado integral y custodia/rotacion de claves separada del backup. Preparar inventario de nombres de configuracion y su recuperacion sin exportar secretos a logs/Git.
- Aprobar RPO/RTO, retencion, costes y cualquier programacion. Objetivos previos de una hora/4-8 horas son propuestas, no mediciones acreditadas por simulaciones.
- Autorizar respaldo real y restauracion aislada, conciliar el intervalo posterior y aprobar reapertura o sustitucion por un procedimiento distinto. Aqui no hay comando para sustituir produccion.

## 8. Criterios de cierre

Cierre LOCAL C1-C4: fuentes completas y reproducibles desde su inventario, catalogo autenticado recuperable en proceso nuevo, suites completas aprobadas, evidencias minimizadas, hashes protegidos intactos y diff revisado. No se hace staging/commit por esta aprobacion tecnica.

Cierre OPERATIVO de BL20: respaldo real reciente, restauracion autorizada satisfactoria, cobertura DB-R2 conocida, secretos/configuracion recuperables, pausa/reapertura demostradas y RPO/RTO medidos. Este runbook no acredita esos resultados ni inicia BL21, BL22 o BL23.

Nota de memoria: se ponen a cero las copias Buffer internas de clave y texto plano cuando finaliza cada operacion; JavaScript no garantiza borrar inmediatamente strings inmutables, copias del runtime, swap o volcados del proceso. La prueba por stdin evita argumentos/variables de entorno, pero no sustituye aislamiento del host ni custodia segura de una clave real.
